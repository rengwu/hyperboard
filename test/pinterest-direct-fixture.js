import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { create } from '../server.js'
import { secret } from '../store.js'

export async function fixture(t, overrides = {}) {
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  const callback = base.replace('127.0.0.1', 'localhost') + '/pinterest/callback'
  const env = { PUBLIC_URL: base, DATA_DIR: mkdtempSync(tmpdir() + '/hb-pins-'), APP_KEY: secret(),
    PINTEREST_DIRECT: 'true', PINTEREST_APP_ID: 'app', PINTEREST_APP_SECRET: 'secret', PINTEREST_ARCHIVE_URL: 'http://archive.test', ...overrides }
  const mock = { calls: [] }
  async function requestPinterest(url, options) {
    assert.equal(options.redirect, 'error')
    assert.ok(url.startsWith('https://api.pinterest.com/v5/'))
    const path = url.split('/v5/')[1]
    mock.calls.push(path)
    if (path === 'oauth/token') {
      assert.equal(options.headers.Authorization, 'Basic ' + Buffer.from('app:secret').toString('base64'))
      const params = options.body
      if (params.has('code')) assert.equal(params.get('redirect_uri'), callback)
      else assert.equal(params.get('refresh_token'), 'refresh-secret')
      return Response.json({ access_token: 'private-' + (params.get('code') || 'renewed'),
        refresh_token: 'refresh-secret', expires_in: 3600 })
    }
    const token = options.headers.Authorization
    assert.match(token, /^Bearer private-/)
    if (path === 'user_account') return Response.json({ username: token.split('-')[1], pin_count: 46, board_count: 3 })
    assert.ok(['boards?page_size=1', 'pins?page_size=1'].includes(path))
    if (mock.deny && path.startsWith(mock.deny))
      return Response.json({ code: mock.code ?? 42, message: 'private diagnostic' }, { status: 403 })
    return Response.json({ items: [{ title: 'private content' }] })
  }
  const { app, s } = create(env, { requestPinterest })
  server.on('request', app)
  t.after(() => {
    server.close()
    server.closeAllConnections()
    s.db.close()
    rmSync(env.DATA_DIR, { recursive: true, force: true })
  })
  s.run("INSERT INTO users VALUES(1,'reader','unused')")
  const cookie = s.issue(1, 'session')
  const api = (path, body, headers = { cookie: 'cp_collection=' + cookie }) => fetch(base + path, {
    method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
  async function start(code) {
    const { url } = await (await api('/pinterest/start', {})).json()
    const { origin, searchParams } = new URL(url)
    assert.equal(origin, 'https://www.pinterest.com')
    assert.equal(searchParams.get('redirect_uri'), callback)
    assert.equal(searchParams.get('scope'), 'user_accounts:read,boards:read,pins:read')
    return callback + '?state=' + searchParams.get('state') + (code ? '&code=' + code : '&error=denied')
  }
  async function authorize(code) {
    const url = await start(code)
    const response = await fetch(url)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const html = await response.text()
    assert.equal(html.includes('code='), false)
    assert.equal((await fetch(url)).status, 400)
    return { ticket: html.match(/#pinterest=([\w-]+)/)[1] }
  }
  return { base, callback, cookie, mock, api, s, start, authorize }
}
