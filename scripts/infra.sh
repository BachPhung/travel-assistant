#!/usr/bin/env bash
# Daily AWS cycle for the TravelRagDev stack: destroy everything when you stop studying,
# restore it (database included) when you start again.
#
#   scripts/infra.sh down     cdk destroy; RDS leaves a final snapshot, recorded in infra/.db-snapshot
#   scripts/infra.sh up       cdk deploy from that snapshot, then re-sync data/docs to the new bucket
#   scripts/infra.sh deploy   ship a code change to the running stack (refuses to replace the DB)
#   scripts/infra.sh status   stack state, recorded snapshot, kept snapshots
#
# Override defaults with env vars: INFRA_AWS_PROFILE, INFRA_AWS_REGION, KEEP_SNAPSHOTS,
# INFRA_YES=1 (answer yes to confirmations).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
INFRA="$ROOT/infra"
SNAPSHOT_FILE="$INFRA/.db-snapshot"
STACK=TravelRagDev
SNAPSHOT_TAG=travel-rag:db
export AWS_PROFILE="${INFRA_AWS_PROFILE:-travel-dev}"
export AWS_REGION="${INFRA_AWS_REGION:-eu-north-1}"
KEEP_SNAPSHOTS="${KEEP_SNAPSHOTS:-2}"

if [ -t 1 ]; then
  BOLD=$'\033[1m' RED=$'\033[31m' GREEN=$'\033[32m' YELLOW=$'\033[33m' RESET=$'\033[0m'
else
  BOLD='' RED='' GREEN='' YELLOW='' RESET=''
fi
info() { printf '%s\n' "${GREEN}✔${RESET} $*"; }
step() { printf '\n%s\n' "${BOLD}▸ $*${RESET}"; }
warn() { printf '%s\n' "${YELLOW}!${RESET} $*" >&2; }
fail() { printf '%s\n' "${RED}✘${RESET} $*" >&2; exit 1; }
cdk() { (cd "$INFRA" && npx cdk "$@"); }

confirm() {
  # INFRA_YES=1 answers yes for non-interactive runs (no terminal to ask on)
  if [ "${INFRA_YES:-}" = 1 ]; then
    printf '%s\n' "$1 [y/N] y (INFRA_YES=1)"
    return 0
  fi
  local answer
  read -r -p "$1 [y/N] " answer </dev/tty
  [[ "$answer" =~ ^[Yy]$ ]]
}

stack_status() {
  aws cloudformation describe-stacks --stack-name "$STACK" \
    --query 'Stacks[0].StackStatus' --output text 2>/dev/null || echo NONE
}

stack_output() {
  aws cloudformation describe-stacks --stack-name "$STACK" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" --output text
}

recorded_snapshot() { [ -f "$SNAPSHOT_FILE" ] && tr -d '[:space:]' <"$SNAPSHOT_FILE" || true; }

# Manual snapshots carrying our tag, oldest first (one id per line)
tagged_snapshots() {
  aws rds describe-db-snapshots --snapshot-type manual \
    --query "sort_by(DBSnapshots[?Status=='available' && TagList[?Key=='$SNAPSHOT_TAG']], &SnapshotCreateTime)[].DBSnapshotIdentifier" \
    --output text | tr '\t' '\n' | grep -v '^None$' || true
}

require_login() {
  aws sts get-caller-identity >/dev/null 2>&1 ||
    fail "Not logged in to AWS profile '$AWS_PROFILE'. Run: aws login --profile $AWS_PROFILE"
}

# A changed snapshot id (or a missing .db-snapshot) on a running stack makes CloudFormation
# replace the database with a new one. Refuse instead of losing data.
guard_no_db_replacement() {
  local diff rc=0
  diff="$(cdk diff "$STACK" 2>&1)" || rc=$?
  # A failed diff (expired login, synth error) prints no resource lines and would look "safe"
  if [ "$rc" -ne 0 ] || ! grep -q "Stack $STACK" <<<"$diff"; then
    printf '%s\n' "$diff" | tail -20 >&2
    fail "cdk diff failed (exit $rc), so the database replacement check could not run. Not deploying."
  fi
  # cdk diff marks it as "[~] AWS::RDS::DBInstance Db <id> replace" (or "may be replaced")
  if grep -qE 'AWS::RDS::DBInstance .*(replace|may be replaced)$' <<<"$diff"; then
    printf '%s\n' "$diff" | grep -E 'AWS::RDS::DBInstance|DBSnapshotIdentifier' >&2 || true
    fail "This deploy would REPLACE the database. Check infra/.db-snapshot (recorded: '$(recorded_snapshot)')."
  fi
}

cmd_status() {
  require_login
  printf '%s\n' "Stack $STACK: $(stack_status)"
  local snap
  snap="$(recorded_snapshot)"
  if [ -n "$snap" ]; then
    printf '%s\n' "Recorded snapshot: $snap ($(aws rds describe-db-snapshots --db-snapshot-identifier "$snap" \
      --query 'DBSnapshots[0].Status' --output text 2>/dev/null || echo missing))"
  else
    printf '%s\n' "Recorded snapshot: none (next deploy creates an empty database)"
  fi
  printf '%s\n' "Kept snapshots:"
  tagged_snapshots | sed 's/^/  /'
}

cmd_down() {
  require_login
  local status
  status="$(stack_status)"
  [ "$status" != NONE ] || fail "Stack $STACK does not exist; nothing to take down."

  local instance
  instance="$(aws cloudformation describe-stack-resources --stack-name "$STACK" \
    --query "StackResources[?ResourceType=='AWS::RDS::DBInstance'].PhysicalResourceId | [0]" --output text)"
  [ -n "$instance" ] && [ "$instance" != None ] || fail "No RDS instance found in $STACK."

  step "Destroying $STACK (database $instance is kept as a final snapshot)"
  confirm "Destroy $STACK now?" || fail "Cancelled."
  if ! cdk destroy "$STACK" --force; then
    fail "cdk destroy failed. infra/.db-snapshot was NOT updated (still: '$(recorded_snapshot)'). Fix the stack in the CloudFormation console, then run 'scripts/infra.sh down' again."
  fi

  step "Recording the final snapshot"
  local snapshot
  # Only available snapshots: one still being created has no SnapshotCreateTime, which breaks sort_by
  snapshot="$(aws rds describe-db-snapshots --db-instance-identifier "$instance" --snapshot-type manual \
    --query "sort_by(DBSnapshots[?Status=='available'], &SnapshotCreateTime)[-1].DBSnapshotIdentifier" \
    --output text)"
  [ -n "$snapshot" ] && [ "$snapshot" != None ] || fail "No final snapshot found for $instance."
  aws rds wait db-snapshot-available --db-snapshot-identifier "$snapshot"
  # Older instances were created before the tag existed; make sure the snapshot carries it
  aws rds add-tags-to-resource --resource-name "$(aws rds describe-db-snapshots \
    --db-snapshot-identifier "$snapshot" --query 'DBSnapshots[0].DBSnapshotArn' --output text)" \
    --tags "Key=$SNAPSHOT_TAG,Value=true"
  printf '%s\n' "$snapshot" >"$SNAPSHOT_FILE"
  info "Recorded $snapshot in infra/.db-snapshot"

  step "Pruning old snapshots (keeping the newest $KEEP_SNAPSHOTS)"
  local all count prune
  all="$(tagged_snapshots)"
  count="$(printf '%s\n' "$all" | grep -c . || true)"
  prune=$((count - KEEP_SNAPSHOTS))
  if [ "$prune" -gt 0 ]; then
    printf '%s\n' "$all" | head -n "$prune" | while IFS= read -r old; do
      [ "$old" = "$snapshot" ] && continue
      aws rds delete-db-snapshot --db-snapshot-identifier "$old" >/dev/null && info "Deleted $old"
    done
  else
    info "Nothing to prune"
  fi
  info "Down. Hourly costs stopped; only snapshot storage remains."
}

cmd_up() {
  require_login
  local status
  status="$(stack_status)"
  [ "$status" = NONE ] || fail "Stack $STACK already exists ($status). Use: scripts/infra.sh deploy"

  local snap
  snap="$(recorded_snapshot)"
  if [ -n "$snap" ]; then
    local snap_status
    snap_status="$(aws rds describe-db-snapshots --db-snapshot-identifier "$snap" \
      --query 'DBSnapshots[0].Status' --output text 2>/dev/null || echo missing)"
    [ "$snap_status" = available ] || fail "Recorded snapshot $snap is '$snap_status'."
    step "Deploying $STACK, restoring the database from $snap"
  else
    warn "No recorded snapshot: the database will be created EMPTY."
    confirm "Continue with an empty database?" || fail "Cancelled."
    step "Deploying $STACK with a new database"
  fi
  cdk deploy "$STACK"

  step "Re-syncing data/docs to the new bucket"
  # Unchanged files are skipped by the worker (their hashes are in the restored ingest_log)
  S3_BUCKET="$(stack_output DocsBucket)" DOCS_AWS_PROFILE="$AWS_PROFILE" "$ROOT/scripts/s3-docs.sh" sync
  info "Up: $(stack_output ApiUrl)"
}

cmd_deploy() {
  require_login
  local status
  status="$(stack_status)"
  [ "$status" != NONE ] || fail "Stack $STACK does not exist. Use: scripts/infra.sh up"
  step "Checking that the database will not be replaced"
  guard_no_db_replacement
  step "Deploying $STACK"
  cdk deploy "$STACK"
}

case "${1:-}" in
  up) cmd_up ;;
  down) cmd_down ;;
  deploy) cmd_deploy ;;
  status) cmd_status ;;
  *) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; [ -z "${1:-}" ] || exit 1 ;;
esac
