# Der Fahrplan — B1

Gamified German B1 grammar trainer. Single-page app (`index.html`) + tiny Express server for hosting and cross-device progress sync.

## Deploy on Railway
1. Push this repo to GitHub, then in Railway: New Project → Deploy from GitHub repo.
2. Add a **Volume** mounted at `/data` and set env var `DATA_DIR=/data` (progress survives redeploys).
3. Optional: set `SYNC_TOKEN=<secret>` to protect the sync API.
4. Open the Railway URL on your phone → browser menu → **Add to Home Screen** → it installs as an app (offline-capable).

Local run: `npm install && npm start` → http://localhost:3000
