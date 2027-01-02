# Reference

Details that the [README](../README.md) leaves out: the API, the settings, the scripts, how to add guides, where each piece of the code lives, and what is known not to work yet. Deploying is in [deployment.md](deployment.md).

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

### Restaurant worker

`npm run restaurants:find` runs on the laptop only; the API reads none of these. Rules: [specs/features/restaurant-curation.md](../specs/features/restaurant-curation.md).

| Variable | Required | Purpose |
|---|---|---|
| `RESTAURANT_SEARCH_API_KEY` | yes | A Claude key of its own for the web searches and the warnings, so that its spend limit can be set on its own in the Claude Console |
| `GOOGLE_MAPS_API_KEY` | for evidence | Places API (New): a candidate's listing, rating and reviews |
| `YOUTUBE_API_KEY` | for evidence | YouTube Data API: videos, their details and comments |
| `GEMINI_API_KEY` | for evidence | The model that watches a video |
| `GEMINI_MODEL` | no | Default `gemini-3.5-flash-lite` |
| `RESTAURANT_MONTHLY_LIMIT_USD` | no | The worker's spending per UTC month, default `8` |
| `RESTAURANT_DAILY_PLACES_CALLS` | no | Google lookups per Pacific date, default `30` |
| `RESTAURANT_DAILY_VIDEO_MINUTES` | no | Minutes of video read per Pacific date, default `400` |

A source whose key is not set is skipped, and the candidates are marked with it as unavailable.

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
| `npm run restaurants:find -- --city <key> [--places <file.jsonl>] [--resume]` | Finds restaurant candidates for one city by web search and gathers evidence for them. Files in `data/restaurant-inbox/`; exit code 2 when the run stopped at a limit (continue with `--resume`) |
| `npm run web:deploy` | Builds and publishes the web app (CI does it on its own after a `web/` change) |

## Adding travel guides

Guides live in `data/docs/` as `country_city.md` (e.g. `finland_tampere.md`). The file name sets the `country` and `city` metadata and the first `# ` heading is prefixed to every chunk, so a chunk keeps its city when it is retrieved on its own. Write each `##` section so it stands alone (mention the city, no "see above"); chunks are ~800 characters.

Photos go in `data/docs/images/<city>/` (lowercase `.jpg`/`.png`/`.webp`, metadata stripped) and are referenced from the guide as `![alt](images/<city>/<file>.jpg)` on their own line, at most 30 per guide. Credits and licenses are in `data/sources/image-credits.md`; research notes for a guide (e.g. `data/sources/vietnam_long-xuyen.md`) also live in `data/sources/`, which is never ingested.

- Local: `npx tsx scripts/ingest.ts`
- Production: `npm run ingest:prod`

Both skip unchanged guides and remove the ones no longer in the folder.

## Code map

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

## Known limitations

- Sign-in is Google only.
- Anyone can connect to the Lambda function URL; without CloudFront's secret header they get 403. Stopping an answer does not stop its model calls on Lambda. More in [implementation gaps](../specs/implementation-gaps.md).
- No tool yet to export or delete one user's data (threads, memory, Langfuse traces); requests are handled by hand.
- An upstream Voyage 429 makes retrieval fail, so the answer says search is unavailable; a 429 from both Claude models surfaces as a 500.
- If the answer model fails mid-stream, the fallback's answer follows the partial one on `/chat/stream`.
- No end-to-end test drives the web app in a browser, and `scripts/test-resilience.sh` is run by hand, not in CI.
- `MIN_SCORE = 0.6` and `k = 6` are untuned defaults.
- The guides in `data/docs` are mock content for development; prices and schedules are illustrative.
