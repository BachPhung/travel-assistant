# Travel assistant: AWS architecture

![Runtime architecture](aws-architecture.drawio.png)

![Deploy and ingest](aws-architecture-deploy.drawio.png)

Drawn on 2026-12-31 from the CDK code and checked against the deployed stacks. Source: [`aws-architecture.drawio`](aws-architecture.drawio), two pages. After an edit in draw.io, export each page again with the draw.io desktop app (`-e` keeps the picture editable):

```bash
DRAWIO=/Applications/draw.io.app/Contents/MacOS/draw.io
"$DRAWIO" -x -f png -e -b 10 -p 1 -o aws-architecture.drawio.png aws-architecture.drawio
"$DRAWIO" -x -f png -e -b 10 -p 2 -o aws-architecture-deploy.drawio.png aws-architecture.drawio
```

One chat request, step by step, is in [`web-request.svg`](web-request.svg) ([interactive version](web-request.html), source [`web-request.archify.json`](web-request.archify.json)).

Infrastructure code, all in `eu-north-1` except the certificate:

- [`infra/lib/auth-stack.ts`](../../infra/lib/auth-stack.ts): stack `TravelAuth`, never destroyed
- [`infra/lib/api-stack.ts`](../../infra/lib/api-stack.ts): stack `TravelApi`
- [`infra/lib/web-stack.ts`](../../infra/lib/web-stack.ts): stack `TravelWeb`

## Flows

**Web app**

1. The browser loads `https://bachphung.dev`. DNS is at Namecheap: an ALIAS record points the domain at CloudFront.
2. CloudFront serves the built `web/` from a private S3 bucket. A CloudFront Function sends app routes to `index.html`. Pages and photos carry the CSP and security headers.
3. `/media/*` serves answer photos from a second private bucket, cached for a year.
4. `/api/*` goes uncached and uncompressed to the Lambda function URL, so answers stream through. CloudFront adds the `x-origin-secret` header, and a second CloudFront Function adds the address that connected as `x-viewer-ip`, replacing anything the client sent.

**Sign-in**

1. The browser opens the Cognito hosted login (authorization code + PKCE), which hands off to Google.
2. Cognito redirects back with a code; the browser exchanges it for tokens and sends `Authorization: Bearer <access token>` to the API.

**Chat**

1. The browser sends `POST /api/chat/stream`. CloudFront forwards it to Lambda, where the Lambda Web Adapter passes it to the Fastify server.
2. The API refuses requests without the origin secret (`403`), limits the rate per client, checks the token against Cognito's public keys (`401`), and counts the question against the daily quotas in Neon (`429`).
3. The LangGraph pipeline embeds the query with Voyage, searches the passages in Neon, and has Claude grade and answer, calling Open-Meteo when a question needs live weather.
4. Before the response ends, traces go to Langfuse and metrics to Grafana Cloud: Lambda freezes the process right after, so nothing can be sent later.

**Deploy and ingest** (from a laptop)

- `npm run infra:deploy`: checks that the stacks build, reads `DATABASE_URL` from SSM and migrates Neon, then builds the image, deploys `TravelApi` and `TravelWeb`, and removes images no stack uses.
- `npm run ingest:prod`: brings Neon and the media bucket in line with `data/docs`; unchanged guides are skipped, removed ones are deleted.
- `npm run web:deploy`: builds `web/`, uploads it and refreshes `index.html`. The GitHub workflow `web.yml` does the same on a push to `main` that changes `web/`, once the repository variable `AWS_WEB_PUBLISHER_ROLE` is set. It signs in through GitHub OIDC with a role that only a run on `main` of this repository can take.
- **Once, by hand** (see [First deployment](../deployment.md#first-deployment)): the Google OAuth client in Secrets Manager, the `TravelAuth` stack, the certificate in `us-east-1`, and the API's secrets and the origin secret in SSM Parameter Store.

## Services

| Service | Purpose | Notes |
|---|---|---|
| Amazon CloudFront | One address for the app, API and photos | Certificate from ACM in `us-east-1`, requested by hand |
| Amazon S3 | Web files; resized answer photos | Both private, read only through CloudFront |
| AWS Lambda | The API, as a container image | ARM64, 1 GB, 120 s, streaming function URL |
| Amazon ECR | Holds the API image | CDK's own repository; old images are cleaned up after a deploy |
| Amazon Cognito | User pool, Google sign-in | Users' `sub` keys all their data, so the pool is kept even if the stack is deleted |
| SSM Parameter Store | API secrets under `/travel/api`, and the origin secret | Entered by hand; the API reads its secrets at startup |
| Secrets Manager | The Google OAuth client, in `travel/app` | On the deploy page only: read by the `TravelAuth` deploy, never at runtime |
| IAM | The role GitHub Actions publishes the site with, and the GitHub OIDC provider | In `TravelWeb`; no AWS keys are stored in GitHub |
| CloudWatch Logs | API logs | Kept 30 days |
| AWS Budgets | Email when the month passes $3, or is forecast to | Not drawn and not in the CDK code (`travel-monthly-3usd`); it warns and stops nothing |
| Neon | PostgreSQL + pgvector: passages, chat history, memories, quotas, and the restaurant catalog (not used by the app yet) | Frankfurt; direct address with `sslmode=verify-full` |
| Voyage AI, Anthropic, Open-Meteo | Embeddings, answers, live weather | |
| Langfuse Cloud, Grafana Cloud | LLM traces, app metrics | |

## Key design decisions

- **Nothing runs while idle.** Lambda, CloudFront and S3 cost nothing noticeable without traffic, and Neon has a free plan. The fixed AWS cost is about $0.50 a month, against about $65 for the previous setup (ECS, ALB, RDS). The price is a slow first request after a quiet period.
- **No VPC.** The database is outside AWS and reached over verified TLS, so there is no NAT to pay for.
- **A public function URL guarded by a secret header.** Only CloudFront knows the secret, so calling Lambda directly gets `403`. The user's token still decides what they can do.
- **One address for the browser.** The app and the API share a domain, so there is no CORS and the CSP can stay close to `'self'`.
- **Ingest from a laptop.** Guides change rarely, so a command replaces the queue and worker of the previous setup.
- **Sign-in in its own stack.** Recreating the user pool would give every user a new `sub` and orphan their threads and memories.
