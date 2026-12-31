# Travel Assistant

A travel assistant that answers questions about a city ("What's special about saunas in Tampere?") from a curated set of travel guides. It answers in your language and names its sources, can show photos from the guides and the current weather, and remembers the conversation and a few facts about you across chats.

It is live at https://bachphung.dev.

## How it works

It is a retrieval-augmented generation (RAG) app: the model answers from passages found in the guides, not from what it happens to know.

![Architecture: browser, CloudFront, the API on Lambda, PostgreSQL on Neon and the services they use](docs/architecture/aws-architecture.drawio.png)

- **Web app** (`web/`): a React chat client. You sign in with Google through Amazon Cognito, and the answer streams in as it is written.
- **API** (`src/`): a Fastify server. It checks the sign-in token and the daily question quota, then runs the agent.
- **Agent:** a LangGraph state machine with five steps. It rewrites the question, searches the guides, grades what it found (and searches once more with broader terms when nothing fits), writes the answer with Claude Haiku 5.5, and saves the facts worth remembering.
- **Data:** PostgreSQL with pgvector holds the guide passages, the conversations, the memories and the quotas. One command brings it in line with the markdown guides in `data/docs`.
- **Monitoring:** every answer is a Langfuse trace; latency, tokens and feedback are OpenTelemetry metrics.
- **Production:** the same API runs in a container on AWS Lambda behind CloudFront, the web app is served from S3, and the database is on Neon. Nothing is billed by the hour: about $0.50 a month plus model usage.

## Run locally

You need Node 22, Docker, an Anthropic API key, a Voyage AI API key, and the deployed `TravelAuth` stack, because the API checks Cognito sign-in tokens even locally.

```bash
cp .env.example .env            # then fill in the values, see below
docker compose up -d            # Postgres + pgvector, OTel Collector, Prometheus, Grafana
npm install
npm run migrate:up              # creates the tables
npx tsx scripts/ingest.ts       # loads data/docs into the database and the photos into data/media
npm run dev                     # API on http://localhost:3000
```

In a second terminal:

```bash
cd web && npm install && npm run dev    # web app on http://localhost:5173
```

Open http://localhost:5173 and sign in with Google.

In `.env`, `DATABASE_URL` already fits the Postgres from docker compose. Fill in `ANTHROPIC_API_KEY`, `VOYAGE_API_KEY`, and `AUTH_ISSUER` and `AUTH_CLIENT_ID` from the outputs of the `TravelAuth` stack. Everything else is optional: see the [full list](docs/reference.md#environment-variables).

| Local service | URL |
|---|---|
| Web app | http://localhost:5173 |
| API | http://localhost:3000 |
| Grafana (admin / admin) | http://localhost:3002 |
| Prometheus | http://localhost:9090 |
| Postgres | localhost:5430 (`postgres` / `postgres`, database `travel`) |

Run the tests with `npm test`. `npm run test:db` runs the ones that need the Postgres from docker compose.

## Project layout

```
src/            API, agent, ingest, telemetry; tests in src/tests/
web/            the React web app, with its own package.json
migrations/     SQL migrations
data/docs/      travel guides (the knowledge base) and their photos
infra/          AWS CDK app
scripts/        ingest, deploy and evaluation commands
observability/  OTel Collector, Prometheus and Grafana for local runs
docs/           reference, deployment and architecture
specs/          behavior specs: what the app must do
```

## More documentation

- [Reference](docs/reference.md): API routes and stream events, environment variables, scripts, adding guides, where each piece of the code lives, known limitations.
- [Deploy to AWS](docs/deployment.md): the stacks, the first deployment, CI and publishing, operating it.
- [AWS architecture](docs/architecture/aws-architecture.md): the flows, the services and the design decisions behind the picture above.
- [Specs](specs/index.md): what the app must do, feature by feature.
