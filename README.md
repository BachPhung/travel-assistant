# Travel Assistant

A retrieval-augmented (RAG) travel assistant. Ask about a city ("What's special about saunas in Tampere?") and it answers from a curated set of travel guides, in your language, with sources — and remembers the conversation and facts about you across chats.

- **Agent:** a LangGraph state machine that rewrites the question, searches pgvector, grades the results and retries with broader terms before it answers. The answer can include photos from the guides and live weather.
- **Web app:** a React chat client in `web/`, in English or Vietnamese, that streams the answer as it is written.
- **Ingest:** one command brings the database in line with the markdown guides in `data/docs`, skipping unchanged ones by content hash.
- **Observability:** every answer is a Langfuse trace; latency, tokens and feedback are OpenTelemetry metrics in Prometheus / Grafana.
- **Sign-in and limits:** Google sign-in through Amazon Cognito; every route except `/health` needs a Cognito access token, and each user gets a daily question quota.
- **Production:** the API in a container on AWS Lambda, the web app on S3 + CloudFront at https://bachphung.dev, PostgreSQL on Neon. Nothing is billed by the hour: about $0.50 a month plus model usage.

## Architecture

```
Browser (web/) ──► Fastify API ──► LangGraph agent ───────────────► Anthropic (Haiku 5.5)
                     │  /api/chat          rewrite_query → retrieve → grade ─┐   Voyage (embeddings)
                     │  /api/chat/stream        ▲                            │   Open-Meteo (weather)
                     │  /api/feedback           └── nothing relevant, retry ─┘
                     │  /api/threads       generate → remember
                     ▼                              │
              Langfuse traces                PostgreSQL + pgvector
              OTel metrics ──► Collector ──► Prometheus ──► Grafana
                                                    ▲
data/docs/*.md ──► scripts/ingest.ts ───────────────┘  split, embed, upsert; resize the photos
```

This is the local setup. In production the same server runs on AWS Lambda behind CloudFront: see [Deploy to AWS](#deploy-to-aws).

| Piece | What it does | Code |
|---|---|---|
| Agent | 5 nodes: `rewrite_query` (Haiku) → `retrieve` (pgvector top 6, ≥ 0.6 similarity) → `grade` (Haiku) → `generate` (Haiku) → `remember` (Haiku). Loops back to `rewrite_query` once when grading leaves nothing | `src/graph.ts` |
| Memory | Checkpointer = full conversation per `thread_id`; store = long-term facts per `user_id` (e.g. diet), shared across threads | `src/graph.ts` |
| Web app | React 19 + Vite. Signs in with Cognito (authorization code + PKCE), reads the answer stream, keeps the list of conversations, and words progress and errors in English or Vietnamese | `web/src/` |
| API | Zod-validated routes under `/api`, an SSE answer stream with named events, a trace id for feedback | `src/chat-routes.ts`, `src/server.ts` |
| Weather | The answer model may call Open-Meteo for a forecast or the usual climate, at most 3 rounds of calls per answer | `src/answer-with-tools.ts`, `src/tools/weather.ts` |
| Photos | Ingest resizes the guides' photos to WebP; an answer may place up to 2 photos from the passages it read | `src/images.ts`, `src/media.ts`, `src/answer-images.ts` |
| Auth | Verifies Cognito access tokens (issuer, RS256, `token_use`, `client_id`); `userId` is the token's `sub`, and threads are keyed per user | `src/auth.ts` |
| Limits | Daily question quota per user and in total (`usage_daily`, checked and counted in one statement); per-IP rate limit before auth | `src/quota.ts`, `src/rate-limits.ts` |
| Resilience | Timeouts on every model, embedding and DB call plus a whole-request bound; Haiku 4.5 fallback for every model step; answers "search unavailable" instead of failing when retrieval errors; one shared DB pool per process | `src/llm.ts`, `src/db.ts`, `src/graph.ts` |
| Shutdown | On SIGTERM/SIGINT: stop taking requests, finish in-flight ones, close pools, flush telemetry, exit (25s deadline). On Lambda, traces and metrics are sent before each response ends instead | `src/shutdown.ts`, `src/server.ts`, `src/telemetry.ts` |
| Ingest | SHA-256 dedup in `ingest_log`, one run per guide at a time, guides no longer in the folder removed | `scripts/ingest.ts`, `src/ingest.ts` |
| Lambda | Loads the secrets from SSM Parameter Store, then starts the same server; requests that did not come through CloudFront get 403 | `src/lambda.ts`, `src/lambda-boot.ts`, `src/origin-guard.ts` |
| Migrations | db-migrate SQL migrations, applied at startup locally and by `infra:deploy` in production, behind a Postgres advisory lock | `src/migrate.ts`, `migrations/` |
| Telemetry | Langfuse span processor + OTLP metrics; per-request helper shared by both chat routes | `src/telemetry.ts`, `src/chat-trace.ts` |
| Restaurant catalog | Tables and an import for restaurants per city. Not used by the app yet | `src/restaurants/`, `specs/concepts/restaurant.md` |
| Infra | CDK stacks (`TravelAuth`, `TravelApi`, `TravelWeb`) and the deploy script | `infra/`, `scripts/infra.sh` |

## Run locally

Requirements: Node 22, Docker, an Anthropic API key, a Voyage AI API key, and the deployed `TravelAuth` stack (the API verifies Cognito tokens even locally). Langfuse is optional.

```bash
cp .env.example .env            # then fill in the values (see Environment variables)
docker compose up -d            # Postgres+pgvector, OTel Collector, Prometheus, Grafana
npm install
npm run migrate:up              # creates ingest_log (the app also migrates on startup)
npx tsx scripts/ingest.ts       # loads data/docs into pgvector and the photos into data/media
npm run dev                     # API on http://localhost:3000
(cd web && npm install && npm run dev)   # in a second terminal: web app on http://localhost:5173
```

Open http://localhost:5173 and sign in with Google. The web app's dev server sends `/api` to the API on port 3000 and serves the locally ingested photos under `/media`. Its port is fixed: Cognito only accepts `http://localhost:5173/` as the local address to return to.

To call the API without the web app, use the access token of a signed-in browser tab (valid for 1 hour). In the tab's developer tools, open the session storage of `http://localhost:5173`, find the entry whose key starts with `oidc.user:` and copy its `access_token`:

```bash
ACCESS='<paste>'

curl -s -X POST localhost:3000/api/chat -H "Authorization: Bearer $ACCESS" \
  -H 'Content-Type: application/json' \
  -d '{"threadId":"t1","message":"What is special about saunas in Tampere?"}'

curl -N -X POST localhost:3000/api/chat/stream -H "Authorization: Bearer $ACCESS" \
  -H 'Content-Type: application/json' -d '{"threadId":"t1","message":"Plan 2 days there"}'
```

Use the access token, not the ID token: the API rejects ID tokens.

| Local service | URL |
|---|---|
| Web app | http://localhost:5173 |
| API | http://localhost:3000 |
| Grafana (admin / admin, Prometheus data source provisioned) | http://localhost:3002 (override with `GRAFANA_PORT`) |
| Prometheus | http://localhost:9090 |
| Postgres | localhost:5430 (`postgres` / `postgres`, database `travel`) |

## API

Every route except `/health` is under `/api` and needs `Authorization: Bearer <Cognito access token>`; the user is the token's `sub`, so the body has no user id. Errors: `401` (missing or invalid token), `400` (validation), `403` (in production, a request that did not come through CloudFront), `429` (rate limit, or the daily quota with `Retry-After` until 00:00 UTC and `error: "user_limit"` or `"global_limit"`).

| Method | Route | Body / params | Returns |
|---|---|---|---|
| `GET` | `/health` | — | `{"status":"ok"}` after `SELECT 1` |
| `POST` | `/api/chat` | `{ threadId, message }` (message ≤ 2000 chars); counts one question | `{ answer, sources, traceId }`; `504` with `error: "timeout"` over the time limit |
| `POST` | `/api/chat/stream` | same as `/api/chat` | An SSE stream: see the events below |
| `POST` | `/api/feedback` | `{ traceId, value: 0 \| 1, comment? }` | `204`; scores the Langfuse trace |
| `GET` | `/api/threads` | — | `[{ threadId, title, updatedAt }]`: the caller's 50 most recent conversations |
| `GET` | `/api/threads/:threadId` | — | `[{ role, text }]`, with `images` on an answer: the history of the caller's own thread |

Events of `/api/chat/stream`, each sent as `event: <name>` with JSON in `data:`:

| Event | Data | Meaning |
|---|---|---|
| `status` | `{ code, label }` | What the API is doing, e.g. `searching_guides`. A client words `code` in its own language; `label` is the English text |
| `images` | `{ images }` | The photos the answer may place; it uses at most 2 of them |
| `token` | `{ text }` | The next piece of the answer |
| `reset` | `{}` | Drop the text received so far: the model went on to look something up, and the answer starts after it |
| `done` | `{ sources, traceId }` | The answer is complete |
| `error` | `{ code, message }` | `timeout` or `failed`; the stream ends |

A comment line (`: ping`) is sent every 15 seconds to keep the connection open.

## Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | Postgres URL. For Neon use the direct address (no `-pooler`) with `sslmode=verify-full`: migrations and ingest hold session locks, which the pooler breaks |
| `ANTHROPIC_API_KEY` | yes | Claude |
| `VOYAGE_API_KEY` | yes | Embeddings (`voyage-3.5`) |
| `AUTH_ISSUER` | yes | Cognito user pool issuer, the `TravelAuth.Issuer` output |
| `AUTH_CLIENT_ID` | yes | Cognito app client id, the `TravelAuth.ClientId` output |
| `DAILY_QUESTIONS_PER_USER` | no | Questions per user per UTC day, default `20` |
| `DAILY_QUESTIONS_TOTAL` | no | Questions across all users per UTC day, default `100` |
| `ANTHROPIC_MODEL` | no | Model for the answer (`generate`), default `claude-haiku-5-5`. If it fails after a retry, Haiku 4.5 answers instead. Must support adaptive thinking |
| `ANTHROPIC_FAST_MODEL` | no | Model for the internal steps (rewrite, grade, remember), default `claude-haiku-5-5`. Same backup. Must be a model that can turn thinking off |
| `CHAT_TIMEOUT_MS` | no | Upper bound for one chat request (the whole graph), default `90000`. Over it: `504` on `/chat`, `event: error` on `/chat/stream` |
| `PG_POOL_MAX` | no | Connections in the shared Postgres pool per process, default `8` (the LangGraph store adds 2) |
| `PORT` | no | API port, default `3000` |
| `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_BASE_URL` | for tracing | Langfuse Cloud project. No quotes around values: `docker --env-file` keeps them literally |
| `OTEL_COLLECTOR_URL` | no | OTLP endpoint, default `http://localhost:4318` |
| `SERVICE_NAME` | no | `service.name` resource attribute |
| `MEDIA_BUCKET` | production ingest | Bucket for resized answer images, set by `npm run ingest:prod`. Unset: `data/media` |
| `ORIGIN_SECRET` | on Lambda | Requests without it in `x-origin-secret` get 403. Unset: no check |
| `TRUSTED_PROXY_HOPS` | no | Proxies in front of the API, to find the client's IP, default `2`; `0` on Lambda, where CloudFront sends it in `x-viewer-ip` |
| `RUN_MIGRATIONS_ON_START` | no | Default `true`; `false` on Lambda |
| `PG_POOL_MAX_USES` | no | Queries before a pooled connection is replaced. Unset: no limit |

## Adding travel guides

Guides live in `data/docs/` as `country_city.md` (e.g. `finland_tampere.md`). The file name sets the `country` and `city` metadata and the first `# ` heading is prefixed to every chunk, so a chunk keeps its city when it is retrieved on its own. Write each `##` section so it stands alone (mention the city, no "see above"); chunks are ~800 characters.

Photos go in `data/docs/images/<city>/` (lowercase `.jpg`/`.png`/`.webp`, metadata stripped) and are referenced from the guide as `![alt](images/<city>/<file>.jpg)` on their own line, at most 30 per guide. Credits and licenses are in `data/sources/image-credits.md`; research notes for a guide (e.g. `data/sources/vietnam_long-xuyen.md`) also live in `data/sources/`, which is never ingested.

- Local: `npx tsx scripts/ingest.ts`
- Production: `npm run ingest:prod`

Both skip unchanged guides and remove the ones no longer in the folder.

## Deploy to AWS

The CDK app in `infra/` has three stacks, all in `eu-north-1`:

- **`TravelAuth`** (never destroy it): a Cognito user pool (Lite plan, Google as the only identity provider), its hosted sign-in domain and a public app client (authorization code + PKCE). Users' `sub` belongs to this pool, and threads and memory are keyed by it, so recreating the pool would orphan everyone's data; it is retained even if the stack is deleted.
- **`TravelApi`**: the API image on Lambda (ARM64, 1 GB, 120 s) with a streaming function URL. The [Lambda Web Adapter](https://github.com/awslabs/aws-lambda-web-adapter) in the image forwards invocations to the unchanged Fastify server.
- **`TravelWeb`**: a private S3 bucket with the built `web/`, behind CloudFront. A CloudFront Function sends app routes to `index.html`; `/api/*` goes uncached to the function URL with the secret header; `/media/*` serves answer images from a second private bucket, cached for a year. Security headers and a CSP are set at CloudFront. It also holds the GitHub OIDC provider and the role CI publishes the site with (see [Web app publishing](#web-app-publishing)).

Outside AWS: Neon (PostgreSQL + pgvector), Langfuse Cloud, Grafana Cloud, and Namecheap for DNS.

![AWS architecture: browser, CloudFront, Lambda, Neon and the services they use](docs/architecture/aws-architecture.drawio.png)

What each command changes, and what is set up once by hand:

![Deploy and ingest: what infra:deploy, ingest:prod and web:deploy change, and the one-time setup](docs/architecture/aws-architecture-deploy.drawio.png)

Both pictures are pages of [`aws-architecture.drawio`](docs/architecture/aws-architecture.drawio). The flows, services and design decisions are in [docs/architecture/aws-architecture.md](docs/architecture/aws-architecture.md).

### A chat request, end to end

![Chat request sequence: browser, CloudFront, Lambda function URL, API, PostgreSQL on Neon, Voyage, Anthropic, Open-Meteo](docs/architecture/web-request.svg)

What happens to one question on `POST /api/chat/stream`: the check of CloudFront's secret header, the rate limit and the Cognito token check, the daily quota, the LangGraph search-and-grade loop, the streamed answer (with weather tools when needed) and the memories saved afterwards. The interactive version, with links from each participant to its source lines, is [`web-request.html`](docs/architecture/web-request.html) (open it locally); its source is [`web-request.archify.json`](docs/architecture/web-request.archify.json), rendered with [Archify](https://github.com/tt-a1i/archify).

### First deployment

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

### Checks on every pull request

The **CI** workflow (`.github/workflows/ci.yml`) runs on pull requests against `main` and on pushes to `main`. It deploys nothing.

- **check:** typecheck, lint and the API tests, then the typecheck and tests of the CDK app.
- **db-tests:** `npm run test:db` against a Postgres started for the run.
- **eval:** ingests `data/docs` into a fresh database and runs the retrieval evaluation, which fails below 95% hit@5. It needs the repository secret `VOYAGE_API_KEY`.

### Web app publishing

The **Web** workflow (`.github/workflows/web.yml`) runs only when something under `web/` changes:

- **Pull request:** lint and build `web/`.
- **Push to `main`:** lint and build, then `scripts/publish-web.sh` uploads `web/dist` (hashed assets cached for a year, `index.html` revalidated on every load) and invalidates `index.html` on CloudFront. The site is updated about a minute after the push.

CI signs in to AWS through GitHub OIDC, so no AWS keys are stored in GitHub. The `TravelWeb` publisher role only trusts runs on `main` of this repository, and can only write to the site bucket, invalidate its distribution and read the `TravelWeb` outputs. The repo uses GitHub's immutable OIDC subject (`repo:BachPhung@86548241/travel-assistant@1406782164:…`), so the role matches on owner and repo ids rather than names; if that setting changes, update `GITHUB_SUB_PREFIX` in `infra/lib/web-stack.ts`.

CI publishes files only. Changes to the `TravelWeb` stack itself (CSP, cache behaviours, the role) still go out with `npm run infra:deploy`.

### Operating it

- **Ship a change:** `npm run infra:deploy`. Migrations run before the new code goes out, so they must also work with the old code.
- **Switch the API off** (the pages stay up): `aws lambda put-function-concurrency --function-name <TravelApi.FunctionName> --reserved-concurrent-executions 0`.
- **Rotate the CloudFront secret:** put a new version of `/travel/origin-secret`, change the version number in `infra/lib/domain.ts`, deploy. `/api` answers 403 between the two stack updates.
- **If the media bucket is lost:** `TRUNCATE guide_images, images, ingest_log`, then `npm run ingest:prod`. The database otherwise believes the images are still there.

## Project layout

```
src/            API, agent, ingest, telemetry; tests in src/tests/
web/            the React web app, with its own package.json
migrations/     db-migrate SQL migrations
data/docs/      travel guides (the knowledge base) and their photos
data/eval/      questions for the retrieval evaluation
infra/          CDK app (lib/stacks.ts wires the stacks) and its tests
scripts/        infra.sh (deploy, production ingest), publish-web.sh (web upload), ingest.ts, migrate.ts, eval-retrieval.ts
observability/  OTel Collector, Prometheus and Grafana provisioning for local runs
docs/           architecture diagrams (draw.io + PNG, request sequence) and their guide
specs/          behavior specs: what the app must do (start at specs/index.md)
Dockerfile      multi-stage production image for Lambda
```

## Scripts

| Script | Purpose |
|---|---|
| `npm run dev` / `npm start` | API with / without watch |
| `npm run build` | Compile to `dist/` for the production image |
| `npm run typecheck` / `lint` / `format` | Quality checks |
| `npm test` | `test:api` (the API's tests, no database needed) and `test:web` (the web app's) |
| `npm run eval` | Retrieval evaluation on `data/eval/retrieval.jsonl`: fails below 95% hit@5. Needs an ingested database and `VOYAGE_API_KEY` |
| `npm run test:db` | Tests against a real database. Needs the docker compose Postgres; creates `travel_test` itself |
| `scripts/test-resilience.sh` | Starts throwaway servers to check timeout (504), model fallback, search outage, DB connections per process and graceful shutdown. Needs local Postgres and an access token (`ACCESS=…`); asks ~5 real questions |
| `npm run migrate:create -- <name>` / `migrate:up` / `migrate:down` | Database migrations |
| `npm run infra:deploy` | Migrates the production database, deploys `TravelApi` and `TravelWeb`, removes unused images |
| `npm run ingest:prod` | Brings the production database in line with `data/docs` |
| `npm run web:deploy` | Builds and publishes the web app (CI does it on its own after a `web/` change) |

## Known limitations

- Sign-in is Google only.
- Anyone can connect to the Lambda function URL; without CloudFront's secret header they get 403. Stopping an answer does not stop its model calls on Lambda. More in [implementation gaps](specs/implementation-gaps.md).
- No tool yet to export or delete one user's data (threads, memory, Langfuse traces); requests are handled by hand.
- An upstream Voyage 429 makes retrieval fail, so the answer says search is unavailable; a 429 from both Claude models surfaces as a 500.
- If the answer model fails mid-stream, the fallback's answer follows the partial one on `/chat/stream`.
- No end-to-end test drives the web app in a browser, and `scripts/test-resilience.sh` is run by hand, not in CI.
- `MIN_SCORE = 0.6` and `k = 6` are untuned defaults.
- The guides in `data/docs` are mock content for development; prices and schedules are illustrative.
