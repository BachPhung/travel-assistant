#!/usr/bin/env bash
# Production: the API on Lambda, the site on CloudFront, the database on Neon.
#
#   scripts/infra.sh deploy [cdk args]   migrate the database, then deploy TravelApi and TravelWeb.
#                                        Arguments go to `cdk deploy`, e.g.
#                                        `deploy TravelApi -c noDomain=true`
#   scripts/infra.sh ingest              bring the production database in line with data/docs
#   scripts/infra.sh web                 build web/ and publish it (CI does it on every push to main)
#
# Override defaults with env vars: INFRA_AWS_PROFILE, INFRA_AWS_REGION,
# INFRA_YES=1 (answer yes to confirmations, including CDK's about permissions).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SSM_PATH=/travel/api # same as infra/lib/api-stack.ts
export AWS_PROFILE="${INFRA_AWS_PROFILE:-travel-dev}"
export AWS_REGION="${INFRA_AWS_REGION:-eu-north-1}"
cd "$ROOT"

step() { printf '\n▸ %s\n' "$*"; }
warn() { printf '! %s\n' "$*" >&2; }
fail() { printf '✘ %s\n' "$*" >&2; exit 1; }
cdk() { (cd infra && npx cdk "$@"); }

confirm() {
  if [ "${INFRA_YES:-}" = 1 ]; then
    printf '%s [y/N] y (INFRA_YES=1)\n' "$1"
    return 0
  fi
  local answer
  read -r -p "$1 [y/N] " answer </dev/tty
  [[ "$answer" =~ ^[Yy]$ ]] || fail "Cancelled."
}

account_id() {
  aws sts get-caller-identity --query Account --output text 2>/dev/null ||
    fail "Not logged in to AWS profile '$AWS_PROFILE'. Run: aws login --profile $AWS_PROFILE"
}

# The AWS CLI prints None for a missing value: never let that through as if it were one
require() { # require <description> <value>
  [ -n "$2" ] && [ "$2" != None ] || fail "$1 is missing."
  printf '%s' "$2"
}

secret() {
  require "SSM parameter $SSM_PATH/$1" "$(aws ssm get-parameter --name "$SSM_PATH/$1" \
    --with-decryption --query Parameter.Value --output text)"
}

# Migrations and ingest hold session locks, which Neon's pooler breaks; without verify-full the
# server's certificate is not checked. The messages never show the address: it holds the password.
database_url() {
  local url
  url="$(secret DATABASE_URL)"
  case "$url" in postgres://* | postgresql://*) ;; *) fail "DATABASE_URL is not a postgres:// address." ;; esac
  case "$url" in *-pooler.*) fail "DATABASE_URL is Neon's pooled address: use the direct one." ;; esac
  case "$url" in *sslmode=verify-full*) ;; *) fail "DATABASE_URL needs sslmode=verify-full." ;; esac
  printf '%s' "$url"
}

web_output() {
  require "Output $1 of TravelWeb" "$(aws cloudformation describe-stacks --stack-name TravelWeb \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" --output text)"
}

# Images no deployed stack uses would add up on the ECR bill
clean_up_images() { # clean_up_images <account id>
  cdk gc "aws://$1/$AWS_REGION" --unstable=gc --type=ecr --created-buffer-days=1 --confirm=false ||
    warn "Old images were not cleaned up. The deploy itself succeeded."
}

cmd_deploy() {
  case "${1:--}" in -*) set -- TravelApi TravelWeb "$@" ;; esac # no stack named: both
  local account db_url
  account="$(account_id)"
  confirm "Migrate the production database and deploy to AWS account $account ($*)?"

  # Before the migration, so a mistake here does not leave the database ahead of the running code
  step "Checking the stacks"
  cdk synth --quiet "$@"

  step "Migrating the database"
  db_url="$(database_url)"
  DATABASE_URL="$db_url" npx tsx scripts/migrate.ts

  step "Deploying $*"
  [ "${INFRA_YES:-}" != 1 ] || set -- "$@" --require-approval never
  cdk deploy "$@"

  step "Cleaning up old images"
  clean_up_images "$account"
}

cmd_ingest() {
  local account db_url voyage_key media_bucket
  account="$(account_id)"
  # Each on its own line: `local x="$(...)"` would hide a failure
  db_url="$(database_url)"
  voyage_key="$(secret VOYAGE_API_KEY)"
  media_bucket="$(web_output MediaBucket)"
  confirm "Ingest data/docs into production (AWS account $account, bucket $media_bucket)?"
  # NODE_ENV: refuses to run without the bucket. The rest of what src/env.ts asks for is in .env.
  DATABASE_URL="$db_url" VOYAGE_API_KEY="$voyage_key" MEDIA_BUCKET="$media_bucket" \
    NODE_ENV=production npx tsx scripts/ingest.ts
}

cmd_web() {
  account_id >/dev/null
  scripts/publish-web.sh
}

command="${1:-}"
[ $# -eq 0 ] || shift
case "$command" in
  deploy) cmd_deploy "$@" ;;
  ingest) cmd_ingest ;;
  web) cmd_web ;;
  *) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; [ -z "$command" ] || exit 1 ;;
esac
