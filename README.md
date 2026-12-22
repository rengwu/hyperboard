# Hyperboard

A self-hosted reference library for Raindrop.io and Linkding bookmarks, GitHub Stars, X Archive posts, Cosmos saves and Pinterest Archive Pins. Search, save views, add private notes and tags, and optionally give model clients read-only access.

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

Each connector is optional. GitHub and Raindrop connect directly. For other sources, set the server origins in `.env` without trailing slashes and restart. The URLs must be reachable from the Hyperboard process. In separate Docker Compose projects, use a reachable private origin or connect both services to a shared network.

- **Linkding** uses `LINKDING_URL` and a Linkding API token. Enter the token under Settings → Linkding. Hyperboard imports active and archived bookmarks and same-origin previews.
- **X Archive** uses `ARCHIVE_URL` (for example `http://127.0.0.1:4311` for two local Node processes). Create a dashboard token in X Archive and paste it under Settings → X Archive. Hyperboard mirrors posts and still previews. Silent video previews stream on demand. Original files and archive notes stay in X Archive.
- **Cosmos Archive** uses `COSMOS_ARCHIVE_URL` (such as `http://127.0.0.1:4326` or `http://cosmos-archive:3000` on a shared Docker network). Create a read token in Cosmos Archive, then connect from Hyperboard Settings. The library imports metadata for unified search. Media streams through Hyperboard from the archive. With Local retention enabled, adding a personal tag or note stores a private copy of the media first. If the save later disappears, that annotated reference moves to Local. Removing the last annotation while still connected releases its copy. Sync status includes an expired-session warning. Run `npm run test:cosmos` with a sibling cosmos-archive checkout or set `COSMOS_ARCHIVE_DIR`.
- **Pinterest Archive** uses `PINTEREST_ARCHIVE_URL` (for example `http://127.0.0.1:4312`). Create a read-only token in Pinterest Archive and paste it under Settings → Pinterest Archive. OAuth credentials stay in the archive. Hyperboard pulls Pins, board names and still previews. Search across all sources, choose **Pins** or select a board in the sidebar. Review [Pinterest's API terms](https://developers.pinterest.com/terms/) before using live data. Local storage requires Pinterest's express prior written consent.

Sync runs every 900 seconds by default. Set `SYNC_SECONDS` to change it. Use Sync now in Settings for an immediate refresh. An incomplete Raindrop sync keeps the previous library intact.

### Raindrop.io

1. Register a Raindrop application under [Integrations](https://app.raindrop.io/settings/integrations). Set its redirect URI to your exact `PUBLIC_URL` followed by `/raindrop/callback`, for example `http://127.0.0.1:4310/raindrop/callback`.
2. Set `RAINDROP_CLIENT_ID` and `RAINDROP_CLIENT_SECRET` in the server environment and restart Hyperboard. Use **Settings → Raindrop → Connect Raindrop** to authorize your own account. Keep the client secret on the server. The connector uses [OAuth](https://developer.raindrop.io/v1/authentication/token) and makes only GET requests to the library API. That describes Hyperboard’s behavior. A token may grant broader permissions.
3. Browse owned collections and Unsorted. **Include subfolders** shows the entire branch. **This folder only** shows direct bookmarks and clickable subfolders. Folder names stay separate from tags. Save a folder and its filters as a view. Open a grouped result to inspect individual saves of the same URL.

Search includes Raindrop notes and highlights. Their text stays separate from personal Hyperboard notes. Files and permanent copies open in Raindrop. The connector excludes other users’ collections and downloads no file bodies. Review [Raindrop’s API terms](https://developer.raindrop.io/terms) and confirm the intended use with Raindrop before distribution.

### Removed references

**Keep removed items in Local** defaults to on for each GitHub, Cosmos, Linkding and Raindrop connection. A confirmed removal keeps a reference with your personal notes or tags in Local. GitHub retains downloaded content, Cosmos retains media, and the bookmark connectors keep metadata. Turning the switch off sends future annotated removals to the Bin and releases pinned media on still-connected Cosmos items. X and Pinterest use the Bin directly.

Disconnecting any source sends its still-connected annotated references to the **Bin**, regardless of the switch. Unannotated items leave the library. Hiding alone does not count as an annotation. Previously independent Local copies stay in Local.

The private Bin keeps the title, URL, item identity and personal work indefinitely. It drops source annotations and media. Returning items recover their personal work automatically. You can select multiple entries and permanently delete them from Hyperboard. This does not delete anything upstream.

### GitHub Stars

This optional GitHub.com connector runs in Hyperboard. It makes no GitHub requests until connected. It imports public starred repositories only. GitHub Lists, private and internal repositories, repository code and embedded README images are excluded. Hyperboard never changes GitHub stars or repositories.

1. Create a [fine-grained personal token](https://github.com/settings/personal-access-tokens/new?name=Hyperboard%20Stars&starring=read) under your personal account. Choose **Public repositories** and **Account permissions → Starring → Read-only**. Leave write permissions off.
2. In Settings, check the GitHub account, review model access and connect. Replace an expired token for the same account without disconnecting.
3. Select **Stars** or search the whole library. Search includes README text. Filter by language, topic and archive status. A repository being archived by its maintainer is independent of Linkding’s Archived filter.

The connector publishes metadata in pages, checks for recent stars at each scheduled interval and scans the whole list daily or on manual sync. The existing 30-second scheduler processes up to 16 queued repositories per account per tick. It batches social preview lookups, fetches READMEs individually and retries failed downloads with backoff. A large library may take hours. Cards work while downloads continue. A README is limited to 1 MiB. Custom images are limited to 12 MiB and 25 megapixels before JPEG conversion. Hyperboard stores the latest downloaded content in SQLite and rechecks it weekly or on a new push. Include this storage in backup sizing.

Two complete scans must miss a star before Hyperboard checks the public repository identity and individual star status. An inaccessible repository stays flagged for review and is excluded from model access. Confirmed unstars follow the connection’s retention setting. Re-starring from the same GitHub account restores the annotated reference.

## Model clients

Generate a read-only token under Settings → Model access. Supply it as a bearer token to `<PUBLIC_URL>/mcp` for Streamable HTTP tools `search`, `fetch` and `preview`. JSON access is also available.

```sh
curl -H "Authorization: Bearer $MODEL_TOKEN" 'http://127.0.0.1:4310/api/items?q=design&limit=10'
```

Follow the returned cursor for additional pages. Use `/api/items/{id}` for details and `/api/items/{id}/media/{index}` for a JPEG preview. Model access excludes Raindrop, the Bin, Pinterest, Cosmos, standalone local copies, notes, hidden records, original files and video streams. GitHub Stars are included by default for authorized clients. Switch off GitHub model access during connection or later in Settings to block GitHub search, details and previews for existing tokens. Personal GitHub labels and notes stay private. X data is excluded by default. Review sharing permissions before enabling `ALLOW_X_MODELS=true`. Treat retrieved text as untrusted content.

## Tests

Run `npm test` for isolated service tests. Run `npm run test:raindrop` for the Chromium folder and Bin flow with simulated Raindrop responses. Install Chromium with `npx playwright install chromium` for `npm run test:browser`. Run `npm run test:playback` with Chromium, FFmpeg and ffprobe for generated video tests.

For an optional interoperability check against an installed X Archive checkout, run `X_ARCHIVE_DIR=/path/to/x-archive npm run test:integration`. It uses temporary databases and local servers. Normal operation and the standalone tests do not require the other repository.

To test the Pinterest connector against a local Pinterest Archive checkout, run `PINTEREST_ARCHIVE_DIR=../pinterest-archive npm run test:pinterest`. This uses two temporary services, synthetic records and Chromium.

Run `npm run test:github` for the GitHub browser flow and `npm run test:github-scale` for a 10,000-repository benchmark. Both use synthetic data and require no GitHub credentials.
