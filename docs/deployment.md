# Deploy to AWS

The CDK app in `infra/` has three stacks, all in `eu-north-1`:

- **`TravelAuth`** (never destroy it): a Cognito user pool (Lite plan, Google as the only identity provider), its hosted sign-in domain and a public app client (authorization code + PKCE). Users' `sub` belongs to this pool, and threads and memory are keyed by it, so recreating the pool would orphan everyone's data; it is retained even if the stack is deleted.
- **`TravelApi`**: the API image on Lambda (ARM64, 1 GB, 120 s) with a streaming function URL. The [Lambda Web Adapter](https://github.com/awslabs/aws-lambda-web-adapter) in the image forwards invocations to the unchanged Fastify server.
- **`TravelWeb`**: a private S3 bucket with the built `web/`, behind CloudFront. A CloudFront Function sends app routes to `index.html`; `/api/*` goes uncached to the function URL with the secret header; `/media/*` serves answer images from a second private bucket, cached for a year. Security headers and a CSP are set at CloudFront. It also holds the GitHub OIDC provider and the role CI publishes the site with (see [Web app publishing](#web-app-publishing)).

Outside AWS: Neon (PostgreSQL + pgvector), Langfuse Cloud, Grafana Cloud, and Namecheap for DNS.

![AWS architecture: browser, CloudFront, Lambda, Neon and the services they use](architecture/aws-architecture.drawio.png)

What each command changes, and what is set up once by hand:

![Deploy and ingest: what infra:deploy, ingest:prod and web:deploy change, and the one-time setup](architecture/aws-architecture-deploy.drawio.png)

Both pictures are pages of [`aws-architecture.drawio`](architecture/aws-architecture.drawio). The flows, services and design decisions are in [docs/architecture/aws-architecture.md](architecture/aws-architecture.md).

## A chat request, end to end

![Chat request sequence: browser, CloudFront, Lambda function URL, API, PostgreSQL on Neon, Voyage, Anthropic, Open-Meteo](architecture/web-request.svg)

What happens to one question on `POST /api/chat/stream`: the check of CloudFront's secret header, the rate limit and the Cognito token check, the daily quota, the LangGraph search-and-grade loop, the streamed answer (with weather tools when needed) and the memories saved afterwards. The interactive version, with links from each participant to its source lines, is [`web-request.html`](architecture/web-request.html) (open it locally); its source is [`web-request.archify.json`](architecture/web-request.archify.json), rendered with [Archify](https://github.com/tt-a1i/archify).

## First deployment

1. `aws login --profile travel-dev`, then `export AWS_PROFILE=travel-dev AWS_REGION=eu-north-1` in the terminal used for all the steps below, and `(cd infra && npx cdk bootstrap -c noDomain=true)`. Until step 8 sets the certificate, every `cdk` command needs `-c noDomain=true`.
2. In Google Cloud (Google Auth Platform), create a **Web application** OAuth client with redirect URI `https://travel-assistant-bachphung.auth.eu-north-1.amazoncognito.com/oauth2/idpresponse`, scopes `openid` and `email`.
3. Create the Secrets Manager secret `travel/app` with `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, then deploy sign-in: `(cd infra && npx cdk deploy TravelAuth -c noDomain=true)`.
4. Request the site's certificate in `us-east-1` (`aws acm request-certificate --domain-name bachphung.dev --validation-method DNS --region us-east-1`) and add its validation CNAME at Namecheap. Keep that record: renewal needs it.
5. Enter the API's secrets in SSM Parameter Store as `SecureString`: `DATABASE_URL`, `ANTHROPIC_API_KEY`, `VOYAGE_API_KEY`, `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `OTEL_COLLECTOR_URL` and `OTEL_EXPORTER_OTLP_HEADERS` under `/travel/api/`. `DATABASE_URL` is Neon's direct address with `sslmode=verify-full`. This keeps a value out of the shell history (zsh):

   ```bash
   read -rs "V?Value: "; aws ssm put-parameter --name /travel/api/DATABASE_URL --type SecureString --value "$V"; unset V
   ```

6. Create the secret CloudFront and the API share, as a plain `String`: `aws ssm put-parameter --name /travel/origin-secret --type String --value "$(openssl rand -hex 32)"`.
7. Deploy without the domain, then load the guides and the site:

   ```bash
   npm run infra:deploy -- -c noDomain=true
   npm run ingest:prod
   npm run web:deploy
   ```

8. Once the certificate is issued, put its ARN in `infra/cdk.json` as the context value `siteCertificateArn`, run `npm run infra:deploy`, and add an ALIAS record for `@` at Namecheap pointing at the `DistributionDomain` output.
9. Let CI publish: set the repo variable to the role's ARN.

   ```bash
   gh variable set AWS_WEB_PUBLISHER_ROLE --body "$(aws cloudformation describe-stacks \
     --stack-name TravelWeb --region eu-north-1 --profile travel-dev \
     --query "Stacks[0].Outputs[?OutputKey=='PublisherRoleArn'].OutputValue | [0]" --output text)"
   ```

## Checks on every pull request

The **CI** workflow (`.github/workflows/ci.yml`) runs on pull requests against `main` and on pushes to `main`. It deploys nothing.

- **check:** typecheck, lint and the API tests, then the typecheck and tests of the CDK app.
- **db-tests:** `npm run test:db` against a Postgres started for the run.
- **eval:** ingests `data/docs` into a fresh database and runs the retrieval evaluation, which fails below 95% hit@5. It needs the repository secret `VOYAGE_API_KEY`.

## Web app publishing

The **Web** workflow (`.github/workflows/web.yml`) runs only when something under `web/` changes:

- **Pull request:** lint and build `web/`.
- **Push to `main`:** lint and build, then `scripts/publish-web.sh` uploads `web/dist` (hashed assets cached for a year, `index.html` revalidated on every load) and invalidates `index.html` on CloudFront. The site is updated about a minute after the push.

CI signs in to AWS through GitHub OIDC, so no AWS keys are stored in GitHub. The `TravelWeb` publisher role only trusts runs on `main` of this repository, and can only write to the site bucket, invalidate its distribution and read the `TravelWeb` outputs. The repo uses GitHub's immutable OIDC subject (`repo:BachPhung@86548241/travel-assistant@1406782164:…`), so the role matches on owner and repo ids rather than names; if that setting changes, update `GITHUB_SUB_PREFIX` in `infra/lib/web-stack.ts`.

CI publishes files only. Changes to the `TravelWeb` stack itself (CSP, cache behaviours, the role) still go out with `npm run infra:deploy`.

## Operating it

- **Ship a change:** `npm run infra:deploy`. Migrations run before the new code goes out, so they must also work with the old code.
- **Switch the API off** (the pages stay up): `aws lambda put-function-concurrency --function-name <TravelApi.FunctionName> --reserved-concurrent-executions 0`.
- **Rotate the CloudFront secret:** put a new version of `/travel/origin-secret`, change the version number in `infra/lib/domain.ts`, deploy. `/api` answers 403 between the two stack updates.
- **If the media bucket is lost:** `TRUNCATE guide_images, images, ingest_log`, then `npm run ingest:prod`. The database otherwise believes the images are still there.
