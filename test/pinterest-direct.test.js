import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './pinterest-direct-fixture.js'

test('Pinterest grants require the original session and single-use callback, with no archive or model writes', async t => {
  const { api, authorize, callback, mock, s } = await fixture(t)
  assert.equal((await fetch(callback + '?state=fake&code=grant')).status, 400)
  const ticket = await authorize('alice')
  for (const headers of [{ cookie: 'cp_collection=' + s.issue(1, 'session') },
    { cookie: 'cp_collection=' + s.issue(2, 'session') },
    { authorization: 'Bearer ' + s.issue(1, 'model') }]) {
    assert.ok((await api('/pinterest/finish', ticket, headers)).status >= 400)
  }
  assert.deepEqual(mock.calls, [])
  assert.deepEqual(await (await api('/pinterest/finish', ticket)).json(), { username: 'alice', boards: 3, pins: 46 })
  assert.equal((await api('/pinterest/finish', ticket)).status, 400)
  assert.ok(!s.get('SELECT config FROM pinterest_auth').config.includes('private-alice'))
  const info = await (await api('/me')).json()
  assert.ok(info.pinterestDirect && info.enabled.includes('pinterest') && info.enabled.includes('pinterestDirect'))
  assert.equal(JSON.stringify(info).includes('private'), false)
  assert.deepEqual(s.sharedSources(1), [])
  assert.deepEqual(s.all('SELECT * FROM items'), [])
  assert.deepEqual(s.all('SELECT * FROM sources'), [])
  s.pinterestAuth(1, { ...s.pinterestAuth(1), expires: 0 })
  assert.equal((await (await api('/pinterest/check', {})).json()).username, 'renewed')
  assert.equal((await api('/pinterest/check', {}, { authorization: 'Bearer ' + s.issue(1, 'model') })).status, 403)
  const stale = await authorize('stale')
  await api('/pinterest/disconnect', {})
  assert.equal((await api('/pinterest/finish', stale)).status, 400)
  assert.equal(s.pinterestAuth(1), undefined)
})

test('Pinterest denies incomplete grants and preserves the working account on cancel or failure', async t => {
  const { api, authorize, mock, s, start } = await fixture(t)
  const finish = async code => api('/pinterest/finish', await authorize(code))
  const stale = await start('expired')
  await start('new')
  assert.equal((await fetch(stale)).status, 400)
  mock.deny = 'boards'
  assert.match((await (await finish('first')).json()).error, /board list .*403, code 42/)
  assert.equal(s.pinterestAuth(1), undefined)
  mock.deny = null
  assert.equal((await finish('alice')).status, 200)
  assert.equal((await finish()).status, 400)
  mock.deny = 'pins'
  const error = (await (await finish('bob')).json()).error
  assert.match(error, /Pin list .*403/)
  assert.ok(!error.includes('private'))
  assert.equal(s.pinterestAuth(1).access, 'private-alice')
  mock.deny = null
  assert.equal((await finish('bob')).status, 200)
  assert.equal(s.pinterestAuth(1).access, 'private-bob')
})

test('Pinterest uses the registered HTTPS origin and stays off without opt-in, HTTPS or complete credentials', async t => {
  const { api } = await fixture(t, { PUBLIC_URL: 'https://library.example.org' })
  const { url } = await (await api('/pinterest/start', {})).json()
  assert.equal(new URL(url).searchParams.get('redirect_uri'), 'https://library.example.org/pinterest/callback')
  for (const config of [{ PUBLIC_URL: 'http://library.example.org' }, { PINTEREST_APP_SECRET: '' },
    { PINTEREST_DIRECT: undefined }]) {
    const disabled = await fixture(t, config)
    const me = await (await disabled.api('/me')).json()
    assert.ok(!me.enabled.includes('pinterestDirect') && me.enabled.includes('pinterest'))
    assert.equal((await disabled.api('/pinterest/start', {})).status, 404)
  }
})
