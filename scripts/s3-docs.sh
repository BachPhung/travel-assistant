#!/usr/bin/env bash
# Travel docs TUI: AWS login + upload/list/delete markdown docs in the S3 ingest bucket.
# Uploading or deleting a .md file triggers the ingest worker via S3 -> SQS.
#
# Usage:
#   scripts/s3-docs.sh                 interactive menu
#   scripts/s3-docs.sh login|status|list|sync
#   scripts/s3-docs.sh upload [file.md ...]
#   scripts/s3-docs.sh delete [key ...]
#
# Override defaults with env vars: DOCS_AWS_PROFILE, DOCS_AWS_REGION, S3_BUCKET, S3_PREFIX, DOCS_DIR.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROFILE="${DOCS_AWS_PROFILE:-travel-dev}"
REGION="${DOCS_AWS_REGION:-eu-north-1}"
BUCKET="${S3_BUCKET:-travel-docs-dev-bach}"
PREFIX="${S3_PREFIX:-docs/}"
DOCS_DIR="${DOCS_DIR:-$ROOT/data/docs}"

if [ -t 1 ]; then
  BOLD=$'\033[1m' DIM=$'\033[2m' RED=$'\033[31m' GREEN=$'\033[32m' YELLOW=$'\033[33m' RESET=$'\033[0m'
else
  BOLD='' DIM='' RED='' GREEN='' YELLOW='' RESET=''
fi

info() { printf '%s\n' "${GREEN}✔${RESET} $*"; }
warn() { printf '%s\n' "${YELLOW}!${RESET} $*" >&2; }
fail() { printf '%s\n' "${RED}✘${RESET} $*" >&2; }
# stdin from /dev/null so aws never swallows the file list that `while read` loops iterate over
aws_() { aws --profile "$PROFILE" "$@" </dev/null; }
has_fzf() { command -v fzf >/dev/null 2>&1; }

# Prints one chosen line from stdin (multi=1 allows several, one per line)
choose() {
  local prompt="$1" multi="${2:-0}" options=() line
  while IFS= read -r line; do [ -n "$line" ] && options+=("$line"); done
  [ "${#options[@]}" -eq 0 ] && return 1
  if has_fzf; then
    local header='↑/↓ move · ENTER choose · ESC back'
    [ "$multi" = 1 ] && header='↑/↓ move · TAB select several · ENTER confirm · ESC back'
    local flags=(--prompt "$prompt > " --height 40% --reverse --no-sort --header "$header")
    [ "$multi" = 1 ] && flags+=(--multi)
    # fzf reads the options from the pipe and the arrow keys from /dev/tty by itself;
    # redirecting stdin here would hide the options and make fzf list files instead
    printf '%s\n' "${options[@]}" | fzf "${flags[@]}" || return 1
  else
    PS3="$prompt (number): "
    select line in "${options[@]}"; do
      [ -n "${line:-}" ] && { printf '%s\n' "$line"; return 0; }
    done </dev/tty
    return 1
  fi
}

confirm() {
  local answer
  read -r -p "$1 [y/N] " answer </dev/tty
  [[ "$answer" =~ ^[Yy]$ ]]
}

is_logged_in() { aws_ sts get-caller-identity >/dev/null 2>&1; }

require_login() {
  is_logged_in && return 0
  warn "Not logged in to AWS profile '$PROFILE' (or the session expired)."
  confirm "Log in now?" && cmd_login
}

cmd_login() {
  # Interactive (opens the browser), so it keeps the terminal's stdin unlike aws_
  aws --profile "$PROFILE" --region "$REGION" login
  aws_ configure set region "$REGION" # `aws login` does not store a region in the profile
  cmd_status
}

cmd_status() {
  local account
  if account="$(aws_ sts get-caller-identity --query '[Account, Arn]' --output text 2>/dev/null)"; then
    info "Logged in: $account"
  else
    fail "Not logged in to profile '$PROFILE'. Run: $0 login"
    return 1
  fi
  printf '%s\n' "${DIM}Bucket: s3://$BUCKET/$PREFIX   Local docs: $DOCS_DIR${RESET}"
}

# Warns when a file name does not follow country_city.md, which the worker turns into metadata
check_name() {
  local name
  name="$(basename "$1")"
  [[ "$name" == *.md ]] || { fail "$name is not a .md file, skipped"; return 1; }
  [[ "$name" == *_*.md ]] || warn "$name does not match country_city.md; country/city metadata will be wrong"
}

upload_file() {
  local file="$1"
  [ -f "$file" ] || { fail "File not found: $file"; return 1; }
  check_name "$file" || return 1
  aws_ s3 cp "$file" "s3://$BUCKET/$PREFIX$(basename "$file")" --only-show-errors &&
    info "Uploaded $(basename "$file") → s3://$BUCKET/$PREFIX$(basename "$file")"
}

cmd_upload() {
  require_login
  if [ "$#" -gt 0 ]; then
    local f
    for f in "$@"; do upload_file "$f" || true; done
    return 0
  fi
  local picked
  picked="$(find "$DOCS_DIR" -maxdepth 1 -name '*.md' -exec basename {} \; | sort | choose "Upload" 1)" ||
    { warn "Nothing selected"; return 0; }
  while IFS= read -r name; do upload_file "$DOCS_DIR/$name" || true; done <<<"$picked"
  printf '%s\n' "${DIM}The worker ingests these within a few seconds if it is running (npm run worker).${RESET}"
}

cmd_sync() {
  require_login
  # S3 event filters and the image refs are case-sensitive: IMG_1.JPG would never be ingested
  local upper
  upper="$(find "$DOCS_DIR" -type f \( -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.png' -o -iname '*.webp' \) \
    ! \( -name '*.jpg' -o -name '*.jpeg' -o -name '*.png' -o -name '*.webp' \))"
  if [ -n "$upper" ]; then
    fail "Rename these to a lowercase extension first:"
    printf '%s\n' "$upper" | sed 's/^/  /' >&2
    return 1
  fi
  # Only changed files are uploaded; unchanged ones would be skipped by the worker anyway.
  # Images first, so a guide's images are already there when its .md is ingested
  aws_ s3 sync "$DOCS_DIR" "s3://$BUCKET/$PREFIX" --exclude '*' \
    --include '*.jpg' --include '*.jpeg' --include '*.png' --include '*.webp'
  aws_ s3 sync "$DOCS_DIR" "s3://$BUCKET/$PREFIX" --exclude '*' --include '*.md'
  info "Sync finished"
}

remote_keys() {
  aws_ s3api list-objects-v2 --bucket "$BUCKET" --prefix "$PREFIX" \
    --query 'Contents[].Key' --output text | tr '\t' '\n' | grep -v '^None$' || true
}

cmd_list() {
  require_login
  aws_ s3 ls "s3://$BUCKET/$PREFIX" --human-readable
}

cmd_delete() {
  require_login
  local keys
  if [ "$#" -gt 0 ]; then
    keys="$(printf '%s\n' "$@")"
  else
    keys="$(remote_keys | choose "Delete" 1)" || { warn "Nothing selected"; return 0; }
  fi
  printf '%s\n' "${BOLD}Will delete (and remove from the vector store):${RESET}" "$keys"
  confirm "Continue?" || { warn "Cancelled"; return 0; }
  while IFS= read -r key; do
    aws_ s3 rm "s3://$BUCKET/$key" --only-show-errors && info "Deleted $key"
  done <<<"$keys"
}

menu() {
  local action
  while true; do
    printf '\n%s\n' "${BOLD}Travel docs · profile $PROFILE · s3://$BUCKET/$PREFIX${RESET}"
    action="$(printf '%s\n' \
      'Status' 'Login' 'Upload files' 'Sync all local docs' 'List bucket' 'Delete files' 'Quit' |
      choose "Action")" || return 0
    case "$action" in
      'Status') cmd_status || true ;;
      'Login') cmd_login || true ;;
      'Upload files') cmd_upload || true ;;
      'Sync all local docs') cmd_sync || true ;;
      'List bucket') cmd_list || true ;;
      'Delete files') cmd_delete || true ;;
      'Quit') return 0 ;;
    esac
  done
}

command -v aws >/dev/null 2>&1 || { fail "AWS CLI not found. Install it: brew install awscli"; exit 1; }

case "${1:-}" in
  '') menu ;;
  login) cmd_login ;;
  status) cmd_status ;;
  upload) shift; cmd_upload "$@" ;;
  sync) cmd_sync ;;
  list) cmd_list ;;
  delete) shift; cmd_delete "$@" ;;
  -h | --help) sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//' ;;
  *) fail "Unknown command: $1"; sed -n '5,9p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
