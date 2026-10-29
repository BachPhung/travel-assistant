# Travel Assistant

A retrieval-augmented (RAG) travel assistant. Ask about a city ("What's special about saunas in Tampere?") and it answers from a curated set of travel guides, in your language, with sources — and remembers the conversation and facts about you across chats.

- **Agent:** a LangGraph state machine that rewrites the question, searches pgvector, grades the results and retries with broader terms before it answers.
- **Ingest pipeline:** drop a markdown guide in S3 and it is searchable seconds later (S3 → SQS → worker), idempotent by content hash.
- **Observability:** every answer is a Langfuse trace; latency, tokens and feedback are OpenTelemetry metrics in Prometheus / Grafana.
- **Sign-in and limits:** Google sign-in through Amazon Cognito; every route except `/health` needs a Cognito access token, and each user gets a daily question quota.
- **AWS:** a CDK stack (VPC, RDS PostgreSQL, ECS Fargate, ALB) that is destroyed between sessions and restored — data included — from an RDS snapshot, plus long-lived stacks for sign-in, DNS and the web app on S3 + CloudFront at https://bachphung.dev.

## Architecture

```
Client ──► Fastify API ──► LangGraph agent ─────────────► Anthropic (Sonnet, Haiku)
             │  /chat         rewrite_query → retrieve → grade ─┐   Voyage (embeddings)
             │  /chat/stream       ▲                            │
             │  /feedback          └── nothing relevant, retry ─┘
             │  /thread/:id   generate → remember
             ▼                        │
      Langfuse traces          PostgreSQL + pgvector
      OTel metrics ──► Collector ──► Prometheus ──► Grafana
                                      ▲
Editor ──► S3 (.md) ──► SQS (+DLQ) ──► worker ──► split, embed, upsert
```

| Piece | What it does | Code |
|---|---|---|
| Agent | 5 nodes: `rewrite_query` (Haiku) → `retrieve` (pgvector top 6, ≥ 0.6 similarity) → `grade` (Haiku) → `generate` (Sonnet) → `remember` (Haiku). Loops back to `rewrite_query` once when grading leaves nothing | `src/graph.ts` |
| Memory | Checkpointer = full conversation per `thread_id`; store = long-term facts per `user_id` (e.g. diet), shared across threads | `src/graph.ts` |
| API | Zod-validated routes, SSE streaming with sentence buffering, cancellation on disconnect, trace id for feedback | `src/chat-routes.ts`, `src/server.ts` |
| Auth | Verifies Cognito access tokens (issuer, RS256, `token_use`, `client_id`); `userId` is the token's `sub`, and threads are keyed per user | `src/auth.ts` |
| Limits | Daily question quota per user and in total (`usage_daily`, checked and counted in one statement); per-IP rate limit before auth | `src/quota.ts`, `src/rate-limits.ts` |
| Resilience | Timeouts on every model, embedding and DB call plus a whole-request bound; Haiku fallback for the answer; answers "search unavailable" instead of failing when retrieval errors; one shared DB pool per process | `src/llm.ts`, `src/db.ts`, `src/graph.ts` |
| Shutdown | On SIGTERM/SIGINT: stop taking requests, finish in-flight ones, close pools, flush telemetry, exit (25s deadline, ECS kills at 30s). The worker cancels its long poll and finishes the batch | `src/shutdown.ts`, `src/server.ts`, `src/worker.ts` |
| Ingest | SQS long polling, S3 event parsing, SHA-256 dedup in `ingest_log`, delete-after-success, DLQ after 3 failures | `src/worker.ts`, `src/ingest.ts` |
| Migrations | db-migrate SQL migrations, applied on API/worker startup behind a Postgres advisory lock | `src/migrate.ts`, `migrations/` |
| Telemetry | Langfuse span processor + OTLP metrics; per-request helper shared by both chat routes | `src/telemetry.ts`, `src/chat-trace.ts` |
| Infra | CDK stacks (`TravelAuth`, `TravelRagDev`) and the daily up/down script | `infra/`, `scripts/infra.sh` |

## Run locally

Requirements: Node 22, Docker, an Anthropic API key, a Voyage AI API key, and the deployed `TravelAuth` stack (the API verifies Cognito tokens even locally). Langfuse is optional.

```bash
cp .env.example .env            # then fill in the values (see Environment variables)
docker compose up -d            # Postgres+pgvector, OTel Collector, Prometheus, Grafana
npm install
npm run migrate:up              # creates ingest_log (the app also migrates on startup)
npx tsx scripts/ingest.ts       # loads data/docs into pgvector (local shortcut, no S3 needed)
npm run dev                     # API on http://localhost:3000
```

Try it. Until there is a frontend, get an access token by hand (it is valid for 1 hour):

1. Open the sign-in URL and sign in with Google. The browser then lands on `http://localhost:8765/callback?code=…`, which fails to load; that is expected. Copy the `code` value (valid for 5 minutes, single use).

   ```
   https://travel-assistant-bach.auth.eu-north-1.amazoncognito.com/oauth2/authorize?response_type=code&client_id=3ln2vmk2pehnuo8459r6phpq81&redirect_uri=http://localhost:8765/callback&scope=openid+email&identity_provider=Google
   ```

2. Exchange it for tokens and call the API:

   ```bash
   CODE='<paste>'
   ACCESS=$(curl -s -X POST https://travel-assistant-bach.auth.eu-north-1.amazoncognito.com/oauth2/token \
     -H 'Content-Type: application/x-www-form-urlencoded' \
     -d grant_type=authorization_code -d client_id=3ln2vmk2pehnuo8459r6phpq81 \
     -d "code=$CODE" -d redirect_uri=http://localhost:8765/callback \
     | python3 -c 'import json,sys; print(json.load(sys.stdin)["access_token"])')

   curl -s -X POST localhost:3000/chat -H "Authorization: Bearer $ACCESS" \
     -H 'Content-Type: application/json' \
     -d '{"threadId":"t1","message":"What is special about saunas in Tampere?"}'

   curl -N -X POST localhost:3000/chat/stream -H "Authorization: Bearer $ACCESS" \
     -H 'Content-Type: application/json' -d '{"threadId":"t1","message":"Plan 2 days there"}'
   ```

Use the access token, not the ID token: the API rejects ID tokens.

| Local service | URL |
|---|---|
| API | http://localhost:3000 |
| Grafana (admin / admin, Prometheus data source provisioned) | http://localhost:3002 (override with `GRAFANA_PORT`) |
| Prometheus | http://localhost:9090 |
| Postgres | localhost:5430 (`postgres` / `postgres`, database `travel`) |

To test the S3 → SQS → worker path locally, set the AWS variables, run `npm run worker`, and upload with `npm run docs`.

## API

Every route except `/health` needs `Authorization: Bearer <Cognito access token>`; the user is the token's `sub`, so the body has no user id. Errors: `401` (missing or invalid token), `400` (validation), `429` (rate limit, or the daily quota with `Retry-After` until 00:00 UTC and `error: "user_limit"` or `"global_limit"`).

| Method | Route | Body / params | Returns |
|---|---|---|---|
| `GET` | `/health` | — | `{"status":"ok"}` after `SELECT 1` |
| `POST` | `/chat` | `{ threadId, message }` (message ≤ 2000 chars); counts one question | `{ answer, sources, traceId }` |
| `POST` | `/chat/stream` | same as `/chat` | SSE: `data: {"text": "<sentence>"}` …, `event: meta` with `traceId`, `data: [DONE]`; `event: error` on failure |
| `POST` | `/feedback` | `{ traceId, value: 0 \| 1, comment? }` | `204`; scores the Langfuse trace |
| `GET` | `/thread/:threadId` | — | `[{ role, text }]` history of the caller's own thread |

## Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | local | Postgres URL. On AWS it is built from `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE` |
| `ANTHROPIC_API_KEY` | yes | Claude |
| `VOYAGE_API_KEY` | yes | Embeddings (`voyage-3.5`) |
| `AUTH_ISSUER` | yes | Cognito user pool issuer, the `TravelAuth.Issuer` output |
| `AUTH_CLIENT_ID` | yes | Cognito app client id, the `TravelAuth.ClientId` output |
| `DAILY_QUESTIONS_PER_USER` | no | Questions per user per UTC day, default `20` |
| `DAILY_QUESTIONS_TOTAL` | no | Questions across all users per UTC day, default `500` |
| `ANTHROPIC_MODEL` | no | Model for the answer (`generate`), default Sonnet. If it fails after a retry, Haiku answers instead |
| `ANTHROPIC_FAST_MODEL` | no | Model for the internal steps (rewrite, grade, remember), default Haiku |
| `CHAT_TIMEOUT_MS` | no | Upper bound for one chat request (the whole graph), default `90000`. Over it: `504` on `/chat`, `event: error` on `/chat/stream` |
| `PG_POOL_MAX` | no | Connections in the shared Postgres pool per process, default `8` (the LangGraph store adds 2) |
| `PORT` | no | API port, default `3000` |
| `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_BASE_URL` | for tracing | Langfuse Cloud project. No quotes around values: `docker --env-file` keeps them literally |
| `OTEL_COLLECTOR_URL` | no | OTLP endpoint, default `http://localhost:4318` |
| `SERVICE_NAME` | no | `service.name` resource attribute |
| `AWS_PROFILE`, `AWS_REGION` | worker | AWS credentials for the local worker |
| `INGEST_QUEUE_URL` | worker | SQS queue the worker polls |

## Adding travel guides

Guides live in `data/docs/` as `country_city.md` (e.g. `finland_tampere.md`). The file name sets the `country` and `city` metadata and the first `# ` heading is prefixed to every chunk, so a chunk keeps its city when it is retrieved on its own. Write each `##` section so it stands alone (mention the city, no "see above"); chunks are ~800 characters.

Photos go in `data/docs/images/<city>/` (lowercase `.jpg`/`.png`/`.webp`, metadata stripped) and are referenced from the guide as `![alt](images/<city>/<file>.jpg)` on their own line, at most 30 per guide. Credits and licenses are in `data/sources/image-credits.md`; research notes for a guide (e.g. `data/sources/vietnam_long-xuyen.md`) also live in `data/sources/`, which is never ingested.

- Local: `npx tsx scripts/ingest.ts`
- S3 (local worker or AWS): `npm run docs` → *Upload files* or *Sync*. Re-uploading an unchanged file is skipped by its hash.

## Deploy to AWS

The CDK app in `infra/` has five stacks, all in `eu-north-1` except `TravelWebCert`:

**`TravelAuth`** (deployed once, never destroyed): a Cognito user pool (Lite plan, Google as the only identity provider), its hosted sign-in domain and a public app client (authorization code + PKCE). Users' `sub` belongs to this pool, and threads and memory in RDS are keyed by it, so recreating the pool would orphan everyone's data; it is retained even if the stack is deleted.

**`TravelDns`** (deployed once, never destroyed): the Route 53 zone for `bachphung.dev`, registered at Namecheap with these name servers. A new zone would get new name servers.

**`TravelWebCert`** (`us-east-1`, long-lived): only the site's certificate, because CloudFront takes certificates from `us-east-1` alone.

**`TravelWeb`** (long-lived): a private S3 bucket with the built `web/`, behind CloudFront on `bachphung.dev`. A CloudFront Function sends app routes to `index.html`; `/api/*` goes uncached to the ALB, so the browser talks to one origin. `/media/*` serves answer images from a second private bucket, cached for a year; the ingest worker writes them, and they live here so they outlive `infra:down` (the restored database remembers they are encoded). Security headers and a CSP are set at CloudFront. While `TravelRagDev` is down the site still loads and `/api` answers 502. It also holds the GitHub OIDC provider and the role CI publishes the site with (see [Web app publishing](#web-app-publishing)).

**`TravelRagDev`** (created and destroyed by `infra:up` / `infra:down`):

- VPC across 2 AZs; NAT through a `t4g.micro` [fck-nat](https://github.com/AndrewGuenther/fck-nat) instance instead of a NAT Gateway (dev cost)
- RDS PostgreSQL 17.9 (`db.t4g.micro`) in private subnets
- API on ECS Fargate behind an ALB; worker on Fargate scaled by queue depth (0 when idle). The ALB listens on HTTPS as `origin.bachphung.dev` (certificate re-issued by ACM on each `infra:up`) and its security group only admits CloudFront's origin-facing addresses
- S3 docs bucket → SQS (+ DLQ) for guides (`.md`) and their images; ADOT sidecar → Amazon Managed Prometheus
- The worker resizes guide images into `TravelWeb`'s media bucket (`MEDIA_BUCKET`)
- App secrets from Secrets Manager (`travel/app`), DB password generated by RDS
- `AUTH_ISSUER` and `AUTH_CLIENT_ID` imported from `TravelAuth`

![AWS architecture](docs/architecture/aws-architecture.drawio.png)

Flows, service list and design decisions: [docs/architecture/aws-architecture.md](docs/architecture/aws-architecture.md). The diagram source is [`aws-architecture.drawio`](docs/architecture/aws-architecture.drawio); the PNG embeds it too, so either opens for editing in draw.io.

### A chat request, end to end

![Chat request sequence: browser, CloudFront, ALB, API, PostgreSQL, Voyage, Anthropic, Open-Meteo](docs/architecture/web-request.svg)

What happens to one question on `POST /api/chat/stream`: rate limit and Cognito token check, daily quota, the LangGraph search-and-grade loop, the streamed answer (with weather tools when needed) and the memories saved afterwards. The interactive version, with links from each participant to its source lines, is [`web-request.html`](docs/architecture/web-request.html) (open it locally); its source is [`web-request.archify.json`](docs/architecture/web-request.archify.json), rendered with [Archify](https://github.com/tt-a1i/archify).

One-time setup:

1. `aws login --profile travel-dev`, then `cd infra && npx cdk bootstrap`.
2. In Google Cloud (Google Auth Platform), create a **Web application** OAuth client with redirect URI `https://travel-assistant-bach.auth.eu-north-1.amazoncognito.com/oauth2/idpresponse`, scopes `openid` and `email`.
3. Create the `travel/app` secret with `ANTHROPIC_API_KEY`, `VOYAGE_API_KEY`, `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.
4. Deploy sign-in once: `cd infra && AWS_PROFILE=travel-dev npx cdk deploy TravelAuth`.
5. DNS: `npm run infra:dns` prints four name servers. At Namecheap, set them under *Domain List → bachphung.dev → Nameservers → Custom DNS*, then wait until `dig +short NS bachphung.dev` lists them. The other commands refuse to run before that, because certificate validation would hang.
6. The certificate stack needs CDK in `us-east-1` too: `cd infra && npx cdk bootstrap aws://<account>/us-east-1`.
7. Publish the web app: `npm run web:deploy` (deploys `TravelAuth`, `TravelWebCert` and `TravelWeb`, builds `web/`, uploads it and invalidates `index.html`). The first run also creates the role CI publishes with. It asks to confirm the IAM changes, so run it in a terminal.
8. Let CI publish: set the repo variable to the role's ARN.

   ```bash
   gh variable set AWS_WEB_PUBLISHER_ROLE --body "$(aws cloudformation describe-stacks \
     --stack-name TravelWeb --region eu-north-1 --profile travel-dev \
     --query "Stacks[0].Outputs[?OutputKey=='PublisherRoleArn'].OutputValue | [0]" --output text)"
   ```

### Web app publishing

The **Web** workflow (`.github/workflows/web.yml`) runs only when something under `web/` changes:

- **Pull request:** lint and build `web/`.
- **Push to `main`:** lint and build, then `scripts/publish-web.sh` uploads `web/dist` (hashed assets cached for a year, `index.html` revalidated on every load) and invalidates `index.html` on CloudFront. The site is updated about a minute after the push.

CI signs in to AWS through GitHub OIDC, so no AWS keys are stored in GitHub. The `TravelWeb` publisher role only trusts runs on `main` of this repository, and can only write to the site bucket, invalidate its distribution and read the `TravelWeb` outputs. The repo uses GitHub's immutable OIDC subject (`repo:BachPhung@86548241/travel-assistant@1406782164:…`), so the role matches on owner and repo ids rather than names; if that setting changes, update `GITHUB_SUB_PREFIX` in `infra/lib/web-stack.ts`.

CI publishes files only. Changes to the `TravelWeb` stack itself (CSP, cache behaviours, the role) still go out with `npm run web:deploy`.

### Daily cycle

Hourly-billed resources (NAT, ALB, RDS, Fargate) only exist while you work:

| Command | What it does |
|---|---|
| `npm run infra:up` | Deploys the stack, restoring RDS from the snapshot in `infra/.db-snapshot` (or creating an empty DB), then syncs `data/docs` to the new bucket. ~15 min |
| `npm run infra:deploy` | Ships a code change to the running stack. Refuses if `cdk diff` shows the database would be replaced, and fails closed if the diff itself fails |
| `npm run infra:down` | `cdk destroy`; RDS leaves a final snapshot, which is recorded, tagged, and older ones pruned (keeps 2) |
| `npm run infra:status` | Stack state and kept snapshots |

Use `npm run infra:deploy` rather than `npx cdk deploy` on a running stack: a missing or different `.db-snapshot` would make CloudFormation replace the database with an empty one, and only the script checks for that.

## Project layout

```
src/            API, agent, worker, ingest, telemetry
migrations/     db-migrate SQL migrations
data/docs/      travel guides (the knowledge base)
infra/          CDK app (bin/app.ts, lib/travel-stack.ts)
scripts/        infra.sh (AWS cycle), publish-web.sh (web upload), s3-docs.sh (S3 TUI), ingest.ts (local ingest)
observability/  OTel Collector, Prometheus and Grafana provisioning
docs/           architecture diagram (draw.io + PNG) and its guide
specs/          behavior specs: what the app must do (start at specs/index.md)
Dockerfile      multi-stage production image (one image for API and worker)
```

## Scripts

| Script | Purpose |
|---|---|
| `npm run dev` / `npm start` | API with / without watch |
| `npm run worker` / `worker:dev` | Ingest worker |
| `npm run build` | Compile to `dist/` for the production image |
| `npm run typecheck` / `lint` / `format` | Quality checks |
| `scripts/test-resilience.sh` | Starts throwaway servers to check timeout (504), model fallback, search outage, DB connections per process and graceful shutdown. Needs local Postgres and an access token (`ACCESS=…`); asks ~5 real questions |
| `npm run migrate:create -- <name>` / `migrate:up` / `migrate:down` | Database migrations |
| `npm run docs` | S3 document TUI (login, upload, sync, list, delete) |
| `npm run infra:up` / `infra:deploy` / `infra:down` / `infra:status` | AWS cycle |
| `npm run infra:dns` / `web:deploy` | Route 53 zone (once) / deploy `TravelWeb` and publish the web app (CI publishes on its own after a `web/` change) |

## Known limitations

- Sign-in is Google only.
- Any CloudFront distribution, not only ours, may connect to the ALB (the prefix list covers all of CloudFront). The Cognito token is what protects the API; only `/health` answers without one.
- No tool yet to export or delete one user's data (threads, memory, Langfuse traces); requests are handled by hand.
- An upstream Voyage 429 makes retrieval fail, so the answer says search is unavailable; a 429 from both Claude models surfaces as a 500.
- If the answer model fails mid-stream, the fallback's answer follows the partial one on `/chat/stream`.
- No unit tests or retrieval evaluation set yet; `scripts/test-resilience.sh` is the only automated check.
- `MIN_SCORE = 0.6` and `k = 6` are untuned defaults.
- The guides in `data/docs` are mock content for development; prices and schedules are illustrative.
