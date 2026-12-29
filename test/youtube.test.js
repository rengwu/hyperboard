import test from 'node:test'
import assert from 'node:assert/strict'
import { youtubeFixture } from './youtube-fixture.js'

test('YouTube OAuth binds the grant to the initiating session and channel', async t => {
  const { start, api, s, mock, connect } = await youtubeFixture(t)
  const path = await start()
  const other = { cookie: 'cp_collection=' + s.issue(1, 'session') }
  assert.match((await api(path, null, other)).headers.get('location'), /expired$/)
  assert.equal(s.source(1, 'youtube'), undefined)
  assert.match((await api(path.replace('code=code','error=access_denied'))).headers.get('location'), /cancelled$/)
  assert.match((await api(path)).headers.get('location'), /expired$/)
  await connect()
  assert.doesNotMatch(await (await api('/me')).text(), /private-access|private-refresh|client-secret/)
  assert.doesNotMatch(s.get('SELECT config FROM sources').config, /private-refresh/)
  mock.channel = 'other'
  assert.match((await api(await start())).headers.get('location'), /mismatch$/)
  assert.equal(s.source(1, 'youtube').channel, 'channel1')
})

test('YouTube searches and previews enforce sharing, including private membership dates and tags', async t => {
  const { s, api, agent, connect } = await youtubeFixture(t)
  await connect()
  const all = s.search(1, { content: 'video' }, true)
  assert.equal(all.total, 5)
  const water = all.items.find(p => p.youtubeId === 'water')
  assert.equal(water.savedAt, '2026-01-06T00:00:00.000Z')
  assert.equal(water.likedAt, '2026-01-01T00:00:00.000Z')
  assert.equal(water.playlists.length, 2)
  assert.equal(s.search(1, { youtubeLiked: '1' }, true).total, 2)
  assert.equal(s.search(1, { playlist: 'film' }, true).total, 2)
  assert.equal(s.search(2, {}, true).total, 0)
  const hidden = all.items.find(p => p.youtubeId === 'noir')
  const path = '/api/items/' + hidden.id
  assert.equal((await agent('/youtube/playlists')).status, 403)
  assert.equal(s.search(1).total, 0)
  const setting = async values => assert.equal((await api('/source', { source: 'youtube', ...values })).status, 200)
  await setting({ models: true })
  s.edit(1, [water.id], { note: 'personal note', add: 'confidential' })
  const publicItems = s.search(1, { limit: '2' })
  assert.equal(publicItems.total, 3)
  assert.equal(publicItems.items[0].youtubeId, 'logo')
  assert.equal(publicItems.cursor, Date.UTC(2026, 0, 3) + ':' + water.id)
  assert.equal(s.search(1, { cursor: publicItems.cursor }).items[0].youtubeId, 'city')
  assert.equal(s.search(1, { playlist: 'film' }).total, 0)
  assert.equal(s.search(1, { q: 'confidential' }).total, 0)
  assert.equal(s.search(1, { tag: 'confidential' }).total, 0)
  assert.equal(s.search(1, { q: 'confidential' }, true).total, 1)
  const shared = await (await agent('/api/items/' + water.id)).json()
  assert.equal(shared.savedAt, '2026-01-03T00:00:00.000Z')
  assert.doesNotMatch(JSON.stringify(shared), /Film|personal note|confidential|private|sharedAt/)
  assert.equal((await agent(path)).status, 404)
  assert.equal((await agent(path + '/media/0')).status, 404)
  await setting({ youtubePrivate: true })
  assert.equal(s.search(1).total, 5)
  assert.equal((await agent(path + '/media/0')).status, 200)
  s.edit(1, [hidden.id], { hidden: true })
  assert.equal((await agent(path)).status, 404)
  await setting({ models: false })
  await setting({ models: true })
  assert.equal(s.sharePrivate(1), false)
})

test('Failed pages preserve the snapshot, refresh survives, and new playlists sync automatically', async t => {
  const { s, jobs, connect, mock } = await youtubeFixture(t)
  await connect()
  const sync = () => jobs.sync(1, 'youtube')
  const expire = () => s.source(1, 'youtube', { ...s.source(1,'youtube'), expires: 0 })
  expire()
  mock.saves.LL = []
  mock.truncate = 'film'
  await sync()
  assert.equal(mock.refreshes, 1)
  assert.equal(s.source(1,'youtube').refresh, 'private-refresh')
  assert.equal(s.search(1, {}, true).total, 5)
  assert.match(s.get('SELECT message FROM sources').message, /incomplete/)
  mock.truncate = undefined
  mock.playlists.push(['new', 'New', 'private'])
  mock.saves.new = [['water', 9], ['song', 10], ['song', 11]]
  await sync()
  assert.equal(s.search(1, { playlist: 'new' }, true).total, 2)
  assert.equal(s.search(1, {}, true).items[0].savedAt, '2026-01-11T00:00:00.000Z')
  mock.expired = true
  expire()
  await sync()
  assert.match(s.get('SELECT message FROM sources').message, /Reconnect/)
  assert.equal(s.search(1, {}, true).total, 5)
})

test('Playlist exclusion, last removal, restoration and disconnect keep annotations private', async t => {
  const { s, connect, mock, api, jobs, settled } = await youtubeFixture(t)
  await connect()
  const water = s.search(1, { q: 'water' }, true).items[0]
  s.edit(1, [water.id], { note: 'mine', add: 'saved' })
  await api('/source', { source: 'youtube', excluded: ['film','design'] })
  await settled()
  const lists = (await (await api('/youtube/playlists')).json()).playlists
  assert.equal(lists.filter(l => l.excluded).length, 2)
  assert.equal(s.search(1, { q: 'water' }, true).items[0].playlists.length, 0)
  mock.saves.LL = []
  await jobs.sync(1, 'youtube')
  const local = s.search(1, { source: 'local' }, true).items[0]
  assert.equal(local.id, water.id)
  assert.equal(local.note, 'mine')
  await api('/source', { source: 'youtube', excluded: [] })
  await settled()
  const restored = s.search(1, { q: 'water' }, true).items[0]
  assert.equal(restored.id, water.id)
  assert.equal(restored.source, 'youtube')
  assert.deepEqual(restored.labels, ['saved'])
  await api('/source', { source: 'youtube', disconnect: true })
  assert.equal(s.source(1, 'youtube'), undefined)
  assert.equal(s.search(1, { source: 'bin' }, true).items[0].note, 'mine')
  assert.equal(s.search(1, {}, true).total, 0)
})

test('Large YouTube snapshots batch metadata, keep IDs and skip unchanged rows', async t => {
  const { mock, jobs, s, connect } = await youtubeFixture(t)
  mock.pageSize = 50
  mock.playlists = []
  mock.saves.LL = Array.from({ length: 2658 }, (_, i) => ['v' + i, 1])
  for (let i = 0; i < 11; i++) {
    const key = 'playlist' + i
    mock.playlists.push([key, key, 'public'])
    mock.saves[key] = [['v1', 3], ...Array.from({ length: i === 10 ? 19 : 20 },
      (_, j) => ['v' + (2658 + i * 20 + j), 5])]
  }
  await connect()
  assert.equal(s.search(1, {}, true).total, 2877)
  assert.equal(s.search(1, { youtubeLiked: '1' }, true).total, 2658)
  assert.equal(mock.calls.filter(c => c === 'videos').length, 58)
  const revision = s.get('SELECT n FROM counter').n
  await jobs.sync(1, 'youtube')
  assert.equal(s.get('SELECT n FROM counter').n, revision)
})
