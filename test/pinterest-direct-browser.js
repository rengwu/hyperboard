import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { fixture } from './pinterest-direct-fixture.js'

test('Pinterest sign-in from Settings on desktop and mobile', async t => {
  const { base, cookie, mock } = await fixture(t)
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const p = await browser.newPage()
  p.setDefaultTimeout(5000)
  const errors = []
  p.on('pageerror', e => errors.push(e.message))
  await p.context().addCookies([{ name: 'cp_collection', url: base, value: cookie }])
  await p.route('https://www.pinterest.com/oauth/**', async route => {
    const params = new URL(route.request().url()).searchParams
    const location = params.get('redirect_uri') + '?code=alice&state=' + params.get('state')
    await route.fulfill({ status: 302, headers: { location } })
  })
  await p.goto(base + '/?page=settings')
  await p.click('[data-panel=add]')
  await p.click('[data-panel=pinterestDirect]')
  async function consent() {
    await p.click('#connectPinterest')
    await p.waitForSelector('a.primary')
    assert.equal(new URL(p.url()).hostname, 'localhost')
    assert.equal(new URL(p.url()).search, '')
    await p.click('a.primary')
    await p.waitForSelector('#pinterestResult')
    assert.equal(p.url(), base + '/?page=settings')
  }
  mock.code = 6410
  mock.deny = 'boards'
  await consent()
  await p.waitForSelector('#pinterestResult .error')
  assert.match(await p.innerText('#pinterestResult'), /Pinner data access approval.*HTTP 403, code 6410/)
  mock.deny = null
  await p.setViewportSize({ width: 375, height: 720 })
  await consent()
  await p.getByText('@alice · 3 boards · 46 Pins').waitFor()
  assert.equal(await p.locator('[data-models=pinterestDirect]').count(), 0)
  assert.equal(await p.locator('#drawerBody').evaluate(el => el.scrollWidth <= el.clientWidth), true)
  await p.click('#checkPinterest')
  await p.getByText('@alice · 3 boards · 46 Pins').waitFor()
  await p.click('#disconnectPinterest')
  await p.click('#confirmSetting')
  await p.click('[data-panel=add]')
  await p.waitForSelector('#drawerBody [data-panel=pinterestDirect]')
  assert.deepEqual(errors, [])
})
