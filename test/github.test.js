import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { githubFixture, star } from './github-fixture.js'
import { create } from '../server.js'

test('GitHub public metadata, README, artwork, search, model isolation and token rotation', async (t) => {
  const { s, jobs, api, model, connect, mock } = await githubFixture(t)
  const get = async (path, token) => (await api(path, null, token)).json()
  const rpc = async (name, args) =>
    (
      await (
        await api(
          '/mcp',
          { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
          model,
        )
      ).json()
    ).result
  const account = await api('/github/check', { token: 'testToken' })
  assert.equal((await account.json()).login, 'example')
  assert.equal(s.source(1, 'github'), undefined)
  await connect()
  const me = await get('/me')
  assert.equal(me.sources[0].pending, 2)
  assert.deepEqual(me.github.languages, ['C++', 'JavaScript'])
  assert.ok(!JSON.stringify(me).includes('testToken'))
  assert.equal((await get('/api/items')).total, 2)
  assert.equal((await get('/api/items?language=C%2B%2B&topic=notes&repoArchived=0')).total, 1)
  assert.equal((await get('/api/items?language=C')).total, 0)
  await jobs.github.run(1)
  assert.equal((await get('/me')).sources[0].pending, 0)
  const path = '/api/items/1'
  const media = path + '/media/0'
  assert.match((await get(path)).readme, /Unicorns/)
  assert.equal((await get('/api/items/2')).readme, '')
  assert.equal((await get('/api/items?q=Unicorns')).items[0].readme, undefined)
  assert.equal((await api(media)).headers.get('content-type'), 'image/jpeg')
  const second = s.issue(2, 'model')
  assert.equal((await api(media, null, second)).status, 404)
  await api('/edit', { ids: [1], add: 'hiddenlabel', note: 'classified' })
  assert.equal((await get('/api/items?q=hiddenlabel+unicorns')).total, 1)
  const data = await get(path, model)
  assert.equal(data.note, undefined)
  assert.equal(data.labels, undefined)
  for (const filter of ['tag=hiddenlabel', 'q=hiddenlabel', 'q=classified'])
    assert.equal((await get('/api/items?' + filter, model)).total, 0)
  assert.equal((await get('/api/items?q=notes+unicorns', model)).total, 1)
  assert.match((await rpc('fetch', { id: 1 })).content[0].text, /Unicorns/)
  assert.equal((await rpc('preview', { id: 1, index: 0 })).content[0].type, 'image')
  await api('/source', { source: 'github', models: false })
  assert.equal((await get('/api/items', model)).total, 0)
  assert.equal((await api(path, null, model)).status, 404)
  assert.equal((await api(media, null, model)).status, 404)
  assert.equal((await rpc('preview', { id: 1, index: 0 })).isError, true)
  assert.equal((await rpc('fetch', { id: 1 })).isError, true)
  assert.equal(JSON.parse((await rpc('search', {})).content[0].text).total, 0)
  assert.equal((await api(media)).status, 200)
  mock.account = 777
  assert.equal((await api('/connect', { source: 'github', token: 'testToken' })).status, 409)
  mock.account = 7
  await connect()
  assert.equal((await get(path)).note, 'classified')
  mock.rows[0] = star(1, { full_name: 'newowner/renamed-1' })
  await jobs.sync(1, 'github')
  assert.equal((await get(path)).title, 'newowner/renamed-1')
  await jobs.github.run(1)
  assert.match((await get(path)).readme, /Unicorns/)
  await api('/edit', { ids: [1], hidden: true })
  assert.equal((await api(path, null, model)).status, 404)
})

test('GitHub topics stay separate from personal and bookmark tags, including in Local', async (t) => {
  const { s, api, connect, model } = await githubFixture(t)
  const get = async (path, token) => (await api(path, null, token)).json()
  await connect()
  assert.deepEqual((await get('/me')).tags, [])
  assert.equal((await get('/api/items?tag=notes', model)).total, 0)
  assert.equal((await get('/api/items?topic=notes', model)).total, 2)
  s.transaction(() => s.put(1, 'linkding', 'bookmark', { media: [], tags: ['notes'] }))
  s.edit(1, [1], { add: '/webdev' })
  s.edit(1, [2], { add: 'notes' })
  const checkTags = async () => {
    const me = await get('/me')
    assert.deepEqual(me.tags, [{ tag: 'notes', n: 2 }, { tag: '/webdev', n: 1 }])
    assert.deepEqual(me.github.topics, ['notes', 'reference'])
    assert.equal((await get('/api/items?tag=notes')).total, 2)
    assert.equal((await get('/api/items?tag=reference')).total, 0)
    assert.equal((await get('/api/items?topic=notes&tag=/webdev')).items[0].id, 1)
    assert.equal((await get('/api/items?topic=notes&tag=notes')).total, 1)
    assert.equal((await get('/api/items?q=reference')).total, 2)
  }
  await checkTags()
  s.transaction(() => {
    for (const row of s.all("SELECT * FROM items WHERE source='github'")) s.retire(row, {})
  })
  await checkTags()
})

test('Confirmed unstars retain Local media, disconnect bins only personal work', async (t) => {
  const { s, jobs, api, model, connect, mock } = await githubFixture(t)
  await connect()
  await jobs.github.run(1)
  s.edit(1, [1], { note: 'keep' })
  const sync = async () => {
    await jobs.sync(1, 'github')
    await jobs.github.run(1)
  }
  mock.rows = []
  await sync()
  assert.equal(s.search(1, {}, true).total, 2)
  assert.equal(s.search(1, {}).total, 0)
  mock.intercept = (path) =>
    path.startsWith('/repos/') ? new Response(null, { status: 404 }) : null
  await sync()
  assert.equal(s.search(1, { source: 'github' }, true).total, 2)
  mock.intercept = null
  await sync()
  assert.equal(s.search(1, { source: 'github' }, true).total, 0)
  assert.equal(s.search(1, { source: 'local', q: 'unicorns' }, true).total, 1)
  const img = '/api/items/1/media/0'
  assert.equal((await api(img)).status, 200)
  assert.equal((await api(img, null, model)).status, 404)
  mock.rows = [star(1)]
  await sync()
  const [p] = s.search(1, { source: 'github' }, true).items
  assert.equal(p.id, 1)
  assert.equal(p.note, 'keep')
  assert.equal(s.search(1, { source: 'local' }, true).total, 0)
  mock.rows = [star(1, { private: true, visibility: 'private', full_name: 'secret/private-name' })]
  await sync()
  assert.equal((await api(img, null, model)).status, 404)
  assert.equal(s.search(1, { q: 'secret' }, true).total, 0)
  await api('/source', { source: 'github', disconnect: true })
  assert.equal(s.source(1, 'github'), undefined)
  assert.equal((await api(img)).status, 404)
  assert.equal(s.search(1, { source: 'bin' }, true).items[0].note, 'keep')
  assert.equal(s.search(1, { source: 'bin', q: 'unicorns' }, true).total, 0)
  assert.equal(s.search(1, { source: 'local' }, true).total, 0)
  const n = mock.requests.length
  jobs.tick()
  await jobs.github.run(1)
  assert.equal(mock.requests.length, n)
})

test('Incomplete, duplicate and rate-limited pages preserve stars, restart resumes jobs', async (t) => {
  const { s, jobs, connect, mock, env, requestGithub } = await githubFixture(t)
  mock.rows = Array.from({ length: 101 }, (_, i) => star(i + 1))
  await connect(false)
  assert.equal(s.search(1, {}, true).total, 101)
  mock.rows[100] = star(1)
  await jobs.sync(1, 'github')
  assert.match(s.get('SELECT message FROM sources').message, /changed/)
  mock.intercept = (path, o, params) =>
    params.has('page')
      ? new Response(null, { status: 429, headers: { 'retry-after': '1800' } })
      : null
  await jobs.sync(1, 'github')
  assert.ok(s.get('SELECT due FROM sources').due > Date.now() + 1700000)
  assert.equal(s.search(1, {}, true).total, 101)
  const config = s.source(1, 'github')
  assert.match(config.next, /page=2/)
  s.source(1, 'github', { ...config, retry: 0 })
  mock.rows[100] = star(101)
  mock.intercept = null
  const h = create(env, { requestGithub })
  await h.jobs.sync(1, 'github', false)
  await h.jobs.github.run(1)
  assert.equal(h.s.search(1, { q: 'unicorns' }, true).total, 1)
  assert.equal(h.s.search(1, {}).total, 0)
  h.s.db.close()
})

test('Expired credentials, missing artwork access and private transitions fail closed', async (t) => {
  const { s, mock, api, connect, jobs, model } = await githubFixture(t)
  await connect()
  mock.intercept = (path, options) => {
    if (path === '/graphql') return Response.json({ errors: [{ message: 'no access' }] })
    if (path === '/repos/example/project-1')
      return Response.json(star(1, { visibility: 'private', private: true }).repo)
  }
  await jobs.github.run(1)
  assert.ok(!mock.requests.includes('/repos/example/project-1/readme'))
  assert.equal((await api('/api/items/1', null, model)).status, 404)
  assert.equal(s.search(1, {}, true).total, 2)
  mock.intercept = (path) => (path === '/user/starred' ? new Response(null, { status: 401 }) : null)
  await jobs.sync(1, 'github')
  assert.equal(s.search(1, {}).total, 0)
  assert.equal(s.search(1, {}, true).total, 2)
  assert.equal((await api('/connect', { source: 'github', token: 'testToken' })).status, 400)
  mock.intercept = null
  await connect()
  assert.equal(s.search(1, {}).total, 2)
})

test('An oversized GitHub preview finishes without a retry and a replacement can still sync', async t => {
  const { s, mock, jobs, connect, api } = await githubFixture(t)
  mock.rows = [star(1)]
  mock.image = await sharp({
    create: { width: 5001, height: 5000, channels: 3, background: '#111' },
  }).png().toBuffer()
  await connect()
  await jobs.github.run(1)
  const status = (await (await api('/me')).json()).sources[0]
  assert.equal(status.imported, 1)
  assert.equal(status.pending, 0)
  assert.equal(status.issues, 0)
  const item = await (await api('/api/items/1')).json()
  assert.equal(item.pending, false)
  assert.match(item.readme, /Unicorns/)
  assert.deepEqual(item.media, [])
  assert.equal(s.search(1, { q: 'Unicorns' }, true).total, 1)

  s.run('UPDATE github_cache SET due=0')
  await jobs.github.run(1)
  assert.equal(mock.requests.filter(path => path === '/1/cover').length, 1)
  mock.image = null
  mock.artwork = 'https://repository-images.githubusercontent.com/1/replacement'
  s.run('UPDATE github_cache SET due=0')
  await jobs.github.run(1)
  assert.equal((await api('/api/items/1/media/0')).status, 200)
})

test('Transient failures retry in the background without holding open import progress', async t => {
  const { s, mock, jobs, connect, api } = await githubFixture(t)
  mock.rows = [star(1)]
  mock.intercept = path => path.endsWith('/readme') ? new Response(null, { status: 503 }) : null
  await connect()
  await jobs.github.run(1)
  const status = async () => (await (await api('/me')).json()).sources[0]
  assert.equal((await status()).issues, 1)
  assert.equal((await status()).pending, 0)
  assert.equal((await (await api('/api/items/1')).json()).pending, false)
  assert.ok(s.get('SELECT due FROM github_cache').due > Date.now())
  mock.intercept = null
  await jobs.sync(1, 'github')
  assert.equal((await status()).pending, 1)
  await jobs.github.run(1)
  assert.equal((await status()).issues, 0)
  assert.match((await (await api('/api/items/1')).json()).readme, /Unicorns/)
})

test('Untrusted artwork, large README and off-site pagination are rejected', async (t) => {
  const { s, mock, jobs, connect } = await githubFixture(t)
  mock.rows = [star(1)]
  await connect()
  mock.intercept = (path) => {
    if (path === '/graphql')
      return Response.json({
        data: {
          nodes: [
            {
              id: 'ID1',
              nameWithOwner: 'example/project-1',
              visibility: 'PUBLIC',
              usesCustomOpenGraphImage: true,
              openGraphImageUrl: 'https://example.org/pixel',
            },
          ],
        },
      })
    if (path.endsWith('/readme')) return new Response('a'.repeat(1024 ** 2 + 1))
    if (path === '/user/starred')
      return Response.json(
        Array.from({ length: 100 }, (_, i) => star(i + 1)),
        { headers: { link: '<https://example.org/user/starred?per_page=100&page=2>; rel="next"' } },
      )
  }
  await jobs.github.run(1)
  assert.equal(s.get('SELECT failures FROM github_cache').failures, 1)
  assert.equal(s.get('SELECT readme FROM github_words').readme, '')
  await jobs.sync(1, 'github')
  assert.match(s.get('SELECT message FROM sources').message, /pagination/)
  assert.ok(!mock.requests.includes('/pixel'))
  assert.equal(s.search(1, {}, true).total, 1)
})

test('Disconnect cancels pending work and keeps only annotated GitHub references', async (t) => {
  const { s, mock, jobs, api, connect } = await githubFixture(t)
  await connect()
  s.edit(1, [2], { add: 'mine' })
  const { promise, resolve } = Promise.withResolvers()
  mock.intercept = async (path) => {
    if (path === '/graphql') await promise
  }
  const download = jobs.github.run(1)
  await api('/source', { source: 'github', disconnect: true })
  resolve()
  await download
  assert.equal(s.get('SELECT count(*) AS n FROM github_cache').n, 0)
  assert.equal(s.search(1, { source: 'bin' }, true).items[0].labels[0], 'mine')
  assert.equal(s.search(1, { source: 'github' }, true).total, 0)
  assert.equal(
    mock.requests.some((p) => p.endsWith('/readme')),
    false,
  )
})

test('Scheduled checks add recent stars, do not reconcile past the first known page, and recover page drift', async (t) => {
  const { s, jobs, mock, connect } = await githubFixture(t)
  mock.rows = Array.from({ length: 103 }, (_, i) => star(i + 1))
  await connect()
  mock.requests.length = 0
  mock.rows.unshift(star(104))
  mock.rows.pop()
  await jobs.sync(1, 'github', false)
  assert.deepEqual(mock.requests, ['/user/starred'])
  assert.equal(s.search(1, { source: 'github' }).total, 104)
  await jobs.sync(1, 'github')
  assert.equal(s.search(1, { source: 'github' }).total, 103)
  await jobs.sync(1, 'github', false)
  mock.intercept = (path) =>
    path === '/user/starred/example/project-103' ? new Response(null, { status: 204 }) : null
  await jobs.github.run(1)
  assert.equal(s.search(1, { source: 'github' }).total, 104)
  assert.ok(s.source(1, 'github').verify)
})

test('A saved repository filter round trips without conflating GitHub and bookmark archives', async (t) => {
  const { s, connect, api } = await githubFixture(t)
  await connect()
  const filters = {
    source: 'github',
    language: 'JavaScript',
    topic: 'reference',
    repoArchived: '1',
  }
  assert.equal((await api('/view', { name: 'Archived repos', filters })).status, 200)
  const [view] = (await (await api('/me')).json()).views
  assert.deepEqual(JSON.parse(view.filters), filters)
  const match = s.search(1, JSON.parse(view.filters), true)
  assert.equal(match.total, 1)
  assert.equal(match.items[0].archived, true)
  assert.equal(s.search(1, { kind: 'archived' }, true).total, 0)
})

test('Disabled Local retention bins GitHub notes and discards cached data before recovery', async (t) => {
  const { s, jobs, mock, api, connect } = await githubFixture(t)
  await connect()
  await jobs.github.run(1)
  s.edit(1, [1], { note: 'reading queue', add: 'personal' })
  const source = 'github'
  assert.equal((await api('/source', { source, keepLocal: false })).status, 200)
  mock.rows = []
  for (let n = 0; n < 2; n++) {
    await jobs.sync(1, source)
    await jobs.github.run(1)
  }
  assert.equal(s.search(1, { source: 'bin' }, true).items[0].note, 'reading queue')
  assert.equal(s.get('SELECT count(*) n FROM github_cache').n, 0)
  assert.equal(s.get('SELECT count(*) n FROM github_words').n, 0)
  mock.rows = [star(1)]
  await jobs.sync(1, source)
  assert.equal(s.search(1, { source }, true).items[0].id, 1)
  assert.equal(s.search(1, { source, q: 'personal' }, true).total, 1)
  assert.equal(s.search(1, { source, q: 'personal' }).total, 0)
  assert.equal(s.search(1, { source: 'bin' }, true).total, 0)
})
