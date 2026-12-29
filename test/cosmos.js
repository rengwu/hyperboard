import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { create } from '../server.js'
import { password, secret, hash } from '../store.js'

const dir = resolve(process.env.COSMOS_ARCHIVE_DIR || '../cosmos-archive')
const { create: archive } = await import(pathToFileURL(dir + '/server.js'))
test('Cosmos to Hyperboard, collection filters, private media, annotations and offline retention', async (t) => {
  const root = mkdtempSync(tmpdir() + '/hb-cosmos-')
  const env = { PUBLIC_URL: 'http://127.0.0.1', DATA_DIR: root + '/ca', ARCHIVE_PASSWORD: secret() }
  const a = archive(env)
  const token = secret()
  a.s.set('token', hash(token))
  const group = { id: '1001', name: 'Studio wall', private: true }
  const make = (i) => ({
    id: String(i),
    title: 'Sunset ' + i,
    text: 'Orange',
    link: '',
    url: 'https://www.cosmos.so/e/' + i,
    collections: [group.id],
    tags: [group.name],
    kinds: ['save'],
    savedAt: new Date().toISOString(),
    media: [
      {
        key: hash(String(i)),
        type: 'image',
        mime: 'image/jpeg',
        alt: 'Blue',
        preview: true,
        original: true,
      },
    ],
  })
  const files = new Array(3).fill(null).map((_, i) => make(i + 110))
  const image = await sharp({ create: { width: 20, height: 30, channels: 3, background: '#74aaff' } })
    .jpeg()
    .toBuffer()
  mkdirSync(root + '/ca/media')
  for (const p of files)
    for (const ext of ['', '.jpg']) writeFileSync(root + '/ca/media/' + p.media[0].key + ext, image)
  a.s.publish('test', [group], files)
  a.server.listen(0, '127.0.0.1')
  await once(a.server, 'listening')
  const henv = {
    PUBLIC_URL: 'http://127.0.0.1',
    DATA_DIR: root + '/hb',
    APP_KEY: secret(),
    COSMOS_ARCHIVE_URL: 'http://127.0.0.1:' + a.server.address().port,
  }
  const h = create(henv)
  const server = h.app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = (henv.PUBLIC_URL += ':' + server.address().port)
  t.after(async () => {
    for (const srv of [a.server, server]) {
      srv.close()
      srv.closeAllConnections()
    }
    a.s.db.close()
    h.s.db.close()
    rmSync(root, { recursive: true, force: true })
  })
  h.s.run('INSERT INTO users VALUES(1,?,?)', 'tester', password('test-password'))
  const cookie = 'cp_collection=' + h.s.issue(1, 'session')
  const model = { authorization: 'Bearer ' + h.s.issue(1, 'model') }
  const get = (path, headers = { cookie }) => fetch(base + path, { headers })
  const post = (path, body) =>
    fetch(base + path, {
      method: 'POST',
      headers: { cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  assert.equal((await post('/connect', { source: 'cosmos', token })).status, 200)
  for (let i = 0; i < 100 && h.jobs.running(1, 'cosmos'); i++)
    await new Promise((r) => setTimeout(r, 20))
  const results = await (await get('/api/items?q=orange&collection=1001')).json()
  assert.equal(results.total, 3)
  const [one, two, three] = results.items
  const media = (id) => '/api/items/' + id + '/media/0'
  assert.equal((await get(media(one.id))).status, 200)
  assert.equal((await get(media(one.id), { cookie, range: 'bytes=0-10' })).status, 206)
  assert.deepEqual(Buffer.from(await (await get(media(one.id), model)).arrayBuffer()), image)
  assert.equal((await get(media(one.id) + '?original=1', model)).status, 403)
  assert.equal((await get(media(one.id) + '/motion', model)).status, 403)
  const preview = async () => (await (await fetch(base + '/mcp', {
    method: 'POST',
    headers: { ...model, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'preview', arguments: { id: one.id, index: 0 } },
    }),
  })).json()).result
  assert.deepEqual(Buffer.from((await preview()).content[0].data, 'base64'), image)
  assert.equal((await (await get('/api/items?collection=1001', model)).json()).total, 3)
  await post('/source', { source: 'cosmos', models: false })
  assert.equal((await preview()).isError, true)
  assert.equal((await get(media(one.id), model)).status, 404)
  assert.equal((await (await get('/api/items', model)).json()).total, 0)
  await post('/source', { source: 'cosmos', models: true })
  assert.equal(existsSync(root + '/hb/media/1/local'), false)
  a.s.set('expired', true)
  await h.jobs.sync(1, 'cosmos')
  const browser = await chromium.launch()
  try {
    const p = await browser.newPage()
    p.setDefaultTimeout(4500)
    await p
      .context()
      .addCookies([{ name: 'cp_collection', url: base, value: cookie.slice(cookie.indexOf('=') + 1) }])
    await p.goto(base)
    await p.locator('#reconnect').waitFor()
    await p.click('[data-tab=cosmos]')
    await p.click('[data-picker=collection]')
    await p.locator('#options button').filter({ hasText: 'Studio wall' }).first().click()
    await p.locator('article img').first().waitFor()
    assert.equal(await p.locator('article').count(), 3)
    assert.equal(new URL(p.url()).searchParams.get('collection'), '1001')
  } finally {
    await browser.close()
  }
  assert.equal((await post('/edit', { ids: [one.id], note: 'keep this' })).status, 200)
  assert.equal((await post('/edit', { ids: [two.id], add: 'keep' })).status, 200)
  const keep = async (keepLocal) => {
    const r = await post('/source', { source: 'cosmos', keepLocal })
    assert.equal(r.status, 200)
  }
  const copy = root + '/hb/media/1/local/' + files.find((f) => f.id === one.cosmosId).media[0].key
  assert(existsSync(copy))
  await keep(false)
  assert(!existsSync(copy))
  a.s.publish('test', [], [])
  await h.jobs.sync(1, 'cosmos')
  assert.equal((await (await get('/api/items?source=bin')).json()).total, 2)
  assert.equal((await get(media(one.id))).status, 404)
  a.s.publish('test', [group], files)
  await h.jobs.sync(1, 'cosmos')
  assert.equal((await (await get('/api/items/' + one.id)).json()).note, 'keep this')
  assert(!existsSync(copy))
  await keep(true)
  assert(existsSync(copy))
  a.s.publish('test', [], [])
  rmSync(root + '/ca/media', { recursive: true })
  await h.jobs.sync(1, 'cosmos')
  const kept = await (await get('/api/items?source=local')).json()
  assert.equal(kept.total, 2)
  assert.equal(kept.items.find((p) => p.id === one.id).note, 'keep this')
  assert.equal((await get('/api/items/' + three.id)).status, 404)
  assert.equal((await get(media(one.id), model)).status, 404)
  assert.equal((await post('/source', { source: 'cosmos', disconnect: true })).status, 200)
  assert.deepEqual(Buffer.from(await (await get(media(one.id) + '?original=1')).arrayBuffer()), image)
  assert.equal((await get(media(two.id))).status, 200)
})
