import { mkdirSync, createWriteStream, existsSync, renameSync, rmSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { randomUUID } from 'node:crypto'
import { check, annotated, savedKey } from './store.js'

const validId = (id) => typeof id === 'string' && /^\d{1,40}$/.test(id)
const validKey = (key) => /^[a-f0-9]{64}$/.test(key)
const mediaDir = (s, owner) => resolve(s.dir, 'media', String(owner), 'local')
function copyPath(s, owner, m, preview) {
  check(validKey(m.key))
  return resolve(mediaDir(s, owner), m.key + (preview ? '.jpg' : ''))
}
const allowed = /^(image\/(jpeg|png|gif|webp|avif|tiff)|video\/(mp4|webm))$/
async function fetchMedia(c, id, i, m, preview, range) {
  check(
    c && validId(id) && Number.isSafeInteger(i) && i >= 0 && validKey(m.key),
    'Invalid Cosmos media',
    404,
  )
  const url =
    c.base + '/api/items/' + id + '/media/' + i + '?v=' + m.key + (preview ? '&preview=1' : '')
  const headers = { Authorization: 'Bearer ' + c.token }
  if (range) headers.Range = range
  const r = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(180000) })
  if (r.status === 416) {
    await r.body?.cancel()
    check(false, 'Invalid range', 416)
  }
  if (
    (r.status !== 200 && !(range && r.status === 206)) ||
    r.headers.get('content-type') !== (preview ? 'image/jpeg' : m.mime)
  ) {
    await r.body?.cancel()
    check(false, 'Cosmos media unavailable. Refresh the source and retry', 409)
  }
  return r
}
// Only the JPEG rendition is available to agents, even for a video attachment.
export async function cosmosPreview(s, owner, p, i) {
  const m = p.media[i]
  check(p.source === 'cosmos' && m?.preview && allowed.test(m.mime), 'Unavailable', 404)
  const path = copyPath(s, owner, m, true)
  if (existsSync(path)) return readFile(path)
  const r = await fetchMedia(s.source(owner, 'cosmos'), p.cosmosId, i, m, true)
  const chunks = []
  let size = 0
  for await (const chunk of r.body) {
    size += chunk.length
    check(size <= 12 * 1024 * 1024, 'Preview too large', 413)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
export async function sendCosmos(s, req, res, p, preview) {
  check(req.personal && /^\d+$/.test(req.params.i), 'Unavailable', 404)
  const i = Number(req.params.i),
    m = p.media[i]
  check(m && allowed.test(m.mime), 'Unavailable', 404)
  const path = copyPath(s, req.owner, m, preview)
  res.type(preview ? 'image/jpeg' : m.mime)
  if (existsSync(path)) return res.sendFile(path)
  check(p.source === 'cosmos', 'Missing local copy', 404)
  const r = await fetchMedia(
    s.source(req.owner, 'cosmos'),
    p.cosmosId,
    i,
    m,
    preview,
    req.headers.range,
  )
  for (const name of ['content-length', 'content-range', 'accept-ranges']) {
    if (r.headers.has(name)) res.set(name, r.headers.get(name))
  }
  res.status(r.status)
  await pipeline(r.body, res).catch(() => res.destroy())
}

// An archive tombstone can arrive after the file itself has gone. Pin the assets
// before accepting the first personal note/tag, even if the next sync is days away.
async function preserve(s, owner, c, p) {
  mkdirSync(mediaDir(s, owner), { recursive: true, mode: 0o700 })
  for (const [i, m] of p.media.entries()) {
    for (const preview of [false, true]) {
      const path = copyPath(s, owner, m, preview)
      if (existsSync(path)) continue
      const tmp = path + '.' + randomUUID()
      try {
        const r = await fetchMedia(c, p.cosmosId || p.id, i, m, preview)
        let left = 1024 ** 3
        async function* chunks() {
          for await (const chunk of r.body) {
            left -= chunk.length
            check(left >= 0, 'Media too large')
            yield chunk
          }
        }
        await pipeline(chunks(), createWriteStream(tmp, { mode: 0o600 }))
        renameSync(tmp, path)
      } finally {
        rmSync(tmp, { force: true })
      }
    }
  }
}
function localRow(s, owner, remote) {
  return s.get(
    "SELECT * FROM items WHERE owner=? AND source='cosmos' AND remote=? AND removed=0",
    owner,
    remote,
  )
}
export async function beforeEdit(s, owner, edit) {
  if (!edit.add && !edit.note?.trim()) return
  const c = s.source(owner, 'cosmos')
  if (c?.keepLocal === false) return
  for (const id of edit.ids) {
    const row = s.get(
      "SELECT * FROM items WHERE owner=? AND id=? AND source='cosmos' AND removed=0",
      owner,
      id,
    )
    if (!row) continue
    await preserve(s, owner, c, JSON.parse(row.payload))
    check(
      localRow(s, owner, row.remote)?.revision === row.revision,
      'Save changed. Retry your edit',
      409,
    )
  }
}
export async function setCosmosRetention(s, owner, config, keepLocal) {
  try {
    if (keepLocal) {
      for (const row of s.all(
        "SELECT * FROM items WHERE owner=? AND source='cosmos' AND removed=0",
        owner,
      ))
        if (annotated(row)) await preserve(s, owner, config, JSON.parse(row.payload))
    }
    s.source(owner, 'cosmos', { ...config, keepLocal })
  } finally {
    // If a download failed, the old setting still applies.
    pruneCopies(s, owner)
  }
}
export function pruneCopies(s, owner) {
  const dir = mediaDir(s, owner)
  if (!existsSync(dir)) return
  const keys = new Set()
  const keep = s.source(owner, 'cosmos')?.keepLocal !== false
  for (const row of s.all(
    "SELECT * FROM items WHERE owner=? AND source IN ('cosmos','local') AND removed=0",
    owner,
  )) {
    if (row.source === 'local' || (keep && annotated(row))) {
      for (const m of JSON.parse(row.payload).media) keys.add(m.key)
    }
  }
  for (const name of readdirSync(dir)) {
    if (/^[a-f0-9]{64}(\.jpg)?$/.test(name) && !keys.has(name.slice(0, 64)))
      rmSync(resolve(dir, name), { force: true })
  }
}

export async function importCosmos(s, owner, c, page) {
  check(
    typeof page.archive === 'string' && page.archive && (!c.archive || page.archive === c.archive),
    'Different Cosmos Archive. Disconnect and reconnect',
  )
  check(
    page.cursor >= (c.cursor || 0) &&
      (!page.more || page.cursor > (c.cursor || 0)) &&
      Array.isArray(page.collections) &&
      page.collections.every((g) => validId(g.id) && typeof g.name === 'string'),
    'Invalid Cosmos page',
  )
  const config = { ...c, archive: page.archive }
  for (const { id, payload: p, removed } of page.items) {
    check(validId(id) && typeof removed === 'boolean', 'Invalid Cosmos change')
    if (removed) continue
    check(
      p?.id === id &&
        Array.isArray(p.collections) &&
        p.collections.every(validId) &&
        Array.isArray(p.media) &&
        p.media.every((m) => validKey(m.key) && allowed.test(m.mime)),
      'Invalid Cosmos item',
    )
    if (c.keepLocal !== false) {
      const previous =
        localRow(s, owner, id) ||
        s.get(
          "SELECT * FROM items WHERE owner=? AND source IN ('bin','local') AND remote=?",
          owner,
          savedKey('cosmos', config, id),
        )
      if (annotated(previous)) await preserve(s, owner, c, p)
    }
  }
  s.transaction(() => {
    for (const { id, payload, removed } of page.items) {
      if (removed) {
        const row = localRow(s, owner, id)
        if (!row) continue
        if (annotated(row) && c.keepLocal !== false) {
          for (const m of JSON.parse(row.payload).media)
            check(
              [true, false].every((preview) => existsSync(copyPath(s, owner, m, preview))),
              'Local copy missing',
              409,
            )
        }
        s.retire(row, config)
      } else {
        // The payload must never override the owner's local ID or source.
        const { title, text, url, link, savedAt, collections, tags, kinds, media } = payload
        s.put(
          owner,
          'cosmos',
          id,
          {
            cosmosId: id,
            title,
            text,
            url,
            link,
            savedAt,
            collections,
            tags,
            kinds,
            media,
          },
          false,
          config,
        )
      }
    }
    Object.assign(c, {
      collections: page.collections,
      archive: page.archive,
      cursor: page.cursor,
      expired: !!page.expired,
    })
    s.source(owner, 'cosmos', c)
  })
}
