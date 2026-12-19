const $ = (id) => document.getElementById(id)
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';')
const icon = (n) => `<i data-lucide="${n}"></i>`
const icons = () => lucide.createIcons()
const xLogo =
  '<svg class="xmark" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M18.9 2H22l-7.7 8.8L23 22h-6.8L11 15.2 5 22H2l7.6-8.7L1.2 2h7l4.7 6.3zM17.3 20h1.9L7.1 3.9H5.2z"/></svg>'
const sourceIcon = (source) => (source === 'x' ? xLogo : icon('link-2'))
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
const viewKeys = ['kind', 'tag', 'author', 'hidden']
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
const product = () => 'Hyperboard'
const mark = () => `<span class="mark">${icon('layers')}</span>`

function readFilters() {
  const params = new URLSearchParams(location.search)
  return Object.fromEntries(
    ['q', 'media', 'kind', 'source', 'author', 'tag', 'hidden']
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
  const result = await r.json()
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
  return f.hidden === '1'
    ? 'Hidden'
    : f.tag ||
        f.author ||
        { like: 'Likes', bookmark: 'Bookmarks', archived: 'Archived' }[f.kind] ||
        'All references'
}
const norm = (f) => JSON.stringify(Object.entries(f).filter(([, v]) => v).sort())
const scope = (f) => norm(Object.fromEntries(Object.entries(f).filter(([k]) => viewKeys.includes(k))))
function rail() {
  const views = me.views.map((v) => ({ name: v.name, f: JSON.parse(v.filters) }))
  const builtIn = [{}, { kind: 'bookmark' }, { kind: 'like' }, ...me.tags.map((t) => ({ tag: t.tag }))]
  // A saved view is only highlighted when no built-in entry describes the same filters.
  const view =
    inSettings() || builtIn.some((f) => norm(f) === norm(filters))
      ? null
      : views.find((v) => norm(v.f) === norm(filters))
  const current = inSettings() ? null : scope(filters)
  const nav = (symbol, label, f, saved) => {
    const on = saved ? view?.name === label : !view && scope(f) === current
    return `<button class="nav${on ? ' on' : ''}" data-nav="${esc(JSON.stringify(f))}"${on ? ' aria-current="page"' : ''}>${icon(symbol)}<span>${esc(label)}</span></button>`
  }
  $('rail').innerHTML =
    `<div class="brand">${mark()}<span>${product()}</span><button class="icon collapse" aria-label="Close sidebar" title="Close sidebar">${icon('panel-left')}</button></div>` +
    nav('layout-grid', nameOf({}), {}) +
    nav('bookmark', 'Bookmarks', { kind: 'bookmark' }) +
    nav('heart', 'Likes', { kind: 'like' }) +
    (views.length
      ? '<div class="group">Saved views</div>' + views.map((v) => nav('folder', v.name, v.f, true)).join('')
      : '') +
    (me.tags.length
      ? '<div class="group">Tags</div>' + me.tags.map((t) => nav('hash', t.tag, { tag: t.tag })).join('')
      : '') +
    `<div class="account"><button class="nav${inSettings() ? ' on' : ''}" id="account" title="Settings" aria-label="Settings"><b class="avatar">${esc(me.name.slice(0, 1).toUpperCase())}</b><span>${esc(me.name)}</span></button></div>`
  $('rail')
    .querySelectorAll('[data-nav]')
    .forEach((b) => (b.onclick = () => go(JSON.parse(b.dataset.nav))))
  $('account').onclick = openSettings
  $('rail').querySelector('.collapse').onclick = toggleRail
  icons()
}
function header(preferences) {
  $('heading').textContent = preferences ? 'Settings' : nameOf(filters)
  const tabs = $('segments')
  tabs.hidden = preferences
  if (!tabs.hidden) {
    tabs.innerHTML = [
      ['', 'All'],
      ['linkding', 'Links'],
      ['x', 'Posts'],
    ]
      .map(([v, l]) => `<button data-tab="${v}" aria-pressed="${(filters.source || '') === v}">${l}</button>`)
      .join('')
    tabs
      .querySelectorAll('button')
      .forEach((b) => (b.onclick = () => changeFilter('source', b.dataset.tab)))
  }
  document.querySelector('.search').hidden = preferences
  $('filter').hidden = preferences
  $('filter').classList.toggle(
    'active',
    !!(filters.media || filters.hidden || filters.kind === 'archived'),
  )
  $('search').value = filters.q || ''
}
function menu() {
  const toggle = (key, value, label, symbol) =>
    `<button class="item" data-key="${key}" data-value="${value}" aria-pressed="${filters[key] === value}">${icon(symbol)}<span>${label}</span><span class="tick">${icon('check')}</span></button>`
  pop.innerHTML = `<div class="label">Media</div><div class="segments">${[
    ['', 'All'],
    ['image', 'Images'],
    ['video', 'Videos'],
  ]
    .map(([v, l]) => `<button data-media="${v}" aria-pressed="${(filters.media || '') === v}">${l}</button>`)
    .join('')}</div><hr>${toggle('kind', 'archived', 'Archived', 'archive')}${toggle('hidden', '1', 'Hidden', 'eye-off')}<hr><button class="item" id="save">${icon('bookmark-plus')}<span>Save view…</span></button>`
  icons()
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
  if (value) next[key] = value
  else delete next[key]
  go(next)
}
const toTop = () => {
  panel.scrollTo(0, 0)
  scrollTo(0, 0)
}
function card(p) {
  const post = p.source === 'x'
  const host = hostOf(p.url)
  const when = short(p.savedAt || p.publishedAt)
  const label = post ? `${p.title} ${p.author || ''}: ${p.text || ''}` : p.title
  const media = p.media
    .map((m, i) => ({ ...m, i }))
    .filter((m) => m.preview)
    .slice(0, 4)
  const check = `<span class="check" aria-hidden="true">${icon('check')}</span>`
  const open = `<article tabindex="0" data-id="${p.id}" aria-label="${esc(label)}" class="${post ? 'post' : 'site'}`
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
    : `<h3>${esc(p.title)}</h3>${p.text ? `<p class="desc">${esc(p.text)}</p>` : ''}<div class="byline">${icon('link-2')}<span>${esc(host)}</span><time>${when}</time></div>`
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
  rail()
  header(preferences)
  if (pop.matches(':popover-open')) preferences ? pop.hidePopover() : menu()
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
    $('feed').innerHTML = ''
  }
  $('feed').insertAdjacentHTML('beforeend', result.items.map(card).join(''))
  if (result.items.length)
    for (const tile of Array.from($('feed').children).slice(-result.items.length)) {
      masonry.observe(tile)
      tile.querySelectorAll('.clip').forEach((clip) => clips.observe(clip))
    }
  if (!result.total) {
    const fresh = !me.sources.length && !me.counts.length
    $('feed').innerHTML = fresh
      ? `<div class="empty">${icon('plug')}<h2>Connect a source</h2><p>Bring in your bookmarks and posts from Settings.</p><button class="pill" id="empty">Open settings</button></div>`
      : `<div class="empty">${icon('search')}<h2>No matches</h2><p>Try another filter or search.</p></div>`
    if (fresh) $('empty').onclick = openSettings
  }
  icons()
  if (cursor) requestAnimationFrame(checkForMore)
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
function toggle(el, on = !selected.has(Number(el.dataset.id))) {
  const id = Number(el.dataset.id)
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
  $('bulk').innerHTML =
    `<span>${n} selected</span><button id="tag">${icon('hash')}Tag</button><button id="hide">${icon(filters.hidden ? 'eye' : 'eye-off')}${filters.hidden ? 'Restore' : 'Hide'}</button><button id="cancel" aria-label="Clear selection" title="Clear selection">${icon('x')}</button>`
  icons()
  const edit = async (data) => {
    await api('/edit', { ids: [...selected], ...data })
    await refresh()
  }
  $('tag').onclick = () => ask('Add a tag', 'New or existing tag', (add) => edit({ add }))
  $('hide').onclick = () => edit({ hidden: !filters.hidden })
  $('cancel').onclick = clearSelection
}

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

async function detail(id) {
  // A render that finishes after the dialog was closed must not reopen it.
  const reopen = modal.open ? closes : null
  await saveNote()
  const p = await api('/api/items/' + id)
  if (!p || (reopen !== null && reopen !== closes)) return
  const post = p.source === 'x'
  const stamp = p.savedAt || p.publishedAt
  const media = p.media
    .map((m, i) => {
      const src = '/api/items/' + id + '/media/' + i
      if (m.type === 'video' && m.preview)
        return `<video controls muted playsinline preload="none" ${m.preview ? `poster="${src}"` : ''} data-src="${src}"></video>`
      if (!m.preview) return ''
      return `<figure><img src="${src}" alt="${esc(m.alt)}"></figure>`
    })
    .join('')
  const text = p.text ? `<p class="detail-text">${esc(p.text)}</p>` : ''
  const quote = p.quote ? `<blockquote>${esc(p.quote)}</blockquote>` : ''
  const who = post
    ? `<b class="avatar">${esc((p.title || '?').charAt(0).toUpperCase())}</b><strong>${esc(p.title)}</strong><span class="muted handle">${esc(p.author)}</span>`
    : `${icon('link-2')}<strong>${esc(hostOf(p.url))}</strong>`
  modal.className = 'detail'
  modal.dataset.id = id
  modal.innerHTML = `<div class="dialog-head">${who}<time class="muted" title="${p.savedAt ? 'Saved' : 'Published'} ${date(stamp)}">${short(stamp)}</time><div class="spacer"></div><a class="pill" href="${url(p.url)}" target="_blank" rel="noreferrer"><span>Open</span>${icon('arrow-up-right')}</a><button class="icon" id="hideOne" aria-label="${p.hidden ? 'Restore' : 'Hide'}" title="${p.hidden ? 'Restore' : 'Hide'}">${icon(p.hidden ? 'eye' : 'eye-off')}</button><button class="icon" id="close" aria-label="Close" autofocus>${icon('x')}</button></div>
  <div class="dialog-body">${post ? text + quote + media : `<h2>${esc(p.title)}</h2>${media}${text}${quote}`}
  <div class="tags">${p.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}${p.labels.map((t, i) => `<button class="tag" data-remove="${i}" aria-label="Remove tag ${esc(t)}">${esc(t)}${icon('x')}</button>`).join('')}<input id="label" class="tag" maxlength="80" placeholder="Add tag" aria-label="Add a personal tag"></div>
  <textarea id="note" rows="2" placeholder="Add a private note" aria-label="Private note">${esc(p.note)}</textarea><p class="error" role="alert"></p></div>`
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
    await render()
  }
  detailVideos()
}
function step(direction) {
  const tiles = [...$('feed').querySelectorAll('article')]
  const next = tiles[tiles.findIndex((t) => t.dataset.id === modal.dataset.id) + direction]
  if (!next) return
  next.scrollIntoView({ block: 'nearest' })
  detail(Number(next.dataset.id))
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
  refresh()
}
const inSettings = () => new URLSearchParams(location.search).get('page') === 'settings'
function settings() {
  const page = $('settingsPage')
  const sources = ['linkding', 'x']
    .map((source) => {
      const c = me.sources.find((r) => r.source === source)
      const enabled = me.enabled.includes(source)
      const label = source === 'x' ? 'X Archive' : 'Linkding'
      const config = source === 'x' ? 'ARCHIVE_URL' : 'LINKDING_URL'
      let status = '',
        actions = ''
      if (c) {
        status = c.running
          ? 'Syncing…'
          : esc(c.message) + ' · ' + (c.last ? 'Synced ' + ago(c.last) : 'Not synced yet')
        actions = `<button class="pill" data-action="sync" ${c.running ? 'disabled' : ''}>Sync now</button><button class="pill" data-action="disconnect" ${c.running ? 'disabled' : ''}>Disconnect</button>`
      } else if (!enabled) status = 'Set ' + config + ' on the server to connect.'
      else {
        actions = `<input type="password" aria-label="${label} token" placeholder="${source === 'x' ? 'Archive read' : 'Linkding API'} token"><button class="pill" data-action="connect">Connect</button>`
      }
      return `<div class="setting" data-source="${source}"><div class="summary"><h3>${sourceIcon(source)}${label}</h3>${status ? '<p>' + status + '</p>' : ''}</div>${actions ? '<div class="row">' + actions + '</div>' : ''}</div>`
    })
    .join('')
  const section = (title, body, extra = '') =>
    `<section><div class="section-head"><h2>${title}</h2>${extra}</div>${body}</section>`
  page.innerHTML = `<div class="settings">${section('Connections', sources, `<button class="pill" id="status">${icon('refresh-cw')}Refresh</button>`)}${section(
    'Access',
    `<div class="setting"><div class="summary"><h3>${icon('key-round')}${'Model access'}</h3>
      <p>${esc(location.origin) + '/mcp · Read-only bearer token. ' + (me.xModels ? 'Includes X.' : 'X content excluded.')}</p></div>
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
        if (
          action === 'disconnect' &&
          !confirm('Remove this connection, its local items, notes, personal tags and copied media?')
        )
          return
        if (action === 'connect')
          await api('/connect', { source, token: el.querySelector('input').value.trim() })
        else await api('/source', { source, disconnect: action === 'disconnect' })
        await refresh()
      }),
  )
}
async function refresh() {
  me = await api('/me')
  if (!me) return
  fetched = Date.now()
  $('shell').hidden = false
  await render()
}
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
  else detail(Number(el.dataset.id))
}
$('feed').onkeydown = (e) => {
  if (e.target.tagName !== 'ARTICLE') return
  if (e.key === 'Enter') detail(Number(e.target.dataset.id))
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
refresh()
