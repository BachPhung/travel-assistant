# Travel RAG Assistant — AWS architecture

![AWS architecture](aws-architecture.drawio.png)

Source: [`aws-architecture.drawio`](aws-architecture.drawio) (open in draw.io; the PNG also embeds the diagram, so it can be opened and edited directly). Infrastructure code, all in `eu-north-1` unless noted:

- [`infra/lib/travel-stack.ts`](../../infra/lib/travel-stack.ts): stack `TravelRagDev`, destroyed between sessions
- [`infra/lib/auth-stack.ts`](../../infra/lib/auth-stack.ts): stack `TravelAuth`, long-lived
- [`infra/lib/dns-stack.ts`](../../infra/lib/dns-stack.ts): stack `TravelDns`, the Route 53 zone `bachphung.dev`, long-lived
- [`infra/lib/web-stack.ts`](../../infra/lib/web-stack.ts): stacks `TravelWeb` (web and media buckets, CloudFront, records, the GitHub publisher role) and `TravelWebCert` (the site certificate, `us-east-1`), long-lived

## Flows

**Web app**

1. The browser loads `https://bachphung.dev`. Route 53 (delegated from Namecheap) points the apex at CloudFront.
2. CloudFront serves the built `web/` from a private S3 bucket (Origin Access Control). A CloudFront Function sends app routes to `index.html`; hashed assets are cached for a year, `index.html` is revalidated. Every response carries the CSP and security headers.
3. `/api/*` is forwarded uncached and uncompressed (so SSE streams through) with all viewer headers, including `Authorization`, to the ALB at `origin.bachphung.dev` over HTTPS.
4. `/media/*` serves answer images from the private media bucket (OAC), cached for a year: each key (`media/<version>/<hash>-<width>.webp`) always means the same file.
5. A push to `main` runs `.github/workflows/web.yml`, which assumes the publisher role through GitHub OIDC (no AWS keys in GitHub), syncs the build to the web bucket and invalidates `index.html`. `npm run web:deploy` does the same from a laptop.

**Sign-in**

1. The client opens the Cognito hosted login (`/oauth2/authorize`, authorization code + PKCE), which hands off to Google.
2. Google returns the user to Cognito (federation); Cognito creates the user on first sign-in and redirects back to the client with a code.
3. The client exchanges the code for tokens and calls the API with `Authorization: Bearer <access token>` (valid 1 hour; refresh token 30 days).

**Chat (synchronous, push)**

1. The browser sends `POST /api/chat/stream` to CloudFront, which forwards it to the Application Load Balancer (HTTPS :443, public subnets). The ALB's security group only admits CloudFront's origin-facing addresses.
2. The ALB forwards to an API task on Fargate (container port 3000, private subnets) and health-checks it on `/health`.
3. The API rate-limits by client IP, verifies the access token against the user pool's JWKS (issuer, RS256, `token_use`, `client_id`), and counts one question against the user's and the global daily quota in RDS (`429` when either is used up).
4. The API runs the LangGraph pipeline: Voyage embeds the query, pgvector in RDS returns matching chunks, Claude grades and answers, calling the Open-Meteo weather tools when a question needs live weather. Conversation state (checkpointer, keyed `<sub>:<threadId>`) and user facts (store, keyed by `sub`) are also in RDS.
5. Calls to Anthropic, Voyage, Open-Meteo and Langfuse leave the VPC through the fck-nat instance.

**Ingest (asynchronous, pull)**

1. `scripts/s3-docs.sh sync` uploads `data/docs/` (guides and the images they reference) to the docs bucket under `docs/`.
2. S3 sends an `ObjectCreated` / `ObjectRemoved` event for each `.md`, `.jpg`, `.jpeg`, `.png` or `.webp` file to the SQS `IngestQueue`.
3. The worker long-polls the queue, downloads the file from S3 (through the S3 gateway endpoint), skips it if its hash is already in `ingest_log`, otherwise chunks it, embeds with Voyage and replaces that file's chunks in RDS. Images a guide references are resized to `.webp` and written to the media bucket; an image event re-ingests the guides that reference it.
4. A message that fails three receives moves to the DLQ (kept 14 days).

## Services

| Service | Purpose | Notes |
|---|---|---|
| Amazon Cognito (stack `TravelAuth`) | User pool, Google identity provider, hosted login, public app client | Lite plan (free to 10k MAU); self sign-up off, Google only; retained on delete because `sub` keys all user data |
| Route 53 (stack `TravelDns`) | Zone `bachphung.dev`, delegated from Namecheap | $0.50/month; retained, since a new zone gets new name servers |
| CloudFront + S3 web bucket (stack `TravelWeb`) | Serves the web app, forwards `/api/*` to the ALB, serves `/media/*` | Free tier covers it; SPA routing function, CSP, HSTS; site stays up while `TravelRagDev` is down (`/api` answers 502) |
| S3 media bucket (stack `TravelWeb`) | Resized answer images, written by the worker | Long-lived: the restored DB remembers which images are already encoded, so the files must outlive `infra:down` |
| GitHub Actions + IAM OIDC role (stack `TravelWeb`) | Publishes `web/` on push to `main` | Only `main` of the repo can assume it; may sync the web bucket, invalidate the distribution, read the stack outputs |
| ACM | `bachphung.dev` (stack `TravelWebCert`, `us-east-1`, as CloudFront requires) and `origin.bachphung.dev` (on the ALB, re-issued on each `infra:up`) | Free; DNS-validated in the zone |
| Application Load Balancer | Origin for `/api/*` | HTTPS :443 as `origin.bachphung.dev`; ingress only from the CloudFront prefix list |
| ECS Fargate — API | Fastify + LangGraph under `/api`: `/chat`, `/chat/stream`, `/threads`, `/threads/:id`, `/feedback`; JWT auth and daily quotas | 1–4 tasks, scales on CPU 60%; runs DB migrations on start (advisory lock) |
| ECS Fargate — Worker | S3 → SQS ingest; writes resized images to the media bucket | 0–2 tasks, scales on visible queue messages (≥1 → +1, 0 → −1) |
| RDS PostgreSQL 17.9 | pgvector chunks, LangGraph checkpoints and store, `ingest_log`, `usage_daily` quotas | t4g.micro, single AZ, private subnets; minor version pinned |
| S3 docs bucket | Source of truth for ingest on AWS | Emptied and deleted on destroy; re-synced from `data/docs` on `infra:up` |
| SQS IngestQueue + DLQ | Buffers S3 events, retries, isolates poison messages | Visibility 5 min, `maxReceiveCount` 3 |
| fck-nat (EC2 t4g.micro) | Outbound internet for private subnets | ~$6/month vs ~$33 for a NAT Gateway; dev only |
| Secrets Manager | `travel/app` (API keys and the Google OAuth client, kept across deploys) and the generated DB secret | Injected into tasks as environment secrets |
| CloudWatch Logs | Container logs for API, worker and ADOT sidecars | |
| Amazon Managed Prometheus | App metrics via an ADOT collector sidecar in each task | OTLP :4318 → remote write (SigV4) |
| RDS snapshot | Keeps the data while the stack is destroyed | `infra:down` records the final snapshot, `infra:up` restores it |
| Google (identity) | Sign-in behind Cognito | OAuth client in Google Auth Platform, scopes `openid email` |
| Open-Meteo | Live weather for the answer model's tools | Not drawn with an edge: the API calls it over HTTPS via NAT |
| Langfuse (SaaS) | LLM traces | Not drawn with an edge: both tasks export over HTTPS via NAT |

## Key design decisions

- **Fargate, not Lambda, for both services.** One container image serves the API and the worker; the API needs long-lived SSE streams, and the worker reuses the same ingest code.
- **SQS between S3 and the worker.** S3 cannot push to a container, and the queue gives retries and a DLQ: Voyage 429s on 2026-10-25 delayed ingest but lost no files.
- **Scale the worker on queue depth, capped low.** The real limit is Voyage's rate limit; more workers only add 429s.
- **fck-nat instead of a NAT Gateway, a single-AZ t4g.micro database.** Cost choices for a dev stack on the AWS Free plan; production would use a NAT Gateway per AZ and Multi-AZ RDS.
- **Sign-in in its own long-lived stack.** A user's `sub` exists only in its user pool, and threads, memory and quotas are keyed by it; keeping the pool out of the destroy/restore cycle keeps everyone's data reachable.
- **Verify access tokens in the API, count quotas in Postgres.** Access tokens carry `client_id` instead of `aud`, so the API checks it by hand; one upsert both checks and increments the quota, so concurrent requests cannot exceed it.
- **One origin for the browser.** CloudFront serves the app and proxies `/api/*`, so there is no CORS and the CSP can stay `'self'`.
- **A public HTTPS ALB behind CloudFront, not a VPC origin.** A VPC origin is tied to the ALB, which is destroyed every day, so the distribution would be recreated each time (~15–25 minutes). The ALB instead admits only CloudFront's prefix list; the Cognito token, not the network, is what guards the API, since any CloudFront distribution is in that list.
- **Destroy between sessions, restore from snapshot.** `scripts/infra.sh` takes the final snapshot, records it in `infra/.db-snapshot`, prunes old ones, and `deploy` refuses any change that would replace the database.
