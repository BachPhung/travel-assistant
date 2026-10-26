# Site Available Without API

The web app loads whenever its hosting is up, whether or not the API is running.

## Applies To
- Every page of the web app and every `/api` call.

## Rules
- When the API is down, every page still loads and `/api` calls answer 502.
- Any path without a file extension loads the app, which shows the page for that path.
- After a new version is published, a reload gets it; files whose names carry a content hash are cached for one year.
- The browser reaches the API only through the site's own origin, over HTTPS, with no other origin allowed by the browser.
- The API accepts connections only from the site's content delivery network.
