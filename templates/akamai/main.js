// Akamai EdgeWorker (onClientRequest): a Hibira waiting room in front of
// the paths the property's match rule sends to this EdgeWorker, for example
// /drop/*. Visitors without a valid pass go to the hosted queue page; when
// it's their turn they come back with ?hibira_pass=..., which is checked
// here and kept in an HttpOnly cookie.
//
// Set these property variables in Property Manager (make the secret ones
// Sensitive, so they never show in logs or responses):
//   PMUSER_HIBIRA_KEY              the app key
//   PMUSER_HIBIRA_ROOM             the room ID, for example presale
//   PMUSER_HIBIRA_SECRET           the app secret (Sensitive)
//   PMUSER_HIBIRA_PREVIOUS_SECRET  the old secret during a rotation (Sensitive, optional)
//   PMUSER_HIBIRA_LANG             optional, for example ja
import { crypto } from 'crypto';
import { Cookies, SetCookie } from 'cookies';

const WAIT_HOST = 'https://ws.hibira.io';
const PURPOSE = 'hibira-waitroom-pass.';
const enc = new TextEncoder();
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function b64urlBytes(s) {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  const out = [];
  let buf = 0;
  let bits = 0;
  for (let i = 0; i < s.length; i++) {
    buf = (buf << 6) | B64.indexOf(s[i]);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buf >> bits) & 0xff);
    }
  }
  return new Uint8Array(out);
}

async function verify(token, secrets, room, now) {
  if (typeof token !== 'string' || token.length > 1024) return null;
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0]) return null;
  const sig = b64urlBytes(parts[1]);
  if (!sig || sig.length !== 32) return null;
  let ok = false;
  for (const s of secrets) {
    const key = await crypto.subtle.importKey('raw', enc.encode(s), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    if (await crypto.subtle.verify('HMAC', key, sig, enc.encode(PURPOSE + parts[0]))) {
      ok = true;
      break;
    }
  }
  if (!ok) return null;
  let claims;
  try {
    claims = JSON.parse(new TextDecoder().decode(b64urlBytes(parts[0])));
  } catch (e) {
    return null;
  }
  if (!claims || claims.v !== 1 || typeof claims.exp !== 'number' || now >= claims.exp || claims.room !== room) return null;
  return claims;
}

function withoutPass(query) {
  const kept = (query || '').split('&').filter((p) => p && p.split('=')[0] !== 'hibira_pass');
  return kept.length ? '?' + kept.join('&') : '';
}

function passFrom(query) {
  for (const p of (query || '').split('&')) {
    const i = p.indexOf('=');
    if (i > 0 && p.slice(0, i) === 'hibira_pass') return decodeURIComponent(p.slice(i + 1));
  }
  return null;
}

export async function onClientRequest(request) {
  const appKey = request.getVariable('PMUSER_HIBIRA_KEY');
  const room = request.getVariable('PMUSER_HIBIRA_ROOM') || 'presale';
  const lang = request.getVariable('PMUSER_HIBIRA_LANG');
  const secrets = [request.getVariable('PMUSER_HIBIRA_SECRET'), request.getVariable('PMUSER_HIBIRA_PREVIOUS_SECRET')].filter(Boolean);
  const cookieName = 'hibira_wr_' + room;
  const now = Math.floor(Date.now() / 1000);
  const here = 'https://' + request.host + request.path + withoutPass(request.query);
  const noStore = ['no-store'];

  const fresh = passFrom(request.query);
  const fromQueue = fresh ? await verify(fresh, secrets, room, now) : null;
  if (fromQueue) {
    const c = new SetCookie({ name: cookieName, value: fresh, path: '/', maxAge: Math.max(0, fromQueue.exp - now), httpOnly: true, secure: true, sameSite: 'Lax' });
    request.respondWith(302, { location: [here], 'set-cookie': [c.toHeader()], 'cache-control': noStore }, '');
    return;
  }
  const cookie = new Cookies(request.getHeader('Cookie')).get(cookieName);
  if (cookie && (await verify(cookie, secrets, room, now))) return;

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    request.respondWith(403, { 'content-type': ['application/json'], 'cache-control': noStore }, '{"error":"waiting_room","message":"join the waiting room first"}');
    return;
  }
  let wait = WAIT_HOST + '/wait/' + encodeURIComponent(appKey) + '/' + encodeURIComponent(room) + '?return=' + encodeURIComponent(here);
  if (lang) wait += '&lang=' + encodeURIComponent(lang);
  request.respondWith(302, { location: [wait], 'cache-control': noStore }, '');
}
