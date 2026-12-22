// Optional local benchmark. Synthetic HTTP responses, no credentials or network.
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { statSync } from 'node:fs'
import { githubFixture, star } from './github-fixture.js'

test('large Stars import, bounded content batches and full-text search', async (t) => {
  const { s, mock, connect, jobs, api } = await githubFixture(t)
  const count = 10000
  mock.rows = Array.from({ length: count }, (_, i) => star(i + 1))
  let firstPageMs
  const start = performance.now()
  mock.intercept = (path, opts, params) => {
    if (path === '/user/starred' && params.get('page') === '2') {
      assert.equal(s.search(1, { source: 'github' }, true).total, 100)
      firstPageMs = performance.now() - start
    }
    if (path.endsWith('/readme'))
      return new Response(('A synthetic README with searchable text ' + path + '\n').repeat(35))
  }
  await connect()
  const metadataMs = performance.now() - start
  assert.equal(s.search(1, {}, true).total, count)
  const requests = mock.requests.length
  for (let n = 0; n < count; n += 16) {
    await jobs.github.run(1)
    // The fake fetch returns immediately. Let the loop service local HTTP sockets.
    await setImmediate()
  }
  const importedMs = performance.now() - start
  const { sources } = await (await api('/me')).json()
  assert.equal(sources[0].pending, 0)
  const before = performance.now()
  assert.equal(s.search(1, { q: 'searchable reference' }).total, count)
  const searchMs = performance.now() - before
  s.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  console.log({
    count,
    firstPageMs,
    metadataMs,
    importedMs,
    searchMs,
    requests,
    totalRequests: mock.requests.length,
    databaseBytes: statSync(s.dir + '/collection.sqlite').size,
    peakRSSKiB: process.resourceUsage().maxRSS,
  })
})
