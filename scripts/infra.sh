#!/usr/bin/env bash
# Daily AWS cycle for the TravelRagDev stack: destroy everything when you stop studying,
# restore it (database included) when you start again.
#
#   scripts/infra.sh down     cdk destroy; RDS leaves a final snapshot, recorded in infra/.db-snapshot
#   scripts/infra.sh up       cdk deploy from that snapshot, then re-sync data/docs to the new bucket
#   scripts/infra.sh deploy   ship a code change to the running stack (refuses to replace the DB)
#   scripts/infra.sh status   stack state, recorded snapshot, kept snapshots
#   scripts/infra.sh dns      once: create the Route 53 zone, print the name servers for Namecheap
#   scripts/infra.sh web      deploy the CloudFront site, then build web/ and publish it
#
# Override defaults with env vars: INFRA_AWS_PROFILE, INFRA_AWS_REGION, KEEP_SNAPSHOTS,
# INFRA_YES=1 (answer yes to confirmations).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
INFRA="$ROOT/infra"
SNAPSHOT_FILE="$INFRA/.db-snapshot"
STACK=TravelRagDev
DNS_STACK=TravelDns
WEB_STACK=TravelWeb
CERT_REGION=us-east-1 # CloudFront only takes certificates from here: TravelWebCert holds the site's
ROOT_DOMAIN=bachphung.dev # same as infra/lib/domain.ts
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

# output_of <stack> <region> <output key>
output_of() {
  aws cloudformation describe-stacks --stack-name "$1" --region "$2" \
    --query "Stacks[0].Outputs[?OutputKey=='$3'].OutputValue | [0]" --output text
}
stack_output() { output_of "$STACK" "$AWS_REGION" "$1"; }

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
  require_delegation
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
  require_delegation
  step "Checking that the database will not be replaced"
  guard_no_db_replacement
  step "Deploying $STACK"
  cdk deploy "$STACK"
}

cmd_dns() {
  require_login
  step "Deploying $DNS_STACK (the Route 53 zone for $ROOT_DOMAIN)"
  cdk deploy "$DNS_STACK"
  info "At Namecheap: Domain List → $ROOT_DOMAIN → Nameservers → Custom DNS, enter:"
  output_of "$DNS_STACK" "$AWS_REGION" NameServers | tr ' ' '\n' | sed 's/^/    /'
  printf '%s\n' "Then wait until 'dig +short NS $ROOT_DOMAIN' lists them, and run: scripts/infra.sh web"
}

# The certificates are validated through the Route 53 zone: until the registrar points the domain
# at it, ACM can't see the validation records and the deploy would hang for hours
is_delegated() { dig +short NS "$ROOT_DOMAIN" @1.1.1.1 | grep -q awsdns; }
require_delegation() {
  is_delegated ||
    fail "$ROOT_DOMAIN does not use the Route 53 name servers yet. Run 'scripts/infra.sh dns', set them at Namecheap, wait a few minutes."
}

cmd_web() {
  require_login
  require_delegation
  aws cloudformation describe-stacks --stack-name CDKToolkit --region "$CERT_REGION" >/dev/null 2>&1 ||
    fail "CDK is not bootstrapped in $CERT_REGION. Run: (cd infra && npx cdk bootstrap aws://$(aws sts get-caller-identity --query Account --output text)/$CERT_REGION)"

  # TravelAuth too: it lists the site among Cognito's allowed sign-in return URLs.
  # TravelWebCert (us-east-1) is deployed first as a dependency.
  step "Deploying TravelAuth and $WEB_STACK"
  cdk deploy TravelAuth "$WEB_STACK"

  step "Building web/"
  npm --prefix "$ROOT/web" run build

  step "Publishing web/dist"
  local bucket distribution dist="$ROOT/web/dist"
  bucket="$(output_of "$WEB_STACK" "$AWS_REGION" WebBucket)"
  distribution="$(output_of "$WEB_STACK" "$AWS_REGION" DistributionId)"
  # Hashed names: a file's content never changes, so browsers keep it for a year. Uploaded first
  # so a new index.html never points at files that are not there yet. Old ones are kept for pages
  # still open on the previous version.
  aws s3 sync "$dist/assets" "s3://$bucket/assets" --region "$AWS_REGION" \
    --cache-control 'public, max-age=31536000, immutable'
  # index.html and the favicon: revalidated on every load, so a deploy shows up at once
  aws s3 sync "$dist" "s3://$bucket" --region "$AWS_REGION" --exclude 'assets/*' --delete \
    --cache-control 'no-cache'
  aws cloudfront create-invalidation --distribution-id "$distribution" --paths '/index.html' >/dev/null
  info "Published: $(output_of "$WEB_STACK" "$AWS_REGION" WebUrl)"
}

case "${1:-}" in
  up) cmd_up ;;
  down) cmd_down ;;
  deploy) cmd_deploy ;;
  status) cmd_status ;;
  dns) cmd_dns ;;
  web) cmd_web ;;
  *) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; [ -z "${1:-}" ] || exit 1 ;;
esac
