import test from 'node:test'
import assert from 'node:assert/strict'
import { raindropFixture, save } from './raindrop-fixture.js'

test('OAuth state, owned tree, annotation search, grouping, folder filters and model isolation', async (t) => {
  const { api, connect, mock, json, model, s } = await raindropFixture(t)
  await api('/raindrop/connect')
  await api('/raindrop/callback?code=grant&state=fake')
  assert.deepEqual(mock.calls, [])
  const callback = await connect()
  assert.equal((await api(callback)).headers.get('location'), '/?raindrop=error')
  const info = await json('/me')
  assert.equal(info.sources[0].keepLocal, true)
  assert.equal(JSON.stringify(info).includes('private'), false)
  assert.equal(s.get('SELECT config FROM sources').config.includes('private'), false)
  assert.deepEqual(info.tags, [{ tag: 'type', n: 1 }])
  assert.deepEqual(info.counts, [{ source: 'raindrop', n: 4 }])
  const { folders } = await json('/raindrop/folders')
  assert.equal(folders.length, 6)
  assert.equal(folders.find((r) => r.id === '1').group, 'Work')
  assert.equal(folders.find((r) => r.id === '1').count, 3)
  assert.equal(folders.find((r) => r.id === '2').direct, 0)
  assert.equal((await json('/api/items?folder=2&direct=1')).total, 0)
  assert.equal((await json('/api/items?folder=1&favorite=1')).items[0].raindropId, '1')
  assert.equal((await json('/api/items?folder=-1')).items[0].type, 'file')
  assert.equal((await json('/api/items?folder=12345')).total, 0)
  const filters = { source: 'raindrop', folder: '1', direct: '1', favorite: '1' }
  await api('/view', { name: 'Shortlist', filters })
  assert.deepEqual(JSON.parse((await json('/me')).views[0].filters), filters)
  const result = await json('/api/items?folder=2')
  assert.equal(result.total, 1)
  assert.deepEqual(result.items[0].path, ['Project', 'Planning', '2026', 'Reading'])
  const first = await json('/api/items?limit=2')
  assert.equal(first.total, 3)
  const next = await json('/api/items?limit=2&cursor=' + first.cursor)
  assert.equal(next.items.length, 1)
  assert.equal(next.items[0].duplicates[0].raindropId, '1')
  assert.deepEqual((await json('/api/items?q=luminous')).items[0].matches, ['Highlight'])
  assert.deepEqual((await json('/api/items?q=commentary')).items[0].matches, ['Note'])
  assert.equal((await api('/raindrop/folders', null, model)).status, 403)
  const search = async (q) => (await api('/api/items?q=' + q, null, model)).json()
  const shared = await search('reading')
  assert.equal(shared.total, 2)
  assert.equal(info.sources[0].models, true)
  for (const row of shared.items) {
    const detail = await (await api('/api/items/' + row.id, null, model)).json()
    assert.equal(detail.title, row.title)
    assert.deepEqual(detail.path, row.path)
    for (const key of ['matches', 'sourceNote', 'highlights', 'note']) {
      assert.equal(row[key], undefined)
      assert.equal(detail[key], undefined)
    }
  }
  for (const q of ['luminous', 'commentary', 'margin', 'reading+commentary'])
    assert.equal((await search(q)).total, 0)
  await api('/source', { source: 'raindrop', models: false })
  await connect()
  assert.equal((await json('/me')).sources[0].models, false)
  assert.equal((await api('/api/items/' + result.items[0].id, null, model)).status, 404)
  assert.equal((await search('reading')).total, 0)
})

test('Raindrop carries an opt-out through OAuth and token refresh', async (t) => {
  const { connect, api, model, sync, s } = await raindropFixture(t)
  await connect(false)
  s.source(1, 'raindrop', { ...s.source(1, 'raindrop'), expires: 0 })
  await sync()
  assert.equal((await (await api('/api/items', null, model)).json()).total, 0)
  await api('/source', { source: 'raindrop', models: true })
  assert.equal((await (await api('/api/items', null, model)).json()).total, 4)
})

test('Account-bound recovery, minimal Bin, permanent delete, disconnect and Local', async (t) => {
  const { api, connect, mock, json, sync, model, s } = await raindropFixture(t)
  await connect()
  const source = 'raindrop'
  const [one] = (await json('/api/items?folder=1&direct=1')).items
  const [two] = (await json('/api/items?folder=4')).items
  const [three] = (await json('/api/items?folder=-1')).items
  const rows = mock.rows
  s.edit(1, [one.id], { note: 'Personal note', add: 'mine' })
  s.edit(1, [two.id], { hidden: true })
  mock.rows = []
  await sync()
  assert.equal((await json('/api/items?source=local')).total, 1)
  mock.rows = rows
  await sync()
  assert.equal((await json('/api/items/' + one.id)).note, 'Personal note')
  assert.equal((await json('/api/items/' + two.id)).hidden, false)
  await api('/source', { source, keepLocal: false })
  mock.rows = []
  await sync()
  const bin = await json('/api/items?source=bin')
  assert.equal(bin.total, 1)
  assert.equal(bin.items[0].id, one.id)
  assert.equal(bin.items[0].note, 'Personal note')
  assert.deepEqual(bin.items[0].labels, ['mine'])
  assert.equal(bin.items[0].sourceNote, undefined)
  assert.equal((await json('/api/items?source=bin&q=commentary')).total, 0)
  assert.equal((await json('/api/items')).total, 0)
  assert.deepEqual((await json('/me')).tags, [])
  assert.equal((await api('/edit', { ids: [one.id], note: 'change' })).status, 404)
  assert.equal((await api('/api/items/' + one.id, null, model)).status, 404)
  assert.equal((await api('/bin/delete', { ids: [one.id] }, model)).status, 403)
  mock.rows = rows
  await sync()
  assert.equal((await json('/me')).binCount, 0)
  s.edit(1, [three.id], { add: 'blue' })
  await api('/source', { source, keepLocal: true })
  await api('/source', { source, disconnect: true })
  assert.equal((await json('/me')).binCount, 2)
  assert.deepEqual((await json('/raindrop/folders')).folders, [])
  mock.user++
  await connect()
  assert.equal((await json('/me')).binCount, 2)
  assert.equal((await json('/api/items?tag=mine')).total, 0)
  await api('/source', { source, disconnect: true })
  mock.user--
  await connect()
  assert.equal((await json('/api/items/' + one.id)).note, 'Personal note')
  assert.equal((await api('/bin/delete', { ids: [one.id] })).status, 404)
  await api('/source', { source, disconnect: true })
  assert.equal((await api('/bin/delete', { ids: [one.id, 999] })).status, 404)
  assert.equal((await json('/me')).binCount, 2)
  assert.equal((await api('/bin/delete', { ids: [one.id, three.id] })).status, 200)
  await connect()
  assert.equal((await json('/api/items?tag=mine')).total, 0)
  assert.equal((await api('/api/items/' + one.id)).status, 404)
})

test('Only complete, consistent snapshots publish, and old edits and folder moves reconcile', async (t) => {
  const { connect, mock, json, sync, s } = await raindropFixture(t)
  await connect()
  const previous = await json('/api/items')
  mock.rows = Array.from({ length: 51 }, (_, i) => save(i + 1, 4))
  mock.intercept = (path, page) => (page ? Response.json({ count: 51, items: [] }) : null)
  await sync()
  assert.deepEqual(await json('/api/items'), previous)
  mock.intercept = undefined
  mock.parent = 4
  await sync()
  assert.deepEqual(await json('/api/items'), previous)
  mock.parent = 1
  mock.title = 'Renamed'
  mock.rows[50] = mock.rows[0]
  await sync()
  assert.deepEqual(await json('/api/items'), previous)
  mock.rows[50] = save(51, 1, { note: 'Unique' })
  s.source(1, 'raindrop', { ...s.source(1, 'raindrop'), expires: 0 })
  await sync()
  assert.equal(mock.calls.filter((p) => p === '/v1/oauth/access_token').length, 2)
  assert.equal((await json('/api/items?folder=1')).total, 51)
  assert.deepEqual((await json('/api/items?q=unique')).items[0].path, ['Renamed'])
})
