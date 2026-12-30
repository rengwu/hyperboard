import { setTimeout as sleep } from 'node:timers/promises'
import { check, secret } from './store.js'
import { coverMedia } from './covers.js'

const callback = (env) => env.PUBLIC_URL + '/raindrop/callback'
const positive = (n) => Number.isSafeInteger(n) && n > 0
const text = (v) => (typeof v === 'string' ? v : '')
const invalid = 'Incomplete Raindrop snapshot · Previous library kept'

async function call(request, url, options) {
  const response = await request(url, {
    ...options,
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  })
  if (!response.ok) {
    await response.body?.cancel()
    check(
      false,
      [400, 401, 403].includes(response.status)
        ? 'Raindrop authorization failed · Reconnect your account'
        : 'Raindrop returned HTTP ' + response.status,
      502,
    )
  }
  const data = await response.json()
  check(data && data.result !== false, invalid)
  return data
}

async function grant(request, env, params) {
  const data = await call(request, 'https://api.raindrop.io/v1/oauth/access_token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: env.RAINDROP_CLIENT_ID,
      client_secret: env.RAINDROP_CLIENT_SECRET,
      ...params,
    }),
  })
  const refresh = data.refresh_token || params.refresh_token
  check(
    text(data.access_token) && text(refresh) && positive(data.expires_in),
    'Invalid token response',
  )
  return { token: data.access_token, refresh, expires: Date.now() + data.expires_in * 1000 }
}

// All library requests go to this fixed API origin, with no redirects or writes.
function reader(request, c) {
  let count = 0,
    start = Date.now()
  return async (path) => {
    if (count >= 100) {
      await sleep(Math.max(0, start + 61000 - Date.now()))
      count = 0
      start = Date.now()
    }
    count++
    return call(request, 'https://api.raindrop.io/rest/v1' + path, {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + c.token },
    })
  }
}

export function installRaindrop(app, s, jobs, env, request) {
  const pending = new Map()
  app.get('/raindrop/connect', (req, res) => {
    const current = s.source(req.owner, 'raindrop')
    const state = secret()
    pending.set(req.owner, {
      state,
      account: current?.id,
      models: req.query.models !== '0',
      session: req.auth.digest,
      until: Date.now() + 600000,
    })
    const query = new URLSearchParams({
      client_id: env.RAINDROP_CLIENT_ID,
      redirect_uri: callback(env),
      response_type: 'code',
      state,
    })
    res.redirect('https://raindrop.io/oauth/authorize?' + query)
  })
  app.get('/raindrop/callback', async (req, res) => {
    const entry = pending.get(req.owner)
    try {
      check(
        entry &&
          entry.session === req.auth.digest &&
          entry.until > Date.now() &&
          entry.state === req.query.state &&
          text(req.query.code),
      )
      pending.delete(req.owner)
      const c = await grant(request, env, {
        grant_type: 'authorization_code',
        code: req.query.code,
        redirect_uri: callback(env),
      })
      const { user } = await reader(request, c)('/user')
      const current = s.source(req.owner, 'raindrop')
      check(
        positive(user?._id) &&
          !jobs.running(req.owner, 'raindrop') &&
          current?.id === entry.account &&
          (!current || current.id === user._id),
      )
      s.source(req.owner, 'raindrop', {
        ...c,
        models: entry.models,
        keepLocal: current?.keepLocal !== false,
        id: user._id,
        account: text(user.fullName) || String(user._id),
      })
      void jobs.sync(req.owner, 'raindrop')
      res.redirect('/?raindrop=connected')
    } catch (e) {
      console.error('Raindrop sign-in failed:', e.message)
      res.redirect('/?raindrop=error')
    }
  })
}

function hierarchy(user, roots, children) {
  const groups = new Map()
  for (const g of [...(user.groups || [])].sort((a, b) => a.sort - b.sort))
    for (const id of g.collections || [])
      groups.set(id, { group: text(g.title), order: groups.size })

  const folders = new Map([
    ['-1', { id: '-1', title: 'Unsorted', parent: null, group: '', owned: true, seen: 0 }],
  ])
  for (const c of [
    ...roots.sort(
      (a, b) =>
        (groups.get(a._id)?.order ?? Infinity) - (groups.get(b._id)?.order ?? Infinity) ||
        a.sort - b.sort,
    ),
    ...children.sort((a, b) => a.sort - b.sort),
  ]) {
    const id = String(c._id)
    check(
      positive(c._id) && !folders.has(id) && text(c.title) && positive(c.access?.level),
      invalid,
    )
    folders.set(id, {
      id,
      title: c.title,
      parent: c.parent?.$id ? String(c.parent.$id) : null,
      group: groups.get(c._id)?.group || '',
      owned: c.access.level === 4 && (!c.user?.$id || c.user.$id === user._id),
      expected: c.count,
      seen: 0,
    })
  }
  for (const f of folders.values()) {
    const path = []
    for (let n = f; n; n = folders.get(n.parent)) {
      check(path.length < folders.size && (!n.parent || folders.has(n.parent)), invalid)
      if (!n.owned) f.owned = false
      path.push(n.title)
    }
    f.path = path.reverse()
  }
  return folders
}

const highlight = (h) => ({ text: text(h.text), note: text(h.note), color: text(h.color) })
function bookmark(b, f) {
  const link = 'https://app.raindrop.io/my/' + f.id + '/item/' + b._id
  check(
    text(b.link) && Array.isArray(b.tags) && b.tags.every((t) => typeof t === 'string'),
    invalid,
  )
  return {
    raindropId: String(b._id),
    folder: f.id,
    path: f.path,
    favorite: b.important === true,
    title: text(b.title) || b.link,
    url: /^https?:\/\//i.test(b.link) ? b.link : link,
    link,
    text: text(b.excerpt),
    tags: b.tags,
    kinds: ['bookmark'],
    media: [],
    savedAt: text(b.created),
    type: b.file?.name ? 'file' : text(b.type),
    sourceNote: text(b.note),
    highlights: b.highlights?.map(highlight) || [],
  }
}

async function pages(get, path, visit) {
  let total
  for (let page = 0; ; page++) {
    const data = await get(path + '?perpage=50&page=' + page)
    check(Array.isArray(data.items) && data.items.length <= 50, invalid)
    if (page === 0) total = data.count
    check(data.count === total, invalid)
    for (const item of data.items) visit(item)
    const seen = page * 50 + data.items.length
    if (seen === total || data.items.length < 50) {
      check(total == null || seen === total, invalid)
      return seen
    }
    check(total == null || seen < total, invalid)
  }
}

export async function syncRaindrop(s, owner, c, env, request) {
  if (c.expires <= Date.now() + 60000) {
    Object.assign(
      c,
      await grant(request, env, { grant_type: 'refresh_token', refresh_token: c.refresh }),
    )
    s.source(owner, 'raindrop', c)
  }
  const get = reader(request, c)
  const { user } = await get('/user')
  check(user?._id === c.id, 'Raindrop account changed')
  const roots = await get('/collections')
  const children = await get('/collections/childrens')
  check(
    Array.isArray(roots.items) &&
      Array.isArray(children.items) &&
      children.items.every((f) => positive(f.parent?.$id)),
    invalid,
  )
  const folders = hierarchy(user, roots.items, children.items)
  const entries = new Map(),
    seen = new Set(),
    missing = new Map(),
    covers = new Map()
  const count = await pages(get, '/raindrops/0', (b) => {
    const f = folders.get(String(b.collection?.$id ?? b.collectionId))
    check(f && positive(b._id) && !seen.has(b._id), invalid)
    seen.add(b._id)
    if (!f.owned) return
    f.seen++
    const p = bookmark(b, f)
    if (!b.highlights) missing.set(b._id, p)
    entries.set(c.id + ':' + b._id, p)
    covers.set(c.id + ':' + b._id, text(b.cover))
  })
  if (missing.size)
    await pages(get, '/highlights', (h) => {
      missing.get(h.raindropRef)?.highlights.push(highlight(h))
    })
  const stats = await get('/user/stats')
  const expected = (id) => stats.items.find((r) => r._id === id)?.count
  check(expected(0) === count && expected(-1) === folders.get('-1').seen, invalid)
  for (const f of folders.values())
    if (f.owned && f.id !== '-1') check(f.seen === f.expected, invalid)

  // Publish folders, moves, edits, and removals together, after validating every page.
  s.transaction(() => {
    s.run('DELETE FROM raindrop_folders WHERE owner=?', owner)
    let i = 0
    for (const f of folders.values()) {
      if (f.owned)
        s.run(
          'INSERT INTO raindrop_folders VALUES(?,?,?,?,?,?)',
          owner,
          f.id,
          f.parent,
          f.title,
          f.group,
          i++,
        )
    }
    for (const [remote, p] of entries) {
      p.media = coverMedia(s, owner, remote, covers.get(remote), p.url)
      s.put(owner, 'raindrop', remote, p, false, c)
    }
    for (const { remote } of s.all('SELECT remote FROM covers WHERE owner=?', owner))
      if (!entries.has(remote)) s.run('DELETE FROM covers WHERE owner=? AND remote=?', owner, remote)
    for (const row of s.all(
      "SELECT * FROM items WHERE owner=? AND source='raindrop' AND removed=0",
      owner,
    )) {
      if (entries.has(row.remote)) continue
      // A still-present bookmark can have moved into someone else's collection.
      // In that case retain only the user's own work in the Bin.
      const outsideScope = seen.has(Number(JSON.parse(row.payload).raindropId))
      s.retire(row, c, outsideScope)
    }
  })
}

export function folderList(s, owner) {
  const folders = s.all(
    'SELECT id,parent,title,heading AS "group",0 direct,0 count FROM raindrop_folders WHERE owner=? ORDER BY position',
    owner,
  ).map((f) => ({ ...f, titles: [] }))
  const byId = new Map(folders.map((f) => [f.id, f]))
  for (const row of s.all(
    `SELECT json_extract(payload,'$.folder') folder,count(*) n FROM items WHERE owner=?
     AND source='raindrop' AND removed=0 AND hidden=0 GROUP BY folder`,
    owner,
  )) {
    const f = byId.get(row.folder)
    if (!f) continue
    f.direct = row.n
    for (let n = f; n; n = byId.get(n.parent)) n.count += row.n
  }
  // The newest titles hint at what a folder card holds.
  for (const row of s.all(
    `SELECT folder,title FROM (
       SELECT json_extract(payload,'$.folder') folder,json_extract(payload,'$.title') title,
         row_number() OVER (PARTITION BY json_extract(payload,'$.folder') ORDER BY stamp DESC,id DESC) n
       FROM items WHERE owner=? AND source='raindrop' AND removed=0 AND hidden=0)
     WHERE n<=2 ORDER BY folder,n`,
    owner,
  ))
    byId.get(row.folder)?.titles.push(row.title)
  return folders
}
