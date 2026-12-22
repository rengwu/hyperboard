import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import sharp from 'sharp'
import express from 'express'
import { create } from './server.js'
import { password, secret, hash } from './store.js'
import { mediaPath } from './sync.js'

const dir = mkdtempSync(tmpdir() + '/hyperboard-')
process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
process.on('SIGINT', () => process.exit())
process.on('SIGTERM', () => process.exit())
const port = Number(process.env.DEMO_PORT || 4310)
const base = (n) => 'http://127.0.0.1:' + (port + n)
const pass = secret().slice(0, 16)
// Synthetic prints in a range of aspect ratios exercise the masonry and mosaic layouts.
async function art(i) {
  const repeat = (count, shape) => Array.from({ length: count }, (_, j) => shape(j)).join('')
  const [height, bg, fg, content] = [
    [
      600,
      '#111c42',
      '#a5c4ff',
      repeat(
        40,
        (j) => `<ellipse cx="380" cy="300" rx="317" ry="158" transform="rotate(${j * 4.5} 380 300)"/>`,
      ),
    ],
    [
      910,
      '#ff592d',
      '#ffeac3',
      repeat(
        19,
        (j) =>
          `<rect x="${-420 + j * 34}" y="${-40 + j * 32}" width="930" height="760" rx="${290 - j * 12}"/>`,
      ),
    ],
    [
      480,
      '#eadbc3',
      '#252326',
      repeat(17, (j) => `<circle cx="${120 + j * 32}" cy="245" r="${180 - j * 2}"/>`),
    ],
    [
      555,
      '#c9c4ff',
      '#403396',
      repeat(
        25,
        (j) =>
          `<path d="M-30 ${j * 15 + 92} C250 ${j * 21 - 300} 430 ${850 - j * 10} 800 ${j * 20 + 100}"/>`,
      ),
    ],
    [
      930,
      '#193b30',
      '#d2ed8c',
      repeat(
        20,
        (j) =>
          `<ellipse cx="380" cy="470" rx="${300 - j * 12}" ry="380" transform="rotate(${j * 7} 380 470)"/>`,
      ),
    ],
    [
      500,
      '#f9a5ba',
      '#ad2041',
      repeat(16, (j) => `<circle cx="${160 + j * 28}" cy="220" r="${128 + j * 8}"/>`),
    ],
    [
      420,
      '#201e23',
      '#ffb667',
      repeat(
        77,
        (j) =>
          `<path d="M${j * 10} 210 v${Math.sin(j / 8) * Math.cos(j / 4) * 190} M${j * 10} 210 v${-Math.sin(j / 8) * Math.cos(j / 4) * 190}"/>`,
      ),
    ],
    [
      720,
      '#c8dced',
      '#204568',
      '<text x="60" y="500" stroke="none" fill="#204568" font-family="Georgia, serif" font-size="435" letter-spacing="-38">Aa</text><path d="M0 500h760 M0 212h760 M0 310h760"/>',
    ],
    [
      660,
      '#fac72c',
      '#211e1b',
      repeat(
        7,
        (j) =>
          `<rect x="${78 + j * 50}" y="${50 + j * 50}" width="322" height="255" fill="${j % 2 ? '#211e1b' : '#fac72c'}"/>`,
      ),
    ],
    [860, '#4d38cc', '#c4bcff', repeat(20, (j) => `<path d="M${j * 40} -10 Q -50 430 ${j * 40} 870"/>`)],
    [
      480,
      '#cbdcac',
      '#116151',
      repeat(
        16,
        (j) => `<ellipse cx="380" cy="135" rx="60" ry="100" transform="rotate(${j * 22.5} 380 240)"/>`,
      ),
    ],
    [430, '#f6d4bd', '#f84d22', repeat(26, (j) => `<path d="M${j * 32} -20 L${760 - j * 32} 450"/>`)],
  ][i]
  return sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="760" height="${height}"><rect width="100%" height="100%" fill="${bg}"/><g stroke="${fg}" stroke-width="${i === 0 ? 2 : 5}" fill="none">${content}</g></svg>`,
    ),
  )
    .jpeg()
    .toBuffer()
}
const { app, s, jobs } = create({
  DATA_DIR: dir,
  APP_KEY: secret(),
  PUBLIC_URL: base(0),
  LINKDING_URL: base(2),
})
s.run('INSERT INTO users VALUES(1,?,?)', 'demo', password(pass))
const mock = express()
const names = [
  'Orbital studies',
  'Soft corners, sharp edges',
  'A guide to printing in two inks',
  'How we made the tide clock',
  'The field notebook',
  'A different kind of atlas',
  'The shape of sound',
  'Building a modular type scale',
  'Paper and process',
  'Rhythm in small spaces',
  'Patterns from the garden',
  'Drawing with constraints',
]
const sites = []
for (const [i, title] of names.entries()) {
  const url = 'https://example.com/' + i,
    time = new Date(Date.now() - i * 86400000).toISOString()
  if (i % 2 === 1) {
    const media = []
    mkdirSync(mediaPath(s, 1, 'x', ''), { recursive: true })
    const works = i === 5 ? [] : i === 11 ? [11, 5, 8] : [i]
    for (const work of works) {
      const key = hash(title + work)
      writeFileSync(mediaPath(s, 1, 'x', key), await art(work))
      media.push({ type: 'image', preview: key })
    }
    s.put(1, 'x', i, {
      title: ['June Ito', 'Studio North', 'Mira Lee'][i % 3],
      author: ['@june', '@north', '@mira'][i % 3],
      url,
      text: {
        1: 'Soft corners, sharp edges.',
        3: 'How we made the tide clock. Each line traces a day of water levels at the harbor.',
        5: 'A different kind of atlas. What would a map look like if you measured distance in sounds instead of miles?',
        7: 'Building a modular type scale, starting with two letters.',
        9: 'Rhythm in small spaces.',
        11: 'Drawing with constraints. Three studies from the same set of rules.',
      }[i],
      quote: i === 5 ? 'Draw the places you remember with your eyes closed.' : '',
      kinds: i % 3 ? ['like'] : ['bookmark'],
      tags: [],
      publishedAt: time,
      media,
    })
  } else
    sites.push({
      id: i,
      title,
      url,
      date_added: time,
      preview_image_url: base(2) + '/img/' + i,
      description: [
        'A series of geometric experiments in the browser.',
        'An illustrated guide to observing seasonal change.',
        'Techniques and notes from an independent workshop.',
      ][i % 3],
      tag_names: [['Creative coding', 'Field notes', 'Print'][i % 3]],
    })
}
mock.get('/img/:id', async (req, res) => res.type('jpeg').send(await art(+req.params.id)))
mock.get('/api/bookmarks/', (_, res) => res.json({ count: sites.length, results: sites, next: null }))
mock.get('/api/bookmarks/archived/', (_, res) => res.json({ count: 0, results: [], next: null }))
mock.listen(port + 2, '127.0.0.1')
s.source(1, 'linkding', { base: base(2), token: 'demo' })
await jobs.sync(1, 'linkding')
setInterval(jobs.tick, 30000).unref()
app.listen(port, '127.0.0.1', () => console.log('Hyperboard', base(0), 'User demo', 'Password', pass))
