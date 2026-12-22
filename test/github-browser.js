import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { githubFixture } from './github-fixture.js'

test('Stars cards, filters, archived README, personal edits and Local on desktop and mobile', async (t) => {
  const { base, cookie, s, connect, jobs, mock } = await githubFixture(t)
  await connect()
  await jobs.github.run(1)
  const browser = await chromium.launch()
  t.after(() => browser.close())
  for (const width of [1280, 390]) {
    const p = await browser.newPage({ viewport: { width, height: 820 }, reducedMotion: 'reduce' })
    p.setDefaultTimeout(7000)
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('request', (r) => {
      if (!r.url().startsWith(base + '/')) errors.push(r.url())
    })
    await p.context().addCookies([{ name: 'cp_collection', value: cookie, url: base }])
    const fits = async () =>
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await p.goto(base)
    await p.click('[data-tab=github]')
    await p.waitForSelector('article.repo.art img')
    assert.equal(await p.locator('article.repo').count(), 2)
    assert.equal(await p.locator('article.repo img').count(), 1)
    await fits()
    await p.click('#filter')
    await p.selectOption('#fLanguage', 'C++')
    await p.fill('#fTopic', 'notes')
    await p.press('#fTopic', 'Enter')
    await p.click('[data-repo-archived="0"]')
    await p.keyboard.press('Escape')
    await p.waitForSelector('#chips [data-clear=all]')
    assert.equal(await p.locator('article.repo').count(), 1)
    await p.reload()
    await p.waitForSelector('#chips [data-clear=topic]')
    await fits()
    await p.click('article.repo')
    await p.waitForSelector('dialog[open]')
    assert.match(await p.locator('dialog').textContent(), /Unicorns/)
    assert.equal(await p.locator('dialog img[src^="https:"]').count(), 0)
    await fits()
    await p.fill('#note', 'Offline reference ' + width)
    await p.click('#close')
    await p.waitForSelector('dialog[open]', { state: 'hidden' })
    await p.click('[data-clear=all]')
    await p.waitForSelector('article.repo:not(.art)')
    assert.deepEqual(errors, [])
    await p.close()
  }
  mock.rows = []
  await jobs.sync(1, 'github')
  await jobs.sync(1, 'github')
  await jobs.github.run(1)
  assert.equal(
    s.search(1, { source: 'local', language: 'C++', topic: 'notes' }, true).items[0].note,
    'Offline reference 390',
  )
  const p = await browser.newPage()
  p.setDefaultTimeout(5000)
  await p.context().addCookies([{ name: 'cp_collection', value: cookie, url: base }])
  await p.goto(base + '/?source=local')
  await p.click('article.repo')
  await p.waitForSelector('dialog[open] img')
  assert.ok(
    await p
      .locator('dialog img')
      .first()
      .evaluate(async (el) => {
        await el.decode()
        return el.naturalWidth > 0
      }),
  )
})

test('GitHub connection, permission review, progress, model toggle, renewal and disconnect', async (t) => {
  const { base, cookie, s, api, model, wait, jobs } = await githubFixture(t)
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const p = await browser.newPage({
    viewport: { width: 390, height: 830 },
    reducedMotion: 'reduce',
  })
  p.setDefaultTimeout(7000)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.context().addCookies([{ name: 'cp_collection', value: cookie, url: base }])
  await p.goto(base + '/?page=settings')
  const check = async () => {
    await p.fill('#ghToken', 'testToken')
    await p.click('#ghForm button[type=submit]')
    await p.waitForSelector('#ghAccount')
    assert.equal(await p.textContent('#ghAccount'), '@example')
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  }
  await check()
  assert.equal(s.source(1, 'github'), undefined)
  assert.equal(await p.isChecked('#ghDraftModels'), true)
  await p.click('#ghDraftModels')
  await p.click('[data-gh=connect]')
  await p.waitForSelector('#ghStatus')
  await wait()
  assert.equal(s.source(1, 'github').models, false)
  assert.equal((await api('/api/items/1', null, model)).status, 404)
  await p.reload()
  await p.waitForSelector('#ghStatus progress')
  await jobs.github.run(1)
  const enable = p.waitForResponse((r) => r.url() === base + '/source')
  await p.click('#ghModels')
  await enable
  assert.equal((await api('/api/items/1', null, model)).status, 200)
  await p.click('#ghRenew')
  await check()
  await p.click('[data-gh=connect]')
  await p.waitForSelector('#ghAccount', { state: 'hidden' })
  await wait()
  assert.equal(s.source(1, 'github').models, true)
  await p.click('[data-gh=disconnect]')
  await p.click('#keep')
  assert.ok(s.source(1, 'github'))
  await p.click('[data-gh=disconnect]')
  await p.click('#drop')
  await p.waitForSelector('#ghForm')
  assert.equal(s.source(1, 'github'), undefined)
  assert.deepEqual(errors, [])
})
