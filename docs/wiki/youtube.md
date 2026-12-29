# YouTube connector

**Status** — Implemented. Sign-in, sync, playback links, playlist navigation and sharing have been tested with simulated Google responses. The earlier live check below tested read access only.

Scope is limited to liked videos and playlists owned by the connected user. Watch Later, subscriptions, watch history and playlists owned by others are outside this first version.

## Connecting an account

The server administrator configures Google OAuth once per installation. Users connect their own channel without handling API credentials. Reconnect with the same channel, or disconnect first to change accounts.

Go to **Settings → Add connection → YouTube → Continue with Google**, choose an account and approve read access. Use **Reconnect** if access expires.

Sync runs hourly by default. Choose **Sync now** for an immediate refresh or **Synced playlists** to exclude playlists. A failed page leaves the last completed import intact.

## Library behavior

- **Playlist selection.** Sync all current and future playlists the user owns, including private and unlisted ones, unless the user excludes them. A newly created playlist should appear without a trip to Settings.
- **One card per video.** Show a Liked badge when applicable and keep every synced playlist membership. The same notes and tags follow the video wherever it appears. Count it once in [All references](library-navigation.md).
- **Latest save first.** Adding a video to a playlist today brings it back to the top even if the user liked it last year. The upload date and the time Hyperboard ran its sync do not count as saves.
- **Last removal.** Keep the video in YouTube while it has a like or any synced playlist membership. Once the last save disappears, keep a private reference in Local if the user added notes or personal tags. Preserve those annotations.

## Video cards

Use the **thumbnail with caption** layout selected in the visual review for both All references and YouTube. Show the duration on the thumbnail. Keep the title, YouTube icon, channel name and latest save date visible below the image. A video saved in several places still gets one card.

The thumbnail opens the video on YouTube in a new tab. Mark it with an external link icon. The caption, including the title, opens the video’s Hyperboard details. Show the like date and each playlist’s save date there, with a **Watch on YouTube** action. Playback stays on YouTube.

## Playlist gallery

When YouTube is the only selected source, show **All videos**, **Liked** and **Playlists** above the results. **Playlists** opens a searchable gallery. Each tile shows the playlist name, a stacked cover image and the number of videos. **Find a playlist** searches playlist names.

Choose a cover to browse its videos. Show the playlist name beside **Playlists** and scope video search to that playlist. Choose **Playlists** again to switch collections, or go straight to **Liked** or **All videos**. Browsing a playlist leaves sync and agent access settings unchanged.

![Selected YouTube gallery design with a search field and 11 sample playlists](attachments/youtube-playlist-gallery.png)

The preview uses sample playlists and photos from Unsplash.

## Agent access

Sync and sharing are separate choices. YouTube starts with model access off. Turning it off also resets the private playlist permission. When the user enables YouTube in Model access, agents can read metadata from likes and public playlists. Sharing private and unlisted playlists requires a separate opt-in. Personal notes and tags stay private.

For example, a public video saved only in a private playlist stays out of agent results by default. If the user also likes it, agents with YouTube access can find the video through the like. The private playlist name and membership remain hidden until the user opts in.

## Read-only account check

On December 23, 2026, a consenting user authorized a one-time local test through the [browser handoff](handoffs.md). The test requested only `youtube.readonly`. It followed the [channel's Liked videos playlist](https://developers.google.com/youtube/v3/docs/channels) and every [owned playlist](https://developers.google.com/youtube/v3/docs/playlists/list) to the end of pagination. Counts matched the API totals, including the independent liked-video count. The test imported no items, persisted no user tokens and shared no library data with agents.

Every entry had a playlist timestamp. Where a video publication date was also available, the two dates differed. Some entries lacked a publication date for comparison. [YouTube's playlist item reference](https://developers.google.com/youtube/v3/docs/playlistItems) says `snippet.publishedAt` normally records when an item joined a playlist, with a fallback to the video's publication or creation time. Treat it as the best available like date in Liked videos. Exact click times are unverified.

The connector keeps the like date and each playlist addition date separately so a later save can update the feed order while preserving the earlier like date. The one-time check did not test background token renewal or removal handling.
