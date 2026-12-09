// Server side of Hibira waiting rooms: check the pass a visitor brings back
// from the waiting room, and send visitors without one to the queue.
// Uses only Web Crypto and URL, so it runs in Cloudflare Workers, Vercel and
// Next.js middleware, Deno, Bun and Node 18+.

const enc = new TextEncoder();
const PURPOSE = 'hibira-waitroom-pass';
const DEFAULT_HOST = 'https://ws.hibira.io';
const keys = new Map();

function b64urlToBytes(s) {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]*$/.test(s)) return null;
  const pad = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  try {
    const bin = atob(pad);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function hmacKey(secret) {
  let k = keys.get(secret);
  if (!k) {
    k = crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    if (keys.size > 16) keys.clear();
    keys.set(secret, k);
  }
  return k;
}

/**
 * Verifies a waiting room pass. Returns its claims, or null when the pass
 * is missing, forged, expired, or for another room or app.
 */
export async function verifyPass(pass, { secret, room, appId, now = Date.now() } = {}) {
  if (!secret) throw new Error('verifyPass: secret is required');
  if (typeof pass !== 'string' || pass.length > 1024) return null;
  const dot = pass.indexOf('.');
  if (dot < 1) return null;
  const payload = pass.slice(0, dot);
  const sig = b64urlToBytes(pass.slice(dot + 1));
  if (!sig || sig.length !== 32) return null;
  const secrets = Array.isArray(secret) ? secret : [secret];
  let ok = false;
  for (const s of secrets) {
    if (await crypto.subtle.verify('HMAC', await hmacKey(s), sig, enc.encode(PURPOSE + '.' + payload))) {
      ok = true;
      break;
    }
  }
  if (!ok) return null;
  let claims;
  try {
    claims = JSON.parse(new TextDecoder().decode(b64urlToBytes(payload)));
  } catch {
    return null;
  }
  if (!claims || claims.v !== 1 || typeof claims.exp !== 'number') return null;
  if (now / 1000 >= claims.exp) return null;
  if (room !== undefined && claims.room !== room) return null;
  if (appId !== undefined && claims.app !== appId) return null;
  const out = { appId: claims.app, room: claims.room, number: claims.n, ticketId: claims.tid, issuedAt: claims.iat, expiresAt: claims.exp };
  if (typeof claims.sub === 'string') out.userId = claims.sub;
  return out;
}

/**
 * Signs a user token for rooms with one place per signed-in customer: the
 * same userId gets the same place in every browser. userId is 1 to 128
 * characters without "."; ttlSeconds is at most 7 days.
 */
export async function signUser({ secret, room, userId, ttlSeconds = 3600, now = Date.now() } = {}) {
  const id = String(userId ?? '');
  if (!id || id.length > 128 || id.includes('.')) throw new Error('signUser: userId must be 1 to 128 characters without "."');
  const exp = Math.floor(now / 1000) + Math.min(Math.max(1, Math.floor(ttlSeconds)), 7 * 24 * 3600);
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode('hibira-waitroom-user.' + room + '.' + id + '.' + exp)));
  return id + '.' + exp + '.' + Array.from(sig, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Signs a one-time invite for a room: an access code of its own for one
 * guest, which skips the line (kind 'skip') or lets them into an
 * invite-only line (kind 'join'). inviteId is 1 to 128 characters without
 * "." (an order or guest ID); ttlSeconds is at most 30 days. Send it as
 * `code` in waitingRoomUrl or joinWaitingRoom.
 */
export async function signInvite({ secret, room, inviteId, kind = 'skip', ttlSeconds = 7 * 24 * 3600, now = Date.now() } = {}) {
  const id = String(inviteId ?? '');
  if (!id || id.length > 128 || id.includes('.')) throw new Error('signInvite: inviteId must be 1 to 128 characters without "."');
  if (kind !== 'skip' && kind !== 'join') throw new Error('signInvite: kind must be "skip" or "join"');
  const exp = Math.floor(now / 1000) + Math.min(Math.max(1, Math.floor(ttlSeconds)), 30 * 24 * 3600);
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode('hibira-waitroom-invite.' + room + '.' + id + '.' + kind + '.' + exp)));
  return id + '.' + kind + '.' + exp + '.' + Array.from(sig, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** The hosted waiting page address for a room. */
export function waitingRoomUrl({ appKey, room, returnUrl, host = DEFAULT_HOST, lang, user, code } = {}) {
  const u = new URL('/wait/' + encodeURIComponent(appKey) + '/' + encodeURIComponent(room), host);
  if (returnUrl) u.searchParams.set('return', String(returnUrl));
  if (lang) u.searchParams.set('lang', lang);
  if (user) u.searchParams.set('user', user);
  if (code) u.searchParams.set('code', code);
  return u.toString();
}

const probes = new Map();

/**
 * Whether the waiting page answers, for failOpen. One probe per room is
 * shared by concurrent requests and remembered for a few seconds, so a busy
 * site sends at most one probe per room every cacheSeconds.
 */
export async function queueReachable({ appKey, room, host = DEFAULT_HOST, timeoutMs = 1500, cacheSeconds = 15, fetchImpl = fetch, now = Date.now() } = {}) {
  const key = host + '|' + appKey + '|' + room;
  const hit = probes.get(key);
  if (hit && (hit.pending || hit.until > now)) return hit.pending || hit.ok;
  const url = new URL('/waitroom/' + encodeURIComponent(appKey) + '/' + encodeURIComponent(room), host).toString();
  const pending = (async () => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, { method: 'GET', signal: ctl.signal, headers: { accept: 'application/json' } });
      if (res.body && typeof res.body.cancel === 'function') res.body.cancel().catch(() => {});
      return res.status < 500;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  })();
  probes.set(key, { pending });
  const ok = await pending;
  if (probes.size > 256) probes.clear();
  probes.set(key, { ok, until: Date.now() + cacheSeconds * 1000 });
  return ok;
}

function failOpenOptions(opts) {
  const f = opts.failOpen;
  if (!f) return null;
  return f === true ? {} : f;
}

function readCookie(header, name) {
  if (!header) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

/**
 * Decides what to do with a request, independent of the framework.
 * Returns { action: 'allow', claims } | { action: 'redirect', location, setCookie? } | { action: 'deny' }.
 * With failOpen, a visitor without a pass is let through
 * ({ action: 'allow', claims: null, failOpen: true }) when the waiting page
 * does not answer, so an outage between the site and Hibira never blocks it.
 */
export async function decide({ url, method = 'GET', cookie }, opts) {
  const { appKey, room, host, lang, cookieName = 'hibira_wr_' + opts.room } = opts;
  const u = new URL(url);
  const fromQueue = u.searchParams.get('hibira_pass');
  if (fromQueue) {
    u.searchParams.delete('hibira_pass');
    const claims = await verifyPass(fromQueue, opts);
    if (claims) {
      const maxAge = Math.max(0, Math.floor(claims.expiresAt - Date.now() / 1000));
      const secure = u.protocol === 'https:' ? '; Secure' : '';
      return {
        action: 'redirect',
        location: u.toString(),
        setCookie: `${cookieName}=${fromQueue}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`,
        claims,
      };
    }
  }
  const claims = await verifyPass(readCookie(cookie, cookieName), opts);
  if (claims) return { action: 'allow', claims };
  const fo = failOpenOptions(opts);
  if (fo && !(await queueReachable({ appKey, room, host, ...fo }))) {
    if (typeof fo.onFailOpen === 'function') {
      try {
        fo.onFailOpen({ room, url: u.toString() });
      } catch {}
    }
    return { action: 'allow', claims: null, failOpen: true };
  }
  if (method !== 'GET' && method !== 'HEAD') return { action: 'deny' };
  return { action: 'redirect', location: waitingRoomUrl({ appKey, room, host, lang, returnUrl: u.toString() }) };
}

/**
 * Fetch-style guard for Cloudflare Workers, Vercel/Next.js middleware, Deno
 * and Bun. Returns null to let the request through, or a Response
 * (redirect to the queue, or 403 for a non-GET without a pass).
 */
export async function protect(request, opts) {
  const d = await decide({ url: request.url, method: request.method, cookie: request.headers.get('cookie') }, opts);
  if (d.action === 'allow') return null;
  if (d.action === 'deny') {
    return new Response(JSON.stringify({ error: 'waiting_room', message: 'join the waiting room first' }), {
      status: 403,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    });
  }
  const headers = new Headers({ location: d.location, 'cache-control': 'no-store' });
  if (d.setCookie) headers.append('set-cookie', d.setCookie);
  return new Response(null, { status: 302, headers });
}

/** Express / Connect middleware. */
export function expressWaitingRoom(opts) {
  return function hibiraWaitingRoom(req, res, next) {
    const proto = req.protocol || (req.socket && req.socket.encrypted ? 'https' : 'http');
    const url = proto + '://' + req.headers.host + (req.originalUrl || req.url);
    decide({ url, method: req.method, cookie: req.headers.cookie }, opts).then((d) => {
      if (d.action === 'allow') {
        req.hibiraPass = d.claims;
        return next();
      }
      res.setHeader('Cache-Control', 'no-store');
      if (d.action === 'deny') {
        res.statusCode = 403;
        res.setHeader('Content-Type', 'application/json');
        return res.end(JSON.stringify({ error: 'waiting_room', message: 'join the waiting room first' }));
      }
      if (d.setCookie) res.setHeader('Set-Cookie', d.setCookie);
      res.statusCode = 302;
      res.setHeader('Location', d.location);
      res.end();
    }, next);
  };
}

function nodeUrl(protocol, host, path) {
  return (protocol || 'http') + '://' + host + path;
}

const DENY_BODY = JSON.stringify({ error: 'waiting_room', message: 'join the waiting room first' });

/**
 * Fastify onRequest hook: fastify.addHook('onRequest', fastifyWaitingRoom(opts)),
 * or put it on the routes a room protects with { onRequest: ... }.
 * Inside the handler, request.hibiraPass holds the pass.
 */
export function fastifyWaitingRoom(opts) {
  return async function hibiraWaitingRoom(request, reply) {
    const url = nodeUrl(request.protocol, request.headers.host, request.url);
    const d = await decide({ url, method: request.method, cookie: request.headers.cookie }, opts);
    if (d.action === 'allow') {
      request.hibiraPass = d.claims;
      return;
    }
    reply.header('cache-control', 'no-store');
    if (d.action === 'deny') return reply.code(403).type('application/json').send(DENY_BODY);
    if (d.setCookie) reply.header('set-cookie', d.setCookie);
    return reply.code(302).header('location', d.location).send();
  };
}

/** Koa middleware: app.use(koaWaitingRoom(opts)). ctx.state.hibiraPass holds the pass. */
export function koaWaitingRoom(opts) {
  return async function hibiraWaitingRoom(ctx, next) {
    const d = await decide({ url: ctx.href, method: ctx.method, cookie: ctx.get('cookie') }, opts);
    if (d.action === 'allow') {
      ctx.state.hibiraPass = d.claims;
      return next();
    }
    ctx.set('Cache-Control', 'no-store');
    if (d.action === 'deny') {
      ctx.status = 403;
      ctx.type = 'application/json';
      ctx.body = DENY_BODY;
      return;
    }
    if (d.setCookie) ctx.append('Set-Cookie', d.setCookie);
    ctx.status = 302;
    ctx.set('Location', d.location);
  };
}
