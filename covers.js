import http from 'node:http'
import https from 'node:https'
import dns from 'node:dns'
import { BlockList, isIP } from 'node:net'
import { gunzipSync, brotliDecompressSync, inflateSync } from 'node:zlib'
import { mkdirSync, renameSync, rmSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import sharp from 'sharp'
import { check, hash } from './store.js'

// Bookmarks can point anywhere, so a link must never reach this machine or its private network.
const blocked = new BlockList()
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
])
  blocked.addSubnet(net, bits, 'ipv4')
// Teredo, documentation and 6to4 ranges can wrap a private IPv4 address.
for (const [net, bits] of [['2001::', 32], ['2001:db8::', 32], ['2002::', 16]]) blocked.addSubnet(net, bits, 'ipv6')
const global6 = new BlockList()
global6.addSubnet('2000::', 3, 'ipv6')
export function publicAddress(ip) {
  const family = isIP(ip)
  if (family === 4) return !blocked.check(ip, 'ipv4')
  return family === 6 && global6.check(ip, 'ipv6') && !blocked.check(ip, 'ipv6')
}
// Checking inside the socket's own lookup means the checked address is the one connected to.
function lookup(host, options, callback) {
  dns.lookup(host, { ...options, all: true }, (error, found) => {
    if (error) return callback(error)
    if (!found.length || !found.every((a) => publicAddress(a.address)))
      return callback(new Error('Private address refused'))
    if (options.all) callback(null, found)
    else callback(null, found[0].address, found[0].family)
  })
}
function open(url, accept, signal) {
  const u = new URL(url)
  check(/^https?:$/.test(u.protocol) && !u.port && !u.username && !u.password, 'Unsupported link')
  const literal = u.hostname.replace(/^\[|\]$/g, '')
  check(!isIP(literal) || publicAddress(literal), 'Private address refused')
  return new Promise((resolve, reject) => {
    ;(u.protocol === 'https:' ? https : http)
      .get(u, {
        lookup,
        signal,
        headers: {
          Accept: accept,
          'Accept-Encoding': 'identity',
          'User-Agent': 'Mozilla/5.0 (compatible; Hyperboard link preview)',
        },
      }, resolve)
      .on('error', reject)
  })
}
const unpack = { gzip: gunzipSync, 'x-gzip': gunzipSync, br: brotliDecompressSync, deflate: inflateSync }
export async function fetchPublic(url, { accept, max }) {
  const signal = AbortSignal.timeout(15000)
  for (let hop = 0; hop < 5; hop++) {
    const r = await open(url, accept, signal)
    if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) {
      r.destroy()
      url = new URL(r.headers.location, url).href
      continue
    }
    if (r.statusCode !== 200) {
      r.destroy()
      check(false, 'Link returned HTTP ' + r.statusCode)
    }
    const chunks = []
    let size = 0
    for await (const chunk of r) {
      size += chunk.length
      check(size <= max, 'Link is too large')
      chunks.push(chunk)
    }
    const decode = unpack[r.headers['content-encoding']]
    const body = Buffer.concat(chunks)
    return { url, body: decode ? decode(body, { maxOutputLength: max }) : body }
  }
  check(false, 'Too many redirects')
}

const entities = { amp: '&', quot: '"', '#39': "'", '#x27': "'", '#x2F': '/', '#x2f': '/' }
// The preview image a page declares for itself, as used by link previews in chat apps.
export function pageImage(html, base) {
  const found = {}
  for (const [tag] of html.matchAll(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)) {
    const at = {}
    for (const m of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g))
      at[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4]
    const name = (at.property || at.name || '').toLowerCase()
    if (at.content?.trim()) found[name] ??= at.content.trim()
  }
  const value = ['og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src']
    .map((k) => found[k])
    .find(Boolean)
  if (!value) return null
  try {
    return new URL(value.replace(/&(amp|quot|#39|#x27|#x2f);/gi, (e, k) => entities[k] ?? entities[k.toLowerCase()]), base).href
  } catch {
    return null
  }
}
const formats = ['jpeg', 'png', 'webp', 'gif', 'heif']
// Icons and tracking pixels look worse than a text card, so they count as no image.
async function render(body) {
  const image = sharp(body, { limitInputPixels: 50000000 })
  const { format, width, height } = await image.metadata()
  check(formats.includes(format) && width >= 200 && height >= 100, 'Unsuitable image')
  return image
    .rotate()
    .resize(960, 960, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 82 })
    .toBuffer()
}

const day = 86400000
const retries = [day, 7 * day, 30 * day]
const never = 8640000000000000
const origin = (cover, link) => JSON.stringify([/^https?:\/\//i.test(cover) ? cover : '', link])

// Called inside the sync transaction. Reuses a finished preview until its bookmark changes.
export function coverMedia(s, owner, remote, cover, link) {
  const source = origin(cover, link)
  const row = s.get('SELECT * FROM covers WHERE owner=? AND remote=?', owner, remote)
  if (row?.source !== source)
    s.run('INSERT OR REPLACE INTO covers(owner,remote,source) VALUES(?,?,?)', owner, remote, source)
  else if (row.preview) return [{ type: 'image', alt: '', preview: row.preview }]
  return []
}

export function coverWorker(s, request = fetchPublic) {
  const active = new Set()
  const image = async (url) => render((await request(url, { accept: 'image/*', max: 15 * 1024 ** 2 })).body)
  async function find(source) {
    const [cover, link] = JSON.parse(source)
    if (cover) {
      try {
        return await image(cover)
      } catch {}
    }
    const page = await request(link, { accept: 'text/html', max: 4 * 1024 ** 2 })
    const url = pageImage(page.body.toString('utf8'), page.url)
    check(url && url !== cover, 'No preview image')
    return image(url)
  }
  async function work(row) {
    const { owner, remote, source, tries } = row
    const current = () =>
      s.get('SELECT 1 FROM covers WHERE owner=? AND remote=? AND source=?', owner, remote, source) &&
      s.get("SELECT * FROM items WHERE owner=? AND source='raindrop' AND remote=? AND removed=0", owner, remote)
    let part
    try {
      const data = await find(source)
      const key = hash(source + 'cover')
      const dir = s.dir + '/media/' + owner + '/raindrop/'
      mkdirSync(dir, { recursive: true })
      part = dir + key + '.' + hash(remote).slice(0, 8) + '.part'
      await writeFile(part, data)
      // No awaits from here, so a sync cannot prune the file before the item refers to it.
      const item = current()
      if (!item) return
      renameSync(part, dir + key)
      s.transaction(() => {
        s.run('UPDATE covers SET preview=? WHERE owner=? AND remote=?', key, owner, remote)
        const p = JSON.parse(item.payload)
        p.media = [{ type: 'image', alt: '', preview: key }]
        s.put(owner, 'raindrop', remote, p)
      })
    } catch {
      if (current())
        s.run('UPDATE covers SET tries=?,due=? WHERE owner=? AND remote=?', tries + 1,
          retries[tries] ? Date.now() + retries[tries] : never, owner, remote)
    } finally {
      if (part) rmSync(part, { force: true })
    }
  }
  async function run(owner) {
    if (active.has(owner)) return
    active.add(owner)
    try {
      const rows = s.all(
        `SELECT c.* FROM covers c JOIN items i ON i.owner=c.owner AND i.source='raindrop' AND i.remote=c.remote
         WHERE c.owner=? AND c.preview IS NULL AND c.due<=? AND i.removed=0 ORDER BY i.stamp DESC`,
        owner, Date.now(),
      )
      await Promise.all(Array.from({ length: 6 }, async () => {
        for (let row; (row = rows.shift()); ) await work(row)
      }))
    } catch (e) {
      console.error('Raindrop previews stopped:', e.message)
    } finally {
      active.delete(owner)
    }
  }
  return { run, running: (owner) => active.has(owner) }
}
