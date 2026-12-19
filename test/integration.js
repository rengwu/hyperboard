import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

assert(process.env.X_ARCHIVE_DIR, 'Set X_ARCHIVE_DIR to the X Archive checkout')
const { create: createArchive } = await import(pathToFileURL(resolve(process.env.X_ARCHIVE_DIR, 'server.js')))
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
  const service = (mode === 'archive' ? createArchive : create)(env, deps)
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
test('archive changes flow into a second independent service, including hide and restore', async (t) => {
  const archive = await fixture(t, 'archive')
  const { s, jobs } = await fixture(t)
  const token = archive.s.issue(1, 'mirror')
  archive.s.put(1, 'x', '9000000000000000001', item)
  archive.s.put(2, 'x', '222', item)
  s.source(1, 'x', { base: archive.base, token })
  const sync = () => jobs.sync(1, 'x')
  await sync()
  await sync()
  assert.equal(s.search(1).total, 1)
  s.edit(1, [1], { add: 'Owned' })
  archive.s.edit(1, [1], { hidden: true })
  await sync()
  assert.equal(s.search(1).total, 0)
  archive.s.edit(1, [1], { hidden: false })
  await sync()
  assert.equal(s.search(1, { tag: 'Owned' }).total, 1)
  assert.equal((await archive.api('/api/items', null, token)).status, 403)
  assert.equal((await archive.api('/v1/changes')).status, 403)
})
test('media stays private, mirrors as a preview and is purged on withdrawal', async (t) => {
  const { mkdirSync, existsSync, writeFileSync } = await import('node:fs')
  const { mediaPath } = await import('../sync.js')
  const sharp = (await import('sharp')).default
  const archive = await fixture(t, 'archive')
  const library = await fixture(t, 'collection', { ALLOW_X_MODELS: 'true' })
  const key = 'a'.repeat(64)
  mkdirSync(mediaPath(archive.s, 1, 'x', ''), { recursive: true })
  writeFileSync(
    mediaPath(archive.s, 1, 'x', key),
    await sharp({ create: { width: 32, height: 32, channels: 3, background: '#123456' } })
      .jpeg()
      .toBuffer(),
  )
  archive.s.put(1, 'x', '200', { ...item, media: [{ type: 'image', preview: key, original: key }] })
  library.s.source(1, 'x', { base: archive.base, token: archive.s.issue(1, 'mirror') })
  await library.jobs.sync(1, 'x')
  const p = library.s.search(1).items[0]
  const file = mediaPath(library.s, 1, 'x', p.media[0].preview)
  assert.ok(existsSync(file))
  assert.equal(p.media[0].original, undefined)
  const token = library.s.issue(1, 'model')
  assert.equal((await library.api('/api/items/1/media/0', null, token)).status, 200)
  assert.equal(
    (await library.api('/api/items/1/media/0', null, library.s.issue(2, 'model'))).status,
    404,
  )
  const r = await library.api(
    '/mcp',
    {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'preview', arguments: { id: p.id, index: 0 } },
    },
    token,
  )
  assert.equal((await r.json()).result.content[0].type, 'image')
  archive.s.edit(1, [1], { hidden: true })
  await library.jobs.sync(1, 'x')
  assert.equal(existsSync(file), false)
  assert.equal((await library.api('/api/items/1/media/0', null, token)).status, 404)
})
