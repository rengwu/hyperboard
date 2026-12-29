import sharp from 'sharp'
import { check, githubItemSql } from './store.js'

const api = 'https://api.github.com'
const first = api + '/user/starred?sort=created&direction=desc&per_page=100'
const day = 86400000
const stars = 'application/vnd.github.star+json'
const raw = 'application/vnd.github.raw+json'
const artQuery = `query Art($ids:[ID!]!) {
  nodes(ids:$ids) { ... on Repository {
    id nameWithOwner visibility usesCustomOpenGraphImage openGraphImageUrl
  } }
}`
const validId = (n) => Number.isSafeInteger(n) && n > 0
const visible = (r) => r?.visibility === 'public' && r.private === false
const validName = (name) =>
  typeof name === 'string' && /^[\w-]+\/[\w.-]+$/.test(name) && !/\/\.{1,2}$/.test(name)

async function bytes(response, limit) {
  const chunks = []
  for await (const chunk of response.body) {
    limit -= chunk.length
    check(limit >= 0, 'GitHub response too large', 413)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
async function json(response) {
  return JSON.parse((await bytes(response, 8 * 1024 ** 2)).toString())
}

// The only authenticated POST is a fixed GraphQL read. Never follow a redirect
// carrying credentials, or forward authorization to an artwork host.
function client(request, token, signal) {
  return async (url, { accept, etag, ids, image = false, allow = [] } = {}) => {
    const target = new URL(url)
    const headers = { 'User-Agent': 'Hyperboard-Stars' }
    check(!target.username && !target.password)
    if (!image) {
      check(target.origin === api, 'Invalid GitHub API origin')
      headers.Authorization = 'Bearer ' + token
      headers.Accept = accept || 'application/vnd.github+json'
      headers['X-GitHub-Api-Version'] = '2026-03-10'
      if (etag) headers['If-None-Match'] = etag
      if (ids) headers['Content-Type'] = 'application/json'
    } else {
      check(
        !ids &&
          [
            'https://repository-images.githubusercontent.com',
            'https://opengraph.githubassets.com',
          ].includes(target.origin),
        'Unsupported GitHub artwork',
      )
    }
    signal?.throwIfAborted()
    const timeout = AbortSignal.timeout(30000)
    const res = await request(target.href, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      method: ids ? 'POST' : 'GET',
      body: ids ? JSON.stringify({ query: artQuery, variables: { ids } }) : undefined,
      headers,
      redirect: 'error',
    })
    if (res.status === 200 || allow.includes(res.status)) return res
    await res.body?.cancel()
    const auth = !image && res.status === 401
    const reset =
      res.headers.get('x-ratelimit-remaining') === '0'
        ? Number(res.headers.get('x-ratelimit-reset')) * 1000
        : 0
    const retry = Number(res.headers.get('retry-after')) * 1000
    const limited = res.status === 429 || retry || reset
    const message = auth
      ? 'GitHub token expired or invalid · Replace token'
      : limited
        ? 'GitHub rate limit · Will retry automatically'
        : 'GitHub returned HTTP ' +
          res.status +
          (res.status === 403 ? ' · Check Starring read access' : '')
    throw Object.assign(new Error(message), {
      status: 400,
      auth,
      retry: limited ? Math.max(reset || 0, Date.now() + (retry || 60000)) : 0,
    })
  }
}

export async function githubAccount(request, token) {
  const get = client(request, token)
  const user = await json(await get(api + '/user'))
  check(validId(user.id) && typeof user.login === 'string' && user.login, 'Invalid GitHub account')
  // Check the actual account permission before replacing a working credential.
  const probe = await get(api + '/user/starred?per_page=1', { accept: stars })
  await probe.body?.cancel()
  return { id: String(user.id), login: user.login }
}

function repository({ repo: r, starred_at }) {
  check(
    validId(r?.id) &&
      typeof r.private === 'boolean' &&
      ['internal', 'public', 'private'].includes(r.visibility),
    'Invalid GitHub repository',
  )
  if (!visible(r)) return null
  check(
    validName(r.full_name) &&
      typeof r.node_id === 'string' &&
      r.node_id &&
      typeof starred_at === 'string' &&
      Number.isFinite(Date.parse(starred_at)) &&
      Number.isSafeInteger(r.stargazers_count) &&
      typeof r.archived === 'boolean' &&
      Array.isArray(r.topics) &&
      r.topics.every((t) => typeof t === 'string'),
    'Invalid GitHub star',
  )
  const text = (value) => (typeof value === 'string' ? value : '')
  return {
    githubId: String(r.id),
    title: r.full_name,
    author: r.full_name.split('/')[0],
    url: 'https://github.com/' + r.full_name,
    text: text(r.description),
    link: /^https?:\/\//i.test(text(r.homepage)) ? r.homepage : '',
    savedAt: starred_at,
    tags: r.topics,
    kinds: ['star'],
    language: text(r.language),
    stars: r.stargazers_count,
    archived: r.archived,
    license: text(r.license?.spdx_id || r.license?.name),
    pushedAt: text(r.pushed_at),
    unavailable: false,
    media: [],
  }
}

function putStar(s, owner, remote, p, node) {
  s.restore(owner, 'github', remote, {})
  const old = s.get(
    "SELECT payload FROM items WHERE owner=? AND source='github' AND remote=?",
    owner,
    remote,
  )
  const prior = old && JSON.parse(old.payload)
  p.media = prior?.media || []
  const id = s.put(owner, 'github', remote, p)
  s.run(
    `INSERT INTO github_cache(item,node) VALUES(?,?)
    ON CONFLICT(item) DO UPDATE SET node=excluded.node, missing=0,
      due=CASE WHEN missing>0 OR ? THEN 0 ELSE due END`,
    id,
    node,
    +(prior?.pushedAt !== p.pushedAt || prior?.title !== p.title),
  )
}

function nextPage(res, account, page) {
  const link = res.headers.get('link') || ''
  const match = link.match(/<([^>]+)>;\s*rel="next"/)
  if (!match) {
    check(!link.includes('next'), 'Invalid GitHub pagination')
    return ''
  }
  const next = new URL(match[1])
  check(
    next.origin === api &&
      ['/user/starred', '/user/' + account + '/starred'].includes(next.pathname) &&
      Number(next.searchParams.get('page')) === page + 1 &&
      next.searchParams.get('per_page') === '100',
    'Invalid GitHub pagination',
  )
  return next.href
}

function update(s, owner, patch) {
  const current = s.source(owner, 'github')
  if (current) s.source(owner, 'github', { ...current, ...patch })
}

// Commit positive results one page at a time. Only a complete scan may mark
// missing IDs. A second scan and two independent API checks precede removal.
export async function syncGithub(s, owner, c, request, manual) {
  const get = client(request, c.token)
  const full = manual || !!c.next || !c.lastFull || Date.now() - c.lastFull >= day || c.verify
  if (manual)
    s.run(
      `UPDATE github_cache SET due=0 WHERE failures>0 AND item IN
    (SELECT id FROM items WHERE owner=? AND source='github')`,
      owner,
    )
  let url = c.next || first
  let page = c.next ? c.page : 1
  if (!c.next) s.run('DELETE FROM github_seen WHERE owner=?', owner)
  try {
    while (url) {
      const res = await get(url, { accept: stars })
      const rows = await json(res)
      check(
        Array.isArray(rows) && rows.length <= 100 && (rows.length || page === 1),
        'Invalid GitHub page',
      )
      const next = nextPage(res, c.id, page)
      check(!next || rows.length === 100, 'Incomplete GitHub page')
      let known = false
      s.transaction(() => {
        for (const row of rows) {
          const p = repository(row)
          const remote = c.id + ':' + row.repo.id
          if (!p) {
            const prior = s.get(
              "SELECT payload FROM items WHERE owner=? AND source='github' AND remote=? AND removed=0",
              owner,
              remote,
            )
            if (prior)
              s.put(owner, 'github', remote, { ...JSON.parse(prior.payload), unavailable: true })
            continue
          }
          check(
            s.run('INSERT OR IGNORE INTO github_seen VALUES(?,?)', owner, remote).changes,
            'GitHub changed during sync · Retrying later',
          )
          if (
            !full &&
            s.get(
              "SELECT 1 FROM items WHERE owner=? AND source='github' AND remote=? AND removed=0",
              owner,
              remote,
            )
          )
            known = true
          putStar(s, owner, remote, p, row.repo.node_id)
        }
        if (full && next) update(s, owner, { next, page: page + 1 })
      })
      if (!full && known) break
      url = next
      page++
    }
    s.transaction(() => {
      if (full) {
        const missing = s.all(
          `SELECT id,remote,payload FROM items i WHERE owner=? AND source='github'
          AND removed=0 AND NOT EXISTS (SELECT 1 FROM github_seen WHERE owner=i.owner AND remote=i.remote)`,
          owner,
        )
        for (const row of missing) {
          s.put(owner, 'github', row.remote, { ...JSON.parse(row.payload), unavailable: true })
          s.run('UPDATE github_cache SET missing=missing+1,due=0 WHERE item=?', row.id)
        }
        const verify = !!s.get(
          `SELECT 1 FROM github_cache JOIN items ON id=item WHERE owner=?
          AND source='github' AND missing=1 LIMIT 1`,
          owner,
        )
        update(s, owner, { lastFull: Date.now(), verify, next: null, page: 1, paused: false })
      }
      s.run('DELETE FROM github_seen WHERE owner=?', owner)
    })
  } catch (e) {
    if (!e.retry) update(s, owner, { next: null, page: 1, lastFull: 0 })
    throw e
  }
}

async function confirmRemoval(s, owner, row, get, signal) {
  const p = JSON.parse(row.payload)
  const repo = await get(api + '/repos/' + p.title, { allow: [404, 301, 302] })
  if (repo.status === 200) {
    const current = await json(repo)
    if (visible(current) && String(current.id) === p.githubId) {
      const status = await get(api + '/user/starred/' + p.title, { allow: [204, 404] })
      await status.body?.cancel()
      signal.throwIfAborted()
      if (status.status === 204) {
        // A star added during pagination can disappear from the scan.
        s.transaction(() => {
          s.put(owner, 'github', row.remote, { ...p, unavailable: false })
          s.run('UPDATE github_cache SET due=0,missing=0 WHERE item=?', row.id)
          update(s, owner, { verify: true })
        })
        return
      }
      if (status.status === 404) {
        s.transaction(() => {
          const latest = s.get(
            "SELECT * FROM items WHERE id=? AND source='github' AND removed=0",
            row.id,
          )
          if (latest) s.retire(latest, s.source(owner, 'github'))
        })
        return
      }
    }
  } else await repo.body?.cancel()
  signal.throwIfAborted()
  // Inaccessible or moved. Preserve annotations and retry on the next full scan.
  s.run('UPDATE github_cache SET due=? WHERE item=?', Date.now() + day, row.id)
}

async function readme(get, p, row) {
  const res = await get(api + '/repos/' + p.title + '/readme', {
    accept: raw,
    etag: row.etag,
    allow: [304, 404],
  })
  if (res.status === 304) return null
  if (res.status === 404) {
    await res.body?.cancel()
    return { text: '', etag: null }
  }
  const data = await optionalBytes(res, 1024 ** 2)
  return {
    text: data ? data.toString('utf8').replaceAll('\0', '') : '',
    etag: res.headers.get('etag'),
  }
}

// A size limit is a permanent skip for this version, not a network failure.
// Leave the limit on API responses strict so a partial star list never commits.
async function optionalBytes(res, limit) {
  try {
    return await bytes(res, limit)
  } catch (error) {
    if (error.status !== 413) throw error
    return null
  }
}

async function artwork(get, p, row, node) {
  check(
    node?.id === row.node &&
      node.nameWithOwner === p.title &&
      node.visibility === 'PUBLIC' &&
      typeof node.usesCustomOpenGraphImage === 'boolean',
    'GitHub preview metadata unavailable',
  )
  const url = node.usesCustomOpenGraphImage ? node.openGraphImageUrl : ''
  if (!url) return { url: '', image: null }
  if (url === row.artwork) return null
  const res = await get(url, { image: true })
  if (!/^image\/(jpeg|png|webp|gif|avif)(;|$)/i.test(res.headers.get('content-type'))) {
    await res.body?.cancel()
    check(false, 'Invalid GitHub preview')
  }
  const data = await optionalBytes(res, 12 * 1024 ** 2)
  // Cache the checked URL even when there's no usable preview. A new custom
  // image has a different URL and will be fetched on the next check.
  if (!data) return { url, image: null }
  try {
    const image = await sharp(data, { limitInputPixels: 25000000 })
      .rotate()
      .resize(960, 960, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toBuffer()
    return { url, image }
  } catch (error) {
    if (error.message !== 'Input image exceeds pixel limit') throw error
    return { url, image: null }
  }
}

function retry(s, id, failures) {
  const delay = Math.min(day, 60000 * 2 ** Math.min(11, failures))
  s.run('UPDATE github_cache SET due=?,failures=failures+1 WHERE item=?', Date.now() + delay, id)
}

async function downloadBatch(s, owner, request, signal) {
  const c = s.source(owner, 'github')
  if (!c || c.paused || c.retry > Date.now()) return
  const rows = s.all(
    `SELECT id,remote,payload,node,etag,artwork,failures,missing
    FROM github_cache JOIN items ON id=item
    WHERE owner=? AND source='github' AND removed=0 AND due<=? AND missing!=1
    ORDER BY missing DESC,due, stamp DESC,id DESC LIMIT 16`,
    owner,
    Date.now(),
  )
  if (!rows.length) return
  const get = client(request, c.token, signal)
  const nodes = new Map()
  const ids = rows
    .filter((r) => !r.missing && !JSON.parse(r.payload).unavailable)
    .map((r) => r.node)
  if (ids.length) {
    try {
      const result = await json(await get(api + '/graphql', { ids }))
      if (result.errors?.some((e) => e.type === 'RATE_LIMITED'))
        throw Object.assign(new Error('GitHub rate limit'), { retry: Date.now() + 900000 })
      for (const n of result.data?.nodes || []) if (n) nodes.set(n.id, n)
    } catch (e) {
      if (signal.aborted || e.auth || e.retry) throw e
      // Artwork lookup failures must not prevent README indexing.
    }
  }
  for (const row of rows) {
    signal.throwIfAborted()
    const p = JSON.parse(row.payload)
    try {
      if (row.missing >= 2) {
        await confirmRemoval(s, owner, row, get, signal)
        continue
      }
      const node = nodes.get(row.node)
      // A repository can change owner or visibility while waiting in the queue.
      // Verify the saved path before requesting content, even on GraphQL errors.
      let available = node?.visibility === 'PUBLIC' && node.nameWithOwner === p.title
      if (!node && !p.unavailable) {
        const res = await get(api + '/repos/' + p.title, { allow: [404] })
        if (res.status === 404) await res.body?.cancel()
        else {
          const repo = await json(res)
          available = visible(repo) && String(repo.id) === p.githubId && repo.full_name === p.title
        }
      }
      signal.throwIfAborted()
      if (p.unavailable || !available) {
        s.transaction(() => {
          s.put(owner, 'github', row.remote, { ...p, unavailable: true })
          s.run('UPDATE github_cache SET due=? WHERE item=?', Date.now() + day, row.id)
        })
        continue
      }
      let failed = false
      const optional = (e) => {
        if (e.retry || e.auth || signal.aborted) throw e
        failed = true
      }
      const doc = await readme(get, p, row).catch(optional)
      const art = await artwork(get, p, row, node).catch(optional)
      signal.throwIfAborted()
      s.transaction(() => {
        if (doc) {
          s.run('UPDATE github_words SET readme=? WHERE rowid=?', doc.text, row.id)
          s.run('UPDATE github_cache SET etag=? WHERE item=?', doc.etag, row.id)
        }
        if (art) {
          s.run(
            'UPDATE github_cache SET image=?,artwork=? WHERE item=?',
            art.image,
            art.url,
            row.id,
          )
          p.media = art.image ? [{ type: 'image', preview: true, alt: p.title }] : []
          s.put(owner, 'github', row.remote, p)
        }
        if (failed) retry(s, row.id, row.failures)
        else
          s.run(
            'UPDATE github_cache SET due=?,failures=0 WHERE item=?',
            Date.now() + 7 * day,
            row.id,
          )
      })
    } catch (e) {
      if (e.auth || e.retry || signal.aborted) throw e
      retry(s, row.id, row.failures)
    }
  }
}

export function pauseGithub(s, owner, e) {
  if (e.auth) update(s, owner, { paused: true })
  if (e.retry) update(s, owner, { retry: e.retry })
}

export function githubWorker(s, request) {
  const workers = new Map()
  function stop(owner) {
    workers.get(owner)?.abort()
    workers.delete(owner)
  }
  async function run(owner) {
    if (workers.has(owner)) return
    const controller = new AbortController()
    workers.set(owner, controller)
    try {
      await downloadBatch(s, owner, request, controller.signal)
    } catch (e) {
      if (!controller.signal.aborted) {
        pauseGithub(s, owner, e)
        s.run(
          "UPDATE sources SET message=?,due=max(due,?) WHERE owner=? AND source='github'",
          e.auth
            ? e.message
            : e.retry
              ? 'GitHub rate limit · Retrying later'
              : 'GitHub downloads interrupted',
          e.retry || 0,
          owner,
        )
      }
    } finally {
      if (workers.get(owner) === controller) workers.delete(owner)
    }
  }
  return { run, stop }
}

export function githubInfo(s, owner) {
  const languages = s.all(
    `SELECT DISTINCT json_extract(payload,'$.language') AS language FROM items
    WHERE owner=? AND ${githubItemSql} AND removed=0 AND language!='' ORDER BY language COLLATE NOCASE`,
    owner,
  )
  const topics = s.all(
    `SELECT DISTINCT j.value FROM items i,json_each(i.payload,'$.tags') j
    WHERE i.owner=? AND ${githubItemSql} AND i.removed=0 ORDER BY j.value`,
    owner,
  )
  return { languages: languages.map((r) => r.language), topics: topics.map((r) => r.value) }
}

export function githubStatus(s, owner) {
  const { login } = s.source(owner, 'github')
  return {
    login,
    ...s.get(
      `SELECT count(*) AS imported,
    count(*) FILTER (WHERE missing=0 AND due=0) AS pending,
    count(*) FILTER (WHERE missing=0 AND due>0 AND failures>0) AS issues,
    count(*) FILTER (WHERE json_extract(payload,'$.unavailable')) AS unavailable
    FROM items JOIN github_cache ON item=id WHERE owner=? AND source='github' AND removed=0`,
      owner,
    ),
  }
}
