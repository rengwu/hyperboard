import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { check, secret } from './store.js'

const scope = 'https://www.googleapis.com/auth/youtube.readonly'
const reconnect = 'YouTube access expired · Reconnect YouTube'
const incomplete = 'YouTube returned an incomplete library · Try syncing again'
const validId = id => typeof id === 'string' && /^[\w-]{1,200}$/.test(id)

export function youtubeClient(env) {
  const web = env.YOUTUBE_CLIENT_FILE
    ? JSON.parse(readFileSync(env.YOUTUBE_CLIENT_FILE, 'utf8')).web
    : { client_id: env.YOUTUBE_CLIENT_ID, client_secret: env.YOUTUBE_CLIENT_SECRET }
  if (!web?.client_id || !web.client_secret) return
  const origin = new URL(env.PUBLIC_URL)
  const redirect = new URL('/youtube/callback', origin)
  if (env.YOUTUBE_CALLBACK_PORT) {
    check(origin.hostname === '127.0.0.1' && origin.protocol === 'http:' &&
      /^[1-9]\d{0,4}$/.test(env.YOUTUBE_CALLBACK_PORT) && Number(env.YOUTUBE_CALLBACK_PORT) <= 65535,
      'Expected a local YouTube callback port')
    redirect.port = env.YOUTUBE_CALLBACK_PORT
  }
  check(origin.protocol === 'https:' || ['127.0.0.1', 'localhost'].includes(origin.hostname),
    'YouTube sign-in requires HTTPS or localhost')
  return { client_id: web.client_id, client_secret: web.client_secret, redirect_uri: redirect.href }
}

// A local Google client may already have a different loopback port registered.
// Serve only the callback there. The session cookie is scoped to the same host.
export function listenYoutubeCallback(app, env) {
  const client = youtubeClient(env)
  if (!client) return
  const redirect = new URL(client.redirect_uri)
  if (redirect.origin === env.PUBLIC_URL) return
  return createServer((req, res) => {
    if (req.method !== 'GET' || req.headers.host !== redirect.host ||
        req.url.split('?')[0] !== redirect.pathname) return res.writeHead(404).end()
    app(req, res)
  }).listen(Number(redirect.port), '127.0.0.1')
}

async function exchange(client, params, request) {
  check(client, 'YouTube isn’t available on this server yet.')
  const response = await request('https://oauth2.googleapis.com/token', {
    method: 'POST', body: new URLSearchParams({ ...client, ...params }),
    redirect: 'error', signal: AbortSignal.timeout(20000),
  })
  const data = await response.json()
  check(response.ok && data.access_token && data.expires_in > 0 &&
    (!data.scope || data.scope.split(' ').includes(scope)) &&
    (data.refresh_token || params.refresh_token), data.error === 'invalid_grant' ? reconnect :
      'Couldn’t renew YouTube access · Try again later')
  return { access: data.access_token, refresh: data.refresh_token || params.refresh_token,
    expires: Date.now() + data.expires_in * 1000 }
}

function reader(config, request, refresh) {
  return async function read(path, params) {
    if (refresh && config.expires < Date.now() + 60000) await refresh()
    const call = () => request('https://www.googleapis.com/youtube/v3/' + path + '?' +
      new URLSearchParams(params), {
      headers: { Authorization: 'Bearer ' + config.access },
      redirect: 'error', signal: AbortSignal.timeout(30000),
    })
    let response = await call()
    if (response.status === 401 && refresh) {
      await response.body?.cancel()
      await refresh()
      response = await call()
    }
    const result = await response.json()
    const reason = result?.error?.errors?.[0]?.reason
    if (response.status === 429 || /quotaExceeded|dailyLimitExceeded/.test(reason))
      throw Object.assign(new Error('YouTube request limit reached · Retrying later'),
        { status: 429, retry: Date.now() + 3600000 })
    check(response.status !== 401 && reason !== 'insufficientPermissions', reconnect)
    check(response.ok && Array.isArray(result?.items), incomplete)
    return result
  }
}

async function channel(read) {
  const { items } = await read('channels', { part: 'id,snippet,contentDetails', mine: 'true' })
  const channel = items[0], likes = channel?.contentDetails?.relatedPlaylists?.likes
  check(validId(channel?.id) && validId(likes), 'No YouTube channel found')
  return { channel: channel.id, account: channel.snippet.title, likes }
}

export function installYoutube(app, s, jobs, env, request) {
  const client = youtubeClient(env)
  const pending = new Map()
  const cancel = owner => pending.delete(owner)
  if (!client) return { enabled: false, cancel }
  app.post('/youtube/start', (req, res) => {
    const state = secret(), verifier = secret()
    for (const [owner, flow] of pending) if (flow.until < Date.now()) cancel(owner)
    pending.set(req.owner, { state, verifier, session: req.auth.digest, until: Date.now() + 600000 })
    res.json({ url: 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
      client_id: client.client_id, redirect_uri: client.redirect_uri, state, scope,
      response_type: 'code', access_type: 'offline', prompt: 'select_account consent',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    }) })
  })
  app.get('/youtube/callback', async (req, res) => {
    const { owner, query } = req
    const flow = pending.get(owner)
    const finish = result => res.redirect(303, env.PUBLIC_URL + '/?page=settings&youtube=' + result)
    if (!flow || flow.session !== req.auth.digest || flow.until < Date.now() ||
        !flow.state || flow.state !== query.state) return finish('expired')
    delete flow.state
    try {
      if (query.error || typeof query.code !== 'string' || !query.code) return finish('cancelled')
      const grant = await exchange(client, { grant_type: 'authorization_code',
        code: query.code, code_verifier: flow.verifier }, request)
      const profile = await channel(reader(grant, request))
      if (pending.get(owner) !== flow || !s.get('SELECT 1 FROM keys WHERE digest=? AND expires>?',
        flow.session, Date.now())) return finish('expired')
      const old = s.source(owner, 'youtube')
      if (old && old.channel !== profile.channel) return finish('mismatch')
      if (jobs.running(owner, 'youtube')) return finish('busy')
      s.source(owner, 'youtube', { models: false, excluded: [], playlists: [], ...old, ...profile, ...grant })
      void jobs.sync(owner, 'youtube')
      return finish('connected')
    } catch {
      return finish('error')
    } finally {
      if (pending.get(owner) === flow) cancel(owner)
    }
  })
  return { enabled: true, cancel }
}

async function pages(read, path, params) {
  const items = [], tokens = new Set(), ids = new Set()
  let pageToken = '', total
  do {
    check(!tokens.has(pageToken), incomplete)
    tokens.add(pageToken)
    const page = await read(path, { ...params, maxResults: 50, ...(pageToken ? { pageToken } : {}) })
    total ??= page.pageInfo?.totalResults
    check(Number.isSafeInteger(total) && total === page.pageInfo?.totalResults, incomplete)
    for (const item of page.items) {
      check(typeof item.id === 'string' && item.id && !ids.has(item.id), incomplete)
      ids.add(item.id)
      items.push(item)
    }
    pageToken = page.nextPageToken
    check(!pageToken || (page.items.length && typeof pageToken === 'string'), incomplete)
  } while (pageToken)
  check(total === items.length, incomplete)
  return items
}

function latest(p, includePrivate) {
  return [p.likedAt, ...p.playlists.filter(l => includePrivate || l.privacy === 'public')
    .map(l => l.savedAt)].filter(Boolean).sort().at(-1) || null
}

function save(s, owner, config, p) {
  const remote = config.channel + ':' + p.youtubeId
  p.savedAt = latest(p, true)
  p.sharedAt = p.media.length ? latest(p, false) : null
  s.put(owner, 'youtube', remote, p, false, config)
}

export async function syncYoutube(s, owner, c, env, request) {
  const read = reader(c, request, async () => {
    const tokens = await exchange(youtubeClient(env),
      { grant_type: 'refresh_token', refresh_token: c.refresh }, request)
    Object.assign(c, tokens)
    s.source(owner, 'youtube', c)
  })
  const profile = await channel(read)
  check(profile.channel === c.channel, reconnect)
  const playlists = (await pages(read, 'playlists', { part: 'id,snippet,status', mine: 'true' }))
    .map(({ id, snippet, status }) => {
      check(validId(id) && typeof snippet?.title === 'string' && snippet.channelId === c.channel &&
        ['public', 'unlisted', 'private'].includes(status?.privacyStatus), incomplete)
      return { id, title: snippet.title, privacy: status.privacyStatus }
    })
  const videos = new Map()
  const selected = playlists.filter(l => !c.excluded.includes(l.id))
  for (const list of [null, ...selected]) {
    const items = await pages(read, 'playlistItems', {
      part: 'id,snippet,contentDetails', playlistId: list?.id || profile.likes,
    })
    for (const { snippet, contentDetails } of items) {
      const id = contentDetails?.videoId || snippet?.resourceId?.videoId
      check(validId(id) && Number.isFinite(Date.parse(snippet?.publishedAt)), incomplete)
      const savedAt = new Date(snippet.publishedAt).toISOString()
      if (!videos.has(id)) videos.set(id, {
        youtubeId: id, title: snippet.title || 'Unavailable video', author: snippet.videoOwnerChannelTitle || '',
        url: 'https://www.youtube.com/watch?v=' + id, tags: [], kinds: [],
        media: [], likedAt: null, playlists: [],
      })
      const p = videos.get(id)
      if (!list) p.likedAt = !p.likedAt || p.likedAt < savedAt ? savedAt : p.likedAt
      else {
        const existing = p.playlists.find(l => l.id === list.id)
        if (!existing) p.playlists.push({ ...list, savedAt })
        else if (existing.savedAt < savedAt) existing.savedAt = savedAt
      }
    }
  }
  // A missing videos.list entry can be deleted or inaccessible. Keep its playlist
  // reference for the owner without making that placeholder available to agents.
  const ids = [...videos.keys()]
  for (let i = 0; i < ids.length; i += 50) {
    const batch = ids.slice(i, i + 50)
    const { items } = await read('videos', { part: 'id,snippet,contentDetails', id: batch.join(',') })
    for (const { id, snippet, contentDetails } of items) {
      check(batch.includes(id) && typeof snippet?.title === 'string', incomplete)
      Object.assign(videos.get(id), {
        title: snippet.title, author: snippet.channelTitle || '', publishedAt: snippet.publishedAt,
        text: (snippet.description || '').slice(0, 5000), duration: contentDetails?.duration,
        media: [{ type: 'video', preview: true, alt: snippet.title }],
      })
    }
  }
  // Memberships and removals are committed only after every page succeeds.
  s.transaction(() => {
    Object.assign(c, profile, { playlists })
    s.source(owner, 'youtube', c)
    for (const p of videos.values()) save(s, owner, c, p)
    for (const row of s.all("SELECT * FROM items WHERE owner=? AND source='youtube' AND removed=0", owner))
      if (!videos.has(JSON.parse(row.payload).youtubeId)) s.retire(row, c)
  })
}

export function youtubePlaylists(s, owner) {
  const c = s.source(owner, 'youtube')
  if (!c) return []
  // SQLite selects the bare cover ID from the row with the latest playlist save.
  const visible = new Map(s.all(`SELECT j.value->>'id' AS playlist, count(*) AS n,
      max(CASE WHEN json_array_length(i.payload,'$.media')>0 THEN j.value->>'savedAt' END) AS latest,
      i.id AS cover
    FROM items i, json_each(i.payload,'$.playlists') j
    WHERE i.owner=? AND i.source='youtube' AND i.removed=0 AND i.hidden=0
    GROUP BY j.value->>'id'`, owner).map(row => [row.playlist, row]))
  return c.playlists.map(l => ({ ...l, excluded: c.excluded.includes(l.id),
    count: visible.get(l.id)?.n || 0, cover: visible.get(l.id)?.latest ? visible.get(l.id).cover : undefined }))
}

export function setExclusions(s, owner, config, input) {
  const excluded = z.array(z.string().max(200)).parse(input)
  check(excluded.every(id => config.playlists.some(l => l.id === id)), 'Playlist unavailable')
  s.transaction(() => {
    config.excluded = [...new Set(excluded)]
    s.source(owner, 'youtube', config)
    for (const row of s.all("SELECT * FROM items WHERE owner=? AND source='youtube' AND removed=0", owner)) {
      const p = JSON.parse(row.payload)
      p.playlists = p.playlists.filter(l => !excluded.includes(l.id))
      if (p.likedAt || p.playlists.length) save(s, owner, config, p)
      else s.retire(row, config)
    }
  })
}

export async function youtubePreview(p, index, request) {
  check(Number(index) === 0 && p.media[0]?.preview && validId(p.youtubeId), 'Preview unavailable', 404)
  const response = await request('https://i.ytimg.com/vi/' + p.youtubeId + '/hqdefault.jpg', {
    redirect: 'error', signal: AbortSignal.timeout(12000),
  })
  check(response.ok && response.headers.get('content-type')?.startsWith('image/jpeg') &&
    Number(response.headers.get('content-length')) < 5000000, 'Preview unavailable', 404)
  return Buffer.from(await response.arrayBuffer())
}
