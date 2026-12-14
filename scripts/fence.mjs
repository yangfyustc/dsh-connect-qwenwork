/** Exercise the panel fence in the installed DSH's real Cordis plugin scope. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { makeFence, routeHandler } from '../lib/http-fence.mjs'

const require = createRequire(process.env.DSH_INSTALL_DIR
  ? join(process.env.DSH_INSTALL_DIR, 'package.json')
  : import.meta.url)
const { Context } = await import(pathToFileURL(require.resolve('@deepseek-ai/cordis')).href)

const owner = { principal: { kind: 'owner' }, signal: new AbortController().signal }
const request = (headers = {}) => ({ headers: { host: '127.0.0.1:54580', ...headers } })

test('the panel fence admits only live owners with local same-origin requests', async (t) => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  let refusal
  await ctx.plugin({
    name: 'qwenwork-fence-regression',
    apply(child) {
      refusal = makeFence(child)
    },
  })

  const cases = [
    ['loopback owner', request(), owner, undefined],
    ['same-origin owner', request({ origin: 'http://127.0.0.1:54580', 'sec-fetch-site': 'same-origin' }), owner, undefined],
    ['IPv6 loopback owner', request({ host: '[::1]:54580' }), owner, undefined],
    ['localhost owner', request({ host: 'localhost:54580' }), owner, undefined],
    ['missing Peer', request(), undefined, 403],
    ['null Peer', request(), null, 403],
    ['non-owner Peer', request(), { ...owner, principal: { kind: 'anonymous' } }, 403],
    ['aborted owner', request(), { ...owner, signal: AbortSignal.abort() }, 403],
    ['owner without lifetime', request(), { principal: { kind: 'owner' } }, 403],
    ['cross-site fetch', request({ 'sec-fetch-site': 'cross-site' }), owner, 403],
    ['foreign Origin', request({ origin: 'https://example.invalid' }), owner, 403],
    ['foreign port', request({ origin: 'http://127.0.0.1:54581' }), owner, 403],
    ['LAN Host', request({ host: '192.168.1.2:54580' }), owner, 403],
    ['missing Host', { headers: {} }, owner, 403],
    ['malformed Host', request({ host: '[' }), owner, 403],
    ['malformed Origin', request({ origin: 'not a URL' }), owner, 403],
    ['Headers object', { headers: new Headers({ host: '127.0.0.1:54580' }) }, owner, undefined],
  ]
  for (const [label, input, peer, expected] of cases) {
    await t.test(label, () => assert.equal(refusal(input, peer), expected))
  }
})

test('the panel handler passes its admitted Peer to the fence before running work', async (t) => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  let handler
  let calls = 0
  await ctx.plugin({
    name: 'qwenwork-panel-route-regression',
    apply(child) {
      handler = routeHandler({
        method: 'GET',
        refusal: makeFence(child),
        call: () => { calls++; return { ok: true } },
      })
    },
  })

  for (const [label, input, peer, expected] of [
    ['owner', request(), owner, 200],
    ['missing Peer', request(), undefined, 403],
    ['non-owner', request(), { ...owner, principal: { kind: 'anonymous' } }, 403],
    ['aborted owner', request(), { ...owner, signal: AbortSignal.abort() }, 403],
    ['cross-site', request({ 'sec-fetch-site': 'cross-site' }), owner, 403],
  ]) {
    await t.test(label, async () => {
      let code
      let body
      const before = calls
      await handler({ method: 'GET', url: '/status', ...input }, {
        writeHead(value) { code = value },
        end(value) { body = value },
      }, peer)
      assert.equal(code, expected)
      assert.equal(calls - before, expected === 200 ? 1 : 0)
      assert.deepEqual(JSON.parse(body), expected === 200 ? { ok: true } : { error: 'refused', status: 403 })
    })
  }
})
