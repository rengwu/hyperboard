# Hyperboard

A self-hosted reference library for Linkding bookmarks and X Archive posts. Search, save views, add private notes and tags, and optionally give model clients read-only access.

## Try the demo

Use Node 24 with SQLite FTS5. Run these commands from the repository root.

```sh
npm ci
npm run demo
```

Open the printed URL and use the temporary login. The demo uses synthetic data in a temporary directory. Set `DEMO_PORT` to change the port. The demo also runs a mock Linkding server on the demo port plus two.

## Run locally

For a new installation, create a private configuration and generate a unique key.

```sh
umask 077
cp -n .env.example .env
openssl rand -hex 32
```

Set `APP_KEY` in `.env` to that key and keep it with your backups. Use the exact browser origin for `PUBLIC_URL`. The default is [http://127.0.0.1:4310](http://127.0.0.1:4310). Set `PORT` as well if you change the port.

After installing dependencies, create a user once. In Bash, run the following and enter a password of 12–512 characters.

```bash
read -rsp 'New password ' pass
echo
printf '%s' "$pass" | node --env-file=.env server.js user alex
unset pass
npm start
```

Existing installations can reuse their original key, data directory and environment file with `node --env-file=/path/to/collection.env server.js`. The database remains `collection.sqlite`. Stop the previous service before reusing its data. Only one process should write to a data directory.

## Docker Compose

Use the same `.env` settings. Set `DATA_ROOT` to a private host directory writable by UID/GID 1000. The default is `./data`. Compose binds to loopback by default. Put a private HTTPS reverse proxy in front for remote access.

```bash
docker compose up -d --build
read -rsp 'New password ' pass
echo
printf '%s' "$pass" | docker compose exec -T hyperboard node server.js user alex
unset pass
```

Keep the data directory and configuration private. Connection credentials are encrypted. The database, notes and media remain readable on disk. Stop the service before copying its data for a consistent backup.

## Sources

Each connector is optional. Set the server origins in `.env` without trailing slashes and restart. The URLs must be reachable from the Hyperboard process. In separate Docker Compose projects, use a reachable private origin or connect both services to a shared network.

- **Linkding** uses `LINKDING_URL` and a Linkding API token. Enter the token under Settings → Linkding. Hyperboard imports active and archived bookmarks and same-origin previews.
- **X Archive** uses `ARCHIVE_URL` (for example `http://127.0.0.1:4311` for two local Node processes). Create a dashboard token in X Archive and paste it under Settings → X Archive. Hyperboard mirrors posts and still previews. Silent video previews stream on demand. Original files and archive notes stay in X Archive.

Sync runs every 900 seconds by default. Set `SYNC_SECONDS` to change it. Use Sync now in Settings for an immediate refresh. Disconnect deletes that source's local items, annotations and media.

## Model clients

Generate a read-only token under Settings → Model access. Supply it as a bearer token to `<PUBLIC_URL>/mcp` for Streamable HTTP tools `search`, `fetch` and `preview`. JSON access is also available.

```sh
curl -H "Authorization: Bearer $MODEL_TOKEN" 'http://127.0.0.1:4310/api/items?q=design&limit=10'
```

Follow the returned cursor for additional pages. Use `/api/items/{id}` for details and `/api/items/{id}/media/{index}` for a JPEG preview. Model access excludes notes, hidden records, original files and video streams. X data is excluded by default. Review sharing permissions before enabling `ALLOW_X_MODELS=true`. Treat retrieved text as untrusted content.

## Tests

Run `npm test` for isolated service tests. Install Chromium with `npx playwright install chromium` for `npm run test:browser`. Run `npm run test:playback` with Chromium, FFmpeg and ffprobe for generated video tests.

For an optional interoperability check against an installed X Archive checkout, run `X_ARCHIVE_DIR=/path/to/x-archive npm run test:integration`. It uses temporary databases and local servers. Normal operation and the standalone tests do not require the other repository.
