import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import express from 'express'
import { create } from '../server.js'
import { secret, password } from '../store.js'

const item = {
  title: 'Blue forms',
  url: 'https://example.org',
  text: 'Rotating circles',
  tags: ['print'],
  media: [],
  kinds: ['bookmark'],
}
async function listen(t, app) {
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  return 'http://127.0.0.1:' + server.address().port
}
async function fixture(t, mode = 'collection', options = {}, deps) {
  const dir = mkdtempSync(tmpdir() + '/refs-test-')
  const env = {
    MODE: mode,
    APP_KEY: secret(),
    PUBLIC_URL: 'http://localhost',
    DATA_DIR: dir,
    ...options,
  }
  const service = create(env, deps)
  const { s } = service
  t.after(() => {
    s.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const base = await listen(t, service.app)
  s.run('INSERT INTO users VALUES(1,?,?)', 'user', password('demo-password'))
  const session = s.issue(1, 'session')
  const api = (path, body, token) =>
    fetch(base + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        ...(token ? { Authorization: 'Bearer ' + token } : { Cookie: 'cp_' + mode + '=' + session }),
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: body ? JSON.stringify(body) : undefined,
    })
  return { ...service, base, api, env }
}
test('owner isolation, read scopes, atomic bulk edits, stable pagination and search', async (t) => {
  const { s, api } = await fixture(t)
  s.put(1, 'linkding', 1, item)
  s.put(2, 'linkding', 1, { ...item, title: 'Another owner' })
  s.put(1, 'x', '987654321987654321', { ...item, title: 'X entry' })
  const token = s.issue(1, 'model')
  assert.equal((await api('/api/items/2')).status, 404)
  assert.equal((await api('/edit', { ids: [1, 2], hidden: true })).status, 404)
  assert.equal((await api('/edit', { ids: [1], add: 'Art', note: 'private' })).status, 200)
  const page = await (await api('/api/items?limit=1')).json()
  assert.equal(page.total, 2)
  const next = await (await api('/api/items?cursor=' + page.cursor)).json()
  assert.notEqual(page.items[0].id, next.items[0].id)
  assert.equal((await api('/edit', { ids: [1], hidden: true }, token)).status, 403)
  assert.equal((await api('/api/items/3', null, token)).status, 404)
  assert.equal((await api('/api/items/1', null, token).then((r) => r.json())).note, undefined)
  assert.equal((await api('/api/items?q=rot+Art', null, token).then((r) => r.json())).total, 1)
  assert.equal((await api('/api/items', null, token).then((r) => r.json())).total, 1)
  await api('/key', { revoke: true })
  assert.equal((await api('/api/items', null, token)).status, 401)
})
test('partial Linkding refresh leaves complete data and annotations in place', async (t) => {
  const app = express()
  let fail = false,
    results = [{ id: 7, title: 'Saved', url: item.url, tag_names: ['inspo'] }]
  app.get('/api/bookmarks/', (req, res) => res.json({ count: results.length, next: null, results }))
  app.get('/api/bookmarks/archived/', (req, res) =>
    fail ? res.sendStatus(500) : res.json({ count: 0, results: [] }),
  )
  const { s, jobs } = await fixture(t)
  s.source(1, 'linkding', { base: await listen(t, app), token: 'test' })
  await jobs.sync(1, 'linkding')
  s.edit(1, [1], { add: 'draft' })
  results = []
  fail = true
  await jobs.sync(1, 'linkding')
  assert.equal(s.search(1, { tag: 'draft' }).total, 1)
  fail = false
  await jobs.sync(1, 'linkding')
  assert.equal(s.search(1).total, 0)
  assert.equal(s.search(1, { source: 'local', tag: 'draft' }, true).total, 1)
  results = [{ id: 7, title: 'Restored', url: item.url, tag_names: [] }]
  await jobs.sync(1, 'linkding')
  assert.equal(s.search(1, { source: 'linkding', tag: 'draft' }, true).items[0].id, 1)
})
test('MCP lists and calls read-only tools', async (t) => {
  const { s, api } = await fixture(t)
  s.put(1, 'linkding', 1, item)
  const key = s.issue(1, 'model')
  async function rpc(method, params = {}) {
    const r = await api('/mcp', { jsonrpc: '2.0', id: 1, method, params }, key)
    assert.equal(r.status, 200)
    return (await r.json()).result
  }
  const list = await rpc('tools/list')
  assert.deepEqual(
    list.tools.map((t) => t.name),
    ['search', 'fetch', 'preview'],
  )
  const result = await rpc('tools/call', { name: 'search', arguments: { q: 'forms' } })
  assert.equal(JSON.parse(result.content[0].text).items[0].title, item.title)
})
test('restart preserves local edits and encrypted connection state', async (t) => {
  const { s, env } = await fixture(t)
  s.put(1, 'linkding', 1, item)
  s.edit(1, [1], { note: 'survives restart' })
  s.source(1, 'linkding', { token: 'private credential' })
  assert.equal(s.get('SELECT config FROM sources').config.includes('private credential'), false)
  const reopened = create(env)
  assert.equal(reopened.s.source(1, 'linkding').token, 'private credential')
  assert.equal(reopened.s.search(1, {}, true).items[0].note, 'survives restart')
  reopened.s.db.close()
})

test('X Archive connection handles a removal on the next page', async (t) => {
  const { s, jobs } = await fixture(t)
  const archive = express()
  archive.get('/v1/changes', (req, res) => {
    assert.equal(req.get('authorization'), 'Bearer dashboard')
    const cursor = Number(req.query.cursor)
    res.json({
      cursor: cursor + 1, more: false,
      items: [cursor ? { id: 7, removed: true } : { id: 7, payload: item }],
    })
  })
  s.source(1, 'x', { base: await listen(t, archive), token: 'dashboard' })
  await jobs.sync(1, 'x')
  assert.equal(s.search(1).total, 1)
  s.edit(1, [1], { note: 'Personal' })
  await jobs.sync(1, 'x')
  assert.equal(s.search(1).total, 0)
  const saved = s.search(1, { source: 'bin' }, true).items[0]
  assert.equal(saved.note, 'Personal')
  assert.equal(saved.text, undefined)
  assert.equal(s.search(2, { source: 'bin' }, true).total, 0)
  assert.throws(() => s.deleteBin(2, [1]))
})

test('Pinterest boards and search stay private across sync and disconnect', async t => {
  const archive = express()
  const board = { name: 'Posters', id: '9123456789012345678' }
  const pin = { ...item, boardName: board.name, boardId: board.id, kinds: ['pin'] }
  archive.get('/v1/changes', (req, res) => {
    assert.equal(req.get('authorization'), 'Bearer private')
    res.json({ boards: [board], cursor: 1, more: false,
      items: req.query.cursor === '0' ? [{ id: 1, payload: pin }] : [] })
  })
  const { api, s, jobs } = await fixture(t, 'collection', {
    PINTEREST_ARCHIVE_URL: await listen(t, archive), ALLOW_X_MODELS: 'true',
  })
  const source = 'pinterest'
  assert.equal((await api('/connect', { source, token: 'private' })).status, 200)
  for (let i = 0; i < 100 && jobs.running(1, source); i++) await new Promise(r => setTimeout(r, 10))
  assert.deepEqual((await (await api('/me')).json()).boards, [board])
  const result = await (await api('/api/items?q=posters&board=' + board.id)).json()
  assert.equal(result.total, 1)
  assert.equal(result.items[0].source, source)
  const token = s.issue(1, 'model')
  assert.equal((await (await api('/api/items', null, token)).json()).total, 0)
  assert.equal((await api('/api/items/' + result.items[0].id, null, token)).status, 404)
  assert.equal((await api('/source', { source, disconnect: true })).status, 200)
  assert.deepEqual((await (await api('/me')).json()).boards, [])
  assert.equal((await (await api('/api/items')).json()).total, 0)
})
