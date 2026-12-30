import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import assert from 'node:assert/strict'

const demo = spawn(process.execPath, ['demo.js'], {
  env: { ...process.env, DEMO_PORT: '29440' },
  stdio: ['ignore', 'pipe', 'inherit'],
})
const ready = once(demo.stdout, 'data')
const browser = await chromium.launch()
try {
  const line = (await ready)[0].toString()
  const pass = line.trim().split(' ').pop()
  for (const width of [1280, 390]) {
    const p = await browser.newPage({ viewport: { width, height: 820 } })
    p.setDefaultTimeout(4000)
    const errors = []
    const phone = width === 390
    p.on('dialog', (d) => d.accept())
    p.on('pageerror', (e) => errors.push(e.message))
    const noOverflow = async () =>
      assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    const nav = async (selector) => {
      if (phone) await p.click('#menu')
      await p.click(selector)
    }
    await p.goto('http://127.0.0.1:29440')
    assert.equal(await p.title(), 'Hyperboard')
    await p.fill('#name', 'demo')
    await p.fill('#pass', pass)
    await p.click('.signin button')
    await p.waitForSelector('article')
    assert.equal(await p.locator('article').count(), 12)
    await noOverflow()
    await p.waitForSelector('article[style*="--rows"]')
    assert.equal(await p.locator('header #theme, header #settings, #back, #refresh').count(), 0)
    assert.equal(await p.isVisible('#segments'), true)

    const openSettings = async () => {
      if (phone) await p.click('#menu')
      const gap = await p
        .locator('aside > .nav')
        .evaluateAll(([a, b]) => b.getBoundingClientRect().top - a.getBoundingClientRect().bottom)
      assert.equal(gap, 4)
      await p.click('#account')
      await p.waitForSelector('#settingsPage .settings')
      assert(p.url().includes('page=settings'))
      assert.equal(await p.textContent('#heading'), 'Settings')
      assert(!(await p.isVisible('dialog')))
      assert(!(await p.isVisible('.search')))
      await noOverflow()
    }
    await openSettings()
    assert.equal(await p.locator('header nav').count(), 0)
    assert.deepEqual(await p.locator('#settingsPage h2').allTextContents(), ['Connections', 'Model access', 'Card style', 'General'])
    const checkDivider = async (selector) => {
      const fullWidth = await p.locator(selector).evaluate(row => {
        const line = getComputedStyle(row, '::before')
        return line.left === '0px' && line.right === '0px' && line.height === '1px'
      })
      assert(fullWidth, selector)
    }
    await p.hover('#connectionList [data-panel=linkding]')
    await checkDivider('#connectionList > :nth-child(2)')
    await checkDivider('#general .pref-row:nth-child(2)')
    const sharing = p.getByRole('switch', { name: 'Linkding' })
    assert(await sharing.isChecked())
    await Promise.all([p.waitForResponse(r => r.url().endsWith('/source')), sharing.uncheck()])
    await p.reload()
    assert.equal(await sharing.isChecked(), false)
    await p.click('[data-panel=linkding]')
    assert.match(await p.innerText('[data-access]'), /Off/)
    await p.click('[data-access]')
    assert(await sharing.evaluate(el => document.activeElement === el))
    await Promise.all([p.waitForResponse(r => r.url().endsWith('/source')), sharing.check()])
    await p.click('[data-panel=add]')
    await p.waitForSelector('#settingsDrawer[open]')
    assert.equal(await p.isVisible('#drawerBack'), false)
    assert.deepEqual(await p.locator('#drawerBody h3').allTextContents(), [
      'Ready to connect', 'Needs server setup',
    ])
    const raindrop = p.locator('#drawerBody summary').filter({ hasText: 'Raindrop' })
    await raindrop.press('Enter')
    await checkDivider('#drawerBody details[open]')
    assert.deepEqual(await p.locator('#drawerBody details[open] code').allTextContents(), [
      'RAINDROP_CLIENT_ID', 'RAINDROP_CLIENT_SECRET',
    ])
    assert(await p.locator('#drawerBody').evaluate(el => el.scrollWidth <= el.clientWidth))
    await raindrop.click()
    assert.equal(await p.locator('#drawerBody details[open]').count(), 0)
    await p.click('#drawerBody [data-panel=github]')
    await p.fill('#ghToken', 'temporary')
    await p.click('#drawerBack')
    await p.click('#drawerBody [data-panel=github]')
    assert.equal(await p.inputValue('#ghToken'), '')
    await p.keyboard.press('Escape')
    await p.waitForSelector('#settingsDrawer', { state: 'hidden' })
    assert.equal(await p.inputValue('#theme :checked'), 'system')
    await p.check('#theme [value=light]')
    await p.reload()
    await p.waitForSelector('#theme')
    assert(await p.locator('html').evaluate((el) => el.classList.contains('light')))
    await p.check('#theme [value=dark]')
    assert(await p.locator('html').evaluate((el) => el.classList.contains('dark')))
    await p.check('#theme [value=system]')
    assert.equal(await p.locator('html').getAttribute('class'), '')
    await nav('.nav[data-nav="{}"]')
    await p.waitForSelector('article')

    // Content types are one click away. Repository filters belong to Stars.
    await p.click('#segments [data-type="video"]')
    await p.waitForSelector('.empty')
    assert.equal(await p.getAttribute('[data-type="video"]', 'aria-pressed'), 'true')
    await p.click('#segments [data-type=""]')
    await p.waitForSelector('article')
    await p.click('#filter')
    await p.waitForSelector('#filters [data-key=hidden]')
    assert.equal(await p.locator('#fLanguage').count(), 0)
    await p.keyboard.press('Escape')
    await p.waitForSelector('#filters', { state: 'hidden' })

    await p.waitForFunction(() =>
      Array.from(document.querySelectorAll('.pictures img')).every((img) => img.complete),
    )
    await p.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
    const gaps = await p.evaluate(() => {
      const style = (selector) => getComputedStyle(document.querySelector(selector))
      return [
        parseFloat(style('.byline').columnGap),
        parseFloat(style('#feed').columnGap),
        parseFloat(style('#library').paddingLeft),
      ]
    })
    assert.deepEqual(gaps, [4, phone ? 12 : 16, phone ? 16 : 24])
    const tiles = await p
      .locator('article')
      .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()))
    const columns = new Map()
    for (const tile of tiles) {
      if (columns.has(tile.x)) assert(Math.abs(tile.top - columns.get(tile.x) - gaps[1]) < 1)
      columns.set(tile.x, tile.bottom)
    }
    assert.equal(columns.size, phone ? 2 : 4)

    // Selection: a modifier click selects without changing the tile's size.
    const tile = p.locator('article.media').first()
    const before = await tile.boundingBox()
    await tile.click({ modifiers: ['ControlOrMeta'] })
    await p.waitForSelector('#bulk:not([hidden])')
    assert.equal(await p.textContent('#bulk > span'), '1 selected')
    assert.equal((await tile.boundingBox()).height, before.height)
    await p.keyboard.press('Escape')
    await p.waitForSelector('#bulk', { state: 'hidden' })

    await p.click(phone ? '#menu' : '.collapse')
    await p.click(phone ? '.collapse' : '#menu')
    await p.press('body', 'Control+k')
    assert.equal(await p.evaluate(() => document.activeElement.id), 'search')

    // Detail: notes and personal tags save in place; arrows step through items.
    await p.click('article')
    await p.waitForSelector('dialog img')
    const first = await p.getAttribute('dialog', 'data-id')
    await p.fill('#note', 'personal note')
    await p.fill('#label', 'local')
    await p.press('#label', 'Enter')
    await p.waitForSelector('dialog button.tag:has-text("local")')
    await p.press('#label', 'Escape')
    await p.waitForSelector('dialog', { state: 'hidden' })
    await p.click('article')
    await p.waitForSelector('dialog[open]')
    assert.equal(await p.inputValue('#note'), 'personal note')
    assert.equal(await p.evaluate(() => document.activeElement.id), 'close')
    await p.keyboard.press('ArrowRight')
    await p.waitForFunction((id) => document.querySelector('dialog').dataset.id !== id, first)
    await p.keyboard.press('Escape')
    await p.waitForSelector('dialog', { state: 'hidden' })

    await p.fill('#search', 'local')
    await p.waitForSelector('#feed[data-total="1"]')
    await p.click('#filter')
    await p.click('#save')
    await p.fill('#ask input', 'Test view')
    await p.click('#ask button')
    await p.waitForSelector('dialog', { state: 'hidden' })
    assert.equal(await p.textContent('.nav.on span'), 'Test view')
    const viewId = new URL(p.url()).searchParams.get('view')
    assert.ok(viewId)
    assert.equal(await p.inputValue('#search'), '')
    assert.equal(await p.getAttribute('#search', 'placeholder'), 'Search Test view')
    const removeView = '[data-view="' + viewId + '"]'
    await nav('.nav[data-nav="{}"]')
    await p.waitForFunction(() => document.querySelector('#search').value === '')
    assert.equal(await p.textContent('.nav.on span'), 'All references')
    await openSettings()
    await p.click(removeView)
    await p.click('#cancelSetting')
    assert(await p.isVisible(removeView))
    await p.click(removeView)
    await p.click('#confirmSetting')
    await p.waitForSelector(removeView, { state: 'detached' })
    await p.click('[data-panel=token]')
    await p.click('#issue')
    await p.waitForSelector('#token')
    const firstToken = await p.inputValue('#token')
    assert(firstToken.length > 30)
    await p.click('#close')
    await p.click('[data-panel=token]')
    await p.click('#issue')
    await p.click('#confirmSetting')
    await p.waitForSelector('#token')
    assert.notEqual(await p.inputValue('#token'), firstToken)
    await p.click('#close')
    await p.click('[data-panel=token]')
    await p.click('#revoke')
    await p.click('#confirmSetting')
    await p.waitForSelector('[data-panel=token]:has-text("No token created")')
    await nav('.nav[data-nav="{}"]')
    await p.waitForSelector('article')
    await noOverflow()

    // A short first page fills automatically. Subsequent pages require scrolling.
    const requests = []
    const pages = '**/api/items?*'
    await p.route(pages, (route) => {
      const query = new URL(route.request().url()).searchParams
      const start = Number(query.get('cursor'))
      requests.push([query.get('q'), start])
      const end = start ? Math.min(start + 24, 50) : 1
      const items = Array.from({ length: end - start }, (_, i) => ({
        id: start + i + 1,
        source: 'x',
        title: 'Scroll test',
        text: 'A line of text\n'.repeat(10),
        media: [],
      }))
      return route.fulfill({ json: { items, total: 50, cursor: end < 50 ? String(end) : null } })
    })
    await p.fill('#search', 'scroll')
    await p.waitForSelector('article:nth-child(25)[style*="--rows"]')
    await p.locator('article').first().click({ modifiers: ['ControlOrMeta'] })
    for (const count of [49, 50]) {
      await p.locator('article').last().scrollIntoViewIfNeeded()
      await p.waitForSelector(`article:nth-child(${count})[style*="--rows"]`)
      assert(await p.evaluate(() => Math.max(scrollY, document.querySelector('main').scrollTop) > 0))
    }
    await p.locator('article').last().scrollIntoViewIfNeeded()
    assert.deepEqual(requests, [0, 1, 25, 49].map((start) => ['scroll', start]))
    assert.equal(await p.locator('article').count(), 50)
    assert.equal(await p.locator('article.selected').getAttribute('data-id'), '1')
    await p.unroute(pages)
    assert.deepEqual(errors, [])
    console.log('Browser passed', width)
    await p.close()
  }
} finally {
  demo.kill()
  await browser.close()
}
