const $ = (id) => document.getElementById(id)
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';')
const icon = (n) => `<i data-lucide="${n}"></i>`
const icons = () => lucide.createIcons()
const xLogo =
  '<svg class="xmark" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M18.9 2H22l-7.7 8.8L23 22h-6.8L11 15.2 5 22H2l7.6-8.7L1.2 2h7l4.7 6.3zM17.3 20h1.9L7.1 3.9H5.2z"/></svg>'
const ghLogo =
  '<svg class="ghmark" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>'
const sourceIcon = (source) =>
  source === 'x'
    ? xLogo
    : source === 'github'
      ? ghLogo
      : icon(own(sourceIcons, source) || 'link-2')
const sourceIcons = { pinterest: 'pin', cosmos: 'orbit', local: 'hard-drive', raindrop: 'droplet', bin: 'trash-2' }
// Lookups keyed by untrusted strings ignore inherited properties.
const own = (map, key) => (Object.hasOwn(map, String(key)) ? map[key] : undefined)
const url = (u) => (/^https?:\/\//i.test(u) ? esc(u) : '#')
const hostOf = (u) => {
  try {
    return new URL(u).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}
const date = (t) =>
  t ? new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : ''
const short = (t) => {
  if (!t) return ''
  const d = new Date(t)
  const year = d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric'
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year })
}
const ago = (t) => {
  const seconds = (Date.now() - Date.parse(t)) / 1000
  const format = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
  for (const [unit, size] of [
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
  ])
    if (seconds >= size) return format.format(-Math.round(seconds / size), unit)
  return 'just now'
}
function applyTheme() {
  const theme = localStorage.cpTheme || 'system'
  document.documentElement.classList.toggle('light', theme === 'light')
  document.documentElement.classList.toggle('dark', theme === 'dark')
}
applyTheme()

const modal = $('dialog'),
  panel = $('panel'),
  pop = $('filters')
// Sidebar entries describe a view; the source tabs, media and search refine it.
const viewKeys = ['kind', 'tag', 'author', 'hidden', 'board', 'collection', 'folder']
let me,
  filters = readFilters(),
  cursor,
  seq = 0,
  timer,
  fetched = 0,
  paged = false,
  anchor,
  closes = 0,
  saveNote = async () => {}
const selected = new Set()
// Items from the loaded pages, by id. Bin entries open from here.
const loaded = new Map()
// Other saves of a grouped link, by save id, to the id of the card that lists them.
const groupOf = new Map()
// Tile ids are numeric today; keep any other id as given.
const idOf = (v) => (/^\d+$/.test(String(v)) ? Number(v) : String(v))
const product = () => 'Hyperboard'
const cosmosSource = () => me?.sources?.find((s) => s.source === 'cosmos')
// The server reports an expired Cosmos session with a standard message.
const cosmosExpired = () => /^Cosmos session expired/.test(cosmosSource()?.message || '')
// Cosmos collections play the part of Pinterest boards. p.url is the canonical Cosmos page.
const placeOf = (p) =>
  p.boardName || (p.source === 'cosmos' ? p.tags?.[0] || hostOf(p.link) || 'Cosmos' : hostOf(p.url))
const describe = (p) => (p.text && String(p.text).trim() !== String(p.title ?? '').trim() ? p.text : '')
// GitHub Stars and their Local copies never request originals.
const fullSize = (p) => (!p.githubId && (p.source === 'cosmos' || p.source === 'local') ? '?original=1' : '')
const mark = () => `<span class="mark">${icon('layers')}</span>`

// GitHub Stars. Local copies of unstarred repositories keep their githubId.
const GITHUB_TOKEN_URL =
  'https://github.com/settings/personal-access-tokens/new?name=Hyperboard%20Stars&starring=read'
const githubSource = () => me?.sources?.find((s) => s.source === 'github')
const hasStars = () =>
  !!githubSource() || !!me?.counts?.some?.((c) => c.source === 'github')
const isRepo = (p) => p.source === 'github' || !!p.githubId
const repoFilterKeys = ['language', 'topic', 'repoArchived']
// A rejected or expired token is reported through the source message.
const githubAttention = () => {
  const g = githubSource()
  return (
    !!g &&
    !g.running &&
    /expired|revoked|bad credentials|unauthori[sz]ed|renew|invalid token|token (is )?invalid/i.test(g.message || '')
  )
}
const count = (n) => Number(n || 0).toLocaleString()
const compact = (n) =>
  new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(Number(n || 0))
const plural = (n, one, many = one + 's') => `${count(n)} ${Number(n) === 1 ? one : many}`
// A stable hue per language name; no presumed meaning or ranking.
const hue = (name) => {
  let h = 0
  for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return 'h' + (h % 12)
}
const splitRepo = (title) => {
  const t = String(title ?? '')
  const i = t.indexOf('/')
  return i > 0 ? [t.slice(0, i + 1), t.slice(i + 1)] : ['', t]
}
const repoName = (title) => {
  const [owner, name] = splitRepo(title)
  return `${owner ? `<span class="owner">${esc(owner)}</span><wbr>` : ''}${esc(name)}`
}
// Raindrop. Folders load once per session and again after a sync completes.
const raindropSource = () => me?.sources?.find((s) => s.source === 'raindrop')
const raindropAttention = () => {
  const r = raindropSource()
  return !!r && !r.running && /expired|revoked|reconnect|unauthori[sz]ed|invalid token|access denied/i.test(r.message || '')
}
const inBin = () => filters.source === 'bin'
const sourceNames = {
  linkding: 'Linkding',
  x: 'X',
  pinterest: 'Pinterest',
  cosmos: 'Cosmos',
  github: 'GitHub Stars',
  raindrop: 'Raindrop',
  local: 'Local',
}
const originName = (s) => own(sourceNames, s) || 'Removed source'
let folders = null,
  foldersFor,
  foldersBusy = false,
  foldersAgain = false,
  revealed = null,
  emptyFor = 0,
  binShown = 0
const expanded = new Set(
  (() => {
    try {
      const ids = JSON.parse(sessionStorage.hbFolders || '[]')
      return Array.isArray(ids) ? ids.map(String) : []
    } catch {
      return []
    }
  })(),
)
const saveExpanded = () => {
  try {
    sessionStorage.hbFolders = JSON.stringify([...expanded])
  } catch {}
}
const folderById = (id) => folders?.find((f) => String(f.id) === String(id))
// The folder and its ancestors, root first. Guards against cycles.
function folderChain(id) {
  const chain = []
  const seen = new Set()
  for (let f = folderById(id); f && !seen.has(String(f.id)); f = f.parent == null ? null : folderById(f.parent)) {
    seen.add(String(f.id))
    chain.unshift(f)
  }
  return chain
}
function folderKids() {
  const kids = new Map()
  for (const f of folders || []) {
    const k = f.parent == null ? '' : String(f.parent)
    if (!kids.has(k)) kids.set(k, [])
    kids.get(k).push(f)
  }
  return kids
}
async function loadFolders(force) {
  const r = raindropSource()
  if (!r) return
  if (foldersBusy) {
    // Counts changed during a load, so load again afterwards.
    if (force) foldersAgain = true
    return
  }
  if (!force && foldersFor !== undefined) return
  foldersBusy = true
  foldersFor = r.last ?? null
  try {
    const result = await api('/raindrop/folders')
    if (!result) return
    folders = Array.isArray(result.folders) ? result.folders : []
  } catch {
    // Keep the last tree. The next refresh tries again.
    foldersFor = 'failed'
  } finally {
    foldersBusy = false
  }
  if (foldersAgain) {
    foldersAgain = false
    return loadFolders(true)
  }
  if (!me || $('shell').hidden) return
  rail()
  if (!inSettings()) {
    // The folder name may only be known now. Leave the search field alone.
    $('heading').textContent = nameOf(filters)
    contextBar()
    // An empty folder view may have been drawn before the tree said whether the folder exists.
    if (filters.folder && emptyFor === seq) showEmpty()
  }
}
// Whether the open folder exists: ok, missing (tree loaded without it, or Raindrop not connected), failed or loading.
function folderState() {
  if (!raindropSource()) return 'missing'
  if (folderById(filters.folder)) return 'ok'
  if (foldersFor === 'failed') return 'failed'
  return Array.isArray(folders) && !foldersBusy ? 'missing' : 'loading'
}
const resetFolders = () => {
  folders = null
  foldersFor = undefined
}
const future = (t) => {
  const seconds = (Date.parse(t) - Date.now()) / 1000
  if (!(seconds > 0)) return ''
  const format = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
  for (const [unit, size] of [
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
  ])
    if (seconds >= size) return format.format(Math.round(seconds / size), unit)
  return 'in a moment'
}

function readFilters() {
  const params = new URLSearchParams(location.search)
  return Object.fromEntries(
    // Repository filters are listed inline: this runs before later constants are initialized.
    ['q', 'media', 'kind', 'source', 'author', 'tag', 'hidden', 'board', 'collection', 'language', 'topic', 'repoArchived', 'folder', 'direct', 'favorite']
      .filter((k) => params.has(k))
      .map((k) => [k, params.get(k).slice(0, 300)]),
  )
}
async function api(path, data) {
  const r = await fetch(
    path,
    data === undefined
      ? {}
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) },
  )
  // A proxy or restart can answer with something other than JSON.
  const result = await r.json().catch(() => ({}))
  if (!r.ok) {
    if (r.status === 401 && path != '/login') return signin()
    throw new Error(result.error || 'Request failed')
  }
  return result
}
function signin() {
  setPreview(null)
  modal.close()
  $('shell').hidden = true
  $('login').hidden = false
  $('login').innerHTML =
    `<form class="signin"><div class="brand">${mark()}${product()}</div><label>Username<input id="name" required autocomplete="username"></label><label>Password<input id="pass" type="password" required autocomplete="current-password"></label><button class="primary">Sign in</button><p class="error" role="alert"></p></form>`
  icons()
  $('login').querySelector('form').onsubmit = async (e) => {
    e.preventDefault()
    await api('/login', { name: $('name').value, pass: $('pass').value })
    location.reload()
  }
}
window.onunhandledrejection = (e) => {
  const el = modal.open
    ? modal.querySelector('.error')
    : document.querySelector('#login:not([hidden]) .error')
  if (el) el.textContent = e.reason.message
  else notify(e.reason.message)
}
function notify(t) {
  $('toast').hidden = false
  $('toast').textContent = t
  clearTimeout(timer)
  timer = setTimeout(() => ($('toast').hidden = true), 3500)
}
function open() {
  setPreview(null)
  if (!modal.open) modal.showModal()
  modal.scrollTop = 0
  icons()
}
function show(title, body) {
  modal.className = ''
  delete modal.dataset.id
  modal.innerHTML = `<div class="dialog-head"><h2>${esc(title)}</h2><button class="icon" id="close" aria-label="Close">${icon('x')}</button></div><div class="dialog-body">${body}<p class="error" role="alert"></p></div>`
  $('close').onclick = () => modal.close()
  open()
}
modal.onclick = (e) => {
  if (e.target !== modal) return
  const r = modal.getBoundingClientRect()
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) modal.close()
}
modal.addEventListener('close', () => {
  schedulePreview()
  closes++
  const save = saveNote
  saveNote = async () => {}
  save().catch((error) => notify(error.message))
  modal.querySelectorAll('video').forEach((v) => v.pause())
  // Clear after the exit transition so the content fades with the dialog.
  setTimeout(() => {
    if (!modal.open) modal.replaceChildren()
  }, 200)
})
function nameOf(f) {
  if (f.source === 'bin') return 'Bin'
  return f.hidden === '1'
    ? 'Hidden'
    : me.boards?.find(b => b.id === f.board)?.name ||
        me.collections?.find((c) => c.id === f.collection)?.name ||
        (f.folder ? folderById(f.folder)?.title || 'Raindrop folder' : '') ||
        f.tag ||
        f.author ||
        { like: 'Likes', bookmark: 'Bookmarks', archived: 'Archived', star: 'Stars' }[f.kind] ||
        (f.favorite === '1' ? 'Favorites' : '') ||
        'All references'
}
const norm = (f) => JSON.stringify(Object.entries(f).filter(([, v]) => v).sort())
// The Bin is its own view, so its source counts toward the sidebar scope.
const scope = (f) =>
  norm(Object.fromEntries(Object.entries(f).filter(([k, v]) => viewKeys.includes(k) || (k === 'source' && v === 'bin'))))
function openFolder(id) {
  const next = { source: 'raindrop', folder: String(id) }
  if (filters.source === 'raindrop') {
    if (filters.direct) next.direct = '1'
    if (filters.favorite) next.favorite = '1'
  }
  go(next)
}
// Raindrop folders as a collapsible tree. Group headings and empty folders are kept.
function folderTree() {
  if (!folders?.length) return ''
  const kids = folderKids()
  const current = !inSettings() && filters.source === 'raindrop' ? filters.folder : null
  // Reveal a newly opened folder once, so its ancestors can still be collapsed by hand.
  if (current !== revealed) {
    const chain = current ? folderChain(current) : []
    if (!current || chain.length) {
      for (const f of chain.slice(0, -1)) expanded.add(String(f.id))
      revealed = current
      if (current) saveExpanded()
    }
  }
  const row = (f, depth) => {
    const id = String(f.id)
    const children = kids.get(id) || []
    const open = expanded.has(id)
    const on = current === id
    const title = String(f.title || 'Untitled')
    // The CSP blocks style attributes; rail() sets --depth from data-depth.
    return `<div class="tree-row" data-depth="${Math.min(depth, 6)}">${
      children.length
        ? `<button class="twist" data-twist="${esc(id)}" aria-expanded="${open}" aria-label="${open ? 'Collapse' : 'Expand'} ${esc(title)}">${icon('chevron-right')}</button>`
        : '<span class="twist" aria-hidden="true"></span>'
    }<button class="nav${on ? ' on' : ''}" data-folder="${esc(id)}"${on ? ' aria-current="page"' : ''} title="${esc(title)}">${icon(id === '-1' ? 'inbox' : open && children.length ? 'folder-open' : 'folder')}<span>${esc(title)}</span><small class="count">${compact(f.count)}</small></button></div>${
      open ? children.map((c) => row(c, depth + 1)).join('') : ''
    }`
  }
  const groups = []
  for (const f of kids.get('') || []) {
    const name = String(f.group || '')
    let g = groups.find((x) => x.name === name)
    if (!g) groups.push((g = { name, items: [] }))
    g.items.push(f)
  }
  return (
    `<div class="group">Raindrop</div>` +
    groups
      .map((g) => (g.name ? `<div class="subgroup">${esc(g.name)}</div>` : '') + g.items.map((f) => row(f, 0)).join(''))
      .join('')
  )
}
function rail() {
  const views = me.views.map((v) => ({ name: v.name, f: JSON.parse(v.filters) }))
  const boards = me.boards || []
  const boardFilter = b => ({ source: 'pinterest', board: b.id })
  const collections = me.collections || []
  const collectionFilter = (c) => ({ source: 'cosmos', collection: c.id })
  if (raindropSource() && foldersFor === undefined) loadFolders()
  const folderFilter = (f) => ({ source: 'raindrop', folder: String(f.id) })
  const bin = Number(me.binCount || 0)
  const builtIn = [{}, ...boards.map(boardFilter), ...collections.map(collectionFilter), ...(raindropSource() ? folders || [] : []).map(folderFilter), { kind: 'bookmark' }, { kind: 'like' }, { source: 'bin' }, ...me.tags.map((t) => ({ tag: t.tag }))]
  // A saved view is only highlighted when no built-in entry describes the same filters.
  const view =
    inSettings() || builtIn.some((f) => norm(f) === norm(filters))
      ? null
      : views.find((v) => norm(v.f) === norm(filters))
  const current = inSettings() ? null : scope(filters)
  const nav = (symbol, label, f, saved, n) => {
    const on = saved ? view?.name === label : !view && scope(f) === current
    return `<button class="nav${on ? ' on' : ''}" data-nav="${esc(JSON.stringify(f))}"${on ? ' aria-current="page"' : ''}>${icon(symbol)}<span>${esc(label)}</span>${n ? `<small class="count">${compact(n)}</small>` : ''}</button>`
  }
  $('rail').innerHTML =
    `<div class="brand">${mark()}<span>${product()}</span><button class="icon collapse" aria-label="Close sidebar" title="Close sidebar">${icon('panel-left')}</button></div>` +
    nav('layout-grid', nameOf({}), {}) +
    nav('bookmark', 'Bookmarks', { kind: 'bookmark' }) +
    nav('heart', 'Likes', { kind: 'like' }) +
    (bin || inBin() ? nav('trash-2', 'Bin', { source: 'bin' }, false, bin) : '') +
    (views.length
      ? '<div class="group">Saved views</div>' + views.map((v) => nav('folder', v.name, v.f, true)).join('')
      : '') +
    (boards.length
      ? '<div class="group">Pinterest boards</div>' +
        boards.map(b => nav('panels-top-left', b.name, boardFilter(b))).join('')
      : '') +
    (collections.length
      ? '<div class="group">Cosmos collections</div>' +
        collections.map((c) => nav(c.private ? 'lock' : 'library', c.name, collectionFilter(c))).join('')
      : '') +
    (raindropSource() ? folderTree() : '') +
    (me.tags.length
      ? '<div class="group">Tags</div>' + me.tags.map((t) => nav('hash', t.tag, { tag: t.tag })).join('')
      : '') +
    `<div class="account">${cosmosExpired() && !inSettings() ? `<button class="nav" id="reconnect" title="${esc(cosmosSource().message)}" aria-label="${esc(cosmosSource().message)}">${icon('orbit')}<span>Cosmos session expired</span></button>` : ''}${raindropAttention() && !inSettings() ? `<button class="nav attention" id="reconnectRaindrop" title="${esc(raindropSource().message)}" aria-label="Reconnect Raindrop. ${esc(raindropSource().message)}">${icon('droplet')}<span>Reconnect Raindrop</span></button>` : ''}${githubAttention() && !inSettings() ? `<button class="nav attention" id="renewGithub" title="${esc(githubSource().message)}" aria-label="Renew GitHub token. ${esc(githubSource().message)}">${ghLogo}<span>Renew GitHub token</span></button>` : ''}<button class="nav${inSettings() ? ' on' : ''}" id="account" title="Settings" aria-label="Settings"><b class="avatar">${esc(me.name.slice(0, 1).toUpperCase())}</b><span>${esc(me.name)}</span></button></div>`
  $('rail')
    .querySelectorAll('.tree-row[data-depth]')
    .forEach((r) => r.style.setProperty('--depth', r.dataset.depth))
  $('rail')
    .querySelectorAll('[data-nav]')
    .forEach((b) => (b.onclick = () => go(JSON.parse(b.dataset.nav))))
  $('rail')
    .querySelectorAll('[data-folder]')
    .forEach((b) => (b.onclick = () => openFolder(b.dataset.folder)))
  $('rail')
    .querySelectorAll('[data-twist]')
    .forEach(
      (b) =>
        (b.onclick = () => {
          const id = b.dataset.twist
          if (expanded.has(id)) expanded.delete(id)
          else expanded.add(id)
          saveExpanded()
          rail()
          $('rail').querySelector(`[data-twist="${CSS.escape(id)}"]`)?.focus()
        }),
    )
  $('account').onclick = openSettings
  if ($('reconnect')) $('reconnect').onclick = openSettings
  if ($('reconnectRaindrop')) $('reconnectRaindrop').onclick = openSettings
  if ($('renewGithub')) $('renewGithub').onclick = renewGithub
  $('rail').querySelector('.collapse').onclick = toggleRail
  icons()
}
function header(preferences) {
  $('heading').textContent = preferences ? 'Settings' : nameOf(filters)
  const tabs = $('segments')
  const bin = !preferences && inBin()
  tabs.hidden = preferences || bin
  if (!tabs.hidden) {
    tabs.innerHTML = [
      ['', 'All'],
      ['linkding', 'Links'],
      ['x', 'Posts'],
      ...(me.sources.some(s => s.source === 'pinterest') ? [['pinterest', 'Pins']] : []),
      ...(me.sources.some(s => s.source === 'cosmos') ? [['cosmos', 'Cosmos']] : []),
      ...(raindropSource() || me.counts?.some?.((c) => c.source === 'raindrop') ? [['raindrop', 'Raindrop']] : []),
      ...(hasStars() ? [['github', 'Stars']] : []),
      ...(me.counts?.some?.((c) => c.source === 'local') ? [['local', 'Local']] : []),
    ]
      .map(([v, l]) => `<button data-tab="${v}" aria-pressed="${(filters.source || '') === v}">${l}</button>`)
      .join('')
    tabs
      .querySelectorAll('button')
      .forEach((b) => (b.onclick = () => changeFilter('source', b.dataset.tab)))
  }
  document.querySelector('.search').hidden = preferences
  $('search').setAttribute('aria-label', bin ? 'Search the Bin' : 'Search')
  $('filter').hidden = preferences || bin
  $('filter').classList.toggle(
    'active',
    !!(filters.media || filters.hidden || filters.kind === 'archived' || filters.favorite || repoFilterKeys.some((k) => filters[k])),
  )
  $('search').value = filters.q || ''
  chips(preferences)
}
const archiveLabel = { 1: 'Archived repositories', 0: 'Active repositories' }
// Removable chips for the repository refinements, so they stay visible outside the menu.
const chipKeys = [...repoFilterKeys, 'favorite']
function chips(preferences) {
  const el = $('chips')
  const active = preferences || inBin() ? [] : chipKeys.filter((k) => filters[k])
  el.hidden = !active.length
  if (!active.length) return el.replaceChildren()
  const text = (k) =>
    k === 'favorite'
      ? ['star', 'Favorites']
      : k === 'language'
      ? ['code', filters.language]
      : k === 'topic'
        ? ['hash', filters.topic]
        : ['archive', archiveLabel[filters.repoArchived] || 'Archive status']
  el.innerHTML =
    active
      .map((k) => {
        const [symbol, label] = text(k)
        return `<button class="chip" data-clear="${k}" aria-label="Remove filter ${esc(label)}" title="Remove filter">${icon(symbol)}<span>${esc(label)}</span>${icon('x')}</button>`
      })
      .join('') +
    (active.length > 1 ? `<button class="chip plain" data-clear="all">Clear</button>` : '')
  el.querySelectorAll('[data-clear]').forEach(
    (b) =>
      (b.onclick = () => {
        const next = { ...filters }
        for (const k of b.dataset.clear === 'all' ? chipKeys : [b.dataset.clear]) delete next[k]
        go(next)
        // Keep keyboard users in the toolbar when one chip remains.
        requestAnimationFrame(() => ($('chips').querySelector('button') || $('filter')).focus())
      }),
  )
  icons()
}
// Repository filters appear where GitHub items can match, and whenever one is active.
const showRepoFilters = () =>
  repoFilterKeys.some((k) => filters[k]) ||
  ((!filters.source || filters.source === 'github' || filters.source === 'local') &&
    (hasStars() || !!me.github?.languages?.length || !!me.github?.topics?.length))
// Raindrop favorites combine with every other filter where Raindrop items can match.
const showFavorites = () =>
  !!filters.favorite ||
  ((!filters.source || filters.source === 'raindrop' || filters.source === 'local') &&
    (!!raindropSource() || !!me.counts?.some?.((c) => c.source === 'raindrop')))
function repoMenu() {
  const languages = me.github?.languages || []
  const topics = me.github?.topics || []
  const language = filters.language || ''
  const options = [...new Set([...languages, ...(language ? [language] : [])])]
  return `<hr><div class="label" id="repoLabel">Repositories</div><div class="fields" role="group" aria-labelledby="repoLabel">
    <label class="field"><span>Language</span><select id="fLanguage" data-f="language"><option value="">Any language</option>${options
      .map((l) => `<option value="${esc(l)}"${l === language ? ' selected' : ''}>${esc(l)}</option>`)
      .join('')}</select></label>
    <div class="field"><label for="fTopic">Topic</label><div class="combo"><input id="fTopic" data-f="topic" list="topicList" maxlength="100" autocomplete="off" spellcheck="false" placeholder="${topics.length ? 'Any topic' : 'No topics yet'}" value="${esc(filters.topic || '')}"><datalist id="topicList">${topics
      .map((t) => `<option value="${esc(t)}"></option>`)
      .join('')}</datalist>${filters.topic ? `<button class="icon clear" data-f="topicClear" id="fTopicClear" aria-label="Clear topic" title="Clear topic">${icon('x')}</button>` : ''}</div></div>
    <div class="field"><span id="archLabel">Status</span><div class="segments" role="group" aria-labelledby="archLabel">${[
      ['', 'Any'],
      ['0', 'Active'],
      ['1', 'Archived'],
    ]
      .map(
        ([v, l]) =>
          `<button data-repo-archived="${v}" data-f="arch${v}" aria-pressed="${(filters.repoArchived || '') === v}">${l}</button>`,
      )
      .join('')}</div></div></div>`
}
function bindRepoMenu() {
  if (!$('fLanguage')) return
  $('fLanguage').onchange = (e) => changeFilter('language', e.target.value)
  const topics = me.github?.topics || []
  const applyTopic = () => {
    const raw = $('fTopic').value.trim()
    // Filters are exact; prefer the stored spelling of a known topic.
    const value = topics.find((t) => t.toLowerCase() === raw.toLowerCase()) || raw
    if (value !== (filters.topic || '')) changeFilter('topic', value)
  }
  $('fTopic').onchange = applyTopic
  $('fTopic').onkeydown = (e) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    applyTopic()
  }
  if ($('fTopicClear')) $('fTopicClear').onclick = () => changeFilter('topic', '')
  pop
    .querySelectorAll('[data-repo-archived]')
    .forEach((b) => (b.onclick = () => changeFilter('repoArchived', b.dataset.repoArchived)))
}
function menu() {
  // Re-rendering replaces the controls; return focus to the same one.
  const focused = pop.contains(document.activeElement) ? document.activeElement.dataset.f : null
  const toggle = (key, value, label, symbol) =>
    `<button class="item" data-key="${key}" data-value="${value}" data-f="${key}" aria-pressed="${filters[key] === value}">${icon(symbol)}<span>${label}</span><span class="tick">${icon('check')}</span></button>`
  pop.innerHTML = `<div class="label">Media</div><div class="segments">${[
    ['', 'All'],
    ['image', 'Images'],
    ['video', 'Videos'],
  ]
    .map(([v, l]) => `<button data-media="${v}" data-f="media${v}" aria-pressed="${(filters.media || '') === v}">${l}</button>`)
    .join('')}</div><hr>${toggle('kind', 'archived', 'Archived', 'archive')}${toggle('hidden', '1', 'Hidden', 'eye-off')}${showFavorites() ? toggle('favorite', '1', 'Raindrop favorites', 'star') : ''}${showRepoFilters() ? repoMenu() : ''}<hr><button class="item" id="save" data-f="save">${icon('bookmark-plus')}<span>Save view…</span></button>`
  icons()
  bindRepoMenu()
  if (focused) (pop.querySelector(`[data-f="${focused}"]`) || (focused === 'topicClear' ? $('fTopic') : null))?.focus()
  pop
    .querySelectorAll('[data-media]')
    .forEach((b) => (b.onclick = () => changeFilter('media', b.dataset.media)))
  pop.querySelectorAll('[data-key]').forEach(
    (b) =>
      (b.onclick = () => {
        const { key, value } = b.dataset
        changeFilter(key, filters[key] === value ? '' : value)
      }),
  )
  $('save').onclick = () => {
    pop.hidePopover()
    ask('Save view', 'View name', async (name) => {
      await api('/view', { name, filters })
      await refresh()
    })
  }
}
pop.addEventListener('beforetoggle', (e) => {
  $('filter').setAttribute('aria-expanded', String(e.newState === 'open'))
  if (e.newState !== 'open') return
  menu()
  const r = $('filter').getBoundingClientRect()
  pop.style.top = r.bottom + 6 + 'px'
  pop.style.right = Math.max(8, innerWidth - r.right) + 'px'
})
function go(f) {
  clearTimeout(debounce)
  filters = f
  history.pushState({}, '', location.pathname + '?' + new URLSearchParams(f))
  $('rail').classList.remove('open')
  toTop()
  render()
}
function changeFilter(key, value) {
  const next = { ...filters }
  if (key === 'source') {
    if (value !== 'pinterest') delete next.board
    if (value !== 'cosmos') delete next.collection
    if (value !== 'raindrop') {
      delete next.folder
      delete next.direct
    }
    if (value && value !== 'raindrop' && value !== 'local') delete next.favorite
    if (value === 'pinterest' || value === 'cosmos') {
      delete next.kind
      delete next.author
    }
    // Repository refinements only match GitHub Stars and their Local copies.
    if (value && value !== 'github' && value !== 'local') repoFilterKeys.forEach((k) => delete next[k])
    if (value === 'github' && next.kind !== 'star') delete next.kind
  }
  if (value) next[key] = value
  else delete next[key]
  go(next)
}
const toTop = () => {
  panel.scrollTo(0, 0)
  scrollTo(0, 0)
}
const badges = (p) =>
  [
    p.source === 'local' && p.githubId ? ['hard-drive', 'Local copy'] : null,
    p.archived ? ['archive', 'Archived'] : null,
    p.unavailable ? ['cloud-off', 'Unavailable'] : null,
  ].filter(Boolean)
// Hybrid layout: custom artwork when GitHub provides it, otherwise text only.
function repoCard(p) {
  const art = (p.media || []).findIndex((m) => m.type === 'image' && m.preview)
  const tags = badges(p)
  const description = p.text && String(p.text).trim()
  const local = p.source === 'local'
  const label = [
    p.title,
    description,
    p.language,
    p.stars != null ? plural(p.stars, 'star') : '',
    ...tags.map(([, t]) => t),
  ]
    .filter(Boolean)
    .join(', ')
  const starred = p.savedAt ? `Starred ${date(p.savedAt)}` : ''
  return `<article tabindex="0" data-id="${esc(p.id)}" aria-label="${esc(label)}" class="repo${art >= 0 ? ' art' : ''}${p.unavailable ? ' unavailable' : ''}">${
    art >= 0
      ? `<div class="repo-art"><img loading="lazy" alt="" src="/api/items/${esc(p.id)}/media/${art}"></div>`
      : ''
  }<div class="repo-body"><h3>${repoName(p.title)}</h3>${description ? `<p class="desc">${esc(description)}</p>` : ''}${
    tags.length
      ? `<div class="badges">${tags.map(([symbol, t]) => `<span class="badge">${icon(symbol)}${t}</span>`).join('')}</div>`
      : ''
  }<div class="byline">${local ? icon('hard-drive') : ghLogo}${p.language ? `<span class="lang ${hue(p.language)}" title="${esc(p.language)}">${esc(p.language)}</span>` : ''}${
    p.stars != null ? `<span class="stars">${icon('star')}${compact(p.stars)}</span>` : ''
  }<time${starred ? ` title="${esc(starred)}"` : ''}>${short(p.savedAt)}</time></div></div><span class="check" aria-hidden="true">${icon('check')}</span></article>`
}
const matchLabel = (m) => (m === 'Note' ? 'Raindrop note' : String(m).toLowerCase())
// Small facts on Raindrop tiles. Matches only explain a search.
const raindropBadges = (p) =>
  p.source === 'raindrop' || p.raindropId
    ? [
        p.favorite ? ['star', 'Favorite'] : null,
        p.type === 'file' ? ['file', 'File'] : null,
        p.duplicates?.length ? ['copy', plural(p.duplicates.length + 1, 'save')] : null,
        ...(filters.q && Array.isArray(p.matches) ? p.matches.map((m) => ['text-search', 'In ' + matchLabel(m)]) : []),
      ].filter(Boolean)
    : []
const badgeList = (list) =>
  list.length
    ? `<div class="badges">${list.map(([symbol, t]) => `<span class="badge">${icon(symbol)}${esc(t)}</span>`).join('')}</div>`
    : ''
// Bin entries are private, read-only references without media.
function binCard(p) {
  const host = hostOf(p.url)
  const note = String(p.note || '').trim()
  const labels = Array.isArray(p.labels) ? p.labels : []
  const title = p.title || host || 'Untitled'
  const label = [title, 'from ' + originName(p.origin), note].filter(Boolean).join(', ')
  return `<article tabindex="0" data-id="${esc(p.id)}" aria-label="${esc(label)}" class="note bin"><h3>${esc(title)}</h3>${
    note ? `<p class="desc">${esc(note)}</p>` : ''
  }${badgeList(labels.map((t) => ['hash', t]))}<div class="byline">${sourceIcon(p.origin)}<span>${esc(host || originName(p.origin))}</span></div><span class="check" aria-hidden="true">${icon('check')}</span></article>`
}
function card(p) {
  if (p.source === 'bin') return binCard(p)
  if (isRepo(p)) return repoCard(p)
  const post = p.source === 'x'
  const host = placeOf(p)
  const when = short(p.savedAt || p.publishedAt)
  const label = post ? `${p.title} ${p.author || ''}: ${p.text || ''}` : p.title
  const media = p.media
    .map((m, i) => ({ ...m, i }))
    .filter((m) => m.preview)
    .slice(0, 4)
  const check = `<span class="check" aria-hidden="true">${icon('check')}</span>`
  const open = `<article tabindex="0" data-id="${esc(p.id)}" aria-label="${esc(label)}" class="${post ? 'post' : 'site'}`
  if (media.length) {
    const pictures = `<div class="pictures n${media.length}">${media
      .map((m) => {
        const path = `/api/items/${p.id}/media/${m.i}`
        const poster = m.preview ? `<img loading="lazy" alt="${esc(m.alt)}" src="${path}">` : ''
        if (m.type !== 'video') return poster
        return `<span class="clip" data-src="${path}">${poster}<span class="play">${icon('play')}</span></span>`
      })
      .join('')}</div>`
    const caption = post
      ? `<strong>${esc(p.title)}</strong>${p.text ? `<p>${esc(p.text)}</p>` : ''}`
      : `<strong>${esc(p.title)}</strong><span>${esc(host)}</span>`
    return `${open} media">${pictures}<div class="caption" aria-hidden="true">${caption}</div>${check}</article>`
  }
  const body = post
    ? `<p class="text">${esc(p.text)}</p>${p.quote ? `<blockquote>${esc(p.quote)}</blockquote>` : ''}<div class="byline">${xLogo}<span>${esc(p.title)}</span><time>${when}</time></div>`
    : `<h3>${esc(p.title)}</h3>${describe(p) ? `<p class="desc">${esc(describe(p))}</p>` : ''}${badgeList(raindropBadges(p))}<div class="byline">${sourceIcon(p.source)}<span>${esc(host)}</span><time>${when}</time></div>`
  return `${open} note">${body}${check}</article>`
}
// Keep posters in the layout. Only the active attachment gets a decoder and a network request.
const mobile = matchMedia('(max-width: 840px)')
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
const mp4 = !!document.createElement('video').canPlayType('video/mp4; codecs="avc1.42E01E"')
const videoSource = (src) => src + (mp4 ? '/motion' : '/motion?format=webm')
function loopVideo(video, play) {
  video.onended = () => {
    // The preview stream has no seekable file to rewind.
    if (!video.isConnected) return
    video.load()
    play()
  }
}
const visibleClips = new Set()
let activeClip = null, previewTimer, previewFrame
function setPreview(clip) {
  if (clip === activeClip) return
  clearTimeout(previewTimer)
  const old = activeClip?.querySelector('video')
  if (old) {
    old.pause()
    old.removeAttribute('src')
    old.load()
    old.remove()
  }
  activeClip = clip
  if (!clip) return
  // Skip tiles that pass briefly under the pointer or through the center during a fling.
  previewTimer = setTimeout(() => {
    const video = document.createElement('video')
    video.muted = video.defaultMuted = video.playsInline = true
    video.setAttribute('aria-hidden', 'true')
    video.src = videoSource(clip.dataset.src)
    video.onplaying = () => video.classList.add('playing')
    const unavailable = () => {
      if (!video.isConnected) return
      // A mirrored poster can arrive before its original. Skip it for this view.
      delete clip.dataset.src
      clip.querySelector('.play').hidden = true
      setPreview(null)
      schedulePreview()
    }
    video.onerror = unavailable
    const play = () => video.play().catch((error) => {
      if (error.name === 'NotSupportedError') unavailable()
      else video.remove()
    })
    loopVideo(video, play)
    clip.append(video)
    play()
  }, mobile.matches ? 90 : 32)
}
function choosePreview() {
  if (document.hidden || $('shell').hidden || $('library').hidden || modal.open ||
      pop.matches(':popover-open') || reducedMotion.matches) return null
  if (!mobile.matches) return $('feed').querySelector('.clip[data-src]:hover')
  if ($('rail').classList.contains('open')) return null
  // Favor the largest overlap with the middle half of the unobscured viewport.
  const top = document.querySelector('header').getBoundingClientRect().bottom
  const center = (top + innerHeight) / 2
  const radius = (innerHeight - top) / 4
  let best = null, score = 0
  for (const clip of visibleClips) {
    if (!clip.dataset.src) continue
    const r = clip.getBoundingClientRect()
    const overlap = Math.min(center + radius, r.bottom) - Math.max(center - radius, r.top)
    if (overlap <= 0 || Math.min(innerHeight, r.bottom) - Math.max(top, r.top) < r.height / 2) continue
    const distance = Math.abs((r.top + r.bottom) / 2 - center)
    const value = r.width * overlap / (1 + distance / radius) * (clip === activeClip ? 1.1 : 1)
    if (value > score) {
      best = clip
      score = value
    }
  }
  return best
}
function schedulePreview() {
  if (previewFrame) return
  previewFrame = requestAnimationFrame(() => {
    previewFrame = null
    setPreview(choosePreview())
  })
}
const clips = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) {
    if (isIntersecting && target.isConnected) visibleClips.add(target)
    else visibleClips.delete(target)
  }
  schedulePreview()
})
$('feed').addEventListener('pointerover', schedulePreview)
$('feed').addEventListener('pointerout', schedulePreview)
// Missing artwork falls back to the text layout. Image errors don't bubble, so listen while capturing.
const dropArt = (e) => {
  const art = e.target.closest?.('.repo-art')
  if (!art) return
  art.closest('article')?.classList.remove('art')
  art.closest('figure') ? art.closest('figure').remove() : art.remove()
}
$('feed').addEventListener('error', dropArt, true)
modal.addEventListener('error', dropArt, true)
pop.addEventListener('toggle', schedulePreview)
new MutationObserver(schedulePreview).observe($('rail'), { attributes: true, attributeFilter: ['class'] })
reducedMotion.addEventListener('change', schedulePreview)
addEventListener('resize', schedulePreview)
document.addEventListener('visibilitychange', () => document.hidden ? setPreview(null) : schedulePreview())
addEventListener('pagehide', () => setPreview(null))
addEventListener('pageshow', schedulePreview)

// Each tile occupies its measured height plus the gutter. Dense placement fills the shortest column.
const masonry = new ResizeObserver((entries) => {
  const gutter = parseFloat(getComputedStyle($('feed')).columnGap)
  for (const { target, borderBoxSize } of entries) {
    target.style.setProperty('--rows', Math.ceil(borderBoxSize[0].blockSize + gutter))
  }
  schedulePreview()
})
async function render() {
  if (!me) return
  setPreview(null)
  ++seq
  cursor = null
  paged = false
  $('loading').textContent = ''
  $('retry').hidden = true
  const preferences = inSettings()
  $('settingsPage').hidden = !preferences
  $('library').hidden = preferences
  document.title = (preferences ? 'Settings · ' : '') + product()
  clearSelection()
  // Leaving Settings discards an unfinished GitHub token flow.
  if (!preferences) {
    ghDraft = null
    raindropNotice = null
  }
  freshStars = false
  rail()
  header(preferences)
  syncStrip()
  binShown = 0
  contextBar()
  if (pop.matches(':popover-open')) preferences || inBin() ? pop.hidePopover() : menu()
  if (preferences) return settings()
  $('settingsPage').replaceChildren()
  return loadPage()
}
async function loadPage(after) {
  const id = seq
  // Consume the cursor before awaiting so scroll and resize can't fetch the same page twice.
  cursor = null
  $('retry').hidden = true
  if (after) $('loading').textContent = 'Loading more…'
  let result
  try {
    const query = new URLSearchParams(filters)
    if (after) query.set('cursor', after)
    result = await api('/api/items?' + query)
  } catch (error) {
    if (id !== seq) return
    $('loading').textContent = error.message
    $('retry').hidden = false
    $('retry').onclick = () => loadPage(after)
    return
  }
  if (id !== seq || !result) return
  $('loading').textContent = ''
  cursor = result.cursor
  paged = !!after
  $('feed').dataset.total = result.total
  if (!after) {
    clips.disconnect()
    visibleClips.clear()
    masonry.disconnect()
    loaded.clear()
    groupOf.clear()
    $('feed').innerHTML = ''
  }
  for (const p of result.items) {
    loaded.set(String(p.id), p)
    for (const d of Array.isArray(p.duplicates) ? p.duplicates : []) if (d?.id != null) groupOf.set(String(d.id), String(p.id))
  }
  $('feed').insertAdjacentHTML('beforeend', result.items.map(card).join(''))
  if (result.items.length)
    for (const tile of Array.from($('feed').children).slice(-result.items.length)) {
      masonry.observe(tile)
      tile.querySelectorAll('.clip').forEach((clip) => clips.observe(clip))
    }
  if (!result.total) showEmpty()
  if (!after && inBin()) {
    binShown = result.items.length
    contextBar()
  } else if (inBin()) binShown += result.items.length
  icons()
  if (cursor) requestAnimationFrame(checkForMore)
}
// The feed's message when the current view has no items.
function showEmpty() {
  emptyFor = seq
  // The Bin stays the Bin even when no source is connected.
  const fresh = !inBin() && !me.sources.length && !me.counts.length
  const g = githubSource()
  const importing =
    g?.running && !g.imported && (!filters.source || filters.source === 'github') &&
    !Object.keys(filters).some((k) => k !== 'source')
  const searching = Object.keys(filters).some((k) => !['source', 'folder', 'direct'].includes(k))
  const folder = filters.folder ? folderState() : null
  const subfolders = folder === 'ok' ? (folderKids().get(String(filters.folder)) || []).length : 0
  const empty = (symbol, title, text) => `<div class="empty">${icon(symbol)}<h2>${title}</h2><p>${text}</p></div>`
  $('feed').innerHTML = fresh
    ? `<div class="empty">${icon('plug')}<h2>Connect a source</h2><p>Bring in your bookmarks, posts, Pins, Cosmos collections${me.enabled?.includes('raindrop') ? ', Raindrop bookmarks' : ''}${me.enabled?.includes('github') ? ' and GitHub stars' : ''} from Settings.</p><button class="pill" id="empty">Open settings</button></div>`
    : importing
      ? empty('loader-circle', 'Importing your stars', 'Repositories appear here as they arrive. You can keep using Hyperboard.')
      : inBin() && !searching
        ? empty('trash-2', 'The Bin is empty', 'Removed items that had your notes or personal tags appear here.')
        : folder === 'missing'
          ? empty(
              'folder-x',
              "This folder isn't available",
              raindropSource()
                ? "It's no longer in your Raindrop. A saved view that uses it stays empty until the folder returns."
                : "Raindrop isn't connected. Connect it in Settings to see this folder.",
            )
          : folder === 'failed'
            ? empty('folder', "Raindrop folders couldn't be loaded", 'Reload the page to try again.')
            : folder === 'loading'
              ? `<div class="empty"><span class="spin">${icon('loader-circle')}</span><h2>Checking this folder…</h2></div>`
              : folder && !searching
                ? filters.direct && subfolders
                  ? empty('folder', 'Nothing directly in this folder', 'Open a subfolder above, or include subfolders.')
                  : empty('folder', 'This folder is empty', 'Bookmarks you save to it in Raindrop appear after the next sync.')
                : empty('search', 'No matches', 'Try another filter or search.')
  if (fresh) $('empty').onclick = openSettings
  icons()
}
// Above the feed: the Bin's explanation, or the open Raindrop folder's path and subfolders.
function contextBar() {
  const el = $('context')
  const folder = filters.source === 'raindrop' && filters.folder ? String(filters.folder) : null
  if (inSettings() || (!inBin() && !folder)) {
    el.hidden = true
    return el.replaceChildren()
  }
  el.hidden = false
  if (inBin()) {
    el.className = 'context bin'
    el.innerHTML = `<p class="notice">${icon('lock')}<span><b>Private and read-only.</b> When a source drops an item that has your notes or personal tags, a reference is kept here without media until you delete it. If the item comes back, it's restored automatically.</span>${
      binShown ? '<button class="link" id="selectShown">Select shown</button>' : ''
    }</p>`
    if ($('selectShown'))
      $('selectShown').onclick = () => $('feed').querySelectorAll('article').forEach((t) => toggle(t, true))
    return icons()
  }
  el.className = 'context'
  const chain = folderChain(folder)
  const current = chain[chain.length - 1]
  const crumbs = [
    `<button class="crumb" data-open="">${icon('droplet')}<span>Raindrop</span></button>`,
    ...(chain.length ? chain : [null]).map((f, i, all) =>
      i === all.length - 1
        ? `<span class="crumb" aria-current="page"><span>${esc(f?.title || 'Folder')}</span></span>`
        : `<button class="crumb" data-open="${esc(f.id)}"><span>${esc(f.title || 'Untitled')}</span></button>`,
    ),
  ].join(`<span class="sep" aria-hidden="true">${icon('chevron-right')}</span>`)
  const kids = filters.direct ? folderKids().get(folder) || [] : []
  el.innerHTML = `<div class="context-head"><nav class="crumbs" aria-label="Folder path">${crumbs}</nav>${
    (filters.direct ? current?.direct : current?.count) != null
      ? `<span class="muted count">${plural(filters.direct ? current.direct : current.count, 'item')}</span>`
      : ''
  }<div class="segments" role="group" aria-label="Folder contents">${[
    ['', 'Include subfolders'],
    ['1', 'This folder only'],
  ]
    .map(([v, l]) => `<button data-direct="${v}" aria-pressed="${(filters.direct || '') === v}">${l}</button>`)
    .join('')}</div></div>${
    kids.length
      ? `<div class="subfolders" role="list" aria-label="Subfolders">${kids
          .map(
            (f) =>
              `<button class="subfolder" role="listitem" data-open="${esc(f.id)}">${icon('folder')}<span>${esc(f.title || 'Untitled')}</span><small class="muted">${compact(f.count)}</small></button>`,
          )
          .join('')}</div>`
      : ''
  }`
  el.querySelectorAll('[data-open]').forEach(
    (b) =>
      (b.onclick = () => {
        if (b.dataset.open) return openFolder(b.dataset.open)
        const next = { ...filters }
        delete next.folder
        delete next.direct
        go(next)
      }),
  )
  el.querySelectorAll('[data-direct]').forEach((b) => (b.onclick = () => changeFilter('direct', b.dataset.direct)))
  icons()
}
// The panel scrolls on desktop and the document scrolls on phones.
function checkForMore() {
  if (cursor && $('feed').getBoundingClientRect().bottom <= innerHeight + 480) loadPage(cursor)
}
new ResizeObserver(checkForMore).observe($('feed'))
addEventListener('resize', checkForMore)
function ask(title, placeholder, fn) {
  show(
    title,
    `<form id="ask" class="row"><input required maxlength="80" placeholder="${placeholder}" aria-label="${placeholder}" autofocus><button class="primary">Save</button></form>`,
  )
  $('ask').onsubmit = async (e) => {
    e.preventDefault()
    await fn(e.target.elements[0].value)
    modal.close()
  }
}

// Selection: ⌘/Ctrl-click toggles, Shift-click extends, X toggles the focused tile.
function toggle(el, on = !selected.has(idOf(el.dataset.id))) {
  const id = idOf(el.dataset.id)
  if (on) selected.add(id)
  else selected.delete(id)
  el.classList.toggle('selected', on)
  el.setAttribute('aria-selected', String(on))
  anchor = el
  bulk()
}
function clearSelection() {
  selected.clear()
  anchor = null
  $('feed')
    .querySelectorAll('.selected')
    .forEach((el) => {
      el.classList.remove('selected')
      el.removeAttribute('aria-selected')
    })
  bulk()
}
function bulk() {
  const n = selected.size
  $('bulk').hidden = !n
  document.body.classList.toggle('selecting', !!n)
  if (!n) return
  if (inBin()) {
    $('bulk').innerHTML = `<span>${n} selected</span><button id="purge">${icon('trash-2')}Delete permanently</button><button id="cancel" aria-label="Clear selection" title="Clear selection">${icon('x')}</button>`
    icons()
    $('purge').onclick = () => purgeBin([...selected])
    $('cancel').onclick = clearSelection
    return
  }
  $('bulk').innerHTML =
    `<span>${n} selected</span><button id="tag">${icon('hash')}Tag</button><button id="hide">${icon(filters.hidden ? 'eye' : 'eye-off')}${filters.hidden ? 'Restore' : 'Hide'}</button><button id="cancel" aria-label="Clear selection" title="Clear selection">${icon('x')}</button>`
  icons()
  const edit = async (data) => {
    await api('/edit', { ids: [...selected], ...data })
    await refresh()
  }
  $('tag').onclick = () => ask('Add a tag', 'New or existing tag', (add) => edit({ add }))
  $('hide').onclick = async () => {
    await edit({ hidden: !filters.hidden })
    // Folder counts depend on hidden status.
    loadFolders(true)
  }
  $('cancel').onclick = clearSelection
}
// Permanent deletion from the Bin, after confirmation. The server accepts 500 ids per request.
function purgeBin(ids) {
  if (!ids.length) return
  show(
    ids.length === 1 ? 'Delete this item permanently?' : `Delete ${count(ids.length)} items permanently?`,
    `<p class="muted">${ids.length === 1 ? 'Its' : 'Their'} title, link, notes and personal tags will be erased from Hyperboard. This can't be undone. Nothing changes in the original source.</p>
    <div class="row end"><button class="pill" id="keep">Cancel</button><button class="primary danger" id="drop">Delete permanently</button></div>`,
  )
  $('keep').focus()
  $('keep').onclick = () => modal.close()
  $('drop').onclick = async () => {
    const b = $('drop')
    b.disabled = true
    b.textContent = 'Deleting…'
    try {
      for (let i = 0; i < ids.length; i += 500) {
        const done = await api('/bin/delete', { ids: ids.slice(i, i + 500) })
        if (!done) return
      }
      modal.close()
      notify(ids.length === 1 ? 'Deleted permanently' : `${count(ids.length)} items deleted permanently`)
      await refresh()
    } catch (error) {
      if (!b.isConnected) return notify(error.message)
      modal.querySelector('.error').textContent = error.message
      b.disabled = false
      b.textContent = 'Delete permanently'
      // Earlier batches may have gone through.
      refresh().catch(() => {})
    }
  }
}
// From the Bin view, or read-only (no delete) when a sync binned an item while it was being opened elsewhere.
function binDetail(id, item) {
  const p = item || loaded.get(String(id))
  if (!p) return
  const purge = inBin()
  const host = hostOf(p.url)
  const note = String(p.note || '').trim()
  const labels = Array.isArray(p.labels) ? p.labels.map(String) : []
  saveNote = async () => {}
  modal.className = 'detail'
  modal.dataset.id = id
  modal.innerHTML = `<div class="dialog-head">${sourceIcon(p.origin)}<strong>${esc(originName(p.origin))}</strong><span class="badge">${icon('trash-2')}Bin</span><div class="spacer"></div>${
    url(p.url) !== '#' ? `<a class="pill" href="${url(p.url)}" target="_blank" rel="noreferrer"><span>Open</span>${icon('arrow-up-right')}</a>` : ''
  }<button class="icon" id="close" aria-label="Close" autofocus>${icon('x')}</button></div>
  <div class="dialog-body"><h2>${esc(p.title || host || 'Untitled')}</h2>${host ? `<p class="muted">${esc(host)}</p>` : ''}
  <p class="notice">${icon('lock')}<span>${purge ? 'Removed from' : 'Moved to the Bin by a sync. No longer in'} ${esc(originName(p.origin))}. Kept privately because it had your notes or tags. Read-only, and restored automatically if it reappears.</span></p>
  ${labels.length ? `<div class="tags">${labels.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>` : ''}
  ${note ? `<section class="annotations"><h3>${icon('notebook-pen')}Your note</h3><p class="source-note">${esc(note)}</p></section>` : ''}
  ${purge ? `<div class="row end"><button class="pill danger-text" id="purgeOne">${icon('trash-2')}Delete permanently</button></div>` : ''}<p class="error" role="alert"></p></div>`
  $('close').onclick = () => modal.close()
  if ($('purgeOne')) $('purgeOne').onclick = () => purgeBin([idOf(id)])
  open()
}
const openItem = (id) => (inBin() || loaded.get(String(id))?.source === 'bin' ? binDetail(id) : detail(id))

function detailVideos() {
  const preview = activeClip?.querySelector('video.playing')
  let first, current
  for (let video of modal.querySelectorAll('video')) {
    const src = video.dataset.src
    if (preview && activeClip.dataset.src === src) {
      // Move the playing element before open() clears the gallery preview.
      preview.onplaying = null
      preview.classList.remove('playing')
      preview.removeAttribute('aria-hidden')
      preview.controls = true
      preview.poster = video.poster
      video.replaceWith(preview)
      current = video = preview
    } else video.src = videoSource(src)
    first ||= video
    video.onplay = () => {
      for (const other of modal.querySelectorAll('video')) if (other !== video) other.pause()
    }
    video.onerror = () => {
      const fallback = document.createElement('figure')
      if (video.poster) {
        const poster = new Image()
        poster.src = video.poster
        poster.alt = ''
        fallback.append(poster)
      }
      fallback.append('Video unavailable')
      video.replaceWith(fallback)
    }
    if (!reducedMotion.matches) loopVideo(video, () => play(video))
  }
  function play(video) {
    // Leave the native play button available if autoplay is blocked.
    if (modal.open && video?.isConnected) video.play().catch(() => {})
  }
  open()
  if (!reducedMotion.matches) play(current || first)
}

// README: untrusted Markdown or plain text rendered as readable, fully escaped text.
// No links, images, raw HTML or remote content. Only fixed tags are generated here.
const README_LIMIT = 60000
const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" }
function decode(s) {
  return s.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] !== '#') return entities[e.toLowerCase()] ?? m
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
    return n > 31 && n < 0x110000 ? String.fromCodePoint(n) : m
  })
}
// Drop comments and markup outside code. Lines that held tags are trimmed so HTML indentation isn't read as code.
function unhtml(text) {
  return decode(
    text
      .replace(/<!--[\s\S]*?(-->|$)/g, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/?(p|div|h[1-6]|li|ul|ol|table|thead|tbody|tr|details|summary|picture|section|center|blockquote|pre)\b[^<>]*>/gi, '\n\u0000')
      .replace(/<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>/gi, '\u0000'),
  )
    .split('\n')
    .map((line) => (line.includes('\u0000') ? line.replace(/\u0000/g, '').trim() : line))
    .join('\n')
}
function inline(raw) {
  const text = raw
    .replace(/!\[[^\]]*\]\([^)]*\)|!\[[^\]]*\]\[[^\]]*\]/g, '')
    .replace(/\[([^\]]+)\]\((?:[^()\s]|\([^()]*\))*(?:\s+"[^"]*")?\)/g, '$1')
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')
    .replace(/<(https?:\/\/[^>\s]+)>/g, '$1')
    .replace(/\\([\\`*_{}[\]()#+\-.!|~>])/g, '$1')
  return text
    .split(/`([^`]+)`/)
    .map((part, i) =>
      i % 2
        ? `<code>${esc(part)}</code>`
        : esc(part)
            .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*|__(?=\S)([\s\S]*?\S)__/g, (m, a, b) => `<strong>${a ?? b}</strong>`)
            .replace(/(^|[^\w*])\*(?=\S)([^*]*?\S)\*(?!\w)/g, '$1<em>$2</em>')
            .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<del>$1</del>'),
    )
    .join('')
}
function markdown(raw) {
  const parts = []
  let prose = [],
    fence = null,
    code = []
  for (const line of String(raw).replace(/\r\n?/g, '\n').split('\n')) {
    const m = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/)
    if (fence) {
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !m[2].trim()) {
        parts.push({ code: code.join('\n') })
        fence = null
        code = []
      } else code.push(line)
    } else if (m && !(m[1][0] === '`' && m[2].includes('`'))) {
      parts.push({ text: prose.join('\n') })
      prose = []
      fence = m[1]
    } else prose.push(line)
  }
  if (fence) parts.push({ code: code.join('\n') })
  else parts.push({ text: prose.join('\n') })
  return parts.map((part) => ('code' in part ? pre(part.code) : blocks(unhtml(part.text)))).join('')
}
const pre = (text) => (text.trim() ? `<pre tabindex="0"><code>${esc(text.replace(/^\n+|\s+$/g, ''))}</code></pre>` : '')
function blocks(text) {
  const out = []
  let para = [],
    list = null,
    quote = [],
    table = [],
    indented = []
  const flushPara = () => {
    const t = para.join(' ').trim()
    if (t) out.push(`<p>${inline(t).replace(/\u0001/g, '<br>')}</p>`)
    para = []
  }
  const flushList = () => {
    if (list)
      out.push(
        `<${list.tag}>${list.items.map((i) => `<li>${inline(i.trim())}</li>`).join('')}</${list.tag}>`,
      )
    list = null
  }
  const flushQuote = () => {
    const t = quote.join(' ').trim()
    if (t) out.push(`<blockquote>${inline(t.replace(/^\[!(\w+)\]\s*/, (m, k) => k.charAt(0) + k.slice(1).toLowerCase() + ': '))}</blockquote>`)
    quote = []
  }
  const flushTable = () => {
    if (!table.length) return
    const cells = (row) =>
      row
        .trim()
        .replace(/^\||\|$/g, '')
        .split(/(?<!\\)\|/)
        .map((c) => inline(c.trim().replace(/\\\|/g, '|')))
    const rows = table.filter((r) => !/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(r)).map(cells)
    table = []
    if (!rows.length) return
    const [first, ...rest] = rows
    out.push(
      `<div class="table" tabindex="0"><table><thead><tr>${first.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rest
        .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`)
        .join('')}</tbody></table></div>`,
    )
    table = []
  }
  const flushCode = () => {
    if (indented.length) out.push(pre(indented.join('\n')))
    indented = []
  }
  const flush = () => {
    flushPara()
    flushList()
    flushQuote()
    flushTable()
    flushCode()
  }
  for (const line of text.split('\n')) {
    let m
    if (indented.length && (/^( {4}|\t)/.test(line) || !line.trim())) {
      indented.push(line.replace(/^( {4}|\t)/, ''))
      continue
    }
    flushCode()
    if (!line.trim()) {
      // Blank lines end paragraphs, quotes and tables. Lists may continue after one.
      flushPara()
      flushQuote()
      flushTable()
      if (list) list.gap = true
      continue
    }
    if (/^( {4}|\t)/.test(line) && !para.length && !list) {
      flush()
      indented.push(line.replace(/^( {4}|\t)/, ''))
      continue
    }
    if ((m = line.match(/^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/))) {
      flush()
      const level = Math.min(6, m[1].length + 3)
      out.push(`<h${level}>${inline(m[2])}</h${level}>`)
      continue
    }
    if (para.length && /^ {0,3}(=+|-+)\s*$/.test(line)) {
      const level = line.trim()[0] === '=' ? 4 : 5
      const t = para.join(' ')
      para = []
      out.push(`<h${level}>${inline(t)}</h${level}>`)
      continue
    }
    if (/^ {0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush()
      out.push('<hr>')
      continue
    }
    if ((m = line.match(/^ {0,3}>\s?(.*)$/))) {
      flushPara()
      flushList()
      flushTable()
      quote.push(m[1])
      continue
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      flushPara()
      flushList()
      flushQuote()
      table.push(line)
      continue
    }
    if ((m = line.match(/^\s*([-*+]|\d{1,9}[.)])\s+(.*)$/))) {
      flushPara()
      flushQuote()
      flushTable()
      const tag = /\d/.test(m[1]) ? 'ol' : 'ul'
      if (list && list.tag !== tag && !/^\s{2,}/.test(line)) flushList()
      list ||= { tag, items: [] }
      list.gap = false
      list.items.push(m[2].replace(/^\[ \]\s*/, '☐ ').replace(/^\[[xX]\]\s*/, '☑ '))
      continue
    }
    if (list && (!list.gap || /^\s{2,}/.test(line))) {
      list.items[list.items.length - 1] += ' ' + line.trim()
      list.gap = false
      continue
    }
    flushList()
    flushQuote()
    flushTable()
    // Two trailing spaces or a backslash mark a hard line break.
    para.push(/( {2,}|\\)$/.test(line) ? line.replace(/( {2,}|\\)$/, '') + '\u0001' : line.trim())
  }
  flush()
  return out.join('')
}
function readmeHtml(text, full) {
  const raw = String(text || '')
  const cut = !full && raw.length > README_LIMIT
  // Cut at a line boundary so a fence or table isn't split mid-row.
  const shown = cut ? raw.slice(0, raw.lastIndexOf('\n', README_LIMIT) > 0 ? raw.lastIndexOf('\n', README_LIMIT) : README_LIMIT) : raw
  return { html: markdown(shown) || `<p>${esc(shown.trim())}</p>`, cut }
}

function repoDetail(p) {
  const local = p.source === 'local'
  const owner = p.author || splitRepo(p.title)[0].replace(/\/$/, '') || 'GitHub'
  const homepage = p.link && p.link !== p.url && url(p.link) !== '#'
  const head = `${local ? icon('hard-drive') : ghLogo}<strong>${esc(owner)}</strong>${
    p.savedAt ? `<time class="muted" title="Starred ${date(p.savedAt)}">${short(p.savedAt)}</time>` : ''
  }<div class="spacer"></div>${
    homepage
      ? `<a class="pill" href="${url(p.link)}" target="_blank" rel="noreferrer" title="Project website" aria-label="Project website, ${esc(hostOf(p.link))}"><span>${esc(hostOf(p.link))}</span>${icon('globe')}</a>`
      : ''
  }<a class="pill" href="${url(p.url)}" target="_blank" rel="noreferrer" title="Open on GitHub" aria-label="Open on GitHub"><span>GitHub</span>${icon('arrow-up-right')}</a>`
  const facts = [
    p.language
      ? `<li><button class="fact-link" data-language="${esc(p.language)}" aria-label="Show repositories written in ${esc(p.language)}" title="Show repositories in this language"><span class="lang ${hue(p.language)}">${esc(p.language)}</span></button></li>`
      : '',
    p.stars != null ? `<li>${icon('star')}<span>${plural(p.stars, 'star')}</span></li>` : '',
    p.license ? `<li>${icon('scale')}<span>${esc(p.license)}</span></li>` : '',
    p.pushedAt
      ? `<li>${icon('git-commit-horizontal')}<span>Pushed <time title="${date(p.pushedAt)}">${short(p.pushedAt)}</time></span></li>`
      : '',
    p.archived ? `<li class="badge">${icon('archive')}Archived</li>` : '',
  ].join('')
  const notices = [
    p.unavailable
      ? `<p class="notice">${icon('cloud-off')}<span>GitHub isn't returning this repository right now. Hyperboard keeps the saved copy and your notes and tags, and models can't read it until access returns.</span></p>`
      : '',
    local
      ? `<p class="notice">${icon('hard-drive')}<span>No longer synced from your GitHub stars. Kept in Local with its saved content because it has your notes or tags.</span></p>`
      : '',
    p.pending
      ? `<p class="notice" role="status"><span class="spin">${icon('loader-circle')}</span><span>Archiving the README and preview. This view updates when they arrive.</span></p>`
      : '',
  ].join('')
  const art = (p.media || []).findIndex((m) => m.type === 'image' && m.preview)
  const figure =
    art >= 0
      ? `<figure class="repo-art"><img src="/api/items/${esc(p.id)}/media/${art}" alt="${esc(p.media[art].alt || `Preview for ${p.title}`)}"></figure>`
      : ''
  const description = p.text && String(p.text).trim()
  const body = `<h2 class="repo-title">${repoName(p.title)}</h2>${description ? `<p class="detail-text">${esc(description)}</p>` : ''}${facts ? `<ul class="facts">${facts}</ul>` : ''}${notices}${figure}`
  const content = p.readme && String(p.readme).trim() ? readmeHtml(p.readme) : null
  const readme = `<section class="readme" aria-labelledby="readmeHead"><h3 id="readmeHead">${icon('book-open')}README</h3>${
    content
      ? `<div class="readme-body" tabindex="-1">${content.html}</div>${content.cut ? `<button class="pill" id="readmeAll">Show full README<span class="muted">${compact(String(p.readme).length)} characters</span></button>` : ''}`
      : `<p class="muted">${p.pending ? 'Waiting to be archived.' : 'No README archived for this repository.'}</p>`
  }</section>`
  return { head, body, readme }
}
function bindRepoDetail(p, id, tries) {
  modal.querySelectorAll('[data-topic], [data-language]').forEach(
    (b) =>
      (b.onclick = () => {
        const key = 'topic' in b.dataset ? 'topic' : 'language'
        const keep = filters.source === 'github' || filters.source === 'local' ? { source: filters.source } : {}
        modal.close()
        go({ ...keep, [key]: b.dataset[key] })
      }),
  )
  if ($('readmeAll'))
    $('readmeAll').onclick = () => {
      const body = modal.querySelector('.readme-body')
      body.innerHTML = readmeHtml(p.readme, true).html
      $('readmeAll').remove()
      body.focus({ preventScroll: true })
    }
  if (!p.pending || tries >= 10) return
  // Check again while the README and preview are archived, unless the reader is busy.
  const session = closes
  setTimeout(async () => {
    if (session !== closes || !modal.open || modal.dataset.id !== String(id)) return
    const active = modal.contains(document.activeElement) ? document.activeElement : null
    if (active?.matches('input, textarea') || modal.scrollTop > 40) return
    await detail(id, tries + 1)
    if (active?.id && session === closes) $(active.id)?.focus()
  }, 6000 + tries * 2000)
}

// Raindrop detail: folder path, the source's own note and highlights (read-only), and other saves of the same link.
const HIGHLIGHT_COLORS = new Set(['yellow', 'blue', 'brown', 'cyan', 'gray', 'green', 'indigo', 'orange', 'pink', 'purple', 'red', 'teal'])
const TYPE_ICONS = { article: 'newspaper', image: 'image', video: 'video', document: 'file-text', audio: 'music', file: 'file' }
function folderPath(p) {
  const names = Array.isArray(p.path) ? p.path.map(String) : []
  if (!names.length) return ''
  // Only synced saves link to folders. Local copies keep their last path as text.
  const live = p.source === 'raindrop' && p.folder != null
  const chain = live ? folderChain(p.folder) : []
  const ids = names.map((_, i) =>
    !live ? null : chain.length === names.length ? String(chain[i].id) : i === names.length - 1 ? String(p.folder) : null,
  )
  return `<nav class="path" aria-label="Raindrop folder">${icon(String(p.folder) === '-1' ? 'inbox' : 'folder')}${names
    .map((n, i) =>
      ids[i] != null
        ? `<button class="crumb" data-jump="${esc(ids[i])}" title="Show this folder">${esc(n)}</button>`
        : `<span class="crumb">${esc(n)}</span>`,
    )
    .join('<span class="sep" aria-hidden="true">/</span>')}</nav>`
}
function raindropDetail(p) {
  const type = String(p.type || '')
  const facts = [
    p.favorite ? `<li class="badge">${icon('star')}Favorite</li>` : '',
    type && type !== 'link' ? `<li>${icon(own(TYPE_ICONS, type) || 'file')}<span>${esc(type.charAt(0).toUpperCase() + type.slice(1))}</span></li>` : '',
    p.source === 'local' ? `<li>${icon('hard-drive')}<span>Local copy</span></li>` : '',
  ].join('')
  const notice =
    p.source === 'local'
      ? `<p class="notice">${icon('hard-drive')}<span>No longer in Raindrop. Kept in Local because it has your notes or tags.</span></p>`
      : ''
  const sourceNote = String(p.sourceNote || '').trim()
  const highlights = (Array.isArray(p.highlights) ? p.highlights : []).filter(
    (h) => String(h?.text || '').trim() || String(h?.note || '').trim(),
  )
  const matched = filters.q && Array.isArray(p.matches) && p.matches.length
  const annotations =
    sourceNote || highlights.length
      ? `<section class="annotations" aria-label="Raindrop note and highlights, read-only"><h3>${icon('droplet')}From Raindrop<span class="muted">Read-only${matched ? ' · matches ' + esc(p.matches.map(matchLabel).join(', ')) : ''}</span></h3>${
          sourceNote ? `<p class="source-note">${esc(sourceNote)}</p>` : ''
        }${
          highlights.length
            ? `<ul class="highlights">${highlights
                .map(
                  (h) =>
                    `<li class="hl${HIGHLIGHT_COLORS.has(h.color) ? ' hl-' + h.color : ''}">${String(h.text || '').trim() ? `<blockquote>${esc(h.text)}</blockquote>` : ''}${String(h.note || '').trim() ? `<p>${icon('message-square')}<span>${esc(h.note)}</span></p>` : ''}</li>`,
                )
                .join('')}</ul>`
            : ''
        }</section>`
      : ''
  const dups = Array.isArray(p.duplicates) ? p.duplicates : []
  const duplicates = dups.length
    ? `<details class="saves"><summary>${icon('copy')}<span>Saved ${plural(dups.length, 'more time')}</span>${icon('chevron-down')}</summary><ul>${dups
        .map((d) => {
          const where = Array.isArray(d.path) && d.path.length ? d.path.map(String).join(' / ') : 'Raindrop'
          const extra = String(d.sourceNote || d.note || '').trim()
          return `<li><button class="save" data-save="${esc(d.id)}" aria-label="Open the save in ${esc(where)}">${icon(String(d.folder) === '-1' ? 'inbox' : 'folder')}<span><b>${esc(where)}</b>${
            d.title && d.title !== p.title ? `<small>${esc(d.title)}</small>` : ''
          }${extra ? `<small class="muted">${esc(extra)}</small>` : ''}</span>${d.savedAt ? `<time class="muted">${short(d.savedAt)}</time>` : ''}${icon('chevron-right')}</button></li>`
        })
        .join('')}</ul></details>`
    : ''
  const link =
    p.link && url(p.link) !== '#' && p.link !== p.url
      ? `<a class="pill" href="${url(p.link)}" target="_blank" rel="noreferrer" title="${type === 'file' ? 'Open the file in Raindrop' : 'Open the saved copy in Raindrop'}"><span>${type === 'file' ? 'File' : 'Raindrop'}</span>${icon('droplet')}</a>`
      : ''
  return {
    link,
    top: folderPath(p) + (facts ? `<ul class="facts">${facts}</ul>` : '') + notice,
    rest: annotations + duplicates,
  }
}
function bindRaindropDetail() {
  modal.querySelectorAll('[data-jump]').forEach(
    (b) =>
      (b.onclick = () => {
        modal.close()
        openFolder(b.dataset.jump)
      }),
  )
  modal.querySelectorAll('[data-save]').forEach((b) => (b.onclick = () => detail(idOf(b.dataset.save))))
}
// Only the list groups saves of the same link and explains search matches; the item endpoint returns neither.
// Take them from the loaded card. The item's own id and notes are kept.
function withListFields(p, id) {
  const key = String(id)
  const card = loaded.get(key)
  let { duplicates, matches } = card || {}
  if (!card && groupOf.has(key)) {
    // Opened from another save's list: show the rest of that group, including the card itself.
    const group = loaded.get(groupOf.get(key))
    if (group) {
      const self = { id: group.id, title: group.title, path: group.path, folder: group.folder, savedAt: group.savedAt, sourceNote: group.sourceNote, note: group.note }
      duplicates = [self, ...(Array.isArray(group.duplicates) ? group.duplicates : []).filter((d) => String(d?.id) !== key)]
    }
  }
  return {
    ...p,
    duplicates: Array.isArray(p.duplicates) && p.duplicates.length ? p.duplicates : Array.isArray(duplicates) ? duplicates : [],
    matches: Array.isArray(p.matches) && p.matches.length ? p.matches : Array.isArray(matches) ? matches : [],
  }
}
async function detail(id, tries = 0) {
  // A render that finishes after the dialog was closed must not reopen it.
  const reopen = modal.open ? closes : null
  await saveNote()
  const p = await api('/api/items/' + id)
  if (!p || (reopen !== null && reopen !== closes)) return
  // A sync can move the item to the Bin between the list and this request.
  if (p.source === 'bin') return binDetail(id, p)
  const post = p.source === 'x'
  const stamp = p.savedAt || p.publishedAt
  const media = p.media
    .map((m, i) => {
      const src = '/api/items/' + id + '/media/' + i
      if (m.type === 'video' && m.preview)
        return `<video controls muted playsinline preload="none" ${m.preview ? `poster="${src}"` : ''} data-src="${src}"></video>`
      if (!m.preview) return ''
      return `<figure><img src="${src}${fullSize(p)}" alt="${esc(m.alt)}"></figure>`
    })
    .join('')
  const body = post ? p.text : describe(p)
  const text = body ? `<p class="detail-text">${esc(body)}</p>` : ''
  const quote = p.quote ? `<blockquote>${esc(p.quote)}</blockquote>` : ''
  const who = post
    ? `<b class="avatar">${esc((p.title || '?').charAt(0).toUpperCase())}</b><strong>${esc(p.title)}</strong><span class="muted handle">${esc(p.author)}</span>`
    : `${sourceIcon(p.source)}<strong>${esc(placeOf(p))}</strong>`
  const repo = isRepo(p) ? repoDetail(p) : null
  const rd = !repo && (p.source === 'raindrop' || p.raindropId) ? raindropDetail(withListFields(p, id)) : null
  const topics = repo
    ? p.tags.map((t) => `<button class="tag topic" data-topic="${esc(t)}" aria-label="Show repositories with topic ${esc(t)}" title="Show repositories with this topic">${esc(t)}</button>`)
    : p.tags.map((t) => `<span class="tag">${esc(t)}</span>`)
  // Arrow-key stepping checks this exact class name.
  modal.className = 'detail'
  modal.dataset.id = id
  modal.innerHTML = `<div class="dialog-head">${repo ? repo.head : `${who}<time class="muted" title="${p.savedAt ? (p.source === 'cosmos' ? 'First observed' : 'Saved') : 'Published'} ${date(stamp)}">${short(stamp)}</time><div class="spacer"></div>${rd ? rd.link : p.link && p.link !== p.url && url(p.link) !== '#' ? `<a class="pill" href="${url(p.link)}" target="_blank" rel="noreferrer" title="Original website"><span>${esc(hostOf(p.link))}</span>${icon('globe')}</a>` : ''}<a class="pill" href="${url(p.url)}" target="_blank" rel="noreferrer"${p.source === 'cosmos' ? ' title="Open in Cosmos"' : ''}><span>Open</span>${icon('arrow-up-right')}</a>`}<button class="icon" id="hideOne" aria-label="${p.hidden ? 'Restore' : 'Hide'}" title="${p.hidden ? 'Restore' : 'Hide'}">${icon(p.hidden ? 'eye' : 'eye-off')}</button><button class="icon" id="close" aria-label="Close" autofocus>${icon('x')}</button></div>
  <div class="dialog-body${repo ? ' repo-view' : ''}">${repo ? repo.body : post ? text + quote + media : `<h2>${esc(p.title)}</h2>${rd ? rd.top : ''}${media}${text}${quote}${rd ? rd.rest : ''}`}
  <div class="tags">${topics.join('')}${p.labels.map((t, i) => `<button class="tag" data-remove="${i}" aria-label="Remove tag ${esc(t)}">${esc(t)}${icon('x')}</button>`).join('')}<input id="label" class="tag" maxlength="80" placeholder="Add tag" aria-label="Add a personal tag"></div>
  <textarea id="note" rows="2" placeholder="Add a private note" aria-label="Private note">${esc(p.note)}</textarea>${repo ? repo.readme : ''}<p class="error" role="alert"></p></div>`
  if (repo) bindRepoDetail(p, id, tries)
  if (rd) bindRaindropDetail()
  let note = p.note
  saveNote = async () => {
    const value = modal.dataset.id === String(id) ? $('note')?.value : undefined
    if (value === undefined || value === note) return
    note = value
    await api('/edit', { ids: [id], note: value })
  }
  const edit = async (data) => {
    await saveNote()
    await api('/edit', { ids: [id], ...data })
    me = await api('/me')
    rail()
  }
  $('close').onclick = () => modal.close()
  $('note').onchange = () => saveNote()
  $('label').onkeydown = async (e) => {
    const add = e.target.value.trim()
    if (e.key !== 'Enter' || !add) return
    e.preventDefault()
    const session = closes
    await edit({ add })
    if (session !== closes) return
    await detail(id)
    $('label')?.focus()
  }
  modal.querySelectorAll('[data-remove]').forEach(
    (b) =>
      (b.onclick = async () => {
        const session = closes
        await edit({ remove: p.labels[b.dataset.remove] })
        if (session === closes) await detail(id)
      }),
  )
  $('hideOne').onclick = async () => {
    await edit({ hidden: !p.hidden })
    modal.close()
    loadFolders(true)
    await render()
  }
  detailVideos()
}
function step(direction) {
  const tiles = [...$('feed').querySelectorAll('article')]
  const next = tiles[tiles.findIndex((t) => t.dataset.id === modal.dataset.id) + direction]
  if (!next) return
  next.scrollIntoView({ block: 'nearest' })
  openItem(idOf(next.dataset.id))
}

function openSettings() {
  clearTimeout(debounce)
  $('rail').classList.remove('open')
  if (!inSettings()) {
    const url = new URL(location.href)
    url.searchParams.set('page', 'settings')
    history.pushState({ fromLibrary: true }, '', url)
  }
  toTop()
  return refresh()
}
const inSettings = () => new URLSearchParams(location.search).get('page') === 'settings'
const accessText = () => {
  const g = githubSource()
  return (
    location.origin +
    '/mcp · Read-only bearer token. Pinterest, Cosmos, Raindrop, the Bin and standalone local copies excluded. ' +
    (me.xModels ? 'Includes X.' : 'X content excluded.') +
    (g ? (g.models ? ' Includes GitHub Stars.' : ' GitHub Stars excluded.') : '')
  )
}
// Removed upstream: annotated items stay in Local, or go to the Bin when the switch is off.
const KEEP_SETUP =
  'When something is removed at the source, items with your notes or personal tags stay in Local. You can send them to the Bin instead after connecting.'
// X and Pinterest have no switch. Raindrop and Linkding keep metadata only, so their Local copies aren't saved copies.
const keepRow = (source, c) =>
  ['github', 'cosmos', 'linkding', 'raindrop'].includes(source) && typeof c?.keepLocal === 'boolean'
    ? toggleRow(
        'keep-' + source,
        'Keep removed items in Local',
        `On by default. Removed ${sourceNames[source]} items with your notes or personal tags stay in Local${
          source === 'raindrop' || source === 'linkding' ? ' with their link and details' : ' with their saved copy'
        }. Off: they go to the Bin as private references without media.`,
        c.keepLocal,
      )
    : ''
function bindKeep(root) {
  root.querySelectorAll('input[id^="keep-"]').forEach(
    (input) =>
      (input.onchange = async () => {
        const source = input.id.slice(5)
        const on = input.checked
        input.disabled = true
        try {
          const done = await api('/source', { source, keepLocal: on })
          if (done === undefined) return
          const c = me.sources.find((s) => s.source === source)
          if (c) c.keepLocal = on
          notify(on ? `Removed ${sourceNames[source]} items with notes or tags stay in Local` : `Removed ${sourceNames[source]} items with notes or tags go to the Bin`)
        } catch (error) {
          input.checked = !on
          notify(error.message)
        } finally {
          input.disabled = false
          input.focus()
        }
      }),
  )
}
// Raindrop connects through a full-window OAuth redirect. No token is entered here.
let raindropNotice = null
function raindropRow() {
  const r = raindropSource()
  const title = `<h3>${icon('droplet')}Raindrop${r?.account ? `<span class="muted login">${esc(r.account)}</span>` : ''}</h3>`
  const about =
    "Read-only. Imports bookmarks you own and Unsorted, with folders, notes and highlights. Shared collections aren't included, nothing changes in Raindrop, and model clients can't read Raindrop items."
  if (!r && !me.enabled.includes('raindrop'))
    return `<div class="setting" data-source="raindrop"><div class="summary">${title}<p>Raindrop isn't enabled on this server.</p></div></div>`
  const failed =
    raindropNotice === 'error'
      ? `<p class="notice warn" role="alert">${icon('triangle-alert')}<span>Raindrop couldn't be connected. Try again and approve access when Raindrop asks. If it keeps failing, sign out and back in, then reconnect.</span></p>`
      : ''
  if (!r)
    return `<div class="setting raindrop" data-source="raindrop"><div class="summary">${title}<p>${about}</p><p>${KEEP_SETUP}</p>${failed}</div><div class="row"><a class="primary" href="/raindrop/connect">Connect Raindrop</a></div></div>`
  const alert = raindropAttention()
  const status = r.running
    ? 'Syncing…'
    : [alert ? '' : esc(r.message), r.last ? 'Synced ' + ago(r.last) : 'Not synced yet'].filter(Boolean).join(' · ')
  return `<div class="setting raindrop connected" data-source="raindrop"><div class="summary">${title}<p>${status}</p>${
    alert
      ? `<p class="notice warn">${icon('triangle-alert')}<span>${esc(r.message)}</span><a class="link" href="/raindrop/connect">Reconnect</a></p>`
      : failed
  }<p>${about}</p></div><div class="row"><button class="pill" data-action="sync" ${r.running ? 'disabled' : ''}>Sync now</button><button class="pill" data-action="disconnect" ${r.running ? 'disabled' : ''}>Disconnect</button></div>${keepRow('raindrop', r)}</div>`
}
function settings() {
  const page = $('settingsPage')
  const sources = ['linkding', 'x', 'pinterest', 'cosmos', 'raindrop', 'github']
    .map((source) => {
      if (source === 'github') return githubRow()
      if (source === 'raindrop') return raindropRow()
      const c = me.sources.find((r) => r.source === source)
      const enabled = me.enabled.includes(source)
      const [label, config] = {
        linkding: ['Linkding', 'LINKDING_URL'],
        x: ['X Archive', 'ARCHIVE_URL'],
        pinterest: ['Pinterest Archive', 'PINTEREST_ARCHIVE_URL'],
        cosmos: ['Cosmos Archive', 'COSMOS_ARCHIVE_URL'],
      }[source]
      let status = '',
        actions = '',
        setup = ''
      if (c) {
        status = c.running
          ? 'Syncing…'
          : esc(c.message) + ' · ' + (c.last ? 'Synced ' + ago(c.last) : 'Not synced yet')
        actions = `<button class="pill" data-action="sync" ${c.running ? 'disabled' : ''}>Sync now</button><button class="pill" data-action="disconnect" ${c.running ? 'disabled' : ''}>Disconnect</button>`
      } else if (!enabled) status = 'Set ' + config + ' on the server to connect.'
      else {
        actions = `<input type="password" aria-label="${label} token" placeholder="${source === 'linkding' ? 'Linkding API' : 'Archive read'} token"><button class="pill" data-action="connect">Connect</button>`
        if (source === 'linkding' || source === 'cosmos') setup = `<p>${KEEP_SETUP}</p>`
      }
      return `<div class="setting" data-source="${source}"><div class="summary"><h3>${sourceIcon(source)}${label}</h3>${status ? '<p>' + status + '</p>' : ''}${setup}</div>${actions ? '<div class="row">' + actions + '</div>' : ''}${keepRow(source, c)}</div>`
    })
    .join('')
  const section = (title, body, extra = '') =>
    `<section><div class="section-head"><h2>${title}</h2>${extra}</div>${body}</section>`
  page.innerHTML = `<div class="settings">${section('Connections', sources, `<button class="pill" id="status">${icon('refresh-cw')}Refresh</button>`)}${section(
    'Access',
    `<div class="setting"><div class="summary"><h3>${icon('key-round')}${'Model access'}</h3>
      <p id="accessText">${esc(accessText())}</p></div>
      <div class="row"><button class="pill" id="issue">${me.key ? 'Replace' : 'Create'} token</button>${me.key ? '<button class="pill" id="revoke">Revoke</button>' : ''}</div></div>`,
  )}${section(
    'Appearance',
    `<div class="setting"><label for="theme">Theme</label><select id="theme"><option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></select></div>`,
  )}${
    me.views.length
      ? section(
          'Saved views',
          `<div class="setting"><div class="row">${me.views.map((v, i) => `<button class="tag" data-view="${i}" aria-label="Remove ${esc(v.name)}">${esc(v.name)}${icon('x')}</button>`).join('')}</div></div>`,
        )
      : ''
  }${section('Account', `<div class="setting"><h3><b class="avatar">${esc(me.name.slice(0, 1).toUpperCase())}</b>${esc(me.name)}</h3><button class="pill" id="logout">Sign out</button></div>`)}</div>`
  $('theme').value = localStorage.cpTheme || 'system'
  $('theme').onchange = () => {
    localStorage.cpTheme = $('theme').value
    applyTheme()
  }
  $('status').onclick = refresh
  bindGithub()
  bindKeep(page)
  icons()
  $('issue').onclick = async () => {
    if (me.key && !confirm('Replace the current token? Clients using it will lose access.')) return
    const { token } = await api('/key', {})
    me.key = true
    settings()
    show(
      'Copy your token',
      '<p class="muted">This token is shown once.</p><input readonly id="token" value="' + esc(token) + '">',
    )
    $('token').select()
  }
  if ($('revoke'))
    $('revoke').onclick = async () => {
      await api('/key', { revoke: true })
      await refresh()
    }
  $('logout').onclick = async () => {
    await api('/logout', {})
    location.replace('/')
  }
  page.querySelectorAll('[data-view]').forEach(
    (b) =>
      (b.onclick = async () => {
        await api('/view', { name: me.views[b.dataset.view].name })
        await refresh()
      }),
  )
  page.querySelectorAll('[data-action]').forEach(
    (b) =>
      (b.onclick = async () => {
        const el = b.closest('[data-source]'),
          source = el.dataset.source,
          action = b.dataset.action
        if (action === 'disconnect') return disconnectSource(source)
        if (action === 'connect')
          await api('/connect', { source, token: el.querySelector('input').value.trim() })
        else await api('/source', { source, disconnect: action === 'disconnect' })
        await refresh()
      }),
  )
}
// GitHub Stars connection. The token stays in memory only until it's submitted or the flow is cancelled.
let ghDraft = null
const ghRow = () => $('settingsPage').querySelector('[data-source="github"]')
const toggleRow = (id, title, text, on) =>
  `<label class="toggle"><span><b>${title}</b><small>${text}</small></span><input type="checkbox" role="switch" class="switch" id="${id}"${on ? ' checked' : ''}></label>`
const MODEL_TEXT =
  'Authorized model clients can search and read these public repositories. Notes, personal tags, hidden items, Local copies and the Bin stay private.'
function ghStatus(g) {
  const imported = Number(g.imported || 0)
  const pending = Math.min(imported, Number(g.pending || 0))
  const first = !g.last
  const lines = []
  if (g.running) {
    const label = first ? 'Importing stars' : 'Checking for new stars'
    lines.push(
      `<div class="progress-line"><div><span>${label}</span><span class="muted">${imported ? plural(imported, 'repository', 'repositories') + (first ? ' so far' : '') : 'Starting…'}</span></div><progress aria-label="${label}"></progress></div>`,
    )
  }
  if (pending > 0)
    lines.push(
      `<div class="progress-line"><div><span>READMEs and previews</span><span class="muted">${count(imported - pending)} of ${count(imported)}</span></div><progress max="${Math.max(imported, 1)}" value="${imported - pending}" aria-label="READMEs and previews archived"></progress></div>`,
    )
  const alert = githubAttention()
  const facts = [
    !alert && g.message ? esc(g.message) : '',
    g.running ? '' : plural(imported, 'repository', 'repositories'),
    g.issues ? `${count(g.issues)} retrying` : '',
    g.unavailable ? `${count(g.unavailable)} unavailable on GitHub` : '',
    g.running ? '' : g.last ? 'Synced ' + ago(g.last) : 'Not synced yet',
    !g.running && future(g.due) ? 'Next check ' + future(g.due) : '',
  ].filter(Boolean)
  return `${
    alert
      ? `<p class="notice warn">${icon('triangle-alert')}<span>${esc(g.message)}</span><button class="link" data-gh="renew">Renew token</button></p>`
      : ''
  }${lines.join('')}<p>${facts.join(' · ')}${g.issues && !g.running ? ` · <button class="link" data-gh="sync">Retry now</button>` : ''}</p>`
}
function ghFlow() {
  const g = githubSource()
  const d = ghDraft || {}
  if (d.account) {
    const other = g && String(d.account.login).toLowerCase() !== String(g.login).toLowerCase()
    return `<div class="gh-flow" role="group" aria-labelledby="ghAccount">
      <div class="gh-account"><b class="avatar">${esc(String(d.account.login).charAt(0).toUpperCase())}</b><div><strong id="ghAccount">@${esc(d.account.login)}</strong><span>Public repositories only · Starring read-only · Nothing changes on GitHub</span></div>${icon('shield-check')}</div>
      ${other ? `<p class="notice warn">${icon('triangle-alert')}<span>This token is for @${esc(d.account.login)}, but @${esc(g.login)} is connected. Renewal only works for the same GitHub account. To switch accounts, disconnect first.</span></p>` : ''}
      ${g ? '' : toggleRow('ghDraftModels', 'Model access', 'On by default. ' + MODEL_TEXT + ' Change it anytime.', d.models !== false)}
      <div class="row"><button class="primary" data-gh="connect">${g ? 'Replace token' : 'Connect and import'}</button><button class="pill" data-gh="back">Use another token</button>${g ? '<button class="pill" data-gh="cancel">Cancel</button>' : ''}</div>
      <p class="error" role="alert" id="ghError"></p></div>`
  }
  return `<form class="gh-flow" id="ghForm" novalidate>
    <ol class="gh-steps">
      <li><span class="step" aria-hidden="true">1</span><div><a class="pill" href="${esc(GITHUB_TOKEN_URL)}" target="_blank" rel="noreferrer">Create a token on GitHub${icon('arrow-up-right')}</a><p>Resource owner: your personal account. Repository access: Public repositories. Permissions: Starring, read-only.${g ? ' Renewing keeps your library, notes and tags.' : ''}</p></div></li>
      <li><span class="step" aria-hidden="true">2</span><div><div class="row"><input type="password" id="ghToken" aria-label="GitHub fine-grained token" aria-describedby="ghHint" placeholder="Paste token" autocomplete="off" spellcheck="false" autocapitalize="off"><button class="pill" type="submit">Check token</button>${g ? '<button class="pill" type="button" data-gh="cancel">Cancel</button>' : ''}</div><p id="ghHint">Hyperboard checks the account first. Nothing is saved until you confirm.</p></div></li>
    </ol>
    <p class="error" role="alert" id="ghError"></p></form>`
}
function githubRow() {
  const g = githubSource()
  const title = `<h3>${ghLogo}GitHub Stars${g ? `<span class="muted login">@${esc(g.login)}</span>` : ''}</h3>`
  if (!g && !me.enabled.includes('github'))
    return `<div class="setting" data-source="github"><div class="summary">${title}<p>GitHub Stars isn't enabled on this server.</p></div></div>`
  if (!g)
    return `<div class="setting github" data-source="github"><div class="summary">${title}<p>Public starred repositories with READMEs and previews. Read-only: Hyperboard never changes anything on GitHub.</p><p>${KEEP_SETUP}</p></div>${ghFlow()}</div>`
  const renewing = ghDraft?.mode === 'renew'
  return `<div class="setting github connected" data-source="github"><div class="summary">${title}<div class="gh-status" id="ghStatus">${ghStatus(g)}</div></div>
    <div class="row"><button class="pill" data-gh="sync"${g.running ? ' disabled' : ''} title="Check for new stars and retry failed downloads">Sync now</button><button class="pill" data-gh="renew" id="ghRenew" aria-expanded="${renewing}">Renew token</button><button class="pill" data-gh="disconnect">Disconnect</button></div>
    ${renewing ? ghFlow() : ''}${keepRow('github', g)}${toggleRow('ghModels', 'Model access', MODEL_TEXT, g.models)}</div>`
}
function rerenderGithub(focus) {
  const row = ghRow()
  if (!row) return
  row.outerHTML = githubRow()
  bindGithub()
  bindKeep(ghRow())
  icons()
  if (focus) (typeof focus === 'string' ? $(focus) : ghRow().querySelector(focus.selector))?.focus()
}
// Disable a control while its request runs and report failures next to it.
async function busy(button, fn, error = $('ghError')) {
  if (error) error.textContent = ''
  if (button) {
    button.disabled = true
    button.setAttribute('aria-busy', 'true')
  }
  try {
    await fn()
  } catch (e) {
    if (error?.isConnected) error.textContent = e.message
    else notify(e.message)
  } finally {
    if (button) {
      button.disabled = false
      button.removeAttribute('aria-busy')
    }
  }
}
function bindGithub() {
  const row = ghRow()
  if (!row) return
  const g = githubSource()
  row.onclick = (e) => {
    const b = e.target.closest('[data-gh]')
    if (!b || b.disabled) return
    const action = b.dataset.gh
    if (action === 'sync')
      busy(
        b,
        async () => {
          await api('/source', { source: 'github' })
          notify('Checking GitHub for new stars')
          await refresh()
        },
        null,
      )
    else if (action === 'renew') {
      ghDraft = ghDraft?.mode === 'renew' && b.id === 'ghRenew' ? null : { mode: 'renew' }
      rerenderGithub(ghDraft ? 'ghToken' : 'ghRenew')
    } else if (action === 'cancel') {
      ghDraft = null
      rerenderGithub(g ? 'ghRenew' : 'ghToken')
    } else if (action === 'back') {
      ghDraft = { ...ghDraft, account: null, token: '' }
      rerenderGithub('ghToken')
    } else if (action === 'disconnect') disconnectSource('github')
    else if (action === 'connect') connectGithub(b)
  }
  if ($('ghToken')) {
    $('ghToken').value = ghDraft?.token || ''
    $('ghToken').oninput = (e) => (ghDraft = { mode: g ? 'renew' : 'connect', ...ghDraft, token: e.target.value })
  }
  if ($('ghForm'))
    $('ghForm').onsubmit = (e) => {
      e.preventDefault()
      const token = $('ghToken').value.trim()
      if (!token) {
        $('ghError').textContent = 'Paste a fine-grained token first.'
        return $('ghToken').focus()
      }
      busy(e.submitter, async () => {
        const account = await api('/github/check', { token })
        if (!account) return
        ghDraft = { mode: g ? 'renew' : 'connect', models: true, ...ghDraft, token, account }
        rerenderGithub({ selector: '[data-gh="connect"]' })
      })
    }
  if ($('ghDraftModels')) $('ghDraftModels').onchange = (e) => (ghDraft = { ...ghDraft, models: e.target.checked })
  if ($('ghModels'))
    $('ghModels').onchange = async (e) => {
      const input = e.target
      const on = input.checked
      input.disabled = true
      try {
        await api('/source', { source: 'github', models: on })
        const source = githubSource()
        if (source) source.models = on
        if ($('accessText')) $('accessText').textContent = accessText()
        notify(on ? 'Model access on for GitHub Stars' : 'Model access off for GitHub Stars')
      } catch (error) {
        input.checked = !on
        notify(error.message)
      } finally {
        input.disabled = false
        input.focus()
      }
    }
}
function connectGithub(button) {
  const g = githubSource()
  const d = ghDraft
  if (!d?.token || !d.account) return
  return busy(button, async () => {
    const result = await api('/connect', { source: 'github', token: d.token, models: g ? !!g.models : d.models !== false })
    if (result === undefined) return
    ghDraft = null
    notify(g ? 'Token renewed. Your library is unchanged.' : `Connected @${d.account.login}. Importing stars…`)
    await refresh()
  })
}
function renewGithub() {
  ghDraft = { mode: 'renew' }
  openSettings()?.then(() => {
    const input = $('ghToken')
    if (!input) return
    input.scrollIntoView({ block: 'center' })
    input.focus({ preventScroll: true })
  })
}
// Disconnecting any source bins items with your notes or personal tags and removes the rest,
// whatever the Keep removed items in Local setting says.
function disconnectSource(source) {
  const c = me.sources.find((s) => s.source === source)
  if (!c) return
  const label = sourceNames[source] || 'this source'
  const github = source === 'github'
  const who = github
    ? `@${esc(c.login)} · ${plural(c.imported, 'repository', 'repositories')}`
    : c.account
      ? esc(c.account)
      : ''
  show(
    `Disconnect ${label}?`,
    `${who ? `<p class="muted">${who}</p>` : ''}
    <ul class="outcomes">
      <li>${icon('trash-2')}<span><b>Items with your notes or personal tags</b> move to the Bin as private, read-only references without media. If you reconnect and they're still there, they're restored automatically.</span></li>
      <li>${icon('circle-minus')}<span><b>Everything else</b> leaves Hyperboard${keepRow(source, c) ? ', even with Keep removed items in Local on' : ''}. ${github ? "Hidden status and GitHub topics alone don't" : "Hidden status alone doesn't"} keep an item.</span></li>
      <li>${icon('shield-check')}<span><b>Nothing changes ${github ? 'on GitHub' : 'in ' + label}.</b> Hyperboard stops syncing. You can reconnect anytime.</span></li>
    </ul>
    <div class="row end"><button class="pill" id="keep" autofocus>Cancel</button><button class="primary danger" id="drop">Disconnect</button></div>`,
  )
  $('keep').focus()
  $('keep').onclick = () => modal.close()
  $('drop').onclick = async () => {
    const b = $('drop')
    b.disabled = true
    b.textContent = 'Disconnecting…'
    try {
      const done = await api('/source', { source, disconnect: true })
      if (done === undefined) return
      if (github) ghDraft = null
      if (source === 'raindrop') resetFolders()
      modal.close()
      notify(`${label} disconnected`)
      await refresh()
    } catch (error) {
      if (!b.isConnected) return notify(error.message)
      modal.querySelector('.error').textContent = error.message
      b.disabled = false
      b.textContent = 'Disconnect'
    }
  }
}

// Progress comes from /me. Poll only while GitHub work is underway, backing off when nothing changes.
let watchTimer,
  quietPolls = 0,
  freshStars = false,
  lastReload = 0
const githubBusy = (g = githubSource()) => !!g && (g.running || g.pending > 0 || !g.last)
// Other connections report progress through running, last and message.
const otherStatus = (m) =>
  JSON.stringify(
    (m?.sources || [])
      .filter((s) => s.source !== 'github')
      .map(({ source, running, last, message, keepLocal, account }) => [source, running, last, message, keepLocal, account]),
  )
const othersBusy = () => !!me?.sources?.some((s) => s.source !== 'github' && s.running)
// Reload the folder tree once a Raindrop sync has finished, not on every poll.
function folderCheck() {
  const r = raindropSource()
  if (!r) return resetFolders()
  if (foldersFor !== undefined && !r.running && (r.last ?? null) !== foldersFor) loadFolders(true)
}
function watch(delay) {
  clearTimeout(watchTimer)
  if (!githubBusy() && !othersBusy()) return
  const base = inSettings() ? 3000 : 6000
  watchTimer = setTimeout(poll, delay ?? base * Math.min(10, 1 + quietPolls))
}
async function poll() {
  if (document.hidden || !me || $('shell').hidden) return
  const before = githubSource()
  const stars = hasStars()
  const attention = githubAttention()
  const others = otherStatus(me)
  const binBefore = me.binCount
  const hadRaindrop = !!raindropSource()
  const raindropLast = raindropSource()?.last
  let next
  try {
    next = await api('/me')
  } catch {
    quietPolls++
    return watch()
  }
  if (!next) return
  me = next
  fetched = Date.now()
  const g = githubSource()
  const othersChanged = others !== otherStatus(me)
  const changed = JSON.stringify(before) !== JSON.stringify(g) || othersChanged
  quietPolls = changed ? 0 : quietPolls + 1
  folderCheck()
  if (inSettings()) {
    const row = ghRow()
    const typing = row?.contains(document.activeElement) && document.activeElement.matches('input:not([type=checkbox])')
    const busyElsewhere =
      modal.open || !!ghDraft || document.activeElement?.matches?.('input:not([type=checkbox]), select, textarea')
    if (othersChanged && !busyElsewhere) {
      // Re-render the page and return focus to the same control.
      const focused = $('settingsPage').contains(document.activeElement) ? document.activeElement : null
      const id = focused?.id
      const action = focused?.dataset?.action
      const source = focused?.closest('[data-source]')?.dataset.source
      settings()
      if (id) $(id)?.focus()
      else if (action && source)
        $('settingsPage').querySelector(`[data-source="${source}"] [data-action="${action}"]:not(:disabled)`)?.focus()
    } else if (row && !!g !== row.classList.contains('connected')) {
      if (!ghDraft && !typing) settings()
    } else if (g && $('ghStatus') && changed) {
      $('ghStatus').innerHTML = ghStatus(g)
      const sync = row.querySelector('.row [data-gh="sync"]')
      if (sync && !sync.hasAttribute('aria-busy')) sync.disabled = !!g.running
      icons()
    }
  } else {
    if (stars !== hasStars() || hadRaindrop !== !!raindropSource()) header(false)
    if (attention !== githubAttention() || othersChanged || binBefore !== me.binCount) rail()
    const showsStars = !filters.source || filters.source === 'github' || filters.source === 'local'
    const arrived =
      before && g && (g.imported > before.imported || (before.running && !g.running) || (before.pending > 0 && !g.pending))
    if (arrived && showsStars) {
      const quiet =
        !paged &&
        Math.max(panel.scrollTop, scrollY) < 40 &&
        !modal.open &&
        !selected.size &&
        !pop.matches(':popover-open') &&
        !$('library').contains(document.activeElement) &&
        document.activeElement !== $('search')
      // Refresh in place at most every 20 seconds, or offer the new cards when the reader is busy.
      if (quiet && (Date.now() - lastReload > 20000 || !g.running)) reloadFeed()
      else if (!quiet) freshStars = true
    }
    // A finished Raindrop import (e.g. after the OAuth redirect) fills the feed when the reader is idle.
    const raindropDone = raindropSource()?.last
    if (
      raindropDone && raindropDone !== raindropLast &&
      (!filters.source || filters.source === 'raindrop') &&
      !paged && Math.max(panel.scrollTop, scrollY) < 40 && !modal.open && !selected.size &&
      !filters.q && document.activeElement !== $('search')
    )
      reloadFeed()
    syncStrip()
  }
  watch()
}
function reloadFeed() {
  freshStars = false
  lastReload = Date.now()
  setPreview(null)
  ++seq
  cursor = null
  paged = false
  loadPage()
}
// A slim status line above the feed during the first import, and while Stars archive READMEs and previews.
function syncStrip() {
  const el = $('sync')
  const g = githubSource()
  const tab = !filters.source || filters.source === 'github'
  const importing = !!g?.running && !g.last
  const archiving = filters.source === 'github' && g?.pending > 0
  const show = !!g && tab && !inSettings() && (importing || archiving || freshStars)
  el.hidden = !show
  if (!show) return el.replaceChildren()
  const imported = Number(g.imported || 0)
  const done = imported - Math.min(imported, Number(g.pending || 0))
  const working = importing || archiving
  const label = importing ? 'Importing your GitHub stars' : archiving ? 'Archiving READMEs and previews' : 'New stars arrived'
  const extra = importing
    ? imported
      ? plural(imported, 'repository', 'repositories') + ' so far'
      : 'Starting…'
    : archiving
      ? `${count(done)} of ${count(imported)}`
      : ''
  el.innerHTML = `${working ? `<span class="spin">${icon('loader-circle')}</span>` : ghLogo}<p><b>${label}</b>${extra ? `<span class="muted">${extra}</span>` : ''}</p>${
    working
      ? `<progress aria-label="${label}"${importing ? '' : ` max="${Math.max(imported, 1)}" value="${done}"`}></progress>`
      : '<span class="spacer"></span>'
  }${freshStars ? '<button class="pill" id="showNew">Show new</button>' : ''}<button class="icon" id="syncSettings" aria-label="GitHub Stars settings" title="GitHub Stars settings">${icon('settings-2')}</button>`
  if ($('showNew'))
    $('showNew').onclick = () => {
      toTop()
      reloadFeed()
      syncStrip()
      $('feed').querySelector('article')?.focus({ preventScroll: true })
    }
  $('syncSettings').onclick = openSettings
  icons()
}
async function refresh() {
  me = await api('/me')
  if (!me) return
  fetched = Date.now()
  folderCheck()
  $('shell').hidden = false
  await render()
  watch()
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) watch(800)
})
// Bring in new saves when the tab comes back, without moving a reader who has scrolled.
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !me || Date.now() - fetched < 60000) return
  if (modal.open || selected.size || pop.matches(':popover-open') || inSettings()) return
  if (Math.max(panel.scrollTop, scrollY) > 40 || paged) {
    me = await api('/me')
    fetched = Date.now()
    return rail()
  }
  refresh()
})

$('feed').onclick = (e) => {
  const el = e.target.closest('article')
  if (!el) return
  if (e.shiftKey && anchor?.isConnected) {
    const tiles = [...$('feed').querySelectorAll('article')]
    const [from, to] = [tiles.indexOf(anchor), tiles.indexOf(el)].sort((a, b) => a - b)
    tiles.slice(from, to + 1).forEach((t) => toggle(t, true))
  } else if (e.metaKey || e.ctrlKey || e.shiftKey || selected.size) toggle(el)
  else openItem(idOf(el.dataset.id))
}
$('feed').onkeydown = (e) => {
  if (e.target.tagName !== 'ARTICLE') return
  if (e.key === 'Enter') openItem(idOf(e.target.dataset.id))
  if (e.key === 'x') toggle(e.target)
}
function toggleRail() {
  if (!mobile.matches) {
    localStorage.cpCollapsed = document.body.classList.toggle('collapsed') ? '1' : '0'
  } else $('rail').classList.toggle('open')
}
$('menu').onclick = toggleRail
$('scrim').onclick = () => $('rail').classList.remove('open')
panel.onclick = (e) => {
  if (!e.target.closest('#menu')) $('rail').classList.remove('open')
}
const onScroll = () => {
  checkForMore()
  schedulePreview()
  document.querySelector('header').classList.toggle('scrolled', Math.max(panel.scrollTop, scrollY) > 0)
}
panel.addEventListener('scroll', onScroll, { passive: true })
addEventListener('scroll', onScroll, { passive: true })
let debounce
$('search').oninput = (e) => {
  clearTimeout(debounce)
  debounce = setTimeout(() => {
    const f = { ...filters }
    if (e.target.value) f.q = e.target.value
    else delete f.q
    go(f)
  }, 220)
}
window.onkeydown = (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)
  if (e.key === 'Escape') {
    if ($('rail').classList.contains('open')) $('rail').classList.remove('open')
    else if (selected.size && !modal.open) clearSelection()
  }
  if (modal.open) {
    if (modal.className === 'detail' && !typing && e.target.tagName !== 'VIDEO' && /^Arrow(Left|Right)$/.test(e.key)) {
      e.preventDefault()
      step(e.key === 'ArrowRight' ? 1 : -1)
    }
    return
  }
  if ($('shell').hidden || inSettings()) return
  if ((e.key === '/' && !typing) || ((e.metaKey || e.ctrlKey) && e.key === 'k')) {
    e.preventDefault()
    $('search').focus()
    $('search').select()
  }
}
window.onpopstate = () => {
  filters = readFilters()
  render()
}
document.body.classList.toggle('collapsed', localStorage.cpCollapsed === '1')
$('search').placeholder = 'Search'
document.querySelector('kbd').textContent = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K'
document.title = product()
// Raindrop OAuth returns here with ?raindrop=connected or ?raindrop=error.
{
  const params = new URLSearchParams(location.search)
  const result = params.get('raindrop')
  if (result) {
    params.delete('raindrop')
    if (result === 'error') params.set('page', 'settings')
    history.replaceState({}, '', location.pathname + (params.toString() ? '?' + params : ''))
    raindropNotice = result === 'connected' || result === 'error' ? result : null
  }
}
const returned = raindropNotice
refresh().then(() => {
  if (!me || $('shell').hidden) return
  if (returned === 'connected') notify('Raindrop connected. Importing your bookmarks…')
  if (returned === 'error' && inSettings())
    $('settingsPage').querySelector('[data-source="raindrop"]')?.scrollIntoView({ block: 'center' })
})
