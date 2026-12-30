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
export const localSources = ['github', 'cosmos', 'raindrop', 'linkding', 'youtube']
export const modelSources = ['linkding', 'x', 'pinterest', 'cosmos', 'raindrop', 'github', 'youtube']
// For repositories, payload.tags holds GitHub topics. Personal tags live in labels.
export const githubItemSql = "(source='github' OR (source='local' AND remote LIKE 'github:%'))"
export const annotated = (row) => !!row && !!(row.note.trim() || JSON.parse(row.labels).length)

// GitHub and Raindrop remote IDs already include the connected account.
// An archive's row number alone is not unique after switching servers.
export function savedKey(name, config, remote) {
  const scope = config.archive || config.base
  return name + ':' + (scope ? hash(scope) + ':' : '') + remote
}

export function openStore(dir, key, mode, legacyXModels = false) {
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
      message TEXT DEFAULT '',due INTEGER DEFAULT 0,models INTEGER DEFAULT 0,PRIMARY KEY(owner,source));
    CREATE TABLE IF NOT EXISTS pinterest_auth(owner INTEGER PRIMARY KEY,config TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS items(id INTEGER PRIMARY KEY AUTOINCREMENT,owner INTEGER,source TEXT,remote TEXT,
      payload TEXT,stamp INTEGER,labels TEXT DEFAULT '[]',note TEXT DEFAULT '',hidden INTEGER DEFAULT 0,
      removed INTEGER DEFAULT 0,revision INTEGER,UNIQUE(owner,source,remote));
    CREATE INDEX IF NOT EXISTS library ON items(owner,stamp DESC,id DESC);
    CREATE INDEX IF NOT EXISTS changes ON items(owner,revision);
    CREATE VIRTUAL TABLE IF NOT EXISTS words USING fts5(content,annotations);
    CREATE TABLE IF NOT EXISTS github_cache(
      item INTEGER PRIMARY KEY REFERENCES items(id), node TEXT NOT NULL,
      etag TEXT, image BLOB, artwork TEXT, due INTEGER DEFAULT 0, failures INTEGER DEFAULT 0,
      missing INTEGER DEFAULT 0);
    CREATE INDEX IF NOT EXISTS github_due ON github_cache(due);
    CREATE VIRTUAL TABLE IF NOT EXISTS github_words USING fts5(metadata, labels, readme);
    CREATE TABLE IF NOT EXISTS github_seen(owner INTEGER, remote TEXT, PRIMARY KEY(owner,remote));
    CREATE TABLE IF NOT EXISTS raindrop_folders(
      owner INTEGER, id TEXT, parent TEXT, title TEXT, heading TEXT, position INTEGER,
      PRIMARY KEY(owner,id));
    CREATE TABLE IF NOT EXISTS covers(owner INTEGER,remote TEXT,source TEXT NOT NULL,preview TEXT,
      tries INTEGER NOT NULL DEFAULT 0,due INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(owner,remote));
    CREATE INDEX IF NOT EXISTS children ON raindrop_folders(owner,parent);
    CREATE INDEX IF NOT EXISTS raindrop_home ON items(owner,json_extract(payload,'$.folder'))
      WHERE source='raindrop' AND removed=0;
    CREATE TABLE IF NOT EXISTS views(id TEXT NOT NULL,owner INTEGER,name TEXT,filters TEXT,PRIMARY KEY(owner,name));
    CREATE TABLE IF NOT EXISTS counter(n INTEGER);
    INSERT INTO counter SELECT 0 WHERE NOT EXISTS (SELECT 1 FROM counter);
  `)
  // Give existing saved views a durable identity without changing names or rules.
  if (!get("SELECT 1 FROM pragma_table_info('views') WHERE name='id'")) {
    transaction(() => {
      db.exec(`
        ALTER TABLE views ADD COLUMN id TEXT;
        UPDATE views SET id=lower(hex(randomblob(12)));
      `)
    })
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS view_id ON views(id)')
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
  // Sync and credential renewal write snapshots of the config. Keep the access
  // switch independent so a late sync cannot undo a user's change.
  if (!get("SELECT 1 FROM pragma_table_info('sources') WHERE name='models'")) {
    transaction(() => {
      db.exec('ALTER TABLE sources ADD COLUMN models INTEGER DEFAULT 0')
      for (const row of all('SELECT owner,source,config FROM sources')) {
        const enabled = row.source === 'linkding' || (row.source === 'x' && legacyXModels) ||
          (row.source === 'github' && unseal(row.config).models === true)
        if (enabled) run('UPDATE sources SET models=1 WHERE owner=? AND source=?', row.owner, row.source)
      }
    })
  }
  if (!get("SELECT 1 FROM pragma_table_info('sources') WHERE name='youtubePrivate'"))
    db.exec('ALTER TABLE sources ADD COLUMN youtubePrivate INTEGER NOT NULL DEFAULT 0')
  const sharePrivate = owner => !!get(
    "SELECT youtubePrivate FROM sources WHERE owner=? AND source='youtube' AND models=1", owner,
  )?.youtubePrivate
  // A live Pinterest grant has no sync schedule, model access or library records.
  function pinterestAuth(owner, config) {
    if (config === null) return run('DELETE FROM pinterest_auth WHERE owner=?', owner)
    if (config) return run('INSERT OR REPLACE INTO pinterest_auth VALUES(?,?)', owner, seal(config))
    const row = get('SELECT config FROM pinterest_auth WHERE owner=?', owner)
    return row && unseal(row.config)
  }
  function source(owner, name, config) {
    if (config) {
      const { models = name !== 'youtube', ...credentials } = config
      run(
        `INSERT INTO sources(owner,source,config,models) VALUES(?,?,?,?)
      ON CONFLICT(owner,source) DO UPDATE SET config=excluded.config`,
        owner,
        name,
        seal(credentials),
        Number(models === true),
      )
    }
    const row = get('SELECT config,models FROM sources WHERE owner=? AND source=?', owner, name)
    return row && { ...unseal(row.config), models: !!row.models }
  }
  const revision = () => get('UPDATE counter SET n=n+1 RETURNING n').n
  function index(id) {
    const row = get('SELECT * FROM items WHERE id=?', id)
    const p = JSON.parse(row.payload)
    if (p.githubId) {
      // Avoid reindexing a large README when only the star count or image changes.
      const metadata = [
        p.title,
        p.author,
        p.text,
        p.language,
        p.license,
        p.url,
        p.link,
        ...p.tags,
      ].join(' ')
      const labels = JSON.parse(row.labels).join(' ')
      const old = get('SELECT metadata,labels FROM github_words WHERE rowid=?', id)
      if (!old)
        run(
          "INSERT INTO github_words(rowid,metadata,labels,readme) VALUES(?,?,?,'')",
          id,
          metadata,
          labels,
        )
      else if (old.metadata !== metadata || old.labels !== labels)
        run('UPDATE github_words SET metadata=?,labels=? WHERE rowid=?', metadata, labels, id)
      return
    }
    run('DELETE FROM words WHERE rowid=?', id)
    if (row.removed) return
    run(
      'INSERT INTO words(rowid,content,annotations) VALUES(?,?,?)',
      id,
      [
        p.title,
        p.text,
        p.author,
        p.quote,
        p.url,
        p.boardName,
        p.link,
        ...p.media.map((m) => m.alt),
        ...p.tags,
        ...(p.youtubeId ? [] : JSON.parse(row.labels)),
      ].join(' '),
      [p.sourceNote, ...(p.youtubeId ? JSON.parse(row.labels) : []), ...(p.highlights || []).flatMap((h) => [h.text, h.note])].join(' '),
    )
  }
  // Older indexes mixed Raindrop annotations with searchable bookmark content.
  if (!get("SELECT 1 FROM pragma_table_info('words') WHERE name='annotations'")) {
    transaction(() => {
      db.exec('DROP TABLE words; CREATE VIRTUAL TABLE words USING fts5(content,annotations)')
      for (const { id } of all(`SELECT id FROM items WHERE removed=0 AND NOT ${githubItemSql}`))
        index(id)
    })
  }
  // Keep the same item ID through removal, disconnect and recovery.
  function retire(row, config, disconnect = false) {
    const { owner, source, remote, id } = row
    if (!annotated(row)) return put(owner, source, remote, null, true)
    const local = !disconnect && localSources.includes(source) && config.keepLocal !== false
    const p = JSON.parse(row.payload)
    if (source === 'github') p.unavailable = false
    if (source === 'youtube') {
      p.likedAt = null
      p.playlists = []
      delete p.sharedAt
    }
    if (source === 'linkding' || source === 'raindrop') p.media = []
    const saved = local
      ? p
      : {
          title: p.title || p.author || source,
          url: p.url || p.link || '',
          origin: source,
          media: [],
          tags: [],
          kinds: [],
        }
    if (!local && source === 'github') {
      run('DELETE FROM github_words WHERE rowid=?', id)
      run('DELETE FROM github_cache WHERE item=?', id)
    }
    run(
      'UPDATE items SET source=?,remote=?,payload=?,revision=? WHERE id=?',
      local ? 'local' : 'bin',
      savedKey(source, config, remote),
      JSON.stringify(saved),
      revision(),
      id,
    )
    index(id)
  }
  function restore(owner, name, remote, config) {
    const restored = get(
      "UPDATE items SET source=?,remote=? WHERE owner=? AND source IN ('local','bin') AND remote=? RETURNING *",
      name,
      String(remote),
      owner,
      savedKey(name, config, remote),
    )
    if (restored) {
      if (name === 'github') run('DELETE FROM words WHERE rowid=?', restored.id)
      run('UPDATE items SET revision=? WHERE id=?', revision(), restored.id)
      return restored
    }
  }
  function deleteBin(owner, ids) {
    transaction(() => {
      for (const id of ids) {
        check(
          run("DELETE FROM items WHERE owner=? AND source='bin' AND id=?", owner, id).changes,
          'Bin item unavailable',
          404,
        )
        run('DELETE FROM words WHERE rowid=?', id)
      }
    })
  }

  // Call inside a transaction so the FTS index, change sequence and row agree.
  function put(owner, source, remote, p, removed = false, config) {
    const key = [owner, source, String(remote)]
    let old = get('SELECT * FROM items WHERE owner=? AND source=? AND remote=?', ...key)
    if (!old && config && !removed) old = restore(owner, source, remote, config)
    if (removed && (!old || old.removed)) return
    const payload = JSON.stringify(removed ? {} : p)
    if (old?.payload === payload && old.removed === Number(removed)) return old.id
    if (removed && source === 'github') {
      run('DELETE FROM github_words WHERE rowid=?', old.id)
      run('DELETE FROM github_cache WHERE item=?', old.id)
    }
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
    if (removed) run("UPDATE items SET labels='[]',note='',hidden=0 WHERE id=?", id)
    index(id)
    return id
  }
  function edit(owner, ids, edit) {
    transaction(() => {
      for (const id of ids) {
        const row = get('SELECT * FROM items WHERE id=? AND owner=? AND removed=0', id, owner)
        check(row && row.source !== 'bin', 'Item unavailable', 404)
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
  function item(row, privateFields = false, includePrivate = false) {
    const payload = JSON.parse(row.payload)
    if (!privateFields) {
      if (row.source === 'youtube') {
        check(payload.media.length && (includePrivate || payload.sharedAt), 'Unavailable', 404)
        if (!includePrivate) {
          payload.playlists = payload.playlists.filter(l => l.privacy === 'public')
          payload.savedAt = payload.sharedAt
        }
      }
      delete payload.note
      delete payload.sourceNote
      delete payload.highlights
    }
    delete payload.sharedAt
    return {
      ...payload,
      id: row.id,
      source: row.source,
      ...(privateFields || !['github', 'youtube'].includes(row.source) ? { labels: JSON.parse(row.labels) } : {}),
      ...(privateFields ? { note: row.note, hidden: !!row.hidden } : {}),
    }
  }
  function sharedSources(owner) {
    return all('SELECT source FROM sources WHERE owner=? AND models=1', owner)
      .map((r) => r.source)
      .filter((name) => modelSources.includes(name) && (name !== 'github' || !source(owner, name).paused))
  }
  function search(owner, f = {}, personal = false) {
    const conditions = ['owner=?', 'removed=0'],
      args = [owner]
    function add(sql, ...values) {
      conditions.push(sql)
      args.push(...values)
    }
    if (!personal || f.source !== 'bin')
      add("source!='bin' AND hidden=?", Number(personal && f.hidden === '1'))
    const includePrivate = personal || sharePrivate(owner)
    if (!personal) {
      add("(source!='youtube' OR json_array_length(payload,'$.media')>0)")
      if (!includePrivate) add("(source!='youtube' OR json_extract(payload,'$.sharedAt') IS NOT NULL)")
      add('source IN (SELECT value FROM json_each(?))', JSON.stringify(sharedSources(owner)))
      add("(source!='github' OR json_extract(payload,'$.unavailable')=0)")
    }
    // A source restriction narrows its own part of a combined feed. All owner,
    // visibility and sharing predicates still apply to the entire result.
    const sources = f.source ? [...new Set(f.source.split(','))] : []
    if (sources.length === 1) add('source=?', sources[0])
    if (sources.length > 1) {
      check(sources.every(name => modelSources.includes(name) || name === 'local'))
      add('source IN (SELECT value FROM json_each(?))', JSON.stringify(sources))
    }
    function within(name, sql, ...params) {
      if (sources.length > 1 && sources.includes(name))
        add('(source!=? OR (' + sql + '))', name, ...params)
      else add('(source=? AND (' + sql + '))', name, ...params)
    }
    if (f.youtubeLiked === '1') within('youtube', "json_extract(payload,'$.likedAt') IS NOT NULL")
    if (f.playlist) within('youtube', `EXISTS(SELECT 1 FROM json_each(payload,'$.playlists')
      WHERE json_extract(value,'$.id')=? AND (? OR json_extract(value,'$.privacy')='public'))`,
      f.playlist, Number(includePrivate))
    if (f.favorite === '1') within('raindrop', "json_extract(payload,'$.favorite')=1")
    if (f.folder) {
      within(
        'raindrop', `json_extract(payload,'$.folder') IN (
        WITH RECURSIVE branch(id) AS (
          SELECT id FROM raindrop_folders WHERE owner=? AND id=?
          UNION ALL SELECT f.id FROM raindrop_folders f JOIN branch b ON f.parent=b.id
          WHERE f.owner=? AND ?)
        SELECT id FROM branch)`,
        owner,
        f.folder,
        owner,
        Number(f.direct !== '1'),
      )
    }
    function repo(sql, value) {
      if (sources.length > 1 && sources.includes('github')) within('github', sql, value)
      else add(githubItemSql + ' AND ' + sql, value)
    }
    if (f.language) repo("json_extract(payload,'$.language')=?", f.language)
    if (f.topic) repo("EXISTS(SELECT 1 FROM json_each(payload,'$.tags') WHERE value=?)", f.topic)
    if (f.repoArchived) {
      check(['0', '1'].includes(f.repoArchived))
      repo("json_extract(payload,'$.archived')=?", Number(f.repoArchived))
    }
    if (f.collection)
      within(
        'cosmos', "EXISTS(SELECT 1 FROM json_each(payload,'$.collections') WHERE value=?)",
        f.collection,
      )
    if (f.board) within('pinterest', "json_extract(payload,'$.boardId')=?", f.board)
    if (f.kind) {
      const kind = "EXISTS(SELECT 1 FROM json_each(payload,'$.kinds') WHERE value=?)"
      if (sources.length > 1) within(f.kind === 'archived' ? 'linkding' : 'x', kind, f.kind)
      else add(kind, f.kind)
    }
    if (f.content) {
      // A post with a video belongs to both types. Link thumbnails and
      // repository artwork are previews, not saved images.
      const link = "(source IN ('linkding','raindrop') OR (source='local' AND (remote LIKE 'linkding:%' OR remote LIKE 'raindrop:%')))"
      if (f.content === 'link') add(link)
      else if (f.content === 'post') add("source='x'")
      else if (f.content === 'repo') add(githubItemSql)
      else {
        check(['image', 'video'].includes(f.content))
        add(`NOT ${link} AND NOT ${githubItemSql} AND (
          (?='video' AND json_extract(payload,'$.youtubeId') IS NOT NULL) OR EXISTS(
          SELECT 1 FROM json_each(payload,'$.media') WHERE json_extract(value,'$.type')=?))`, f.content, f.content)
      }
    }
    if (f.myTag) {
      check(personal, 'Personal filter', 403)
      add('EXISTS(SELECT 1 FROM json_each(labels) WHERE value=?)', f.myTag)
    }
    for (const name of ['linkding', 'raindrop']) {
      const tag = f[name + 'Tag']
      if (tag) within(name, "EXISTS(SELECT 1 FROM json_each(payload,'$.tags') WHERE value=?)", tag)
    }
    if (f.media)
      add(
        "EXISTS(SELECT 1 FROM json_each(payload,'$.media') WHERE json_extract(value,'$.type')=?)",
        f.media,
      )
    if (f.tag)
      add(
        `(((? OR source NOT IN ('github','youtube')) AND EXISTS(SELECT 1 FROM json_each(labels) WHERE value=?))
          OR (NOT ${githubItemSql} AND EXISTS(SELECT 1 FROM json_each(payload,'$.tags') WHERE value=?)))`,
        Number(personal),
        f.tag,
        f.tag,
      )
    if (f.author) add("json_extract(payload,'$.author')=? COLLATE NOCASE", f.author)
    // Each search gets its own term budget so a long saved query cannot
    // consume the terms typed into the view's search field.
    const terms = [f.savedQuery, f.q].flatMap(q => q?.match(/[\p{L}\p{N}]+/gu)?.slice(0, 12) || [])
    if (terms.length) {
      const match = terms.map((t) => '"' + t + '"*').join(' ')
      add(
        'id IN (SELECT rowid FROM words WHERE words MATCH ? UNION ALL SELECT rowid FROM github_words WHERE github_words MATCH ?)',
        personal ? match : 'content : (' + match + ')',
        personal ? match : '{metadata readme} : (' + match + ')',
      )
    }
    const where = ' FROM items WHERE ' + conditions.join(' AND ')
    const limit = Math.max(1, Math.min(60, Number.parseInt(f.limit) || 24))
    // Hidden playlist saves must not affect agent order or appear in pagination cursors.
    const sort = includePrivate ? 'stamp' :
      "CASE WHEN source='youtube' THEN CAST(round(unixepoch(json_extract(payload,'$.sharedAt'),'subsec')*1000) AS INTEGER) ELSE stamp END"
    const cursor = f.cursor ? ' WHERE (sortStamp,id)<(?,?)' : ''
    if (f.cursor) check(/^\d+:\d+$/.test(f.cursor))
    const after = f.cursor ? f.cursor.split(':').map(Number) : []
    // Group matching Raindrop saves before pagination, never merge their records.
    const group =
      personal &&
      (!sources.length || sources.includes('raindrop')) &&
      get("SELECT 1 FROM sources WHERE owner=? AND source='raindrop'", owner)
    const results = group
      ? `WITH saves AS (
          SELECT json_group_array(id ORDER BY stamp DESC,id DESC) siblings
          ${where} AND source='raindrop' GROUP BY json_extract(payload,'$.url')
        )
        SELECT items.*, saves.siblings FROM saves JOIN items ON items.id=json_extract(siblings,'$[0]')
        UNION ALL SELECT *,NULL AS siblings${where} AND source!='raindrop'`
      : 'SELECT *' + where
    const params = group ? [...args, ...args] : args
    const total = get('SELECT count(*) n FROM (' + results + ')', ...params).n
    const rows = all(
      'SELECT *, ' + sort + ' AS sortStamp FROM (' + results + ')' + cursor + ' ORDER BY sortStamp DESC,id DESC LIMIT ?',
      ...params,
      ...after,
      limit + 1,
    )
    function read(row) {
      const p = item(row, personal, includePrivate)
      if (personal && p.raindropId && terms?.length) {
        const contains = (text) =>
          terms.some((term) => text.toLowerCase().includes(term.toLowerCase()))
        p.matches = []
        if (contains(p.sourceNote)) p.matches.push('Note')
        if (p.highlights.some((h) => contains(h.text + ' ' + h.note))) p.matches.push('Highlight')
      }
      return p
    }
    const last = rows[limit - 1]
    return {
      total,
      items: rows.slice(0, limit).map((r) => {
        const result = read(r)
        if (r.siblings) {
          const rest = JSON.parse(r.siblings).slice(1)
          if (rest.length)
            result.duplicates = all(
              'SELECT * FROM items WHERE owner=? AND id IN (SELECT value FROM json_each(?)) ORDER BY stamp DESC,id DESC',
              owner,
              JSON.stringify(rest),
            ).map(read)
        }
        return result
      }),
      cursor: rows.length > limit ? last.sortStamp + ':' + last.id : null,
    }
  }
  return {
    db,
    get,
    all,
    run,
    transaction,
    sharedSources,
    sharePrivate,
    pinterestAuth,
    issue,
    source,
    put,
    retire,
    restore,
    deleteBin,
    edit,
    item,
    search,
    dir,
    mode,
  }
}
