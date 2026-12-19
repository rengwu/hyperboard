import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import sharp from 'sharp'
import { hash, check } from './store.js'

async function request(url, headers) {
  const r = await fetch(url, {
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(60000),
  })
  if (!r.ok) {
    await r.body?.cancel()
    const e = new Error(
      'Source returned HTTP ' + r.status + (r.status === 401 ? ' · Reconnect your account' : ''),
    )
    e.retry = Number(r.headers.get('x-rate-limit-reset')) * 1000
    throw e
  }
  return r
}
export const mediaPath = (s, owner, source, key) => s.dir + '/media/' + owner + '/' + source + '/' + key
async function download(s, owner, source, url, headers) {
  const key = hash(url + 'preview')
  const path = mediaPath(s, owner, source, key)
  if (existsSync(path)) return key
  mkdirSync(mediaPath(s, owner, source, ''), { recursive: true })
  const r = await request(url, headers)
  let left = 20 * 1024 ** 2
  async function* bytes() {
    for await (const chunk of r.body) {
      left -= chunk.length
      check(left >= 0, 'Media size limit exceeded')
      yield chunk
    }
  }
  try {
    const preview = sharp({ limitInputPixels: 50000000 })
      .rotate()
      .resize(960, 960, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 82 })
    await pipeline(bytes(), preview, createWriteStream(path + '.part'))
    renameSync(path + '.part', path)
    return key
  } finally {
    rmSync(path + '.part', { force: true })
  }
}
// Per-owner directories prevent cross-user reuse. Only sweep after a complete refresh.
function prunePreviews(s, owner, source) {
  const dir = mediaPath(s, owner, source, '')
  if (!existsSync(dir)) return
  const keep = new Set(
    s
      .all(
        `SELECT json_extract(j.value,'$.preview') AS key
    FROM items i,json_each(i.payload,'$.media') j WHERE i.owner=? AND i.source=? AND removed=0`,
        owner,
        source,
      )
      .map((r) => r.key),
  )
  for (const key of readdirSync(dir)) {
    if (/^[a-f0-9]{64}$/.test(key) && !keep.has(key)) rmSync(dir + key, { force: true })
  }
}
export function scheduler(s, env) {
  const active = new Set()
  const running = (owner, name) => active.has(owner + ':' + name)
  async function sync(owner, name) {
    const key = owner + ':' + name
    if (active.has(key)) return
    active.add(key)
    let pending = 0
    const mark = (message, due, success = false) =>
      s.run(
        'UPDATE sources SET message=?,due=?,last=CASE WHEN ? THEN ? ELSE last END WHERE owner=? AND source=?',
        message,
        due,
        +success,
        Date.now(),
        owner,
        name,
      )
    async function file(...args) {
      try {
        return await download(s, owner, name, ...args)
      } catch {
        pending++
        return null
      }
    }
    try {
      const c = s.source(owner, name)
      if (!c) return
      const save = () => s.source(owner, name, c)
      let more = false
      if (name === 'linkding') {
        const headers = { Authorization: 'Token ' + c.token }
        const entries = new Map()
        for (const path of ['/api/bookmarks/', '/api/bookmarks/archived/']) {
          for (let offset = 0; ; ) {
            const page = await (
              await request(c.base + path + '?limit=100&offset=' + offset, headers)
            ).json()
            check(Array.isArray(page.results) && Number.isInteger(page.count), 'Invalid Linkding page')
            for (const b of page.results) {
              const p = {
                url: b.url,
                title: b.title || b.website_title || b.url,
                text: b.description || b.website_description || '',
                tags: b.tag_names || [],
                savedAt: b.date_added,
                kinds: [b.is_archived ? 'archived' : 'bookmark'],
                media: [],
              }
              if (b.preview_image_url) {
                const url = new URL(b.preview_image_url, c.base)
                if (url.origin === c.base)
                  p.media.push({ type: 'image', preview: await file(url.href, headers) })
              }
              entries.set(String(b.id), p)
            }
            offset += page.results.length
            if (!page.next) {
              check(offset >= page.count, 'Incomplete Linkding page')
              break
            }
            check(page.results.length && offset < 1000000, 'Invalid pagination')
          }
        }
        s.transaction(() => {
          for (const [id, p] of entries) s.put(owner, name, id, p)
          for (const row of s.all(
            'SELECT remote FROM items WHERE owner=? AND source=? AND removed=0',
            owner,
            name,
          )) {
            if (!entries.has(row.remote)) s.put(owner, name, row.remote, null, true)
          }
        })
      } else {
        const headers = { Authorization: 'Bearer ' + c.token }
        for (let n = 0; n < 100; n++) {
          const page = await (
            await request(c.base + '/v1/changes?cursor=' + (c.cursor || 0), headers)
          ).json()
          check(Array.isArray(page.items) && Number.isSafeInteger(page.cursor), 'Invalid change feed')
          for (const it of page.items) {
            if (it.removed) continue
            check(Number.isSafeInteger(it.id), 'Invalid record')
            for (const [i, m] of it.payload.media.entries()) {
              delete m.original
              if (m.preview) {
                const path = c.base + '/api/items/' + it.id + '/media/' + i
                m.preview = await file(path, headers)
                check(m.preview, 'Preview unavailable')
              }
            }
          }
          s.transaction(() => {
            for (const it of page.items) s.put(owner, name, it.id, it.payload, !!it.removed)
            c.cursor = page.cursor
            save()
          })
          more = !!page.more
          if (!more) break
        }
      }
      prunePreviews(s, owner, name)
      const seconds = Math.max(60, Number(env.SYNC_SECONDS) || 900)
      mark(
        [
          more ? 'Backfill in progress' : 'Up to date',
          pending ? pending + ' media pending' : '',
        ]
          .filter(Boolean)
          .join(' · '),
        Date.now() + seconds * 1000,
        true,
      )
    } catch (e) {
      const message =
        e.status || /^(Source returned)/.test(e.message)
          ? e.message
          : 'Sync failed · Check connection and credentials'
      const wait = 900
      mark(message, Math.max(Date.now() + wait * 1000, e.retry || 0))
    } finally {
      active.delete(key)
    }
  }
  function tick() {
    for (const r of s.all('SELECT owner,source FROM sources WHERE due<=?', Date.now()))
      void sync(r.owner, r.source)
  }
  return { tick, sync, running }
}
