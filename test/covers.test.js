import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync } from 'node:fs'
import sharp from 'sharp'
import { raindropFixture, save } from './raindrop-fixture.js'
import { fetchPublic, pageImage, publicAddress } from '../covers.js'

const picture = (width = 600, height = 300, background = '#336699') =>
  sharp({ create: { width, height, channels: 3, background } }).png().toBuffer()

test('Links cannot reach private addresses, odd ports or other protocols', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '100.64.0.1', '169.254.169.254', '172.20.0.1', '192.168.1.1',
    '0.0.0.0', '::1', '::ffff:127.0.0.1', 'fd00::1', 'fe80::1', '64:ff9b::7f00:1', '2002:7f00:1::', 'nonsense'])
    assert.equal(publicAddress(ip), false, ip)
  for (const ip of ['1.1.1.1', '2606:4700::1111']) assert.equal(publicAddress(ip), true, ip)
  for (const url of ['http://127.0.0.1/', 'http://localhost/', 'http://[::1]/', 'http://2130706433/', 'http://0x7f.1/',
    'https://example.org:8443/', 'file:///etc/passwd', 'https://user:pass@example.org/'])
    await assert.rejects(fetchPublic(url, { accept: '*/*', max: 100 }), /refused|Unsupported/, url)
})

test('Page previews read common meta tags and resolve relative links', () => {
  const at = html => pageImage(html, 'https://example.org/a/page')
  assert.equal(at(`<meta content='/p.png?a=1&amp;b=2' property="og:image">`), 'https://example.org/p.png?a=1&b=2')
  assert.equal(at('<META name=twitter:image content=x.jpg>'), 'https://example.org/a/x.jpg')
  assert.equal(at('<meta name="twitter:image" content="t.png"><meta property="og:image" content="o.png">'),
    'https://example.org/a/o.png')
  assert.equal(at('<meta property="og:title" content="a > b"><p>none</p>'), null)
})

test('Covers are used first, dead ones fall back to the page, and results survive syncs', async t => {
  const f = await raindropFixture(t)
  const { mock, s, sync, connect, json, api } = f
  const page = image => `<meta property="og:image" content="${image}">`
  mock.rows = [
    save(1, 1, { cover: 'https://img.test/good.png' }),
    save(2, 1, { cover: 'https://img.test/dead.png' }),
    save(3, 1, { cover: 'https://img.test/icon.png' }),
    save(4, 1),
  ]
  Object.assign(mock.web, {
    'https://img.test/good.png': await picture(),
    'https://example.org/2': page('/two.png'),
    'https://example.org/two.png': await picture(1600, 800),
    'https://img.test/icon.png': await picture(32, 32),
    'https://example.org/3': '<p>nothing here</p>',
    'https://example.org/4': page('https://img.test/vector.svg'),
    'https://img.test/vector.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300"/>',
  })
  await connect()
  const media = async () => Object.fromEntries((await json('/api/items?source=raindrop')).items.map(i => [i.title, i.media.length]))
  const expected = { 'Reading 1': 1, 'Reading 2': 1, 'Reading 3': 0, 'Reading 4': 0 }
  assert.deepEqual(await media(), expected)
  assert.ok(!mock.fetched.includes('https://example.org/1'))
  const item = (await json('/api/items?source=raindrop')).items.find(i => i.title === 'Reading 2')
  const response = await api('/api/items/' + item.id + '/media/0')
  assert.equal(response.headers.get('content-type'), 'image/jpeg')
  assert.equal((await sharp(Buffer.from(await response.arrayBuffer())).metadata()).width, 960)
  // Neither finished previews nor recent failures are requested again.
  const count = mock.fetched.length
  await sync()
  assert.equal(mock.fetched.length, count)
  assert.deepEqual(await media(), expected)
  // A new cover replaces the old file, and failures retry once due.
  mock.rows[0].cover = 'https://img.test/new.png'
  mock.web['https://img.test/new.png'] = await picture(640, 480, '#aa3344')
  mock.web['https://example.org/3'] = page('https://img.test/new.png')
  s.run('UPDATE covers SET due=0')
  await sync()
  assert.deepEqual(await media(), { ...expected, 'Reading 3': 1 })
  await sync()
  const dir = s.dir + '/media/1/raindrop/'
  assert.equal(readdirSync(dir).length, 3)
  await api('/source', { source: 'raindrop', disconnect: true })
  assert.equal(s.get('SELECT count(*) n FROM covers').n, 0)
  assert.equal(existsSync(dir), false)
})
