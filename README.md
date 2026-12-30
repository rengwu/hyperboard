# Hyperboard

A self-hosted reference library for Raindrop.io and Linkding bookmarks, YouTube liked videos and playlists, GitHub Stars, X Archive posts, Cosmos saves and Pinterest Archive Pins. Search, save views, add private notes and tags, and optionally give model clients read-only access.

Raindrop, YouTube and GitHub Stars connect directly, and Linkding connects to your own server. X and Cosmos each need a companion service, [X Archive](https://github.com/rengwu/x-archive) and [Cosmos Archive](https://github.com/rengwu/cosmos-archive), that you run alongside Hyperboard. Every source is optional.

## Try the demo

Use Node 24 with SQLite FTS5.

```sh
git clone https://github.com/rengwu/hyperboard.git
cd hyperboard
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

Set `APP_KEY` in `.env` to that key and keep it with your backups. Use the exact browser origin for `PUBLIC_URL`. The default is [http://127.0.0.1:4310](http://127.0.0.1:4310). Set `PORT` as well if you change the port. Data is stored in `./data` unless you set `DATA_DIR`.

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

## Browsing the library

Choose a source in the sidebar. Use ⌘-click or Ctrl-click to combine sources, Shift-click for a range, or **Select** on touchscreens. The type row adapts to the selection. Open **All references** to start over with the newest items first.

Press **⌘K** or **Ctrl K** to search the current view. **My tags** filters all selected sources by a tag you added in Hyperboard. Source tags, boards, collections and folders stay with their own source. For example, select a Raindrop folder and add Pinterest to browse that folder alongside all Pins.

The row of types, folder and tag pickers and active filters hides as you scroll down and returns when you scroll up a little. The button at the top of the sidebar closes and opens it.

Three buttons beside **Filters** change how cards look on the current page.

- **Image only** shows the picture. Hover for details.
- **Labels** adds a short label to each picture.
- **Details** puts the title and other details below the picture, adapted to each source.

GitHub Stars and YouTube always show details. Set a default and per-source exceptions under **Settings → Card style**. The choice is saved in your browser.

Use **Filters → Save view** to reopen a combination later. Each saved view has its own URL. Search within it or select a type to narrow the results temporarily. Click the view again in the sidebar to reset it. See [Library navigation](docs/wiki/library-navigation.md) for examples.

## Settings

Open Settings from your account at the bottom of the sidebar.

- **Connections** shows sync status for connected sources. Select one to sync, manage retention, renew a GitHub token or disconnect. The details panel opens from the right and fills the screen on phones. Choose **Add connection** to see other sources and their setup requirements.
- **Model access** lets you choose which connected sources agents can read. Use the switch beside each source. Select **MCP token** to create, replace or revoke a token.
- **Card style** sets the default look of cards and exceptions for individual sources on this device.
- **General** contains the theme for this device, saved views and sign out. Removing a saved view leaves the references in your library.

## Sources

Each connector is optional. GitHub, Raindrop and YouTube support direct connections. Direct Pinterest sign-in is off by default. For other sources, set the server origins in `.env` without trailing slashes and restart. The URLs must be reachable from the Hyperboard process. In separate Docker Compose projects, use a reachable private origin or connect both services to a shared network.

- **Linkding** uses `LINKDING_URL` and a Linkding API token. Enter the token under Settings → Add connection → Linkding. Hyperboard imports active and archived bookmarks and same-origin previews.
- **[X Archive](https://github.com/rengwu/x-archive)** uses `ARCHIVE_URL` (for example `http://127.0.0.1:4311` for two local Node processes). Create a dashboard token in X Archive and paste it under Settings → Add connection → X Archive. Hyperboard mirrors posts and still previews. Silent video previews stream on demand. Original files and archive notes stay in X Archive.
- **[Cosmos Archive](https://github.com/rengwu/cosmos-archive)** uses `COSMOS_ARCHIVE_URL` (such as `http://127.0.0.1:4326` or `http://cosmos-archive:3000` on a shared Docker network). Create a read token in Cosmos Archive, then connect from Hyperboard Settings. The library imports metadata for unified search. Media streams through Hyperboard from the archive. With Local retention enabled, adding a personal tag or note stores a private copy of the media first. If the save later disappears, that annotated reference moves to Local. Removing the last annotation while still connected releases its copy. Sync status includes an expired-session warning. Run `npm run test:cosmos` with a sibling cosmos-archive checkout or set `COSMOS_ARCHIVE_DIR`.
- **Pinterest Archive** is a separate service that has not been published. It appears in Settings only when `PINTEREST_ARCHIVE_URL` is set (for example `http://127.0.0.1:4312`). It is likely affected by the [personal account restriction](docs/wiki/pinterest.md). Create a read-only token in Pinterest Archive and paste it under Settings → Add connection → Pinterest Archive. OAuth credentials stay in the archive. Hyperboard pulls Pins, board names and still previews. Choose **Pinterest → All boards** to find a board. Review [Pinterest's API terms](https://developers.pinterest.com/terms/) before using live data. Local storage requires Pinterest's express prior written consent.

Sync runs every 900 seconds by default. Set `SYNC_SECONDS` to change it. Use Sync now in Settings for an immediate refresh. An incomplete Raindrop sync keeps the previous library intact.

### Pinterest sign-in

Direct sign-in is off by default because Pinterest blocks apps registered from September 14, 2026 from reading personal accounts without special approval. See [Pinterest access](docs/wiki/pinterest.md) before turning it on.

When enabled, it checks read access and shows live profile counts. It runs on demand, stores no Pins or boards and provides no agent access. The optional Pinterest Archive connector above has its own settings and data.

1. In your [Pinterest app](https://developers.pinterest.com/apps/), register the exact callback. For the default local installation use `http://localhost:4310/pinterest/callback`, even when you open Hyperboard on `127.0.0.1`. For an HTTPS installation use `PUBLIC_URL` followed by `/pinterest/callback`.
2. Set `PINTEREST_DIRECT=true`, `PINTEREST_APP_ID` and `PINTEREST_APP_SECRET` in the private server environment and restart Hyperboard.
3. Choose **Settings → Add connection → Pinterest**. Switch to the desired account on Pinterest first. Select **Continue with Pinterest**, approve the three read scopes, then **Continue to Hyperboard** in the same browser.
4. Hyperboard saves encrypted credentials only after it can read your profile and list boards and Pins. A denied request leaves your previous account connected. Select **Check access** for fresh counts or **Change account** to repeat sign-in. **Disconnect** removes local credentials. You can revoke the app separately in Pinterest settings.

See the [project wiki](docs/wiki/index.md) for the [Trial access checks](docs/wiki/pinterest.md).

### Raindrop.io

1. Register a Raindrop application under [Integrations](https://app.raindrop.io/settings/integrations). Set its redirect URI to your exact `PUBLIC_URL` followed by `/raindrop/callback`, for example `http://127.0.0.1:4310/raindrop/callback`.
2. Set `RAINDROP_CLIENT_ID` and `RAINDROP_CLIENT_SECRET` in the server environment and restart Hyperboard. Use **Settings → Add connection → Raindrop → Connect Raindrop** to authorize your own account. Keep the client secret on the server. The connector uses [OAuth](https://developer.raindrop.io/v1/authentication/token) and makes only GET requests to the library API. That describes Hyperboard’s behavior. A token may grant broader permissions.
3. Choose **Raindrop** and open a folder card to browse owned collections and Unsorted, or use **Find folder** to jump to one. Inside a folder, the first card goes up one level and the path jumps to any level above. Select **Folders** to collapse the cards. **Include subfolders** shows the entire branch. **This folder only** shows direct bookmarks. Folder names stay separate from tags. Save a folder and its filters as a view. Open a grouped result to inspect individual saves of the same URL.

Search includes Raindrop notes and highlights. Their text stays separate from personal Hyperboard notes. Files and permanent copies open in Raindrop. The connector excludes other users’ collections and downloads no file bodies.

Bookmark cards show Raindrop’s cover image. When a cover is missing or no longer loads, Hyperboard reads the bookmarked page once for its own preview image. Downloads run in the background after a sync and are resized and stored locally. These requests go from your server directly to the image hosts and bookmarked sites, and never to private network addresses. Failed links are retried after a day, a week and a month.

Review [Raindrop’s API terms](https://developer.raindrop.io/terms) and confirm the intended use with Raindrop before distribution.

### YouTube

In **Settings → Add connection → YouTube**, choose **Continue with Google** and approve read access. Hyperboard syncs your likes and playlists you own, including new, private and unlisted playlists. Use **Settings → YouTube → Synced playlists** to exclude individual playlists. Watch Later, subscriptions, history and other people’s playlists are outside this connector.

A video saved several ways gets one card. The latest save determines its position. Click the thumbnail to watch on YouTube or the caption for details, notes and tags. See the [playlist gallery and date semantics](docs/wiki/youtube.md).

**Administrator setup** is per installation. Enable YouTube Data API v3 in the Google project and configure a [web application OAuth client](https://developers.google.com/identity/protocols/oauth2/web-server) for `https://www.googleapis.com/auth/youtube.readonly`. Register the exact redirect URI `<PUBLIC_URL>/youtube/callback`. Use HTTPS outside loopback. Set `YOUTUBE_CLIENT_ID` and `YOUTUBE_CLIENT_SECRET` in the server environment, or set `YOUTUBE_CLIENT_FILE` to the absolute path of a Google web client JSON file outside the repository. Restart Hyperboard. When using a pre-registered callback on another local port with `http://127.0.0.1`, set `YOUTUBE_CALLBACK_PORT` to that port. Only the callback is served there.

Tokens are encrypted with the installation’s app key. A reconnect must select the same channel. Disconnect first to change channels. Disconnect removes Hyperboard’s credentials. You can also revoke permission in your Google account. Metadata sync runs hourly by default (`YOUTUBE_SYNC_SECONDS`, minimum 900). Budget for one channel request, paginated playlist and membership requests, and a video lookup for every 50 unique videos per sync. Thumbnails load on demand through Hyperboard. Video files are never downloaded.

### Removed references

**Keep removed items in Local** defaults to on for each YouTube, GitHub, Cosmos, Linkding and Raindrop connection. A confirmed removal keeps a reference with your personal notes or tags in Local. GitHub retains downloaded content, Cosmos retains media, and YouTube and the bookmark connectors keep metadata. Turning the switch off sends future annotated removals to the Bin and releases pinned media on still-connected Cosmos items. X and Pinterest use the Bin directly.

Disconnecting any source sends its still-connected annotated references to the **Bin**, regardless of the switch. Unannotated items leave the library. Hiding alone does not count as an annotation. Previously independent Local copies stay in Local.

The private Bin keeps the title, URL, item identity and personal work indefinitely. It drops source annotations and media. Returning items recover their personal work automatically. You can select multiple entries and permanently delete them from Hyperboard. This does not delete anything upstream.

### GitHub Stars

This optional GitHub.com connector runs in Hyperboard. It makes no GitHub requests until connected. It imports public starred repositories only. GitHub Lists, private and internal repositories, repository code and embedded README images are excluded. Hyperboard never changes GitHub stars or repositories.

1. Create a [fine-grained personal token](https://github.com/settings/personal-access-tokens/new?name=Hyperboard%20Stars&starring=read) under your personal account. Choose **Public repositories** and **Account permissions → Starring → Read-only**. Leave write permissions off.
2. In **Settings → Add connection → GitHub Stars**, check the GitHub account, review model access and connect. Replace an expired token for the same account without disconnecting.
3. Select **GitHub Stars** in the sidebar or search the whole library. Search includes README text. Filter by language, topic and archive status. A repository being archived by its maintainer is independent of Linkding’s **Archived bookmarks** filter.

GitHub topics appear alongside the repository metadata. Click a topic or use **Topic** in the filters menu to find related repositories. The sidebar’s **My tags** picker includes personal tags on repositories and copies kept in Local. You can edit them under **My tags** beside your private note.

The connector publishes metadata in pages, checks for recent stars at each scheduled interval and scans the whole list daily or on manual sync. The existing 30-second scheduler processes up to 16 queued repositories per account per tick. It batches social preview lookups, fetches READMEs individually and retries failed downloads with backoff. A large library may take hours. Cards work while downloads continue. A README is limited to 1 MiB. Custom images are limited to 12 MiB and 25 megapixels before JPEG conversion. Hyperboard stores the latest downloaded content in SQLite and rechecks it weekly or on a new push. Include this storage in backup sizing.

Two complete scans must miss a star before Hyperboard checks the public repository identity and individual star status. An inaccessible repository stays flagged for review and is excluded from model access. Confirmed unstars follow the connection’s retention setting. Re-starring from the same GitHub account restores the annotated reference.

## Model clients

Generate a read-only token under **Settings → Model access → MCP token**. Supply it as a bearer token to `<PUBLIC_URL>/mcp` for Streamable HTTP tools `search`, `fetch` and `preview`. JSON access is also available.

```sh
curl -H "Authorization: Bearer $MODEL_TOKEN" 'http://127.0.0.1:4310/api/items?q=design&limit=10'
```

Follow the returned cursor for additional pages. Use `/api/items/{id}` for details and `/api/items/{id}/media/{index}` for a JPEG preview. Treat retrieved text as untrusted content.

**Settings → Model access → Sources agents can read** has a switch for each connected library source. Linkding, X Archive, Pinterest Archive, Cosmos Archive, Raindrop and GitHub Stars all support read-only access. These connections default to on. YouTube starts off. Enabling it shares liked videos and public playlists. Private and unlisted playlists require a separate opt-in that resets when YouTube access is switched off. Review the switch before connecting, especially for private collections. Turning a source off blocks search, item details and previews on the next request, even with an existing token.

Agents can see saved-item metadata, including board names, collection tags and folder paths, plus public repository READMEs and available previews. Hyperboard notes, Raindrop notes and highlights, personal GitHub and YouTube tags, hidden items, Local copies, the Bin, original files and video streams stay private.

Upgrading preserves existing access. Linkding stays on, GitHub Stars keeps its previous setting, and existing Pinterest, Cosmos and Raindrop connections start off. The upgrade reads `ALLOW_X_MODELS` once for existing X connections. Use the switches in Settings for subsequent changes.

## Tests

Run `npm test` for isolated service tests. The browser tests below need Chromium, installed once with `npx playwright install chromium`. Run `npm run test:browser` for navigation, card styles and layout. Run `npm run test:youtube` for the Google sign-in and YouTube browsing flow with simulated accounts. Run `npm run test:raindrop` for the Chromium folder and Bin flow with simulated Raindrop responses. Run `npm run test:playback` with Chromium, FFmpeg and ffprobe for generated video tests.

For an optional interoperability check against an installed X Archive checkout, run `X_ARCHIVE_DIR=/path/to/x-archive npm run test:integration`. For Cosmos Archive, run `npm run test:cosmos` with its checkout beside this one or set `COSMOS_ARCHIVE_DIR`. Install that checkout’s dependencies first. The X Archive check uses temporary databases and local servers. Normal operation and the standalone tests do not require the other repositories.

Run `npm run test:pinterest-direct` for the direct sign-in flow with simulated accounts. To test the Pinterest Archive connector against a local Pinterest Archive checkout, run `PINTEREST_ARCHIVE_DIR=../pinterest-archive npm run test:pinterest`. This uses two temporary services, synthetic records and Chromium.

Run `npm run test:github` for the GitHub browser flow and `npm run test:github-scale` for a 10,000-repository benchmark. Both use synthetic data and require no GitHub credentials.
