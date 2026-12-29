import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { create } from '../server.js'
import { secret, password } from '../store.js'

assert(process.env.PINTEREST_ARCHIVE_DIR, 'Set PINTEREST_ARCHIVE_DIR to the archive checkout')
const { create: archive } = await import(pathToFileURL(resolve(process.env.PINTEREST_ARCHIVE_DIR, 'server.js')))
async function start(t, factory, options = {}) {
  const dir = mkdtempSync(tmpdir() + '/board-')
  const env = { APP_KEY: secret(), PUBLIC_URL: 'http://127.0.0.1', DATA_DIR: dir, ...options }
  const service = factory(env)
  const server = service.app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  env.PUBLIC_URL += ':' + server.address().port
  service.s.run('INSERT INTO users VALUES(1,?,?)', 'tester', password('test-password'))
  t.after(() => {
    server.close()
    server.closeAllConnections()
    service.s.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return { ...service, base: env.PUBLIC_URL }
}

test('Pinterest Archive to Hyperboard, private local search and board navigation', async t => {
  const a = await start(t, archive)
  const h = await start(t, create, { PINTEREST_ARCHIVE_URL: a.base })
  const board = '9123456789012345678'
  const name = 'Patterns & prints'
  const key = 'a'.repeat(64)
  const dir = a.s.dir + '/media/1/pinterest/'
  mkdirSync(dir, { recursive: true })
  writeFileSync(dir + key, await sharp({ create: { width: 20, height: 32, channels: 3,
    background: '#5544cc' } }).jpeg().toBuffer())
  a.s.run('INSERT INTO boards VALUES(1,?,?)', board, name)
  a.s.run("INSERT INTO boards VALUES(1,'2','Empty')")
  const pin = { title: 'Denim', text: 'woven', boardId: board, boardName: name, tags: [],
    url: 'https://www.pinterest.com/pin/123/', kinds: ['pin'],
    media: [{ type: 'image', alt: 'Blue', preview: key }] }
  a.s.put(1, 'pinterest', '123', pin)
  h.s.source(1, 'linkding', {})
  h.s.put(1, 'linkding', '1', { title: 'Blue poster', tags: [], media: [],
    kinds: ['bookmark'], url: 'https://example.org' })
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  const login = async base => {
    await page.goto(base)
    await page.fill('#name', 'tester')
    await page.fill('#pass', 'test-password')
    await page.click('form button')
  }
  await login(a.base)
  await page.click('#issue')
  await page.waitForSelector('#copy:not([hidden])')
  const token = await page.inputValue('#token')
  assert(token.length > 30)
  await login(h.base)
  await page.click('#account')
  await page.click('[data-panel=add]')
  await page.click('[data-panel=pinterest]')
  assert(await page.isChecked('#draftModels'))
  await page.uncheck('#draftModels')
  await page.fill('#connectSource input', token)
  await page.click('[data-source=pinterest] [data-action=connect]')
  await page.waitForSelector('[data-source=pinterest] [data-action=sync]')
  await page.click('#drawerClose')
  await page.click('#status')
  await page.waitForSelector('[data-tab=pinterest]')
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 810 })
    if (width === 390) await page.click('#menu')
    await page.click('[data-tab=pinterest]')
    await page.click('[data-picker=board]')
    await page.click('#options .nav:has-text("Patterns")')
    await page.waitForSelector('#feed[data-total="1"] img')
    assert.equal(await page.textContent('#heading'), 'Pinterest')
    assert.equal(await page.textContent('[data-clear=board] span'), 'Pinterest · ' + name)
    assert.equal(await page.getAttribute('[data-tab=pinterest]', 'aria-pressed'), 'true')
    await page.click('article')
    await page.waitForFunction(() => document.querySelector('dialog img')?.naturalWidth === 20)
    assert.equal(await page.getAttribute('dialog a', 'href'), pin.url)
    await page.click('#close')
    if (width === 390) await page.click('#menu')
    await page.click('.nav[data-nav="{}"]')
    await page.fill('#search', 'blue')
    await page.waitForURL(/q=blue/)
    await page.waitForSelector('#feed[data-total="2"]')
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  const api = (path, token) => fetch(h.base + path, { headers: { Authorization: 'Bearer ' + token } })
  const model = h.s.issue(1, 'model')
  const id = h.s.search(1, { q: 'patterns blue' }, true).items[0].id
  assert.equal((await (await api('/api/items?q=blue', model)).json()).total, 1)
  assert.equal((await api('/api/items/' + id, model)).status, 404)
  assert.equal((await api('/api/items/' + id + '/media/0', model)).status, 404)
  await page.click('#menu')
  await page.click('#account')
  const access = page.locator('[data-models=pinterest]')
  assert.equal(await access.isChecked(), false)
  await Promise.all([page.waitForResponse(r => r.url() === h.base + '/source'), access.check()])
  assert.equal((await (await api('/api/items?q=blue', model)).json()).total, 2)
  assert.equal((await api('/api/items/' + id + '/media/0', model)).status, 200)
  h.s.edit(1, [id], { add: 'favorite' })
  a.s.put(1, 'pinterest', '123', { ...pin, title: 'Changed' })
  await h.jobs.sync(1, 'pinterest')
  assert.equal(h.s.search(1, { tag: 'favorite' }, true).items[0].title, 'Changed')
  a.s.put(1, 'pinterest', '123', null, true)
  await h.jobs.sync(1, 'pinterest')
  assert.equal(h.s.search(1, { source: 'pinterest' }, true).total, 0)
  assert.deepEqual(errors, [])
})
