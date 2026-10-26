#!/usr/bin/env bash
# Build web/ and publish it to the TravelWeb bucket behind CloudFront.
# Run by `scripts/infra.sh web` after it deploys the stack, and by CI on every push to main that
# touches web/. Expects AWS credentials (a profile or the CI role) and AWS_REGION in the env.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WEB_STACK=TravelWeb
: "${AWS_REGION:?AWS_REGION must be set (the TravelWeb stack region)}"

output_of() {
  aws cloudformation describe-stacks --stack-name "$WEB_STACK" --region "$AWS_REGION" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" --output text
}

bucket="$(output_of WebBucket)"
distribution="$(output_of DistributionId)"
[ -n "$bucket" ] && [ "$bucket" != None ] || { echo "No WebBucket output on $WEB_STACK" >&2; exit 1; }
[ -n "$distribution" ] && [ "$distribution" != None ] ||
  { echo "No DistributionId output on $WEB_STACK" >&2; exit 1; }

echo "▸ Building web/"
npm --prefix "$ROOT/web" run build

echo "▸ Publishing web/dist to s3://$bucket"
dist="$ROOT/web/dist"
# Hashed names: a file's content never changes, so browsers keep it for a year. Uploaded first
# so a new index.html never points at files that are not there yet. Old ones are kept for pages
# still open on the previous version.
aws s3 sync "$dist/assets" "s3://$bucket/assets" --region "$AWS_REGION" \
  --cache-control 'public, max-age=31536000, immutable'
# index.html and the favicon: revalidated on every load, so a deploy shows up at once
aws s3 sync "$dist" "s3://$bucket" --region "$AWS_REGION" --exclude 'assets/*' --delete \
  --cache-control 'no-cache'
aws cloudfront create-invalidation --distribution-id "$distribution" --paths '/index.html' >/dev/null
echo "✔ Published: $(output_of WebUrl)"
