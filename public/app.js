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
const sourceIcons = { youtube: 'youtube', pinterestDirect: 'pin', pinterest: 'pin', cosmos: 'orbit', local: 'hard-drive', raindrop: 'droplet', bin: 'trash-2' }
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

// How tiles with pictures explain themselves. Sources and All references follow the default unless set.
const cardStyles = [['images', 'Image only', 'image'], ['labels', 'Labels', 'captions'], ['cards', 'Details', 'panel-bottom']]
const styledSources = ['linkding', 'x', 'cosmos', 'raindrop', 'pinterest']
const isStyle = (v) => cardStyles.some(([key]) => key === v)
function cardPrefs() {
  let saved = {}
  try {
    saved = JSON.parse(localStorage.cpCards || '{}') || {}
  } catch {}
  const only = Object.entries(saved.only || {}).filter(([key, v]) => (key === 'all' || styledSources.includes(key)) && isStyle(v))
  return { base: isStyle(saved.base) ? saved.base : 'images', only: Object.fromEntries(only) }
}
// Choosing the default's own style returns a place to following it. Changing the default leaves exceptions alone.
function setCardStyle(place, style) {
  const prefs = cardPrefs()
  if (!place) prefs.base = style
  else if (style && style !== prefs.base) prefs.only[place] = style
  else delete prefs.only[place]
  localStorage.cpCards = JSON.stringify(prefs)
}
const styleOf = (place, prefs = cardPrefs()) => prefs.only[place] || prefs.base

const modal = $('dialog'),
  drawer = $('settingsDrawer'),
  panel = $('panel'),
  pop = $('filters')

let me,
  activeView,
  editingView,
  filters = {},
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
  pinterestDirect: 'Pinterest',
  cosmos: 'Cosmos',
  github: 'GitHub Stars',
  youtube: 'YouTube',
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
const folderIndex = new Map()
const folderById = (id) => folderIndex.get(String(id))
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
    folderIndex.clear()
    for (const f of folders) folderIndex.set(String(f.id), f)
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
    if (picker.matches(':popover-open') && picker.dataset.key === 'folder') setFolderOptions()
    header(false)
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
  folderIndex.clear()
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

// The URL identifies a saved view and carries only temporary refinements.
// The saved query is applied at search time and never fills the search input.
function readLocation() {
  const params = new URLSearchParams(location.search)
  editingView = me.views.find(v => v.id === history.state?.editId)
  const id = params.get('view')
  const view = id && me.views.find(v => v.id === id)
  activeView = view ? { id, name: view.name, rules: JSON.parse(view.filters) } : null
  if (id && !view) {
    params.delete('view')
    history.replaceState(history.state, '', location.pathname + (params.size ? '?' + params : ''))
    notify('This saved view is no longer available.')
  }
  filters = {}
  for (const key of ['q', 'content', 'myTag', 'linkdingTag', 'raindropTag', 'media', 'kind', 'source', 'author',
    'tag', 'hidden', 'playlist', 'youtubeLiked', 'board', 'collection', ...repoFilterKeys, 'folder', 'direct', 'favorite']) {
    const saved = key === 'q' ? '' : activeView?.rules[key]
    const value = params.get(key) ?? saved
    if (value) filters[key] = value.slice(0, 300)
  }
}
function rulesToSave(current) {
  const query = activeView?.rules.q
  if (!query) return current
  return { ...current, q: current.q ? query + ' ' + current.q : query }
}
function viewRoute(next) {
  if (!activeView) return next
  const { id, rules } = activeView
  const route = { view: id }
  for (const key of new Set([...Object.keys(rules), ...Object.keys(next)])) {
    if (key === 'cursor' || key === 'limit') continue
    const saved = key === 'q' ? '' : rules[key] || ''
    if ((next[key] || '') !== saved) route[key] = next[key] || ''
  }
  return route
}
function refine(next, options) {
  go(viewRoute(next), options)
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
  drawer.close()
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
  const message = drawer.open ? $('drawerMessage') : $('toast')
  $('toast').hidden = true
  message.hidden = false
  message.textContent = t
  clearTimeout(timer)
  timer = setTimeout(() => (message.hidden = true), 3500)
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
// Sources combine by union. Scope controls below the type row restrict their own source.
const sourceOrder = ['linkding', 'x', 'pinterest', 'cosmos', 'raindrop', 'github', 'youtube', 'local']
const sourceKeys = {
  linkding: ['linkdingTag'], raindrop: ['raindropTag', 'folder', 'direct', 'favorite'],
  pinterest: ['board'], cosmos: ['collection'], github: repoFilterKeys, youtube: ['playlist', 'youtubeLiked'],
}
const contentTypes = [
  ['link', 'Links', 'link-2'], ['post', 'Posts', 'file-text'], ['image', 'Images', 'image'],
  ['video', 'Videos', 'play'], ['repo', 'Repositories', 'square-code'],
]
const capabilities = {
  linkding: ['link'], raindrop: ['link'], x: ['post', 'image', 'video'],
  pinterest: ['image'], cosmos: ['image', 'video'], github: ['repo'], youtube: ['video'],
}
const sourceList = (f = filters) => f.source ? f.source.split(',') : []
const includesSource = (key) => !filters.source || sourceList().includes(key)
function availableSources() {
  return sourceOrder.filter(key => sourceList().includes(key) ||
    me.sources.some(c => c.source === key) || me.counts.some(c => c.source === key))
}
function typesFor(keys) {
  const origins = keys.includes('local') ? keys.concat(me.localOrigins || []) : keys
  const allowed = new Set(origins.flatMap(key => own(capabilities, key) || []))
  return contentTypes.filter(([key]) => allowed.has(key))
}
function nameOf(f) {
  if (f.source === 'bin') return 'Bin'
  const names = sourceList(f).map(originName)
  return names.join(' + ') || f.myTag || f.tag || f.author || 'All references'
}
let sourceAnchor, combining = false
const directPreference = () => 'hbDirect.' + me.name
function chooseSource(key, event) {
  const order = availableSources()
  const current = new Set(inBin() ? [] : sourceList())
  let keys
  if (event.shiftKey && current.size) {
    const a = order.indexOf(current.has(sourceAnchor) ? sourceAnchor : [...current][0])
    const b = order.indexOf(key)
    keys = order.slice(Math.min(a, b), Math.max(a, b) + 1)
  } else {
    if (event.metaKey || event.ctrlKey || combining) {
      if (current.has(key)) current.delete(key)
      else current.add(key)
      keys = order.filter(k => current.has(k))
    } else keys = [key]
    sourceAnchor = key
  }
  const next = inBin() ? {} : currentQuery()
  for (const [source, fields] of Object.entries(sourceKeys))
    if (!keys.includes(source)) for (const field of fields) delete next[field]
  if (next.kind && !keys.includes(next.kind === 'archived' ? 'linkding' : 'x')) delete next.kind
  if (keys.length) next.source = keys.join(',')
  else delete next.source
  const types = typesFor(keys.length ? keys : order)
  if (types.length < 2 || !types.some(([type]) => type === next.content)) delete next.content
  go(next, { keepRail: combining })
  if (!mobile.matches || combining)
    $('rail').querySelector(`[data-tab="${key}"]`)?.focus({ preventScroll: true })
}
function openFolder(id) {
  if (!id) {
    const top = currentQuery()
    delete top.folder
    delete top.direct
    return refine(top)
  }
  const next = filters.source === 'raindrop' ? currentQuery() : { source: 'raindrop' }
  next.folder = String(id)
  if (!filters.folder && localStorage[directPreference()] === '1') next.direct = '1'
  if (filters.source === 'raindrop') refine(next)
  else go(next)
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
  return groups
    .map((g) => (g.name ? `<div class="subgroup">${esc(g.name)}</div>` : '') + g.items.map((f) => row(f, 0)).join(''))
    .join('')
}
function rail() {
  if (raindropSource() && foldersFor === undefined) loadFolders()
  const browsing = !inSettings() && !inBin()
  const view = browsing && (activeView || editingView)
  const keys = availableSources()
  const nav = (symbol, label, f, on, n) =>
    `<button class="nav${on ? ' on' : ''}" data-nav="${esc(JSON.stringify(f))}"${on ? ' aria-current="page"' : ''} title="${esc(label)}">${icon(symbol)}<span>${esc(label)}</span>${n ? `<small class="count">${compact(n)}</small>` : ''}</button>`
  const rows = keys.map(key => {
    const on = browsing && sourceList().includes(key)
    const restrictions = (sourceKeys[key] || []).filter(k => k !== 'direct' && filters[k]).map(chipLabel)
    if (filters.kind && key === (filters.kind === 'archived' ? 'linkding' : 'x')) restrictions.push(chipLabel('kind'))
    const detail = on && restrictions.length ? restrictions.join(', ') : ''
    const title = detail || 'Click to open · ⌘/Ctrl-click to combine · Shift-click for a range'
    return `<button class="nav${on ? ' on' : ''}" data-tab="${key}" aria-pressed="${on}" title="${esc(title)}">
      ${sourceIcon(key)}<span>${sourceNames[key]}</span>${detail ? `<i class="limited" role="img" aria-label="Filtered by ${esc(detail)}"></i>` : ''}</button>`
  }).join('')
  $('rail').innerHTML =
    `<div class="brand">${mark()}<span>${product()}</span><button class="icon collapse" aria-label="Close sidebar" title="Close sidebar">${icon('panel-left')}</button></div>` +
    nav('layout-grid', 'All references', {}, browsing && !view && !filters.source && !filters.myTag) +
    `<button class="nav${browsing && filters.myTag ? ' on' : ''}" data-picker="myTag" popovertarget="picker" aria-haspopup="dialog">${icon('hash')}<span>My tags</span>${icon('chevron-down')}</button>` +
    (keys.length ? `<div class="group">Sources${keys.length > 1 ? `<button id="combine" aria-pressed="${combining}" title="Select multiple sources">${combining ? 'Done' : 'Select'}</button>` : ''}</div>${rows}` : '') +
    (me.views.length ? '<div class="group">Saved views</div>' +
      me.views.map(v => `<div class="saved-view" data-saved-id="${esc(v.id)}">
        ${nav('bookmark', v.name, { view: v.id }, view?.id === v.id)}
        <button class="icon view-actions" aria-label="Actions for ${esc(v.name)}" aria-haspopup="menu"
          aria-controls="viewMenu" aria-expanded="false">${icon('ellipsis')}</button></div>`).join('') : '') +
    (me.binCount || inBin() ? nav('trash-2', 'Bin', { source: 'bin' }, !inSettings() && inBin(), me.binCount) : '') +
    `<div class="account">${cosmosExpired() && !inSettings() ? `<button class="nav" id="reconnect" title="${esc(cosmosSource().message)}" aria-label="${esc(cosmosSource().message)}">${icon('orbit')}<span>Cosmos session expired</span></button>` : ''}${raindropAttention() && !inSettings() ? `<button class="nav attention" id="reconnectRaindrop" title="${esc(raindropSource().message)}" aria-label="Reconnect Raindrop. ${esc(raindropSource().message)}">${icon('droplet')}<span>Reconnect Raindrop</span></button>` : ''}${githubAttention() && !inSettings() ? `<button class="nav attention" id="renewGithub" title="${esc(githubSource().message)}" aria-label="Renew GitHub token. ${esc(githubSource().message)}">${ghLogo}<span>Renew GitHub token</span></button>` : ''}<button class="nav${inSettings() ? ' on' : ''}" id="account" title="Settings" aria-label="Settings"><b class="avatar">${esc(me.name.slice(0, 1).toUpperCase())}</b><span>${esc(me.name)}</span></button></div>`
  $('rail').querySelectorAll('[data-nav]').forEach(b => b.onclick = () => go(JSON.parse(b.dataset.nav)))
  $('rail').querySelectorAll('[data-tab]').forEach(b => b.onclick = e => chooseSource(b.dataset.tab, e))
  if ($('combine')) $('combine').onclick = () => setCombining(!combining)
  $('account').onclick = openSettings
  if ($('reconnect')) $('reconnect').onclick = () => openSettings().then(() => openDrawer('cosmos'))
  if ($('reconnectRaindrop')) $('reconnectRaindrop').onclick = () => openSettings().then(() => openDrawer('raindrop'))
  if ($('renewGithub')) $('renewGithub').onclick = renewGithub
  $('rail').querySelector('.collapse').onclick = toggleRail
  icons()
}
const viewMenu = $('viewMenu')
let viewTrigger
// Some browsers dispatch contextmenu before pointerup. Native light dismissal
// would immediately close the menu on that same right click.
function closeViewMenu() {
  if (viewMenu.matches(':popover-open')) viewMenu.hidePopover()
}
document.addEventListener('pointerdown', e => {
  if (!viewMenu.contains(e.target)) closeViewMenu()
}, true)
addEventListener('resize', closeViewMenu)
$('rail').addEventListener('scroll', closeViewMenu)
function openViewMenu(row, trigger, event) {
  closeViewMenu()
  pop.hidePopover()
  picker.hidePopover()
  viewTrigger = trigger
  viewMenu.dataset.id = row.dataset.savedId
  row.querySelector('.view-actions').setAttribute('aria-expanded', 'true')
  viewMenu.showPopover()
  if (event && (event.clientX || event.clientY)) {
    const left = Math.min(event.clientX, innerWidth - viewMenu.offsetWidth - 8)
    const top = Math.min(event.clientY, innerHeight - viewMenu.offsetHeight - 8)
    viewMenu.style.left = Math.max(8, left) + 'px'
    viewMenu.style.top = Math.max(8, top) + 'px'
  } else positionMenu(viewMenu, trigger)
  viewMenu.querySelector('button').focus({ preventScroll: true })
}
$('rail').addEventListener('contextmenu', e => {
  const row = e.target.closest('.saved-view')
  if (!row) return
  e.preventDefault()
  openViewMenu(row, row.querySelector('.nav'), e)
})
$('rail').addEventListener('click', e => {
  const trigger = e.target.closest('.view-actions')
  if (trigger) openViewMenu(trigger.closest('.saved-view'), trigger)
})
$('rail').addEventListener('keydown', e => {
  const row = e.target.closest('.saved-view')
  if (!row || (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10'))) return
  e.preventDefault()
  openViewMenu(row, e.target)
})
viewMenu.onbeforetoggle = e => {
  if (e.newState === 'closed')
    viewTrigger?.closest('.saved-view')?.querySelector('.view-actions').setAttribute('aria-expanded', 'false')
}
viewMenu.onkeydown = e => {
  const items = [...viewMenu.querySelectorAll('button')]
  const i = items.indexOf(document.activeElement)
  const index = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[e.key]
  if (e.key === 'Escape' || e.key === 'Tab') {
    e.stopPropagation()
    if (e.key === 'Escape') e.preventDefault()
    viewMenu.hidePopover()
    viewTrigger.focus({ preventScroll: true })
  } else if (typeof index === 'number') {
    e.preventDefault()
    items[(index + items.length) % items.length].focus()
  }
}
viewMenu.onclick = e => {
  const action = e.target.closest('button')?.dataset.action
  if (!action) return
  const view = me.views.find(v => v.id === viewMenu.dataset.id)
  viewMenu.hidePopover()
  if (!view) return
  if (action === 'delete') return deleteView(view)
  if (action === 'edit') {
    go(JSON.parse(view.filters), { editId: view.id })
    $('search').focus()
    return
  }
  ask('Rename saved view', 'View name', async name => {
    if (await api('/view/update', { id: view.id, name })) await refresh()
  })
  const input = $('ask').querySelector('input')
  input.value = view.name
  input.select()
}
function deleteView(view) {
  confirmSetting(`Delete “${view.name}”?`, 'Your saved items will stay in the library.', 'Delete', async () => {
    if (!await api('/view', { id: view.id })) return
    if (activeView?.id === view.id || editingView?.id === view.id)
      history.replaceState({}, '', inSettings() ? '?page=settings' : location.pathname)
    await refresh()
  })
}
$('cancelViewEdit').onclick = () => history.back()
$('saveViewEdit').onclick = e => {
  const id = editingView.id
  const draft = currentQuery()
  busy(e.currentTarget, async () => {
    if (!await api('/view/update', { id, filters: draft })) return
    me = await api('/me?tags=0')
    if (me && editingView?.id === id) go({ view: id }, { replace: true })
  }, null)
}

const pickerLabels = {
  myTag: 'My tags', linkdingTag: 'Linkding tags', raindropTag: 'Raindrop tags',
  board: 'All boards', collection: 'All collections', folder: 'Find folder',
}
const tagOrigins = { myTag: 'personal', linkdingTag: 'linkding', raindropTag: 'raindrop' }
const picker = $('picker')
let pickerButton, pickerItems = []
function pickerOptions() {
  const key = picker.dataset.key
  const q = $('find').value.trim().toLowerCase()
  const tree = key === 'folder'
  const list = $('options')
  if (tree && !folders && foldersFor === 'failed') {
    list.innerHTML = '<p>Couldn’t load folders. Reopen to retry.</p>'
  } else if (tree && !q && folders?.length) {
    list.innerHTML = folderTree()
    for (const row of list.querySelectorAll('[data-depth]')) row.style.setProperty('--depth', row.dataset.depth)
  } else {
    const matches = pickerItems.filter(item => (item.path || item.name).toLowerCase().includes(q))
    const empty = q ? 'No matches' : tree && foldersBusy ? 'Loading folders…' :
      key === 'myTag' ? 'Tags you add to items in Hyperboard appear here.' : 'Nothing here yet'
    list.innerHTML = matches.map(item => {
      const active = filters[key] === item.id
      return `<button class="nav${active ? ' on' : ''}" data-option="${esc(item.id)}" aria-pressed="${active}">
        ${icon(tree ? 'folder' : item.private ? 'lock' : tagOrigins[key] ? 'hash' : 'library')}
        <span>${esc(item.name)}${item.path ? `<small>${esc(item.path)}</small>` : ''}</span>
        ${item.n != null ? `<small class="count">${count(item.n)}</small>` : ''}</button>`
    }).join('') || `<p class="muted">${empty}</p>`
  }
  icons()
}
function setFolderOptions() {
  pickerItems = (folders || []).map(f => ({
    id: String(f.id), name: f.title, path: folderChain(f.id).map(node => node.title).join(' › '), n: f.count,
  }))
  pickerOptions()
}
function positionMenu(el, button) {
  const r = button.getBoundingClientRect()
  const width = el.offsetWidth
  const edge = el === pop ? r.right - width : r.left
  el.style.left = Math.max(8, Math.min(innerWidth - width - 8, edge)) + 'px'
  const top = Math.max(8, Math.min(r.bottom + 6, innerHeight - el.offsetHeight - 8))
  el.style.top = top + 'px'
}
async function openPicker(button) {
  const key = button.dataset.picker
  if (picker.matches(':popover-open')) {
    picker.hidePopover()
    if (pickerButton === button) return
  }
  pickerButton = button
  picker.dataset.key = key
  const title = pickerLabels[key]
  $('pickerTitle').textContent = title
  $('find').value = ''
  $('find').placeholder = {
    folder: 'Find folders by name or path', board: 'Find a board', collection: 'Find a collection',
    myTag: 'Find a personal tag', linkdingTag: 'Find a Linkding tag', raindropTag: 'Find a Raindrop tag',
  }[key]
  $('options').innerHTML = '<p class="muted">Loading…</p>'
  pickerItems = []
  if (key === 'folder') {
    if (foldersFor === 'failed') loadFolders(true)
    revealed = null
    setFolderOptions()
  } else if (key === 'board' || key === 'collection') {
    pickerItems = (key === 'board' ? me.boards : me.collections).map(v => ({ ...v, id: String(v.id) }))
    pickerOptions()
  }
  picker.showPopover({ source: button })
  positionMenu(picker, button)
  $('find').focus({ preventScroll: true })
  if (tagOrigins[key]) {
    try {
      const result = await api('/library/tags?source=' + tagOrigins[key])
      if (!result || key !== picker.dataset.key || !picker.matches(':popover-open')) return
      pickerItems = result.tags.map(({ tag, n }) => ({ id: tag, name: tag, n }))
      pickerOptions()
      positionMenu(picker, button)
    } catch (error) {
      if (pickerButton === button) $('options').textContent = error.message
    }
  }
}
document.addEventListener('click', e => {
  const button = e.target.closest('[data-picker]')
  if (!button) return
  e.preventDefault()
  openPicker(button)
})
$('find').oninput = pickerOptions
picker.onkeydown = e => {
  const buttons = [...$('options').querySelectorAll('button.nav')]
  if (e.key === 'Enter' && e.target === $('find')) {
    e.preventDefault()
    buttons[0]?.click()
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    const index = buttons.indexOf(e.target) + (e.key === 'ArrowDown' ? 1 : -1)
    ;(index < 0 ? $('find') : buttons[index])?.focus()
  }
}
$('options').onclick = e => {
  const b = e.target.closest('button')
  if (!b) return
  if (b.dataset.twist) {
    const id = b.dataset.twist
    if (expanded.has(id)) expanded.delete(id)
    else expanded.add(id)
    saveExpanded()
    pickerOptions()
    picker.querySelector(`[data-twist="${CSS.escape(id)}"]`)?.focus()
    return
  }
  const key = picker.dataset.key
  const value = b.dataset.folder ?? b.dataset.option
  picker.hidePopover()
  if (key === 'folder') openFolder(value)
  else if (inBin() || inSettings()) go({ [key]: value })
  else changeFilter(key, filters[key] === value ? '' : value)
}
addEventListener('resize', () => {
  if (picker.matches(':popover-open')) positionMenu(picker, pickerButton)
  if (pop.matches(':popover-open')) positionMenu(pop, $('filter'))
})

function header(preferences) {
  panel.classList.toggle('preferences', preferences)
  const title = preferences ? 'Settings' : editingView?.name || activeView?.name || nameOf(filters)
  $('viewEditor').hidden = preferences || !editingView
  $('heading').textContent = title
  $('heading').title = title
  $('resultCount').hidden = preferences
  const bin = !preferences && inBin()
  const types = typesFor(filters.source ? sourceList() : availableSources())
  const tabs = $('segments')
  const youtube = !preferences && filters.source === 'youtube'
  tabs.setAttribute('aria-label', youtube ? 'YouTube library' : 'Content type')
  const gallery = youtube && inGallery()
  const xKinds = !preferences && !bin && xKindTabs()
  tabs.hidden = preferences || bin || (types.length < 2 && !xKinds)
  const typeButtons = tabs.hidden || types.length < 2 ? '' : [['', 'All types'], ...types].map(([key, label, symbol]) =>
    `<button data-type="${key}" aria-pressed="${(filters.content || '') === key}">${symbol ? icon(symbol) : ''}${label}</button>`).join('')
  if (xKinds) {
    // Two independent groups: the container stops being a group itself.
    tabs.removeAttribute('role')
    tabs.removeAttribute('aria-label')
    tabs.innerHTML = (typeButtons ? `<div class="segment-group" role="group" aria-label="Content type">${typeButtons}</div>` : '') +
      `<div class="segment-group" role="group" aria-label="X collection">${[['', 'All'], ['bookmark', 'Bookmarks', 'bookmark'], ['like', 'Likes', 'heart']]
        .map(([key, label, symbol]) => `<button data-kind="${key}" aria-pressed="${(filters.kind || '') === key}">${symbol ? icon(symbol) : ''}${label}</button>`).join('')}</div>`
  } else {
    tabs.setAttribute('role', 'group')
    tabs.innerHTML = typeButtons
  }
  if (youtube) youtubeTabs(tabs)
  else {
    tabs.querySelectorAll('[data-type]').forEach(b => b.onclick = () => {
      changeFilter('content', b.dataset.type)
      tabs.querySelector('[data-type][aria-pressed=true]')?.focus({ preventScroll: true })
    })
    tabs.querySelectorAll('[data-kind]').forEach(b => b.onclick = () => {
      changeFilter('kind', b.dataset.kind)
      tabs.querySelector('[data-kind][aria-pressed=true]')?.focus({ preventScroll: true })
    })
  }
  document.querySelector('.search').hidden = preferences || gallery
  const scope = sourceList().length > 1 ? 'selected sources' : youtubePlaylist()?.title || folderById(filters.folder)?.title ||
    (title === 'All references' ? 'all references' : title)
  $('search').placeholder = bin ? 'Search the Bin' : 'Search ' + (activeView?.name || scope)
  $('search').setAttribute('aria-label', $('search').placeholder)
  $('filter').hidden = preferences || bin || gallery
  // GitHub and YouTube tiles always show their details.
  $('cardStyle').hidden = $('filter').hidden || (cardPlace() !== 'all' && !styledSources.includes(cardPlace()))
  paintCards()
  const n = ['hidden', 'kind', 'favorite', ...repoFilterKeys].filter(k => filters[k] && !(k === 'kind' && xKinds)).length
  $('filter').classList.toggle('active', !!n)
  $('filterCount').hidden = !n
  $('filterCount').textContent = n
  if (document.activeElement !== $('search') || !debounce) $('search').value = filters.q || ''
  chips(preferences)
  icons()
}
// X alone gets its own All / Bookmarks / Likes segments instead of a menu item and chip.
const xKindTabs = () => filters.source === 'x'
const chipKeys = ['myTag', 'linkdingTag', 'raindropTag', 'tag', 'author', 'media', 'kind', 'hidden', 'favorite', ...repoFilterKeys]
function chipLabel(key) {
  const f = filters
  switch (key) {
    case 'myTag': return 'My tags · ' + f.myTag
    case 'linkdingTag': return 'Linkding · ' + f.linkdingTag
    case 'raindropTag': return 'Raindrop · ' + f.raindropTag
    case 'folder': return 'Raindrop · ' + (folderChain(f.folder).map(v => v.title).join(' › ') || 'Folder')
    case 'playlist': return 'YouTube · ' + (youtubePlaylist()?.title || 'Playlist')
    case 'youtubeLiked': return 'YouTube · Liked'
    case 'board': return 'Pinterest · ' + (me.boards.find(v => String(v.id) === f.board)?.name || 'Board')
    case 'collection': return 'Cosmos · ' + (me.collections.find(v => String(v.id) === f.collection)?.name || 'Collection')
    case 'favorite': return 'Raindrop favorites'
    case 'repoArchived': return f.repoArchived === '1' ? 'Archived repositories' : 'Active repositories'
    case 'hidden': return 'Hidden only'
    case 'media': return f.media === 'image' ? 'With images' : 'With videos'
    case 'kind': return own({ like: 'Likes', bookmark: 'Bookmarks', archived: 'Archived bookmarks', star: 'Stars' }, f.kind) || f.kind
    default: return f[key]
  }
}
function clearFilters(keys) {
  const next = currentQuery()
  for (const k of keys) {
    delete next[k]
    if (k === 'folder') delete next.direct
  }
  refine(next)
}
function chips(preferences) {
  const el = $('chips')
  const active = preferences || inBin() ? [] : chipKeys.filter(k => filters[k] && !(k === 'kind' && xKindTabs()))
  if (!preferences && !inBin()) {
    if (filters.source !== 'youtube') {
      if (filters.playlist) active.push('playlist')
      if (filters.youtubeLiked) active.push('youtubeLiked')
    }
    if (filters.board) active.push('board')
    if (filters.collection) active.push('collection')
    if (filters.folder && filters.source !== 'raindrop') active.push('folder')
    if (filters.content && ($('segments').hidden || (xKindTabs() && !$('segments').querySelector('[data-type]')))) active.push('content')
  }
  el.hidden = !active.length
  el.innerHTML = active.map(k => {
    const label = esc(chipLabel(k))
    return `<button class="chip" data-clear="${k}" aria-label="Remove filter ${label}" title="${label}"><span>${label}</span>${icon('x')}</button>`
  }).join('') + (active.length > 1 ? '<button class="chip plain" data-clear="all">Clear</button>' : '')
  el.querySelectorAll('[data-clear]').forEach(b => b.onclick = () => {
    clearFilters(b.dataset.clear === 'all' ? active : [b.dataset.clear])
    ;(el.querySelector('button') || $('filter')).focus()
  })
}

function repoMenu() {
  const languages = me.github?.languages || []
  const topics = me.github?.topics || []
  const language = filters.language || ''
  const options = [...new Set([...languages, ...(language ? [language] : [])])]
  return `<div class="label" id="repoLabel">GitHub Stars</div><div class="fields" role="group" aria-labelledby="repoLabel">
    <label class="field"><span>Language</span><select id="fLanguage" data-f="language"><option value="">Any language</option>${options
      .map((l) => `<option value="${esc(l)}"${l === language ? ' selected' : ''}>${esc(l)}</option>`)
      .join('')}</select></label>
    <div class="field"><label for="fTopic">Topic</label><div class="combo"><input id="fTopic" data-f="topic" list="topicList" maxlength="100" autocomplete="off" spellcheck="false" placeholder="${topics.length ? 'Any topic' : 'No topics yet'}" value="${esc(filters.topic || '')}"><datalist id="topicList">${topics
      .map((t) => `<option value="${esc(t)}"></option>`)
      .join('')}</datalist>${filters.topic ? `<button class="icon clear" data-f="topicClear" id="fTopicClear" aria-label="Clear topic" title="Clear topic">${icon('x')}</button>` : ''}</div></div>
    <div class="field"><span id="archLabel">Repository status</span><div class="segments" role="group" aria-labelledby="archLabel">${[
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
  const focused = pop.contains(document.activeElement) ? document.activeElement.dataset.f : null
  const toggle = (key, value, label, symbol) =>
    `<button class="item" data-key="${key}" data-value="${value}" data-f="${key}${value}" aria-pressed="${filters[key] === value}">${icon(symbol)}<span>${label}</span><span class="tick">${icon('check')}</span></button>`
  const specific = {
    linkding: () => toggle('kind', 'archived', 'Archived bookmarks', 'archive'),
    raindrop: () => toggle('favorite', '1', 'Favorites only', 'star'),
    github: repoMenu,
  }
  const section = own(specific, filters.source)?.()
  pop.innerHTML = (section ? section + '<hr>' : '') +
    toggle('hidden', '1', 'Hidden only', 'eye-off') +
    (editingView ? '' : '<hr><button class="item" id="save" data-f="save">' + icon('bookmark-plus') + '<span>Save view…</span></button>')
  icons()
  bindRepoMenu()
  if (focused) (pop.querySelector(`[data-f="${focused}"]`) || (focused === 'topicClear' ? $('fTopic') : null))?.focus()
  pop.querySelectorAll('[data-key]').forEach(b => b.onclick = () => {
    const { key, value } = b.dataset
    changeFilter(key, filters[key] === value ? '' : value)
  })
  if (editingView) return
  $('save').onclick = () => {
    pop.hidePopover()
    const view = rulesToSave(currentQuery())
    ask('Save view', 'View name', async name => {
      const saved = await api('/view', { name, filters: view })
      if (!saved) return
      me = await api('/me?tags=0')
      if (me) go({ view: saved.id })
    })
  }
}
pop.addEventListener('beforetoggle', e => {
  $('filter').setAttribute('aria-expanded', String(e.newState === 'open'))
  if (e.newState !== 'open') return
  menu()
  requestAnimationFrame(() => positionMenu(pop, $('filter')))
})
function go(f, { keepRail = false, replace = false, editId = editingView?.id } = {}) {
  clearTimeout(debounce)
  debounce = null
  const params = new URLSearchParams(f).toString()
  // The editor previews ordinary library queries in one temporary history entry.
  // Cancel returns to the exact view and refinements that preceded the edit.
  const draft = editId && !f.view && f.source !== 'bin'
  if (draft && editingView) replace = true
  history[replace ? 'replaceState' : 'pushState'](draft ? { editId } : {}, '', location.pathname + (params ? '?' + params : ''))
  if (!keepRail) {
    combining = false
    $('rail').classList.remove('open')
  }
  toTop()
  render()
}
// Keep uncommitted search text when another control wins the debounce race.
function currentQuery() {
  const next = { ...filters }
  if (debounce) {
    if ($('search').value) next.q = $('search').value
    else delete next.q
  }
  return next
}
function changeFilter(key, value) {
  const next = currentQuery()
  if (value) next[key] = value
  else delete next[key]
  if (key === 'direct') localStorage[directPreference()] = value
  refine(next)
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
        ...(Array.isArray(p.matches) ? p.matches.map((m) => ['text-search', 'In ' + matchLabel(m)]) : []),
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
const wordsIn = (s) => new Set(String(s).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
// Words worth showing: no generated titles, repeated descriptions or X's link to its own media.
function cardFacts(p) {
  const title = /^Cosmos save \d+$/.test(p.title || '') ? '' : String(p.title || '').trim()
  const text = String(p.text || '').trim()
  const known = wordsIn(title)
  return {
    title,
    post: text.replace(/\s*https:\/\/t\.co\/\w+$/, '').replace(/\n\s*\n/g, '\n'),
    desc: [...wordsIn(text)].every((w) => known.has(w)) ? '' : text,
  }
}
// Both written forms are in the page, so switching styles needs no request or redraw.
function cardWords(p, host, when) {
  const { title, post, desc } = cardFacts(p)
  const x = p.source === 'x'
  const line = x ? post && `<b>${esc(p.title)}</b> ${esc(post.replace(/\s+/g, ' '))}` : esc(title)
  const label = line
    ? `<div class="tile-label" aria-hidden="true"><p>${line}</p><div>${sourceIcon(p.source)}<span>${esc(x ? p.author : host)}</span><time>${when}</time></div></div>`
    : ''
  const lead = x || p.source === 'cosmos'
    ? (x ? post : title) && `<p class="text">${esc(x ? post : title)}</p>`
    : `<h3>${esc(title)}</h3>${desc ? `<p class="desc">${esc(desc)}</p>` : ''}`
  return { label, body: `<div class="tile-body">${lead}${badgeList(raindropBadges(p))}<div class="byline">${sourceIcon(p.source)}<span>${esc(x ? p.title : host)}</span><time>${when}</time></div></div>` }
}
function card(p) {
  if (p.source === 'bin') return binCard(p)
  if (isRepo(p)) return repoCard(p)
  if (p.youtubeId) return youtubeCard(p)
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
    const { label: words, body } = cardWords(p, host, when)
    return `${open} media${words ? '' : ' wordless'}${p.source === 'cosmos' ? ' art' : ''}"><div class="shot">${pictures}<div class="caption" aria-hidden="true">${caption}</div>${words}</div>${body}${check}</article>`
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
  if (e.target.closest?.('.yt-image')) return e.target.remove()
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
const cardPlace = () => {
  const [only, ...rest] = sourceList()
  return only && !rest.length ? only : 'all'
}
function paintCards() {
  const style = styleOf(cardPlace())
  for (const [key] of cardStyles) $('feed').classList.toggle(key, key === style)
  $('cardStyle').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.style === style)))
}
// Applies a layout change in one step and keeps the tile being read where it is.
function relayout(change) {
  const scroller = mobile.matches ? document.scrollingElement : panel
  const tiles = [...$('feed').children].filter((t) => t.dataset.id)
  const pinned = panel.classList.contains('tucked') || !$('scope').offsetHeight ? document.querySelector('header') : $('scope')
  const edge = pinned.getBoundingClientRect().bottom
  const held = scroller.scrollTop > 1 && tiles.find((t) => t.getBoundingClientRect().bottom > edge + 40)
  const before = held && held.getBoundingClientRect().top
  change()
  const gutter = parseFloat(getComputedStyle($('feed')).columnGap)
  const heights = tiles.map((t) => t.getBoundingClientRect().height)
  tiles.forEach((t, i) => t.style.setProperty('--rows', Math.ceil(heights[i] + gutter)))
  if (held) scroller.scrollTop += held.getBoundingClientRect().top - before
  scrolled = { y: Math.max(panel.scrollTop, scrollY), travel: 0 }
  checkForMore()
}
const switchCards = (style) => relayout(() => {
  setCardStyle(cardPlace(), style)
  paintCards()
})
$('cardStyle').innerHTML = cardStyles.map(([key, label, symbol]) =>
  `<button type="button" data-style="${key}" aria-label="${label}" title="${label}">${icon(symbol)}</button>`).join('')
$('cardStyle').onclick = (e) => {
  const b = e.target.closest('button')
  if (b) switchCards(b.dataset.style)
}
async function render() {
  if (!me) return
  readLocation()
  setPreview(null)
  ++seq
  cursor = null
  paged = false
  $('loading').textContent = ''
  $('retry').hidden = true
  $('resultCount').textContent = ''
  const preferences = inSettings()
  $('settingsPage').hidden = !preferences
  $('library').hidden = preferences
  document.title = (preferences ? 'Settings · ' : '') + product()
  clearSelection()
  // Leaving Settings discards an unfinished GitHub token flow.
  if (!preferences) {
    drawer.close()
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
  $('playlistGallery').hidden = !inGallery()
  $('feed').hidden = inGallery()
  if (inGallery()) return renderGallery()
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
    const query = new URLSearchParams(viewRoute(filters))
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
  $('resultCount').textContent = plural(result.total, 'item')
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
    g?.running && !g.imported && includesSource('github') &&
    !Object.keys(filters).some((k) => k !== 'source')
  const searching = activeView?.rules.q || Object.keys(filters).some((k) => !['source', 'folder', 'direct'].includes(k))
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
// Raindrop folders sit above the bookmarks as cards. Searching or filtering shows only results.
const foldersClosed = () => 'hbFoldersClosed.' + me.name
// Opens or closes the folder cards row by row while the bookmarks slide with them.
// The open layout stays in place throughout; one eased value scrubs every part, so a second click turns back smoothly.
let fold = null
function moveFolders(open) {
  const box = $('folderBox')
  $('toggleFolders').setAttribute('aria-expanded', open)
  box.inert = !open
  const settle = () => {
    fold?.stop()
    box.hidden = !open
    checkForMore()
  }
  if (reducedMotion.matches) return settle()
  slide?.stop()
  if (!fold) {
    const scroller = mobile.matches ? document.scrollingElement : panel
    const at = scroller.scrollTop
    box.hidden = true
    const shut = $('feed').offsetTop
    box.hidden = false
    const travel = $('feed').offsetTop - shut
    scroller.scrollTop = at
    const height = box.offsetHeight
    const parts = []
    const add = (el, frames, start = 0, end = 1) => {
      const a = el.animate(frames, { duration: 1000 * (end - start), delay: 1000 * start, endDelay: 1000 * (1 - end), fill: 'both' })
      a.pause()
      parts.push(a)
    }
    add($('feed'), [{ transform: `translateY(${-travel}px)` }, { transform: 'none' }])
    add(box, [{ clipPath: `inset(-8px -24px ${height}px)` }, { clipPath: 'inset(-8px -24px -8px)' }])
    const cards = [...box.querySelectorAll('h3, .folder-card')]
    const tops = cards.map((c) => c.getBoundingClientRect().top)
    const rows = [...new Set(tops)]
    const order = cards.map((c, i) => rows.indexOf(tops[i]) * 2 + i - tops.indexOf(tops[i]))
    const last = Math.max(...order) || 1
    cards.forEach((c, i) => {
      const start = 0.5 * (order[i] / last)
      add(c, [{ opacity: 0, transform: 'translateY(-14px) scale(0.97)' }, { opacity: 1, transform: 'none' }], start, start + 0.5)
    })
    fold = {
      at: open ? 0 : 1,
      seek(p) {
        fold.at = p
        parts.forEach((a) => (a.currentTime = p * 1000))
      },
      stop() {
        cancelAnimationFrame(fold.frame)
        parts.forEach((a) => a.cancel())
        fold = null
      },
    }
  }
  cancelAnimationFrame(fold.frame)
  const from = fold.at
  const to = open ? 1 : 0
  const time = (open ? 380 : 240) * Math.sqrt(Math.abs(to - from)) || 1
  let began
  const step = (now) => {
    began ??= now
    const t = Math.min(1, (now - began) / time)
    if (t === 1) return settle()
    fold.seek(from + (to - from) * (1 - (1 - t) ** 3.2))
    fold.frame = requestAnimationFrame(step)
  }
  fold.seek(from)
  fold.frame = requestAnimationFrame(step)
}
function folderCards() {
  fold?.stop()
  const el = $('folders')
  const browsing = !inSettings() && !inBin() && filters.source === 'raindrop' && !activeView?.rules.q &&
    Object.keys(filters).every(k => ['source', 'folder', 'direct'].includes(k))
  const kids = folderKids()
  const cards = browsing ? kids.get(String(filters.folder || '')) || [] : []
  const inside = browsing && filters.folder
  el.hidden = !cards.length && !inside
  if (el.hidden) return el.replaceChildren()
  const parent = inside && folderChain(filters.folder).at(-2)
  const parentName = parent ? parent.title || 'Untitled' : 'All folders'
  const up = inside ? `<button class="folder-card up" data-open="${esc(parent?.id ?? '')}" aria-label="Up to ${esc(parentName)}" title="Up to ${esc(parentName)}"><span class="folder-name">${
    icon('corner-left-up')}<span>${esc(parentName)}</span></span></button>` : ''
  const closed = localStorage[foldersClosed()] === '1'
  const card = f => {
    const children = kids.get(String(f.id)) || []
    const hint = children.length ? children.map(c => c.title).join(', ') : (f.titles || []).join(' · ')
    return `<button class="folder-card" data-open="${esc(f.id)}"><span class="folder-name">${
      icon(String(f.id) === '-1' ? 'inbox' : 'folder')}<span>${esc(f.title || 'Untitled')}</span><small>${compact(f.count)}</small></span>${
      hint ? `<span class="folder-hint">${esc(hint)}</span>` : ''}</button>`
  }
  // One heading, usually Raindrop's default "Collections", tells you nothing.
  const headings = new Set(cards.map(f => f.group).filter(Boolean)).size > 1
  const groups = Map.groupBy(cards, f => headings ? String(f.group || '') : '')
  // Without subfolders there is nothing to collapse, so the way up stands alone.
  el.innerHTML = !cards.length ? `<div class="folder-grid">${up}</div>` : `<h2><button id="toggleFolders" aria-expanded="${!closed}" aria-controls="folderBox">${icon('chevron-right')}Folders <small>${cards.length}</small></button></h2>
    <div id="folderBox"${closed ? ' hidden' : ''}>${[...groups].map(([name, list], i) => (name ? `<h3>${esc(name)}</h3>` : '') +
      `<div class="folder-grid">${i ? '' : up}${list.map(card).join('')}</div>`).join('')}</div>`
  el.querySelectorAll('[data-open]').forEach(b => (b.onclick = () => openFolder(b.dataset.open)))
  if (cards.length) $('toggleFolders').onclick = () => {
    const open = $('toggleFolders').getAttribute('aria-expanded') !== 'true'
    localStorage[foldersClosed()] = open ? '' : '1'
    moveFolders(open)
  }
  icons()
}
// Above the feed: the Bin's explanation, or the open Raindrop folder's path.
function contextBar() {
  folderCards()
  const el = $('context')
  const folder = filters.source === 'raindrop' && filters.folder ? String(filters.folder) : null
  const controls = own({ raindrop: ['folder', 'raindropTag'], linkding: ['linkdingTag'],
    pinterest: ['board'], cosmos: ['collection'] }, filters.source) || []
  if (inSettings() || (!inBin() && !controls.length)) {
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
  const pickers = controls.map(key => {
    const symbol = tagOrigins[key] ? 'hash' : key === 'folder' ? 'folder' : 'library'
    return `<button class="scope-picker" popovertarget="picker" aria-haspopup="dialog" data-picker="${key}">${icon(symbol)}${pickerLabels[key]}${icon('chevron-down')}</button>`
  }).join('')
  if (!folder) {
    el.innerHTML = `<div class="context-head">${pickers}</div>`
    return icons()
  }
  const chain = folderChain(folder)
  const crumbs = (chain.length ? chain : [null]).map((f, i, all) =>
      i === all.length - 1
        ? `<span class="crumb" aria-current="page"><span>${esc(f?.title || 'Folder')}</span></span>`
        : `<button class="crumb" data-open="${esc(f.id)}"><span>${esc(f.title || 'Untitled')}</span></button>`,
    ).join(`<span class="sep" aria-hidden="true">${icon('chevron-right')}</span>`)
  el.innerHTML = `<div class="context-head">${pickers}<nav class="crumbs" aria-label="Folder path"><button class="crumb" data-open="">All folders</button><span class="sep" aria-hidden="true">${icon('chevron-right')}</span>${crumbs}</nav><div class="segments" role="group" aria-label="Folder contents">${[
    ['', 'Include subfolders'],
    ['1', 'This folder only'],
  ]
    .map(([v, l]) => `<button data-direct="${v}" aria-pressed="${(filters.direct || '') === v}">${l}</button>`)
    .join('')}</div></div>`
  el.querySelectorAll('[data-open]').forEach(
    (b) =>
      (b.onclick = () => openFolder(b.dataset.open)),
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
  $('ask').onsubmit = e => {
    e.preventDefault()
    const form = e.target
    busy(e.submitter, async () => {
      await fn(form.elements[0].value)
      if (form.isConnected) modal.close()
    }, modal.querySelector('.error'))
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
  const topics = p.tags.length
    ? `<div class="repo-topics" role="group" aria-label="GitHub topics">${p.tags
        .map((t) => `<button data-topic="${esc(t)}" aria-label="Show repositories with topic ${esc(t)}" title="Show repositories with this topic">${esc(t)}</button>`)
        .join('')}</div>`
    : ''
  const body = `<h2 class="repo-title">${repoName(p.title)}</h2>${description ? `<p class="detail-text">${esc(description)}</p>` : ''}${facts ? `<ul class="facts">${facts}</ul>` : ''}${topics}${notices}${figure}`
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
  const matched = Array.isArray(p.matches) && p.matches.length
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
  const media = p.youtubeId ? youtubeInfo(p) : p.media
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
    : `${sourceIcon(p.source)}<strong>${esc(p.youtubeId ? p.author || 'YouTube' : placeOf(p))}</strong>`
  const repo = isRepo(p) ? repoDetail(p) : null
  const rd = !repo && (p.source === 'raindrop' || p.raindropId) ? raindropDetail(withListFields(p, id)) : null
  const sourceTags = repo ? '' : p.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')
  const labels = p.labels.map((t, i) => `<button class="tag" data-remove="${i}" aria-label="Remove tag ${esc(t)}">${esc(t)}${icon('x')}</button>`).join('')
  const annotations = `<div class="tags">${sourceTags}${labels}<input id="label" class="tag" maxlength="80" placeholder="Add tag" aria-label="Add a personal tag"></div>
    <textarea id="note" rows="2" placeholder="Add a private note" aria-label="Private note">${esc(p.note)}</textarea>`
  // Arrow-key stepping checks this exact class name.
  modal.className = 'detail'
  modal.dataset.id = id
  modal.innerHTML = `<div class="dialog-head">${repo ? repo.head : `${who}<time class="muted" title="${p.savedAt ? (p.source === 'cosmos' ? 'First observed' : 'Saved') : 'Published'} ${date(stamp)}">${short(stamp)}</time><div class="spacer"></div>${rd ? rd.link : p.link && p.link !== p.url && url(p.link) !== '#' ? `<a class="pill" href="${url(p.link)}" target="_blank" rel="noreferrer" title="Original website"><span>${esc(hostOf(p.link))}</span>${icon('globe')}</a>` : ''}<a class="pill" href="${url(p.url)}" target="_blank" rel="noreferrer"${p.source === 'cosmos' ? ' title="Open in Cosmos"' : ''}><span>${p.youtubeId ? 'Watch on YouTube' : 'Open'}</span>${icon('arrow-up-right')}</a>`}<button class="icon" id="hideOne" aria-label="${p.hidden ? 'Restore' : 'Hide'}" title="${p.hidden ? 'Restore' : 'Hide'}">${icon(p.hidden ? 'eye' : 'eye-off')}</button><button class="icon" id="close" aria-label="Close" autofocus>${icon('x')}</button></div>
  <div class="dialog-body${repo ? ' repo-view' : ''}">${repo ? repo.body : post ? text + quote + media : `<h2>${esc(p.title)}</h2>${rd ? rd.top : ''}${media}${text}${quote}${rd ? rd.rest : ''}`}
  ${repo ? `<section class="repo-private" aria-labelledby="tagsHead"><h3 id="tagsHead">${icon('lock')}My tags</h3>${annotations}</section>${repo.readme}` : annotations}
  <p class="error" role="alert"></p></div>`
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
    me = await api('/me?tags=0')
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
  debounce = null
  combining = false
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
// Connections are configured in the drawer. Model permissions live on the page.
const connections = ['linkding', 'x', 'pinterest', 'cosmos', 'raindrop', 'github', 'youtube']
const connectionName = (key) => sourceNames[key] + (['x', 'pinterest', 'cosmos'].includes(key) ? ' Archive' : '')
const connection = (key) => key === 'pinterestDirect'
  ? me.pinterestDirect && { source: key }
  : me.sources.find((c) => c.source === key)
// Pinterest blocks new apps from reading personal accounts. Offer its connectors only when configured.
function connectionChoices() {
  return [...connections, 'pinterestDirect']
    .filter(k => !k.startsWith('pinterest') || connection(k) || me.enabled.includes(k))
}
const tile = (symbol) => `<span class="pref-icon">${symbol}</span>`
const arrow = () => `<span class="pref-arrow">${icon('chevron-right')}</span>`
const prefText = (title, sub = '') =>
  `<span class="pref-text"><span>${title}</span>${sub ? `<small>${sub}</small>` : ''}</span>`
const prefLink = (key, symbol, title, sub = '', extra = '') =>
  `<button class="pref-row" data-panel="${key}">${tile(symbol)}${prefText(title, sub)}${extra}${arrow()}</button>`

function syncProblem(c) {
  return !c.running && c.message && !/^(Up to date|Backfill in progress)/.test(c.message)
}
function statusText(c) {
  if (c.source === 'pinterestDirect') return me.enabled.includes(c.source) ? 'Read-only access' : 'Server setup required'
  if (c.running) return c.source === 'github' && !c.last ? 'Importing stars…' : 'Syncing…'
  if (syncProblem(c)) {
    const [title] = c.message.split(' · ')
    return `<span class="error">${esc(title)}</span>${title === 'Sync failed' ? ' · Check connection' : ''}`
  }
  const last = c.last ? 'Synced ' + ago(c.last) : 'Not synced yet'
  if (c.source !== 'github') return [esc(c.message), last].filter(Boolean).join(' · ')
  const status = c.unavailable ? count(c.unavailable) + ' unavailable'
    : c.pending ? plural(c.pending, 'download') + ' pending' : last
  return plural(c.imported, 'repository', 'repositories') + ' · ' + status
}
function connectionRow(c) {
  const key = c.source
  const account = c.login ? '@' + c.login : c.account
  const name = connectionName(key) + (account ? ` <span class="muted">${esc(account)}</span>` : '')
  const done = Number(c.imported || 0) - Number(c.pending || 0)
  const progress = key === 'github' && c.pending && !syncProblem(c)
    ? `<span class="pref-progress">${count(done)}/${count(c.imported)}<progress aria-label="READMEs and previews" max="${c.imported}" value="${done}"></progress></span>` : ''
  const retry = syncProblem(c) && !/token|expired|reconnect|rate limit/i.test(c.message)
    ? `<button class="pill quick-retry" data-retry="${key}" aria-label="Retry ${connectionName(key)} sync">Retry</button>` : ''
  return `<div class="connection-row">${prefLink(key, sourceIcon(key), name, statusText(c), progress)}${retry}</div>`
}
function connectionList() {
  const available = connectionChoices().filter((s) => !connection(s))
  const add = available.length ? prefLink('add', icon('plus'), 'Add connection', '',
    `<span class="muted more-sources">${available.map((k) => k === 'pinterest' && me.enabled.includes('pinterestDirect') ? connectionName(k) : sourceNames[k]).join(', ')}</span>`) : ''
  return connectionChoices().map(connection).filter(Boolean).map(connectionRow).join('') + add
}
function accessSettings() {
  const sources = connections.filter(connection).map((key) => {
    if (key === 'youtube') {
      const c = connection(key)
      return `<label class="pref-row">${tile(sourceIcon(key))}${prefText('YouTube', 'Liked videos and public playlists')}
        <input class="switch" type="checkbox" role="switch" data-models="youtube" ${c.models ? 'checked' : ''}></label>
        <label class="pref-row" id="ytPrivateRow" ${c.models ? '' : 'hidden'}>
        ${tile(icon('lock'))}${prefText('Private and unlisted playlists', 'Include their names, videos and save dates.')}
        <input class="switch" id="ytPrivate" role="switch" type="checkbox" ${c.youtubePrivate ? 'checked' : ''}></label>`
    }
    const title = tile(sourceIcon(key)) + prefText(connectionName(key), key === 'github' ? 'Public repositories' : '')
    return `<label class="pref-row">${title}<input class="switch" type="checkbox" role="switch" data-models="${key}" ${connection(key).models ? 'checked' : ''}></label>`
  }).join('')
  const token = prefLink('token', icon('key-round'), 'MCP token', me.key ? 'Read-only access' : 'No token created',
    `<span class="muted">${me.key ? 'Manage' : 'Create'}</span>`)
  return `<div class="pref-group">${token}</div>
    ${sources ? `<h3 class="pref-label">Sources agents can read</h3><div class="pref-group">${sources}</div>` : ''}
    <p class="pref-caption">Agents with your token can search saved items and view details and previews. Notes, Raindrop highlights, personal GitHub and YouTube tags, hidden items, Local copies and the Bin stay private.</p>`
}
function generalSettings() {
  const theme = localStorage.cpTheme || 'system'
  const choices = [['system', 'monitor'], ['light', 'sun'], ['dark', 'moon']].map(([value, symbol]) =>
    `<label><input type="radio" name="theme" value="${value}" ${theme === value ? 'checked' : ''}>${icon(symbol)}${value[0].toUpperCase() + value.slice(1)}</label>`).join('')
  const views = me.views.map(v =>
    `<button class="tag" data-view="${esc(v.id)}" aria-label="Remove ${esc(v.name)}">${icon('bookmark')}${esc(v.name)}${icon('x')}</button>`).join('')
  return `<div class="pref-group general">
    <div class="pref-row"><span>Appearance</span><div id="theme" role="radiogroup" aria-label="Theme">${choices}</div></div>
    <div class="pref-row"><span>Saved views</span><div class="tags">${views || '<span class="muted">No saved views</span>'}</div></div>
    <div class="pref-row"><span>Account</span><span class="muted">${esc(me.name)}</span><button class="pill" id="logout">${icon('log-out')}Sign out</button></div>
  </div>`
}

function cardSettings() {
  const places = [['all', 'All references', icon('layout-grid')],
    ...availableSources().filter((k) => styledSources.includes(k)).map((k) => [k, sourceNames[k], sourceIcon(k)])]
  const cells = (name, who) => cardStyles.map(([key, label]) =>
    `<td data-col="${key}"><label><input type="radio" name="${name}" value="${key}" aria-label="${esc(who)}: ${label}"><i></i></label></td>`).join('')
  const sample = (key) => `<span class="style-sample" data-show="${key}" aria-hidden="true"><i></i><b></b></span>`
  return `<div class="pref-group"><table class="style-grid" aria-label="Card style for the default and each source">
    <thead><tr><td></td>${cardStyles.map(([key, label]) => `<th scope="col" data-col="${key}">${sample(key)}${label}</th>`).join('')}<td></td></tr></thead>
    <tbody><tr class="main"><th scope="row"><span class="who">Default</span></th>${cells('card-default', 'Default')}<td></td></tr>
    ${places.map(([key, label, symbol]) => `<tr data-place="${key}"><th scope="row"><span class="who">${symbol}<span>${esc(label)}</span></span></th>${cells('card-' + key, label)}
      <td class="end"><span class="same">Default</span><button type="button" class="use-default" aria-label="Use the default for ${esc(label)}" title="Use default">${icon('undo-2')}<span>Use default</span></button></td></tr>`).join('')}</tbody>
    </table></div><p class="pref-caption">The switch above your library changes only the page you’re viewing. All references also covers saved views and combined sources. GitHub Stars and YouTube always show details. Saved on this device.</p>`
}
function bindCardSettings(grid) {
  const paint = () => {
    const prefs = cardPrefs()
    grid.dataset.base = prefs.base
    grid.querySelectorAll('.main input').forEach((i) => (i.checked = i.value === prefs.base))
    grid.querySelectorAll('[data-place]').forEach((row) => {
      const own = !!prefs.only[row.dataset.place]
      row.classList.toggle('follows', !own)
      row.querySelector('.same').hidden = own
      row.querySelector('.use-default').hidden = !own
      row.querySelectorAll('input').forEach((i) => {
        i.checked = i.value === styleOf(row.dataset.place, prefs)
        if (i.checked && !own) i.setAttribute('aria-description', 'Following the default')
        else i.removeAttribute('aria-description')
      })
    })
  }
  grid.onchange = (e) => {
    setCardStyle(e.target.closest('[data-place]')?.dataset.place, e.target.value)
    paint()
  }
  grid.onclick = (e) => {
    const row = e.target.closest('.use-default')?.closest('[data-place]')
    if (!row) return
    setCardStyle(row.dataset.place, null)
    paint()
    row.querySelector('input:checked').focus()
  }
  paint()
}

function confirmSetting(title, message, action, run) {
  show(title, `<p>${esc(message)}</p><div class="row end">
    <button class="pill" id="cancelSetting" autofocus>Cancel</button>
    <button class="primary danger" id="confirmSetting">${action}</button></div>`)
  $('cancelSetting').onclick = () => modal.close()
  $('confirmSetting').onclick = () => {
    modal.close()
    run()
  }
}

function settings() {
  const page = $('settingsPage')
  const section = (id, title, body, extra = '') =>
    `<section id="${id}"><div class="section-head"><h2>${title}</h2>${extra}</div>${body}</section>`
  page.innerHTML = `<div class="settings">
    ${section('connections', 'Connections', `<div class="pref-group" id="connectionList">${connectionList()}</div>`,
      `<button class="pill" id="status">${icon('refresh-cw')}Refresh</button>`)}
    ${section('access', 'Model access', accessSettings())}
    ${section('cardStyles', 'Card style', cardSettings())}
    ${section('general', 'General', generalSettings())}
  </div>`
  bindCardSettings(page.querySelector('.style-grid'))
  $('theme').onchange = (e) => {
    localStorage.cpTheme = e.target.value
    applyTheme()
  }
  $('status').onclick = (e) => busy(e.currentTarget, refresh, null)
  $('access').onchange = changeModelAccess
  $('logout').onclick = () => confirmSetting('Sign out?', `You’re signed in as ${me.name}.`, 'Sign out', async () => {
    await api('/logout', {})
    location.replace('/')
  })
  page.onclick = (e) => {
    const b = e.target.closest('button')
    if (!b) return
    if (b.dataset.panel) openDrawer(b.dataset.panel)
    if (b.dataset.retry) syncSource(b, b.dataset.retry)
    if (b.dataset.view !== undefined) {
      const view = me.views.find(v => v.id === b.dataset.view)
      if (view) deleteView(view)
    }
  }
  if (drawer.open) renderDrawer()
  else icons()
}

// Use a separate native dialog so confirmations can open over a connection without losing its state.
const drawerBody = $('drawerBody')
function openDrawer(key) {
  if (!inSettings() || !me || $('shell').hidden) return
  drawer.dataset.panel = key
  $('drawerMessage').textContent = ''
  renderDrawer()
  if (!drawer.open) drawer.showModal()
  drawer.scrollTop = 0
  $('drawerClose').focus({ preventScroll: true })
}
function closeDrawer() {
  ghDraft = null
  drawer.close()
}
$('drawerClose').onclick = closeDrawer
$('drawerBack').onclick = () => {
  ghDraft = null
  openDrawer('add')
}
drawer.oncancel = () => { ghDraft = null }
drawer.onclose = () => {
  if (drawer.open) return
  ghDraft = null
  drawerBody.replaceChildren()
  delete drawer.dataset.panel
}
drawer.onclick = (e) => {
  if (e.target === drawer && e.clientX < drawer.getBoundingClientRect().left) closeDrawer()
}
function addConnections() {
  const code = (name) => `<code>${name}</code>`
  const url = (name, what) => `Set ${code(name)} to the URL of your ${what}.`
  const hints = {
    linkding: url('LINKDING_URL', 'Linkding server'),
    x: url('ARCHIVE_URL', 'X archive'),
    pinterest: url('PINTEREST_ARCHIVE_URL', 'Pinterest archive'),
    cosmos: url('COSMOS_ARCHIVE_URL', 'Cosmos archive'),
    youtube: 'YouTube isn’t available on this server yet. Ask your Hyperboard administrator to enable it.',
    raindrop: `Create an app in Raindrop integration settings, then set ${code('RAINDROP_CLIENT_ID')} and ${code('RAINDROP_CLIENT_SECRET')}.`,
  }
  const open = connectionChoices().filter((key) => !connection(key))
  const group = (label, rows, foot = '') => rows.length
    ? `<div class="add-group"><h3 class="pref-label">${label}</h3><div class="pref-group">${rows.join('')}</div>${foot}</div>`
    : ''
  const ready = open.filter((key) => me.enabled.includes(key))
    .map((key) => prefLink(key, sourceIcon(key), connectionName(key)))
  const setup = open.filter((key) => !me.enabled.includes(key)).map((key) =>
    `<details><summary class="pref-row">${tile(sourceIcon(key))}${prefText(connectionName(key))}<span class="pref-arrow">${icon('chevron-down')}</span></summary><p>${hints[key] || 'Not enabled on this server.'}</p></details>`)
  return group('Ready to connect', ready)
    + group('Needs server setup', setup, '<p class="pref-caption">Set the variables for your source on the server, then restart Hyperboard.</p>')
}
function tokenSettings() {
  return `<div class="pref-group general">
    <div class="pref-row">${prefText('MCP endpoint', esc(location.origin + '/mcp'))}</div>
    <div class="pref-row">${prefText('Read-only bearer token', 'Clients can search and read the sources you share.')}</div>
  </div><div class="row"><button class="pill" id="issue">${me.key ? 'Replace' : 'Create'} token</button>
  ${me.key ? '<button class="pill destructive" id="revoke">Revoke</button>' : ''}</div>`
}
function issueToken(b) {
  busy(b, async () => {
    const result = await api('/key', {})
    if (!result) return
    me.key = true
    closeDrawer()
    if (inSettings()) settings()
    show('Copy your token', '<p class="muted">This token is shown once.</p><input readonly id="token" value="' + esc(result.token) + '">')
    $('token').select()
  }, null)
}
function syncSource(button, source) {
  busy(button, async () => {
    if (await api('/source', { source })) await refresh()
  }, null)
}

function setupSource(key) {
  if (key === 'youtube' && !me.enabled.includes('youtube'))
    return '<p>YouTube isn’t available on this server yet. Ask your Hyperboard administrator to enable it.</p>'
  if (key === 'youtube')
    return `<p>Sync liked videos and playlists you own, including private and unlisted playlists. New playlists sync automatically. You can exclude individual playlists after connecting.</p>
      <p>Hyperboard only reads your YouTube account. Agent access starts off.</p>
      <div class="row"><button class="primary" id="connectYoutube">Continue with Google</button></div>`
  const intro = ['linkding', 'cosmos', 'raindrop', 'github'].includes(key)
    ? '<p>Removed items with your notes or tags stay in Local by default. You can change this after connecting.</p>' : ''
  if (key === 'github')
    return `<p>Import public starred repositories, READMEs and previews. Hyperboard never changes anything on GitHub.</p>${intro}${ghFlow()}`
  const access = toggleRow('draftModels', 'Model access',
    'Agents with your token can search and read saved items from ' + connectionName(key) + '. Notes stay private.', true)
  if (key === 'raindrop')
    return `<p>Import your bookmarks, folders, notes and highlights. Shared collections are excluded. Hyperboard only reads your account.</p>${intro}${access}
      <div class="row"><a class="primary" id="connectRaindrop" href="/raindrop/connect">Connect Raindrop</a></div>`
  return `${intro}${access}<form id="connectSource" class="row">
    <input type="password" aria-label="${connectionName(key)} token" placeholder="${key === 'linkding' ? 'Linkding API' : 'Archive read'} token" required autocomplete="off">
    <button class="pill" data-action="connect">Connect</button></form>`
}
function keepDescription(key, on) {
  const content = ['linkding', 'raindrop', 'youtube'].includes(key) ? 'link and details' : 'saved copy'
  return on ? `Items with your notes or tags keep their ${content} when removed at the source.`
    : 'Items with your notes or tags go to the Bin without media when removed at the source.'
}
function keepRow(key, c) {
  if (typeof c.keepLocal !== 'boolean') return prefText('Removed items', 'Items with your notes or tags go to the Bin.')
  return toggleRow('keep-' + key, 'Keep removed items in Local', keepDescription(key, c.keepLocal), c.keepLocal)
}
function sourceStatus(c) {
  const gh = c.source === 'github'
  const status = c.running ? 'Syncing…' : syncProblem(c) ? esc(c.message) : gh && c.last ? 'Stars synced' : esc(c.message || 'Not synced yet')
  const last = c.last ? (syncProblem(c) ? 'Last successful sync ' : 'Synced ') + ago(c.last) : ''
  const meta = [gh ? plural(c.imported, 'repository', 'repositories') : '', last].filter(Boolean).join(' · ')
  const symbol = c.running ? 'loader-circle' : syncProblem(c) ? 'circle-alert' : 'check'
  return `<div class="pref-row ${syncProblem(c) ? 'failed' : ''}">
    ${tile(icon(symbol))}${prefText(status, meta)}
    <button class="pill" data-action="sync" ${c.running ? 'disabled' : ''}>Sync now</button></div>
    ${gh ? `<div class="gh-status" id="ghStatus">${ghStatus(c)}</div>` : ''}
    ${c.source === 'raindrop' && raindropAttention() ? '<a class="pill" href="/raindrop/connect">Reconnect Raindrop</a>' : ''}`
}
function connectedSource(key, c) {
  const access = `<button class="pref-row" data-access>${prefText('Model access')}
      <span class="muted">${c.models ? 'On' : 'Off'}</span>${arrow()}</button>`
  const github = key === 'github'
  const renewing = ghDraft?.mode === 'renew'
  return `<div class="pref-group" id="sourceStatus">${sourceStatus(c)}</div>
    <div class="pref-group general"><div class="pref-row">${keepRow(key, c)}</div>${access}</div>
    ${key === 'youtube' ? youtubeSettings(c) : ''}
    ${github ? `<div class="pref-group"><div class="pref-row">${prefText('GitHub token', '@' + esc(c.login))}
      <button class="pill" data-gh="renew" id="ghRenew" aria-expanded="${renewing}">Renew token</button></div></div>
      ${renewing ? ghFlow() : ''}` : ''}
    <div class="row"><button class="pill destructive" data-action="disconnect" ${c.running ? 'disabled' : ''}>Disconnect</button></div>`
}
function pinterestPanel(connected) {
  const enabled = me.enabled.includes('pinterestDirect')
  return `<div class="setting">
    <div id="pinterestResult" role="status"></div>
    ${enabled ? `<p>To use a different account, switch accounts on <a href="https://www.pinterest.com/" target="_blank" rel="noopener noreferrer">Pinterest</a> before continuing.</p>
      <p>Hyperboard checks your profile, boards and Pins. No Pins are saved or shared with agents.</p>
      <div class="row"><button class="primary" id="connectPinterest">${connected ? 'Change account' : 'Continue with Pinterest'}</button>
      ${connected ? '<button class="pill" id="checkPinterest">Check access</button>' : ''}</div>` :
      '<p>Configure the Pinterest app on the server to check access.</p>'}
    ${connected ? '<div class="row"><button class="pill destructive" id="disconnectPinterest">Disconnect</button></div>' : ''}
  </div>`
}
async function checkPinterest(ticket) {
  const result = $('pinterestResult')
  result.textContent = 'Checking Pinterest access…'
  for (const b of drawerBody.querySelectorAll('button')) b.disabled = true
  try {
    const data = await api(ticket ? '/pinterest/finish' : '/pinterest/check', ticket ? { ticket } : {})
    if (!data) return
    const showing = result.isConnected
    if (ticket) await refresh()
    if (!showing || !$('pinterestResult')) return
    $('pinterestResult').textContent = [data.username ? '@' + data.username : 'Connected',
      Number.isInteger(data.boards) && plural(data.boards, 'board'),
      Number.isInteger(data.pins) && plural(data.pins, 'Pin')].filter(Boolean).join(' · ')
  } catch (error) {
    result.innerHTML = `<p class="error" role="alert">${esc(error.message)}</p>`
  } finally {
    if (result.isConnected) for (const b of drawerBody.querySelectorAll('button')) b.disabled = false
  }
}
function renderDrawer() {
  const key = drawer.dataset.panel
  const c = connection(key)
  const account = c?.login ? '@' + c.login : c?.account
  $('drawerBack').hidden = !!c || key === 'add' || key === 'token'
  $('drawerTitle').innerHTML = key === 'add' ? 'Add connection' : key === 'token' ? 'MCP token'
    : tile(sourceIcon(key)) + connectionName(key) + (account ? ` <span class="muted">${esc(account)}</span>` : '')
  if (key === 'add') drawerBody.innerHTML = addConnections()
  else if (key === 'token') drawerBody.innerHTML = tokenSettings()
  else if (key === 'pinterestDirect') drawerBody.innerHTML = pinterestPanel(c)
  else {
    const error = key === 'raindrop' && raindropNotice === 'error'
      ? '<p class="error" role="alert">Raindrop couldn’t be connected. Check your account and try again.</p>' : ''
    drawerBody.innerHTML = `<div class="setting" data-source="${key}">${error}${c ? connectedSource(key, c) : setupSource(key)}</div>`
    if (key === 'github') bindGithub()
    if ($('connectRaindrop')) $('draftModels').onchange = (e) => {
      $('connectRaindrop').href = '/raindrop/connect?models=' + Number(e.target.checked)
    }
    if ($('connectSource')) $('connectSource').onsubmit = (e) => {
      e.preventDefault()
      const token = e.target.querySelector('input').value.trim()
      busy(e.submitter, async () => {
        if (await api('/connect', { source: key, token, models: $('draftModels').checked })) await refresh()
      }, null)
    }
    if ($('keep-' + key)) bindKeep(key)
  }
  icons()
}
drawerBody.onclick = (e) => {
  const b = e.target.closest('button')
  if (!b) return
  const key = drawer.dataset.panel
  if (b.dataset.panel) openDrawer(b.dataset.panel)
  if (b.dataset.action === 'sync') syncSource(b, key)
  if (b.dataset.action === 'disconnect') disconnectSource(key)
  if (b.hasAttribute('data-access')) {
    closeDrawer()
    const input = $('access').querySelector(`[data-models="${key}"]`)
    input?.scrollIntoView({ block: 'center' })
    input?.focus({ preventScroll: true })
  }
  if (b.id === 'connectYoutube') busy(b, async () => {
    const start = await api('/youtube/start', {})
    if (start) location.assign(start.url)
  }, null)
  if (b.id === 'savePlaylists') busy(b, async () => {
    const excluded = [...drawerBody.querySelectorAll('[data-sync-list]:not(:checked)')].map(el => el.dataset.syncList)
    if (await api('/source', { source: 'youtube', excluded })) await refresh()
  }, null)
  if (b.id === 'connectPinterest') busy(b, async () => {
    const start = await api('/pinterest/start', {})
    if (start) location.assign(start.url)
  }, null)
  if (b.id === 'checkPinterest') checkPinterest()
  if (b.id === 'disconnectPinterest')
    confirmSetting('Disconnect Pinterest?', 'This removes the saved sign-in from Hyperboard. You can also revoke access in Pinterest settings.', 'Disconnect', () =>
      busy(b, async () => {
        if (!await api('/pinterest/disconnect', {})) return
        closeDrawer()
        await refresh()
        notify('Pinterest disconnected')
      }, null))
  if (b.id === 'issue') {
    if (!me.key) return issueToken(b)
    confirmSetting('Replace token?', 'Clients using the current token will need the new one.', 'Replace token', () => issueToken(b))
  }
  if (b.id === 'revoke')
    confirmSetting('Revoke token?', 'Clients using this token will lose access immediately.', 'Revoke', () =>
      busy(b, async () => {
        if (!await api('/key', { revoke: true })) return
        closeDrawer()
        await refresh()
        notify('Token revoked')
      }, null))
}

function bindKeep(key) {
  const input = $('keep-' + key)
  input.onchange = async () => {
    const on = input.checked
    input.disabled = true
    try {
      if (!await api('/source', { source: key, keepLocal: on })) return
      const c = connection(key)
      if (c) c.keepLocal = on
      input.closest('label').querySelector('small').textContent = keepDescription(key, on)
    } catch (error) {
      input.checked = !on
      notify(error.message)
    } finally {
      input.disabled = false
      input.focus({ preventScroll: true })
    }
  }
}
let raindropNotice = null
// GitHub Stars connection. The token stays in memory only until it's submitted or the flow is cancelled.
let ghDraft = null
const ghRow = () => drawerBody.querySelector('[data-source="github"]')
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
  const facts = [
    g.issues ? 'Retry scheduled for ' + plural(g.issues, 'repository', 'repositories') : '',
    g.unavailable ? count(g.unavailable) + ' unavailable on GitHub' : '',
    !g.running && future(g.due) ? 'Next check ' + future(g.due) : '',
    g.issues && !g.running ? '<button class="link" data-action="sync">Retry now</button>' : '',
  ].filter(Boolean)
  return lines.join('') + (facts.length ? `<p>${facts.join(' · ')}</p>` : '')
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
function rerenderGithub(focus) {
  if (!drawer.open || !ghRow()) return
  renderDrawer()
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
    if (action === 'renew') {
      ghDraft = ghDraft?.mode === 'renew' ? null : { mode: 'renew' }
      rerenderGithub(ghDraft ? 'ghToken' : 'ghRenew')
    } else if (action === 'cancel') {
      ghDraft = null
      rerenderGithub(g ? 'ghRenew' : 'ghToken')
    } else if (action === 'back') {
      ghDraft = { ...ghDraft, account: null, token: '' }
      rerenderGithub('ghToken')
    } else if (action === 'connect') connectGithub(b)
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
        if (!account || !row.isConnected || !drawer.open || $('ghToken').value.trim() !== token) return
        ghDraft = { mode: g ? 'renew' : 'connect', models: true, ...ghDraft, token, account }
        rerenderGithub({ selector: '[data-gh="connect"]' })
      })
    }
  if ($('ghDraftModels')) $('ghDraftModels').onchange = (e) => (ghDraft = { ...ghDraft, models: e.target.checked })
}
async function changeModelAccess(e) {
  const input = e.target
  const privateLists = input.id === 'ytPrivate'
  const key = privateLists ? 'youtube' : input.dataset.models
  const on = input.checked
  input.disabled = true
  try {
    const update = privateLists ? { youtubePrivate: on } : { models: on }
    if (!await api('/source', { source: key, ...update })) return
    accessRevision++
    const source = connection(key)
    if (privateLists) {
      source.youtubePrivate = on
      notify('Private and unlisted playlist access ' + (on ? 'on' : 'off'))
      return
    }
    if (source) source.models = on
    if (key === 'youtube') {
      $('ytPrivateRow').hidden = !on
      if (!on) $('ytPrivate').checked = source.youtubePrivate = false
    }
    if (drawer.open && drawer.dataset.panel === key) updateDrawerAccess(source)
    notify(`Model access ${on ? 'on' : 'off'} for ${connectionName(key)}`)
  } catch (error) {
    input.checked = !on
    notify(error.message)
  } finally {
    input.disabled = false
    if (document.activeElement === document.body) input.focus({ preventScroll: true })
  }
}
let accessRevision = 0
function updateDrawerAccess(source) {
  const value = drawer.querySelector('[data-access] .muted')
  if (source && value) value.textContent = source.models ? 'On' : 'Off'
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
    openDrawer('github')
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
      <li>${icon('circle-minus')}<span><b>Everything else</b> leaves Hyperboard${typeof c.keepLocal === 'boolean' ? ', even with Keep removed items in Local on' : ''}. ${github ? "Hidden status and GitHub topics alone don't" : "Hidden status alone doesn't"} keep an item.</span></li>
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
      closeDrawer()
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
  const revision = accessRevision
  const before = githubSource()
  const stars = hasStars()
  const attention = githubAttention()
  const others = otherStatus(me)
  const binBefore = me.binCount
  const hadRaindrop = !!raindropSource()
  const raindropLast = raindropSource()?.last
  const youtubeBefore = connection('youtube')
  let next
  try {
    next = await api('/me?tags=0')
  } catch {
    quietPolls++
    return watch()
  }
  if (!next) return
  if (revision !== accessRevision) return watch()
  me = next
  fetched = Date.now()
  const g = githubSource()
  const othersChanged = others !== otherStatus(me)
  const changed = JSON.stringify(before) !== JSON.stringify(g) || othersChanged
  quietPolls = changed ? 0 : quietPolls + 1
  folderCheck()
  if (inSettings()) {
    for (const input of document.querySelectorAll('#access [data-models]:enabled'))
      input.checked = !!connection(input.dataset.models)?.models
    if ($('ytPrivate') && !$('ytPrivate').disabled && !$('access').querySelector('[data-models=youtube]:disabled')) {
      $('ytPrivateRow').hidden = !connection('youtube')?.models
      $('ytPrivate').checked = !!connection('youtube')?.youtubePrivate
    }
    if (drawer.open) updateDrawerAccess(connection(drawer.dataset.panel))
    // Poll status in place. Never rebuild the token form or a confirmation dialog.
    if (changed && $('connectionList')) {
      const active = document.activeElement
      const list = $('connectionList')
      const focus = list.contains(active) ? active.closest('button') : null
      list.innerHTML = connectionList()
      if (focus) {
        const key = focus.dataset.panel || focus.dataset.retry
        const target = focus.dataset.retry && list.querySelector(`[data-retry="${key}"]`)
        ;(target || list.querySelector(`[data-panel="${key}"]`))?.focus({ preventScroll: true })
      }
      const c = connection(drawer.dataset.panel)
      if (drawer.open && c?.source === 'youtube' && youtubeBefore?.running !== c.running) renderDrawer()
      if (drawer.open && c && $('sourceStatus')) {
        $('sourceStatus').innerHTML = sourceStatus(c)
        drawer.querySelector('[data-action=disconnect]').disabled = !!c.running
      }
      icons()
    }
  } else {
    if (stars !== hasStars() || hadRaindrop !== !!raindropSource()) header(false)
    if (attention !== githubAttention() || othersChanged || binBefore !== me.binCount) rail()
    const showsStars = includesSource('github') || includesSource('local')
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
    if (youtubeBefore?.running && !connection('youtube')?.running && includesSource('youtube') &&
        !paged && !modal.open && !selected.size && Math.max(panel.scrollTop, scrollY) < 40 &&
        !document.activeElement?.matches('input')) {
      header(false)
      if (inGallery()) renderGallery()
      else reloadFeed()
    }
    // A finished Raindrop import (e.g. after the OAuth redirect) fills the feed when the reader is idle.
    const raindropDone = raindropSource()?.last
    if (
      raindropDone && raindropDone !== raindropLast &&
      includesSource('raindrop') &&
      !paged && Math.max(panel.scrollTop, scrollY) < 40 && !modal.open && !selected.size &&
      !filters.q && !activeView?.rules.q && document.activeElement !== $('search')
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
  const tab = includesSource('github')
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
  $('syncSettings').onclick = () => openSettings().then(() => openDrawer('github'))
  icons()
}
async function refresh() {
  me = await api('/me?tags=0')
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
    me = await api('/me?tags=0')
    fetched = Date.now()
    return rail()
  }
  refresh()
})

$('feed').onclick = (e) => {
  const el = e.target.closest('article')
  if (!el) return
  if (e.target.closest('a.yt-image')) {
    if (!selected.size && !e.shiftKey) return
    e.preventDefault()
  }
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
function setCombining(enabled) {
  combining = enabled
  if ($('combine')) {
    $('combine').textContent = enabled ? 'Done' : 'Select'
    $('combine').setAttribute('aria-pressed', String(enabled))
  }
  if (!enabled) $('rail').classList.remove('open')
}
// The page takes its final layout at once, then everything in view moves there from where it was.
// Only transforms and a clip animate, so the board is laid out once however long the motion takes.
let slide = null
function slideRail() {
  fold?.stop()
  if ($('folderBox')?.inert) $('folderBox').hidden = true
  const body = document.body
  const flip = () => {
    localStorage.cpCollapsed = body.classList.toggle('collapsed') ? '1' : '0'
  }
  const focusButton = () => (body.classList.contains('collapsed') ? $('menu') : $('rail').querySelector('.collapse')).focus({ preventScroll: true })
  if (reducedMotion.matches) {
    relayout(flip)
    return focusButton()
  }
  const box = (el) => el.getBoundingClientRect()
  const inView = (r) => r.width && r.bottom > -200 && r.top < innerHeight + 200
  const parts = () => [
    ...document.querySelectorAll('header > :not(.spacer, #menu), #scope > *, #library > :not(#feed, #scope), #feed > *, #settingsPage > *'),
  ].filter((el) => el.getClientRects().length)
  // Read positions before cancelling, so a second click turns back from mid-motion.
  const from = new Map(parts().map((el) => [el, box(el)]))
  const collapsed = body.classList.contains('collapsed')
  const edgeFrom = slide ? box(slide.edge).left : box(panel).left
  const side = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--side'))
  const railFrom = slide ? box($('rail')).left : collapsed ? -side : 0
  const fadeFrom = slide ? getComputedStyle($('rail')).opacity : collapsed ? 0 : 1
  const buttonFrom = box(slide ? slide.button : collapsed ? $('menu') : $('rail').querySelector('.collapse'))
  slide?.stop()
  relayout(flip)
  const closing = !collapsed
  const edgeTo = box(panel).left
  const buttonTo = box(closing ? $('menu') : $('rail').querySelector('.collapse'))
  const to = parts().map((el) => [el, box(el)])

  const edge = document.createElement('div')
  edge.className = 'panel-edge'
  const button = $('menu').cloneNode(true)
  button.removeAttribute('id')
  button.className = 'icon rail-button'
  button.setAttribute('aria-hidden', 'true')
  button.tabIndex = -1
  button.onclick = toggleRail
  button.style.top = buttonTo.top + 'px'
  // Copies of tiles that leave their old column, shown behind the ones that move.
  const leaving = document.createElement('div')
  leaving.className = 'leaving ' + styleOf(cardPlace())
  leaving.inert = true
  $('library').before(leaving)
  body.append(edge, button)
  body.classList.add('sliding')

  const running = []
  const play = (el, frames, easing = 'cubic-bezier(0.32, 0.72, 0, 1)') => running.push(el.animate(frames, { duration: 280, easing, fill: 'both' }))
  const start = box(panel).left
  const clip = (x) => ({ clipPath: `inset(0 0 0 ${x - start}px round 12px)` })
  play(panel, [clip(edgeFrom), clip(edgeTo)])
  play(edge, [{ left: edgeFrom + 'px' }, { left: edgeTo + 'px' }])
  play(button, [buttonFrom, buttonTo].map((r) => ({ transform: `translateX(${r.left}px)` })))
  play($('rail'), [
    { transform: `translateX(${railFrom}px)`, opacity: fadeFrom },
    { transform: `translateX(${closing ? -side : 0}px)`, opacity: closing ? 0 : 1 },
  ])
  for (const [el, b] of to) {
    const a = from.get(el)
    if (!inView(b) && !(a && inView(a))) continue
    const tile = el.parentElement === $('feed')
    // A tile that changes column by a long way fades in instead of crossing the board.
    if (!a || (tile && Math.hypot(a.left - b.left, a.top - b.top) > b.width * 1.6)) {
      play(el, [{ opacity: 0 }, { opacity: 1 }], 'ease')
      if (a && inView(a)) {
        const copy = el.cloneNode(true)
        copy.querySelectorAll('video').forEach((v) => v.remove())
        copy.style.cssText = `left:${a.left}px;top:${a.top}px;width:${a.width}px`
        leaving.append(copy)
        play(copy, [{ opacity: 1 }, { opacity: 0, offset: 0.6 }, { opacity: 0 }], 'ease')
      }
      continue
    }
    const scale = tile ? a.width / b.width : 1
    if (a.left === b.left && a.top === b.top && scale === 1) continue
    play(el, [
      { transformOrigin: '0 0', transform: `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${scale})` },
      { transformOrigin: '0 0', transform: 'none' },
    ])
  }
  const current = (slide = {
    edge,
    button,
    stop() {
      if (slide === current) slide = null
      running.forEach((a) => a.cancel())
      edge.remove()
      button.remove()
      leaving.remove()
      body.classList.remove('sliding')
    },
  })
  focusButton()
  Promise.all(running.map((a) => a.finished)).then(() => {
    if (slide === current) current.stop()
  }, () => {})
}
function toggleRail() {
  if (!mobile.matches) {
    setCombining(false)
    slideRail()
  } else if ($('rail').classList.contains('open')) setCombining(false)
  else $('rail').classList.add('open')
}
$('menu').onclick = toggleRail
$('scrim').onclick = () => setCombining(false)
panel.onclick = (e) => {
  if (!e.target.closest('#menu') && $('rail').classList.contains('open')) setCombining(false)
}
// The filter row steps aside while reading down and returns after a short scroll up.
let scrolled = { y: 0, travel: 0 }
function tuckScope() {
  const y = Math.max(0, panel.scrollTop, scrollY)
  const step = y - scrolled.y
  const travel = Math.sign(step) === Math.sign(scrolled.travel) ? scrolled.travel + step : step
  scrolled = { y, travel }
  const row = $('scope')
  if (y <= $('viewEditor').offsetHeight + row.offsetHeight || travel < -24) return panel.classList.remove('tucked')
  const inUse = row.querySelector(':focus-visible') || $('picker').matches(':popover-open')
  if (travel > 24 && !inUse) panel.classList.add('tucked')
}
$('scope').addEventListener('focusin', () => panel.classList.remove('tucked'))
new ResizeObserver(([{ target }]) => panel.style.setProperty('--header', target.offsetHeight + 'px'))
  .observe(document.querySelector('header'))
const onScroll = () => {
  tuckScope()
  checkForMore()
  schedulePreview()
  document.querySelector('header').classList.toggle('scrolled', Math.max(panel.scrollTop, scrollY) > 0)
}
panel.addEventListener('scroll', onScroll, { passive: true })
addEventListener('scroll', onScroll, { passive: true })
let debounce, editingQuery = false
$('search').onblur = () => { editingQuery = false }
$('search').oninput = () => {
  clearTimeout(debounce)
  debounce = setTimeout(() => {
    refine(currentQuery(), { replace: editingQuery })
    editingQuery = document.activeElement === $('search')
  }, 220)
}
$('search').onkeydown = e => {
  if (e.key === 'Enter' && debounce) {
    refine(currentQuery(), { replace: editingQuery })
    editingQuery = false
  }
}

window.onkeydown = (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)
  if (e.key === 'Escape') {
    if (picker.matches(':popover-open') || pop.matches(':popover-open') || viewMenu.matches(':popover-open')) return
    if ($('rail').classList.contains('open') || combining) setCombining(false)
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
    picker.hidePopover()
    pop.hidePopover()
    setCombining(false)
    const input = inGallery() ? $('findPlaylist') : $('search')
    input?.focus()
    input?.select()
  }
}
window.onpopstate = () => {
  setCombining(false)
  clearTimeout(debounce)
  debounce = null
  editingQuery = false
  viewMenu.hidePopover()
  picker.hidePopover()
  pop.hidePopover()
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
const pinterestTicket = new URLSearchParams(location.hash.slice(1)).get('pinterest')
if (pinterestTicket) history.replaceState({}, '', location.pathname + location.search)
const youtubeReturn = new URL(location.href)
const youtubeResult = youtubeReturn.searchParams.get('youtube')
if (youtubeResult) {
  youtubeReturn.searchParams.delete('youtube')
  history.replaceState({}, '', youtubeReturn)
}
const returned = raindropNotice
refresh().then(() => {
  if (!me || $('shell').hidden) return
  if (youtubeResult && inSettings()) {
    openDrawer('youtube')
    notify(own({
      connected: 'YouTube connected. Syncing your videos…',
      mismatch: 'Choose the same YouTube channel to reconnect, or disconnect first.',
      cancelled: 'Sign-in canceled. Your connections are unchanged.',
      expired: 'This sign-in expired. Please try again.',
      busy: 'Wait for the current sync to finish and reconnect.',
    }, youtubeResult) || 'Couldn’t connect YouTube. Check your Google account and try again.')
  }
  if (pinterestTicket && inSettings() && me.enabled.includes('pinterestDirect')) {
    openDrawer('pinterestDirect')
    return checkPinterest(pinterestTicket)
  }
  if (returned === 'connected') notify('Raindrop connected. Importing your bookmarks…')
  if (returned === 'error' && inSettings())
    openDrawer('raindrop')
})

// YouTube playlists are a browsing surface. Only the chosen playlist ID or
// Liked restriction belongs in saved filters and multi-source searches.
function inGallery() {
  return filters.source === 'youtube' && new URLSearchParams(location.search).get('gallery') === '1'
}
function youtubePlaylist() {
  return filters.playlist && connection('youtube')?.playlists.find(l => l.id === filters.playlist)
}
function youtubeScope(scope, playlist) {
  const next = currentQuery()
  delete next.playlist
  delete next.youtubeLiked
  if (scope === 'liked') next.youtubeLiked = '1'
  if (playlist) next.playlist = playlist
  if (scope === 'gallery') next.gallery = '1'
  refine(next)
}
function youtubeTabs(tabs) {
  tabs.hidden = false
  const current = inGallery() || filters.playlist ? 'gallery' : filters.youtubeLiked ? 'liked' : 'all'
  tabs.innerHTML = [['all', 'All videos'], ['liked', 'Liked', 'thumbs-up'], ['gallery', 'Playlists', 'list-video']]
    .map(([key, label, symbol]) => `<button data-youtube="${key}" aria-pressed="${current === key}">
      ${symbol ? icon(symbol) : ''}${label}</button>`).join('') +
    (filters.playlist ? `<span class="yt-path">/</span><span class="yt-title">${esc(youtubePlaylist()?.title || 'Playlist')}</span>` : '')
  for (const b of tabs.querySelectorAll('button')) b.onclick = () => youtubeScope(b.dataset.youtube)
}

async function renderGallery() {
  const version = seq
  clips.disconnect()
  visibleClips.clear()
  masonry.disconnect()
  loaded.clear()
  groupOf.clear()
  $('feed').replaceChildren()
  const gallery = $('playlistGallery')
  gallery.innerHTML = `<label class="lookup">${icon('search')}<input type="search" id="findPlaylist"
    placeholder="Find a playlist" aria-label="Find a playlist"></label><div class="yt-grid"></div>`
  icons()
  const input = $('findPlaylist')
  const grid = gallery.querySelector('.yt-grid')
  grid.addEventListener('error', dropArt, true)
  grid.onclick = e => {
    const button = e.target.closest('[data-playlist]')
    if (button) youtubeScope('videos', button.dataset.playlist)
  }
  try {
    const data = await api('/youtube/playlists')
    if (!data || version !== seq) return
    const playlists = data.playlists.filter(l => !l.excluded).sort((a, b) => a.title.localeCompare(b.title))
    const draw = () => {
      const found = playlists.filter(l => l.title.toLowerCase().includes(input.value.trim().toLowerCase()))
      $('resultCount').textContent = plural(found.length, 'playlist')
      grid.innerHTML = found.map(l => `<button data-playlist="${esc(l.id)}">
        <span class="yt-image">${icon('list-video')}${l.cover ? youtubeImage(l.cover) : ''}
          <span class="yt-badge">${icon('list-video')}${l.count}</span></span>
        <span class="yt-title">${esc(l.title)}</span></button>`).join('') ||
        `<p class="muted">${playlists.length ? 'No matching playlists' :
          connection('youtube')?.running ? 'Syncing playlists…' : 'No synced playlists yet'}</p>`
      icons()
    }
    input.oninput = draw
    input.onkeydown = e => {
      if (e.key === 'Enter') grid.querySelector('button')?.click()
    }
    draw()
  } catch (error) {
    if (version !== seq) return
    $('loading').textContent = error.message
    $('retry').hidden = false
    $('retry').onclick = render
  }
}

function youtubeImage(id) {
  return `<img loading="lazy" alt="" src="/api/items/${id}/media/0">`
}
function youtubeDuration(duration) {
  const parts = /^P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(duration)
  if (!parts) return ''
  const [, days, h, m, s] = parts.map(Number)
  const hours = (days || 0) * 24 + (h || 0)
  const two = n => String(n || 0).padStart(2, '0')
  return (hours ? hours + ':' + two(m) : String(m || 0)) + ':' + two(s)
}
function youtubeThumb(p) {
  const duration = youtubeDuration(p.duration)
  return `<a class="yt-image" href="${url(p.url)}" target="_blank" rel="noreferrer"
    aria-label="Watch ${esc(p.title)} on YouTube in a new tab">${sourceIcon('youtube')}
    ${p.media[0]?.preview ? youtubeImage(p.id) : ''}
    <span class="yt-badge external">${icon('arrow-up-right')}</span>
    ${duration ? `<span class="yt-badge">${duration}</span>` : ''}</a>`
}
function youtubeCard(p) {
  return `<article class="yt-video" tabindex="0" data-id="${p.id}" aria-label="Details for ${esc(p.title)}">
    ${youtubeThumb(p)}<div class="yt-copy"><strong>${esc(p.title)}</strong>
    <div>${sourceIcon(p.source)}<span>${esc(p.author || 'YouTube')}</span>
    ${p.likedAt ? `<span title="Liked ${date(p.likedAt)}" aria-label="Liked">${icon('thumbs-up')}</span>` : ''}
    <time>${short(p.savedAt)}</time></div></div><span class="check" aria-hidden="true">${icon('check')}</span></article>`
}
function youtubeInfo(p) {
  const row = (symbol, title, at) => `<div>${icon(symbol)}<span>${esc(title)}</span><time>${date(at)}</time></div>`
  return `<div class="yt-info">${youtubeThumb(p)}
    ${p.likedAt ? row('thumbs-up', 'Liked', p.likedAt) : ''}
    ${p.playlists.map(l => row('list-video', l.title, l.savedAt)).join('')}</div>`
}

function youtubeSettings(c) {
  const lists = c.playlists.map(l => `<label class="pref-row">${prefText(esc(l.title), esc(l.privacy))}
    <input type="checkbox" class="switch" role="switch" data-sync-list="${esc(l.id)}"
      ${l.excluded ? '' : 'checked'} ${c.running ? 'disabled' : ''}></label>`).join('')
  return `${lists ? `<details class="yt-sync">
    <summary>Synced playlists · ${c.playlists.filter(l => !l.excluded).length} of ${c.playlists.length}</summary>
    <p class="muted">New playlists sync automatically. Excluding a playlist removes its videos unless they’re liked or saved in another synced playlist.</p>
    <div class="pref-group general">${lists}</div>
    <button class="primary" id="savePlaylists" ${c.running ? 'disabled' : ''}>Save playlists</button>
    </details>` : ''}
    <div class="row"><button class="pill" id="connectYoutube" ${c.running ? 'disabled' : ''}>Reconnect</button></div>`
}
