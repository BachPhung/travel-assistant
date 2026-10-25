# Travel RAG Assistant — AWS architecture

![AWS architecture](aws-architecture.drawio.png)

Source: [`aws-architecture.drawio`](aws-architecture.drawio) (open in draw.io; the PNG also embeds the diagram, so it can be opened and edited directly). Infrastructure code: [`infra/lib/travel-stack.ts`](../../infra/lib/travel-stack.ts) (stack `TravelRagDev`, destroyed between sessions) and [`infra/lib/auth-stack.ts`](../../infra/lib/auth-stack.ts) (stack `TravelAuth`, long-lived), both in `eu-north-1`.

## Flows

**Sign-in**

1. The client opens the Cognito hosted login (`/oauth2/authorize`, authorization code + PKCE), which hands off to Google.
2. Google returns the user to Cognito (federation); Cognito creates the user on first sign-in and redirects back to the client with a code.
3. The client exchanges the code for tokens and calls the API with `Authorization: Bearer <access token>` (valid 1 hour; refresh token 30 days).

**Chat (synchronous, push)**

1. A user sends `POST /chat` or `/chat/stream` to the Application Load Balancer (HTTP :80, public subnets).
2. The ALB forwards to an API task on Fargate (container port 3000, private subnets) and health-checks it on `/health`.
3. The API rate-limits by client IP, verifies the access token against the user pool's JWKS (issuer, RS256, `token_use`, `client_id`), and counts one question against the user's and the global daily quota in RDS (`429` when either is used up).
4. The API runs the LangGraph pipeline: Voyage embeds the query, pgvector in RDS returns matching chunks, Claude grades and answers. Conversation state (checkpointer, keyed `<sub>:<threadId>`) and user facts (store, keyed by `sub`) are also in RDS.
5. Calls to Anthropic, Voyage and Langfuse leave the VPC through the fck-nat instance.

**Ingest (asynchronous, pull)**

1. `scripts/s3-docs.sh sync` uploads `data/docs/*.md` to the docs bucket under `docs/`.
2. S3 sends an `ObjectCreated` / `ObjectRemoved` event for each `.md` file to the SQS `IngestQueue`.
3. The worker long-polls the queue, downloads the file from S3 (through the S3 gateway endpoint), skips it if its hash is already in `ingest_log`, otherwise chunks it, embeds with Voyage and replaces that file's chunks in RDS.
4. A message that fails three receives moves to the DLQ (kept 14 days).

## Services

| Service | Purpose | Notes |
|---|---|---|
| Amazon Cognito (stack `TravelAuth`) | User pool, Google identity provider, hosted login, public app client | Lite plan (free to 10k MAU); self sign-up off, Google only; retained on delete because `sub` keys all user data |
| Application Load Balancer | Public entry point for the API | HTTP only (no HTTPS/domain yet) |
| ECS Fargate — API | Fastify + LangGraph, `/chat`, `/chat/stream`, `/thread/:id`, `/feedback`; JWT auth and daily quotas | 1–4 tasks, scales on CPU 60%; runs DB migrations on start (advisory lock) |
| ECS Fargate — Worker | S3 → SQS ingest | 0–2 tasks, scales on visible queue messages (≥1 → +1, 0 → −1) |
| RDS PostgreSQL 17.9 | pgvector chunks, LangGraph checkpoints and store, `ingest_log`, `usage_daily` quotas | t4g.micro, single AZ, private subnets; minor version pinned |
| S3 docs bucket | Source of truth for ingest on AWS | Emptied and deleted on destroy; re-synced from `data/docs` on `infra:up` |
| SQS IngestQueue + DLQ | Buffers S3 events, retries, isolates poison messages | Visibility 5 min, `maxReceiveCount` 3 |
| fck-nat (EC2 t4g.micro) | Outbound internet for private subnets | ~$6/month vs ~$33 for a NAT Gateway; dev only |
| Secrets Manager | `travel/app` (API keys and the Google OAuth client, kept across deploys) and the generated DB secret | Injected into tasks as environment secrets |
| CloudWatch Logs | Container logs for API, worker and ADOT sidecars | |
| Amazon Managed Prometheus | App metrics via an ADOT collector sidecar in each task | OTLP :4318 → remote write (SigV4) |
| RDS snapshot | Keeps the data while the stack is destroyed | `infra:down` records the final snapshot, `infra:up` restores it |
| Google (identity) | Sign-in behind Cognito | OAuth client in Google Auth Platform, scopes `openid email` |
| Langfuse (SaaS) | LLM traces | Not drawn with an edge: both tasks export over HTTPS via NAT |

## Key design decisions

- **Fargate, not Lambda, for both services.** One container image serves the API and the worker; the API needs long-lived SSE streams, and the worker reuses the same ingest code.
- **SQS between S3 and the worker.** S3 cannot push to a container, and the queue gives retries and a DLQ: Voyage 429s on 2026-10-25 delayed ingest but lost no files.
- **Scale the worker on queue depth, capped low.** The real limit is Voyage's rate limit; more workers only add 429s.
- **fck-nat instead of a NAT Gateway, a single-AZ t4g.micro database.** Cost choices for a dev stack on the AWS Free plan; production would use a NAT Gateway per AZ and Multi-AZ RDS.
- **Sign-in in its own long-lived stack.** A user's `sub` exists only in its user pool, and threads, memory and quotas are keyed by it; keeping the pool out of the destroy/restore cycle keeps everyone's data reachable.
- **Verify access tokens in the API, count quotas in Postgres.** Access tokens carry `client_id` instead of `aud`, so the API checks it by hand; one upsert both checks and increments the quota, so concurrent requests cannot exceed it.
- **Destroy between sessions, restore from snapshot.** `scripts/infra.sh` takes the final snapshot, records it in `infra/.db-snapshot`, prunes old ones, and `deploy` refuses any change that would replace the database.
