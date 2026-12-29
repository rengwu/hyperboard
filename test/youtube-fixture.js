import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import sharp from 'sharp'
import { create } from '../server.js'
import { secret } from '../store.js'

export async function youtubeFixture(t, options = {}) {
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  const env = { PUBLIC_URL: base, DATA_DIR: mkdtempSync(tmpdir() + '/hb-yt-'), APP_KEY: secret(),
    YOUTUBE_CLIENT_ID: 'client', YOUTUBE_CLIENT_SECRET: 'client-secret', ...options }
  const mock = {
    channel: 'channel1', refreshes: 0, calls: [], pageSize: 1,
    playlists: [['design', 'Design', 'public'], ['film', 'Film', 'private'], ['other', 'Drafts', 'unlisted']],
    saves: { LL: [['water', 1], ['city', 2]], design: [['water', 3], ['logo', 4]],
      film: [['water', 6], ['noir', 5]], other: [['demo', 7]] },
  }
  const thumb = await sharp({ create: { width: 480, height: 360, channels: 3, background: '#36536f' } }).jpeg().toBuffer()
  async function requestYoutube(url, opts) {
    const u = new URL(url)
    assert.equal(opts.redirect, 'error')
    if (u.hostname === 'oauth2.googleapis.com') {
      assert.equal(opts.body.get('client_secret'), 'client-secret')
      if (opts.body.has('code')) {
        assert.ok(opts.body.get('code_verifier'))
        assert.equal(opts.body.get('redirect_uri'), base + '/youtube/callback')
        return Response.json({ access_token: 'private-access', refresh_token: 'private-refresh', expires_in: 3600 })
      }
      mock.refreshes++
      assert.equal(opts.body.get('refresh_token'), 'private-refresh')
      if (mock.expired) return Response.json({ error: 'invalid_grant' }, { status: 400 })
      return Response.json({ access_token: 'private-renewed', expires_in: 3600 })
    }
    if (u.hostname === 'i.ytimg.com') {
      assert.equal(opts.headers, undefined)
      return new Response(thumb, { headers: { 'content-type': 'image/jpeg' } })
    }
    assert.equal(u.hostname, 'www.googleapis.com')
    assert.match(opts.headers.Authorization, /^Bearer private-/)
    const path = u.pathname.split('/').at(-1)
    const q = u.searchParams
    mock.calls.push(path)
    if (path === 'channels') return Response.json({ items: [{ id: mock.channel, snippet: { title: 'Hyperboard' },
      contentDetails: { relatedPlaylists: { likes: 'LL' } } }] })
    if (path === 'videos') return Response.json({ items: q.get('id').split(',').map(id => ({
      id, snippet: { title: 'Study of ' + id, channelTitle: 'Studio', description: 'Making a video' },
      contentDetails: { duration: 'PT1H2M3S' },
    })) })
    const list = q.get('playlistId')
    if (path === 'playlists') assert.equal(q.get('mine'), 'true')
    const all = path === 'playlists' ? mock.playlists.map(([id, title, privacyStatus]) => ({
      id, snippet: { title, channelId: mock.channel }, status: { privacyStatus },
    })) : mock.saves[list].map(([videoId, day], i) => ({
      id: 'item-' + i, snippet: { publishedAt: new Date(Date.UTC(2026, 0, day)).toISOString() },
      contentDetails: { videoId },
    }))
    const offset = Number(q.get('pageToken') || 0)
    return Response.json({ items: all.slice(offset, offset + mock.pageSize), pageInfo: { totalResults: all.length },
      nextPageToken: offset + mock.pageSize < all.length && mock.truncate !== list ? String(offset + mock.pageSize) : undefined })
  }
  const { app, s, jobs } = create(env, { requestYoutube })
  server.on('request', app)
  t.after(() => {
    server.close()
    server.closeAllConnections()
    s.db.close()
    rmSync(env.DATA_DIR, { recursive: true, force: true })
  })
  s.run("INSERT INTO users VALUES(1,'reader','unused')")
  const cookie = s.issue(1, 'session')
  const model = s.issue(1, 'model')
  const api = (path, body, headers = { cookie: 'cp_collection=' + cookie }) => fetch(base + path, {
    method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...headers },
    redirect: 'manual', body: body ? JSON.stringify(body) : undefined,
  })
  const agent = path => api(path, null, { authorization: 'Bearer ' + model })
  async function start() {
    const { url } = await (await api('/youtube/start', {})).json()
    const u = new URL(url)
    assert.equal(u.origin, 'https://accounts.google.com')
    assert.equal(u.searchParams.get('scope'), 'https://www.googleapis.com/auth/youtube.readonly')
    assert.equal(u.searchParams.get('access_type'), 'offline')
    assert.ok(!u.searchParams.has('client_secret'))
    return '/youtube/callback?code=code&state=' + u.searchParams.get('state')
  }
  async function settled() {
    for (let i = 0; i < 100 && jobs.running(1, 'youtube'); i++) await wait(5)
    assert.equal(jobs.running(1, 'youtube'), false)
  }
  async function connect() {
    const result = await api(await start())
    assert.equal(result.headers.get('location'), base + '/?page=settings&youtube=connected')
    await settled()
    assert.equal(s.get("SELECT message FROM sources WHERE source='youtube'").message, 'Up to date')
  }
  return { s, jobs, api, agent, start, connect, cookie, mock, base, settled }
}
