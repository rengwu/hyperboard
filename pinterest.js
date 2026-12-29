import { Router } from 'express'
import { check, secret } from './store.js'

const api = 'https://api.pinterest.com/v5/'
const scope = 'user_accounts:read,boards:read,pins:read'
const expired = 'This Pinterest sign-in expired. Start again in Settings.'

export function pinterestOAuth(s, env, request) {
  const routes = Router()
  const pending = new Map()
  const redirect = new URL('/pinterest/callback', env.PUBLIC_URL)
  if (redirect.hostname === '127.0.0.1' && redirect.protocol === 'http:') redirect.hostname = 'localhost'
  const local = redirect.protocol === 'http:' && redirect.hostname === 'localhost'
  // Off by default: Pinterest blocks new apps from reading personal accounts. See docs/wiki/pinterest.md.
  const enabled = !!(env.PINTEREST_DIRECT === 'true' && env.PINTEREST_APP_ID && env.PINTEREST_APP_SECRET && (local || redirect.protocol === 'https:'))

  function clearFlow(owner) {
    clearTimeout(pending.get(owner)?.timer)
    pending.delete(owner)
  }

  routes.post('/disconnect', (req, res) => {
    clearFlow(req.owner)
    s.pinterestAuth(req.owner, null)
    res.json({})
  })
  if (!enabled) return { routes, enabled }

  routes.post('/start', (req, res) => {
    const owner = req.owner
    clearFlow(owner)
    const flow = { state: secret(), session: req.auth.digest, until: Date.now() + 600000 }
    flow.timer = setTimeout(() => pending.delete(owner), 600000).unref()
    pending.set(owner, flow)
    const params = new URLSearchParams({
      client_id: env.PINTEREST_APP_ID, redirect_uri: redirect.href,
      response_type: 'code', scope, state: flow.state,
    })
    res.json({ url: 'https://www.pinterest.com/oauth/?' + params })
  })

  // Pinterest returns to localhost even when the app is open on 127.0.0.1.
  // Keep the code in memory and give the initiating session a single-use ticket.
  function callback(req, res) {
    const { state, code, error } = req.query
    const flow = typeof state === 'string' && [...pending.values()].find(f => f.state === state)
    const valid = flow && flow.until > Date.now() && req.get('host') === redirect.host
    if (valid) {
      delete flow.state
      flow.ticket = secret()
      if (!error && typeof code === 'string' && code.length <= 2048) flow.code = code
    }
    const target = env.PUBLIC_URL + '/?page=settings#pinterest=' + (valid ? flow.ticket : 'expired')
    const title = !valid ? 'Sign-in expired' : flow.code ? 'Return to check read access' : 'Sign-in canceled'
    res.status(valid ? 200 : 400).type('html').send(`<!doctype html>
      <meta name="viewport" content="width=device-width,initial-scale=1">
      <title>Pinterest · Hyperboard</title><script src="/pinterest-return.js"></script>
      <link rel="stylesheet" href="/style.css">
      <main id="login"><div class="signin"><strong>Pinterest</strong>
      <p>${title}</p><a class="primary" href="${target}">Continue to Hyperboard</a></div></main>`)
  }

  async function call(path, options) {
    const response = await request(api + path, {
      ...options, signal: AbortSignal.timeout(15000), redirect: 'error', cache: 'no-store',
    }).catch(() => null)
    check(response, 'Couldn’t reach Pinterest. Try again later.')
    const data = await response.json().catch(() => null)
    if (!response.ok) {
      const label = { user_account: 'profile', boards: 'board list', pins: 'Pin list' }[path.split('?')[0]]
      const reason = response.status === 403 && label
        ? 'Pinterest denied access to the ' + label
        : label ? 'Pinterest could not read the ' + label : 'Pinterest authorization failed'
      const code = Number.isSafeInteger(data?.code) ? ', code ' + data.code : ''
      if (response.status === 403 && (data?.code === 6410 || data?.message === 'PINNER_DATA_ACCESS_DENIED'))
        check(false, 'Pinterest requires Pinner data access approval to read personal boards and Pins ' +
          '(HTTP 403' + code + '). Ask Pinterest to approve this app or switch to a business account.')
      const hint = response.status === 403 ? ' Check account and app permissions.'
        : response.status === 401 ? ' Sign in again.' : ' Try again later.'
      check(false, reason + ' (HTTP ' + response.status + code + ').' + hint)
    }
    check(data, 'Pinterest returned an incomplete response.')
    return data
  }
  async function exchange(params) {
    const auth = Buffer.from(env.PINTEREST_APP_ID + ':' + env.PINTEREST_APP_SECRET).toString('base64')
    const data = await call('oauth/token', {
      method: 'POST', headers: { Authorization: 'Basic ' + auth },
      body: new URLSearchParams({ ...params, continuous_refresh: 'true' }),
    })
    check(typeof data.access_token === 'string' && data.access_token && data.expires_in > 0,
      'Pinterest did not return a valid token.')
    return { access: data.access_token, refresh: data.refresh_token || params.refresh_token,
      expires: Date.now() + data.expires_in * 1000 }
  }
  async function probe(tokens) {
    const read = (path) => call(path, { headers: { Authorization: 'Bearer ' + tokens.access } })
    const profile = await read('user_account')
    check(profile.id || profile.username, 'Pinterest did not return an account.')
    const [boards, pins] = await Promise.all([read('boards?page_size=1'), read('pins?page_size=1')])
    check(Array.isArray(boards.items) && Array.isArray(pins.items), 'Pinterest did not return both lists.')
    return { username: profile.username, boards: profile.board_count, pins: profile.pin_count }
  }

  routes.post('/finish', async (req, res) => {
    const { owner, auth } = req
    const flow = pending.get(owner)
    check(flow?.ticket && flow.ticket === req.body?.ticket && flow.session === auth.digest &&
      flow.until > Date.now(), expired)
    delete flow.ticket
    try {
      check(flow.code, 'Sign-in canceled. Your connections are unchanged.')
      const tokens = await exchange({ grant_type: 'authorization_code', code: flow.code, redirect_uri: redirect.href })
      const account = await probe(tokens)
      check(pending.get(owner) === flow && flow.until > Date.now() &&
        s.get('SELECT 1 FROM keys WHERE digest=? AND expires>?', auth.digest, Date.now()), expired)
      s.pinterestAuth(owner, tokens)
      res.json(account)
    } finally {
      if (pending.get(owner) === flow) clearFlow(owner)
    }
  })

  routes.post('/check', async (req, res) => {
    const saved = s.pinterestAuth(req.owner)
    check(saved, 'Connect Pinterest first.')
    let tokens = saved
    if (saved.expires < Date.now() + 60000) {
      check(saved.refresh, 'Pinterest access expired. Sign in again.')
      tokens = await exchange({ grant_type: 'refresh_token', refresh_token: saved.refresh })
      check(s.pinterestAuth(req.owner)?.access === saved.access, 'Pinterest connection changed.')
      s.pinterestAuth(req.owner, tokens)
    }
    const account = await probe(tokens)
    check(s.pinterestAuth(req.owner)?.access === tokens.access, 'Pinterest connection changed.')
    res.json(account)
  })
  return { enabled, callback, routes }
}
