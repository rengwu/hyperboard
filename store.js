import { DatabaseSync } from 'node:sqlite'
import {
  randomBytes,
  createCipheriv,
  createDecipheriv,
  createHash,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto'
import { mkdirSync } from 'node:fs'

export const secret = () => randomBytes(32).toString('base64url')
export const hash = (s) => createHash('sha256').update(s).digest('hex')
export function check(ok, message = 'Invalid request', status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status })
}
export function password(value, stored) {
  const salt = stored?.split(':')[0] || secret()
  const digest = salt + ':' + scryptSync(value, salt, 32).toString('hex')
  return stored ? timingSafeEqual(Buffer.from(stored), Buffer.from(digest)) : digest
}
export function openStore(dir, key, mode) {
  check(key?.length >= 32, 'Set APP_KEY to a random secret (at least 32 characters)')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(dir + '/' + mode + '.sqlite')
  const all = (sql, ...params) => db.prepare(sql).all(...params)
  const get = (sql, ...params) => db.prepare(sql).get(...params)
  const run = (sql, ...params) => db.prepare(sql).run(...params)
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,name TEXT UNIQUE,pass TEXT);
    CREATE TABLE IF NOT EXISTS keys(digest TEXT PRIMARY KEY,owner INTEGER,scope TEXT,expires INTEGER);
    CREATE TABLE IF NOT EXISTS sources(owner INTEGER,source TEXT,config TEXT,last INTEGER DEFAULT 0,
      message TEXT DEFAULT '',due INTEGER DEFAULT 0,PRIMARY KEY(owner,source));
    CREATE TABLE IF NOT EXISTS items(id INTEGER PRIMARY KEY AUTOINCREMENT,owner INTEGER,source TEXT,remote TEXT,
      payload TEXT,stamp INTEGER,labels TEXT DEFAULT '[]',note TEXT DEFAULT '',hidden INTEGER DEFAULT 0,
      removed INTEGER DEFAULT 0,revision INTEGER,UNIQUE(owner,source,remote));
    CREATE INDEX IF NOT EXISTS library ON items(owner,stamp DESC,id DESC);
    CREATE INDEX IF NOT EXISTS changes ON items(owner,revision);
    CREATE VIRTUAL TABLE IF NOT EXISTS words USING fts5(content);
    CREATE TABLE IF NOT EXISTS views(owner INTEGER,name TEXT,filters TEXT,PRIMARY KEY(owner,name));
    CREATE TABLE IF NOT EXISTS counter(n INTEGER);
    INSERT INTO counter SELECT 0 WHERE NOT EXISTS (SELECT 1 FROM counter);
  `)
  const aes = Buffer.from(hash(key), 'hex')
  function seal(data) {
    const iv = randomBytes(12),
      cipher = createCipheriv('aes-256-gcm', aes, iv)
    const bytes = Buffer.concat([cipher.update(JSON.stringify(data)), cipher.final()])
    return Buffer.concat([iv, cipher.getAuthTag(), bytes]).toString('base64')
  }
  function unseal(s) {
    const b = Buffer.from(s, 'base64'),
      cipher = createDecipheriv('aes-256-gcm', aes, b.subarray(0, 12))
    cipher.setAuthTag(b.subarray(12, 28))
    return JSON.parse(Buffer.concat([cipher.update(b.subarray(28)), cipher.final()]))
  }
  function issue(owner, scope) {
    const token = secret()
    run('DELETE FROM keys WHERE expires<?', Date.now())
    if (scope !== 'session') run('DELETE FROM keys WHERE owner=? AND scope=?', owner, scope)
    run(
      'INSERT INTO keys VALUES(?,?,?,?)',
      hash(token),
      owner,
      scope,
      scope === 'session' ? Date.now() + 604800000 : null,
    )
    return token
  }
  function source(owner, name, config) {
    if (config)
      run(
        `INSERT INTO sources(owner,source,config) VALUES(?,?,?)
      ON CONFLICT(owner,source) DO UPDATE SET config=excluded.config`,
        owner,
        name,
        seal(config),
      )
    const row = get('SELECT config FROM sources WHERE owner=? AND source=?', owner, name)
    return row && unseal(row.config)
  }
  const revision = () => get('UPDATE counter SET n=n+1 RETURNING n').n
  function index(id) {
    const row = get('SELECT * FROM items WHERE id=?', id)
    run('DELETE FROM words WHERE rowid=?', id)
    if (row.removed) return
    const p = JSON.parse(row.payload)
    run(
      'INSERT INTO words(rowid,content) VALUES(?,?)',
      id,
      [p.title, p.text, p.author, p.quote, p.url, ...p.tags, ...JSON.parse(row.labels)].join(' '),
    )
  }
  // Call inside a transaction so the FTS index, change sequence and row agree.
  function put(owner, source, remote, p, removed = false) {
    const key = [owner, source, String(remote)]
    const old = get('SELECT * FROM items WHERE owner=? AND source=? AND remote=?', ...key)
    if (removed && (!old || old.removed)) return
    const payload = JSON.stringify(removed ? {} : p)
    if (old?.payload === payload && old.removed === Number(removed)) return
    const stamp = Date.parse(p?.savedAt) || old?.stamp || Date.parse(p?.publishedAt) || Date.now()
    const { id } = get(
      `INSERT INTO items(owner,source,remote,payload,stamp,removed,revision) VALUES(?,?,?,?,?,?,?)
       ON CONFLICT(owner,source,remote) DO UPDATE SET payload=excluded.payload,stamp=excluded.stamp,
       removed=excluded.removed,revision=excluded.revision RETURNING id`,
      ...key,
      payload,
      stamp,
      +removed,
      revision(),
    )
    index(id)
  }
  function edit(owner, ids, edit) {
    transaction(() => {
      for (const id of ids) {
        const row = get('SELECT * FROM items WHERE id=? AND owner=? AND removed=0', id, owner)
        check(row, 'Item unavailable', 404)
        const labels = new Set(JSON.parse(row.labels))
        if (edit.add) labels.add(edit.add)
        if (edit.remove) labels.delete(edit.remove)
        run(
          'UPDATE items SET labels=?,note=?,hidden=?,revision=? WHERE id=?',
          JSON.stringify([...labels]),
          edit.note ?? row.note,
          +(edit.hidden ?? row.hidden),
          revision(),
          id,
        )
        index(id)
      }
    })
  }
  function item(row, privateFields = false) {
    return {
      id: row.id,
      source: row.source,
      ...JSON.parse(row.payload),
      labels: JSON.parse(row.labels),
      ...(privateFields ? { note: row.note, hidden: !!row.hidden } : {}),
    }
  }
  function search(owner, f = {}, personal = false, allowX = true) {
    const conditions = ['owner=?', 'removed=0', 'hidden=?'],
      args = [owner, Number(personal && f.hidden === '1')]
    function add(sql, ...values) {
      conditions.push(sql)
      args.push(...values)
    }
    if (!allowX) add("source!='x'")
    if (f.source) add('source=?', f.source)
    if (f.kind) add("EXISTS(SELECT 1 FROM json_each(payload,'$.kinds') WHERE value=?)", f.kind)
    if (f.media)
      add(
        "EXISTS(SELECT 1 FROM json_each(payload,'$.media') WHERE json_extract(value,'$.type')=?)",
        f.media,
      )
    if (f.tag)
      add(
        "(EXISTS(SELECT 1 FROM json_each(labels) WHERE value=?) OR EXISTS(SELECT 1 FROM json_each(payload,'$.tags') WHERE value=?))",
        f.tag,
        f.tag,
      )
    if (f.author) add("json_extract(payload,'$.author')=? COLLATE NOCASE", f.author)
    const terms = f.q?.match(/[\p{L}\p{N}]+/gu)?.slice(0, 12)
    if (terms?.length)
      add(
        'id IN (SELECT rowid FROM words WHERE words MATCH ?)',
        terms.map((t) => '"' + t + '"*').join(' '),
      )
    const where = () => ' FROM items WHERE ' + conditions.join(' AND ')
    const total = get('SELECT count(*) n' + where(), ...args).n
    if (f.cursor) {
      check(/^\d+:\d+$/.test(f.cursor))
      add('(stamp,id)<(?,?)', ...f.cursor.split(':').map(Number))
    }
    const limit = Math.max(1, Math.min(60, Number.parseInt(f.limit) || 24))
    const rows = all('SELECT *' + where() + ' ORDER BY stamp DESC,id DESC LIMIT ?', ...args, limit + 1)
    const last = rows[limit - 1]
    return {
      total,
      items: rows.slice(0, limit).map((r) => item(r, personal)),
      cursor: rows.length > limit ? last.stamp + ':' + last.id : null,
    }
  }
  return { db, get, all, run, transaction, issue, source, put, edit, item, search, dir, mode }
}
