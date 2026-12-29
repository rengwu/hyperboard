import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { openStore, secret } from '../store.js'
import { raindropFixture } from './raindrop-fixture.js'

test('existing views keep their names and rules and get stable IDs across restarts', t => {
  const dir = mkdtempSync(tmpdir() + '/hb-views-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const key = secret()
  const old = new DatabaseSync(dir + '/collection.sqlite')
  old.exec('CREATE TABLE views(owner INTEGER,name TEXT,filters TEXT,PRIMARY KEY(owner,name))')
  const rules = JSON.stringify({ q: 'prompt', source: 'x,linkding' })
  for (const owner of [1, 2]) old.prepare('INSERT INTO views VALUES(?,?,?)').run(owner, 'prompt', rules)
  old.close()
  const read = () => {
    const s = openStore(dir, key, 'collection')
    try {
      return s.all('SELECT * FROM views ORDER BY owner')
    } finally {
      s.db.close()
    }
  }
  const views = read()
  assert.equal(views.length, 2)
  assert.notEqual(views[0].id, views[1].id)
  for (const view of views) {
    assert.ok(view.id)
    assert.equal(view.name, 'prompt')
    assert.equal(view.filters, rules)
  }
  assert.deepEqual(read(), views)
})

test('saving again preserves identity and a stale delete cannot remove a replacement', async t => {
  const { api, json, s, model } = await raindropFixture(t)
  const save = async (name, q) => (await api('/view', { name, filters: { q } })).json()
  const { id } = await save('prompt', 'prompt')
  assert.ok(id)
  const other = await save('another name', 'prompt')
  assert.notEqual(id, other.id)
  assert.equal((await save('prompt', 'new query')).id, id)
  assert.equal((await api('/view', { id }, model)).status, 403)
  s.run("INSERT INTO views(id,owner,name,filters) VALUES('other',2,'prompt','{}')")
  await api('/view', { id: 'other' })
  assert.equal(s.get('SELECT count(*) n FROM views WHERE owner=2').n, 1)
  const views = async () => (await json('/me')).views
  assert.equal(JSON.parse((await views()).find(v => v.id === id).filters).q, 'new query')
  await api('/view', { id })
  const replacement = await save('prompt', 'prompt')
  assert.notEqual(replacement.id, id)
  await api('/view', { id })
  assert.deepEqual((await views()).map(v => v.id), [other.id, replacement.id])
})

test('the items API resolves a private view by ID before applying temporary search terms', async t => {
  const { s, api, json, model } = await raindropFixture(t)
  const q = Array(12).fill('prompt').join(' ')
  const filters = { source: 'x', q }
  const { id } = await (await api('/view', { name: 'prompt', filters })).json()
  for (const [i, title] of ['prompt blue', 'prompt red', 'blue', 'prompt blue'].entries())
    s.put(1, i === 3 ? 'linkding' : 'x', i, { title, media: [], tags: [] })
  const path = '/api/items?view=' + id
  assert.equal((await json(path)).total, 2)
  const result = await json(path + '&q=blue&content=post')
  assert.deepEqual(result.items.map(i => i.title), ['prompt blue'])
  assert.equal((await api(path, null, model)).status, 403)
  s.run('UPDATE views SET owner=2 WHERE id=?', id)
  assert.equal((await api(path)).status, 404)
})

test('saved view updates keep identity, reject collisions and stay owner-scoped', async t => {
  const { api, json, s, model } = await raindropFixture(t)
  const save = async name => (await api('/view', { name, filters: { q: name } })).json()
  const { id } = await save('prompt')
  await save('other')
  const update = (patch, token) => api('/view/update', { id, ...patch }, token)
  assert.equal((await update({ name: 'other' })).status, 409)
  assert.equal((await update({ name: ' ' })).status, 400)
  assert.equal((await update({ name: 'changed' }, model)).status, 403)
  s.run("INSERT INTO views(id,owner,name,filters) VALUES('private',2,'prompt','{}')")
  assert.equal((await update({ id: 'private', filters: { q: 'changed' } })).status, 404)
  const current = async () => (await json('/me')).views.find(v => v.id === id)
  assert.equal((await current()).name, 'prompt')
  assert.equal((await update({ name: '  renamed  ' })).status, 200)
  assert.deepEqual(JSON.parse((await current()).filters), { q: 'prompt' })
  const filters = { q: 'new query', source: 'x', content: 'post' }
  assert.equal((await update({ filters })).status, 200)
  assert.equal((await current()).name, 'renamed')
  assert.deepEqual(JSON.parse((await current()).filters), filters)
  await api('/view', { id })
  assert.equal((await update({ filters })).status, 404)
  assert.equal((await current()), undefined)
})
