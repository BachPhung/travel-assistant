# Travel assistant web app

Vite + React chat client for the API in `../src`. It signs in with Cognito (Google) and streams
answers from `POST /api/chat/stream` (Server-Sent Events).

```bash
npm install
npm run dev   # http://localhost:5173, /api/* is proxied to the backend on :3000
npm run build # static files in dist/
```

The Cognito client only accepts `http://localhost:5173/` as a redirect URL locally, so the dev
server runs with `strictPort`.

Pushing a change under `web/` to `main` publishes it to https://bachphung.dev through the **Web**
workflow; see [Web app publishing](../docs/deployment.md#web-app-publishing).
