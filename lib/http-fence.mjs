import { readJson } from './http-json.mjs'

/**
 * The fence around the panel's loopback routes.
 *
 * Every route this plugin registers is reachable by anything that can send an
 * HTTP request to the host's port, and two of them are worth attacking: the
 * login route opens a real browser authorization, and the account route answers
 * with the signed-in account. So each request is checked before any work
 * happens. WebServer authenticates these routes before dispatch, and the
 * handler requires its admitted Peer to be a live owner. A local check also
 * requires a loopback Host, no cross-site fetch metadata, and a same-origin
 * Origin when one is sent.
 *
 * The local check is deliberately strict about the Host header. A `Host` naming
 * a LAN address is refused even though the socket is loopback, because a proxy
 * or a DNS-rebinding page can make that pairing happen.
 */

/** Whether a hostname is this machine's own loopback. */
function isLoopback(hostname) {
  if (hostname === 'localhost' || hostname === '[::1]' || hostname === '::1') return true
  const parts = hostname.split('.')
  // 127.0.0.0/8 only. Checking "four numeric parts" alone would admit any LAN
  // address, which is exactly what must never reach the login route.
  return parts.length === 4 && parts[0] === '127'
    && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)
}

/** Read one header from either a Headers instance or a plain object. */
function header(headers, wanted) {
  if (headers === undefined || headers === null) return undefined
  if (typeof headers.get === 'function') {
    const got = headers.get(wanted)
    return typeof got === 'string' ? got : undefined
  }
  const found = headers[wanted]
  return typeof found === 'string' ? found : undefined
}

/**
 * Build the refusal check for an authenticated WebServer handler.
 * @returns `(request, peer) => number | undefined` — a status to refuse with, or
 *   undefined to let the request through.
 */
export function makeFence() {
  return function refusal(request, peer) {
    if (peer?.principal?.kind !== 'owner' || peer.signal?.aborted !== false) return 403
    const headers = request === undefined || request === null ? undefined : request.headers
    const host = header(headers, 'host')
    if (host === undefined) return 403
    let hostUrl
    try {
      hostUrl = new URL('http://' + host)
    } catch {
      return 403
    }
    if (!isLoopback(hostUrl.hostname)) return 403
    if (header(headers, 'sec-fetch-site') === 'cross-site') return 403
    const origin = header(headers, 'origin')
    if (origin === undefined) return undefined
    try {
      return new URL(origin).host === hostUrl.host ? undefined : 403
    } catch {
      return 403
    }
  }
}

/** Write one JSON reply with the headers a loopback panel route needs. */
function send(response, code, payload) {
  const body = JSON.stringify(payload)
  response.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(Buffer.byteLength(body)),
    'cache-control': 'no-store',
  })
  response.end(body)
}

/** Wrap every panel route with authentication, the method check and body parse. */
export function routeHandler({ method, call, panel, refusal }) {
  return async (request, response, peer) => {
    try {
      const rejected = refusal(request, peer)
      if (rejected !== undefined) {
        send(response, rejected, { error: 'refused', status: rejected })
        return
      }
      if (request.method !== method) {
        response.writeHead(405, { allow: method })
        response.end()
        return
      }
      const url = new URL(request.url || '/', 'http://127.0.0.1')
      const body = method === 'POST' ? await readJson(request) : undefined
      send(response, 200, await call(panel, url, body))
    } catch (error) {
      send(response, 400, { error: error && error.message ? error.message : String(error) })
    }
  }
}
