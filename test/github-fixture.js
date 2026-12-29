import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import sharp from 'sharp'
import { create } from '../server.js'
import { secret } from '../store.js'

export function star(id, patch = {}) {
  const repo = {
    id,
    node_id: 'ID' + id,
    full_name: 'example/project-' + id,
    private: false,
    visibility: 'public',
    description: 'A small library',
    language: id % 2 ? 'C++' : 'JavaScript',
    topics: ['notes', 'reference'],
    license: { spdx_id: 'MIT' },
    archived: id % 2 === 0,
    stargazers_count: 1012,
    homepage: 'https://example.com',
    pushed_at: '2026-10-10T00:00:00Z',
    ...patch,
  }
  return { starred_at: new Date(1750000000000 - id * 1000).toISOString(), repo }
}
export async function githubFixture(t) {
  const root = mkdtempSync(tmpdir() + '/hb-gh-')
  const image = await sharp({
    create: { width: 240, height: 120, channels: 3, background: '#008580' },
  })
    .png()
    .toBuffer()
  const mock = {
    rows: [star(1), star(2), star(3, { visibility: 'private', private: true })],
    requests: [],
    account: 7,
  }
  const json = (object, headers) => Response.json(object, { headers })
  const requestGithub = async (url, options) => {
    const { pathname, searchParams, hostname } = new URL(url)
    mock.requests.push(pathname)
    assert.equal(options.redirect, 'error')
    if (hostname !== 'api.github.com') {
      assert.equal(hostname, 'repository-images.githubusercontent.com')
      assert.equal(options.headers.Authorization, undefined)
      return new Response(mock.image || image, { headers: { 'content-type': 'image/png' } })
    }
    assert.equal(options.headers.Authorization, 'Bearer testToken')
    const custom = await mock.intercept?.(pathname, options, searchParams)
    if (custom) return custom
    if (pathname === '/graphql') {
      assert.equal(options.method, 'POST')
      const { query, variables } = JSON.parse(options.body)
      assert.match(query, /^query /)
      return json({
        data: {
          nodes: variables.ids.map((id) => {
            const n = Number(id.slice(2))
            return {
              id,
              visibility: 'PUBLIC',
              nameWithOwner: mock.rows.find((r) => r.repo.id === n)?.repo.full_name,
              usesCustomOpenGraphImage: n === 1,
              openGraphImageUrl: mock.artwork || 'https://repository-images.githubusercontent.com/1/cover',
            }
          }),
        },
      })
    }
    assert.equal(options.method, 'GET')
    if (pathname === '/user') return json({ login: 'example', id: mock.account })
    if (pathname === '/user/starred') {
      if (searchParams.get('per_page') === '1') return json(mock.rows.slice(0, 1))
      assert.equal(options.headers.Accept, 'application/vnd.github.star+json')
      const page = Number(searchParams.get('page') || 1)
      return json(
        mock.rows.slice((page - 1) * 100, page * 100),
        page * 100 < mock.rows.length
          ? {
              link:
                '<https://api.github.com/user/starred?per_page=100&page=' +
                (page + 1) +
                '>; rel="next"',
            }
          : {},
      )
    }
    if (pathname.endsWith('/readme')) {
      if (!pathname.endsWith('-1/readme')) return new Response(null, { status: 404 })
      if (options.headers['If-None-Match'] === '"v1"') return new Response(null, { status: 304 })
      return new Response(
        '# Documentation\n\nUnicorns\n\n<img src="https://example.org/bad" onerror="alert(1)">',
        { headers: { etag: '"v1"' } },
      )
    }
    if (pathname.startsWith('/user/starred/')) return new Response(null, { status: 404 })
    if (pathname.startsWith('/repos/')) return json(star(Number(pathname.split('-').pop())).repo)
    throw new Error('Unexpected GitHub request')
  }
  const env = { DATA_DIR: root, PUBLIC_URL: 'http://127.0.0.1', APP_KEY: secret() }
  const h = create(env, { requestGithub })
  const server = h.app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = (env.PUBLIC_URL += ':' + server.address().port)
  const { s, jobs } = h
  s.run("INSERT INTO users VALUES(1,'tester','unused'),(2,'second','unused')")
  const cookie = s.issue(1, 'session')
  const model = s.issue(1, 'model')
  const api = (path, body, key) =>
    fetch(base + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        ...(key ? { authorization: 'Bearer ' + key } : { cookie: 'cp_collection=' + cookie }),
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: body ? JSON.stringify(body) : undefined,
    })
  const wait = async () => {
    for (let i = 0; i < 1000 && jobs.running(1, 'github'); i++)
      await new Promise((r) => setTimeout(r, 10))
    assert.equal(jobs.running(1, 'github'), false)
  }
  const connect = async (models = true) => {
    const r = await api('/connect', { source: 'github', token: 'testToken', models })
    assert.equal(r.status, 200)
    await wait()
  }
  t.after(async () => {
    await wait()
    jobs.github.stop(1)
    server.close()
    server.closeAllConnections()
    s.db.close()
    rmSync(root, { force: true, recursive: true })
  })
  return { ...h, mock, api, model, connect, base, cookie, wait, env, requestGithub }
}
