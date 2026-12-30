import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { create } from '../server.js'
import { secret } from '../store.js'

export function save(id, folder, props = {}) {
  return {
    _id: id,
    collection: { $id: folder },
    link: 'https://example.org/' + id,
    type: 'article',
    title: 'Reading ' + id,
    tags: [],
    created: new Date(id * 10000).toISOString(),
    highlights: [],
    ...props,
  }
}
export async function raindropFixture(t) {
  const mock = {
    user: 42,
    calls: [],
    rows: [
      save(1, 1, { tags: ['type'], note: 'Source commentary', important: true }),
      save(2, 4, { link: 'https://example.org/1', highlights: undefined }),
      save(3, -1, { title: 'Uploaded reference', file: { name: 'report.pdf' } }),
      save(4, 5, { title: 'Shared content' }),
      save(5, 6, { title: 'Letterforms' }),
    ],
  }
  const folder = (_id, title, parent) => ({
    _id,
    title,
    parent: parent ? { $id: parent } : null,
    count: mock.rows.filter((b) => b.collection.$id === _id).length,
    access: { level: _id === 5 ? 3 : 4 },
    user: { $id: mock.user },
  })
  const requestRaindrop = async (url, opts) => {
    const { pathname, searchParams, origin } = new URL(url)
    mock.calls.push(pathname)
    assert.equal(opts.redirect, 'error')
    if (pathname === '/v1/oauth/access_token') {
      assert.equal(origin, 'https://api.raindrop.io')
      assert.equal(opts.method, 'POST')
      const params = JSON.parse(opts.body)
      assert.equal(params.client_secret, 'appsecret')
      if (params.grant_type === 'refresh_token') assert.equal(params.refresh_token, 'refresh')
      else assert.equal(params.code, 'grant')
      return Response.json({ access_token: 'private', refresh_token: 'refresh', expires_in: 7200 })
    }
    assert.equal(origin, 'https://api.raindrop.io')
    assert.equal(opts.method, 'GET')
    assert.equal(opts.headers.Authorization, 'Bearer private')
    const page = Number(searchParams.get('page'))
    const entries = mock.rows
    const result = {
      '/user': {
        user: {
          _id: mock.user,
          fullName: 'Test Reader',
          groups: [{ title: 'Work', collections: [1] }],
        },
      },
      '/collections': { items: [folder(1, mock.title || 'Project'), folder(5, 'Shared')] },
      '/collections/childrens': {
        items: [
          folder(2, 'Planning', mock.parent || 1),
          folder(3, '2026', 2),
          folder(4, 'Reading', 3),
          folder(6, 'Reading', 1),
        ],
      },
      '/raindrops/0': { count: entries.length, items: entries.slice(page * 50, page * 50 + 50) },
      '/highlights': {
        items: [{ raindropRef: 2, text: 'A luminous page', note: 'margin', color: 'blue' }],
      },
      '/user/stats': {
        items: [
          { _id: 0, count: entries.length },
          { _id: -1, count: entries.filter((r) => r.collection.$id === -1).length },
        ],
      },
    }[pathname.replace('/rest/v1', '')]
    assert.ok(result, pathname)
    return mock.intercept?.(pathname, page, result) || Response.json({ result: true, ...result })
  }
  // Tests never reach the network. Add entries to mock.web to serve covers and pages.
  mock.web = {}
  mock.fetched = []
  const requestCover = async (url) => {
    mock.fetched.push(url)
    if (!mock.web[url]) throw new Error('Not found')
    return { url, body: Buffer.from(mock.web[url]) }
  }
  const env = {
    PUBLIC_URL: 'http://127.0.0.1',
    DATA_DIR: mkdtempSync(tmpdir() + '/hb-rd-'),
    APP_KEY: secret(),
    RAINDROP_CLIENT_ID: 'app',
    RAINDROP_CLIENT_SECRET: 'appsecret',
  }
  const service = create(env, { requestRaindrop, requestCover })
  const { s, jobs } = service
  const server = service.app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = (env.PUBLIC_URL += ':' + server.address().port)
  s.run("INSERT INTO users VALUES(1,'reader','unused')")
  const cookie = s.issue(1, 'session'),
    model = s.issue(1, 'model')
  const api = (path, body, token) =>
    fetch(base + path, {
      redirect: 'manual',
      method: body ? 'POST' : 'GET',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: 'Bearer ' + token } : { cookie: 'cp_collection=' + cookie }),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
  const connect = async (models = true) => {
    const first = await api('/raindrop/connect?models=' + Number(models))
    const location = new URL(first.headers.get('location'))
    assert.equal(location.origin, 'https://raindrop.io')
    assert.equal(location.searchParams.get('redirect_uri'), base + '/raindrop/callback')
    const callback = '/raindrop/callback?code=grant&state=' + location.searchParams.get('state')
    const response = await api(callback)
    assert.equal(response.headers.get('location'), '/?raindrop=connected')
    while (jobs.running(1, 'raindrop') || jobs.covers.running(1)) await new Promise((r) => setTimeout(r, 5))
    assert.equal(s.get("SELECT message FROM sources WHERE source='raindrop'").message, 'Up to date')
    return callback
  }
  t.after(() => {
    server.close()
    server.closeAllConnections()
    s.db.close()
    rmSync(env.DATA_DIR, { recursive: true, force: true })
  })
  return {
    ...service,
    mock,
    base,
    cookie,
    api,
    model,
    connect,
    json: async (path) => (await api(path)).json(),
    sync: async () => {
      await jobs.sync(1, 'raindrop')
      while (jobs.covers.running(1)) await new Promise((r) => setTimeout(r, 5))
    },
  }
}
