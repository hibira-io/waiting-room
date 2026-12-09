// Runs the edge templates against stand-ins for their platforms.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import * as nodeCrypto from 'node:crypto';
import { readFile, writeFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const SECRET = 'app-secret';
function sign(claims, secret = SECRET) {
  const p = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return p + '.' + createHmac('sha256', secret).update('hibira-waitroom-pass.' + p).digest('base64url');
}
const fresh = (room = 'presale') => {
  const now = Math.floor(Date.now() / 1000);
  return sign({ v: 1, app: '1', room, n: 7, tid: 't7', iat: now, exp: now + 600 });
};

async function loadCloudFront(kv) {
  let src = await readFile(new URL('../templates/cloudfront/waiting-room.js', import.meta.url), 'utf8');
  src = src.replace("import cf from 'cloudfront';", '').replace("import crypto from 'crypto';", '');
  src = src.replace("'REPLACE_WITH_KEY_VALUE_STORE_ID'", "'kvs-1'").replace("'REPLACE_WITH_APP_KEY'", "'app-key'");
  const cf = { kvs: (id) => ({ get: async (k) => { assert.equal(id, 'kvs-1'); if (!(k in kv)) throw new Error('key not found'); return kv[k]; } }) };
  return new Function('cf', 'crypto', 'Buffer', src + '\nreturn handler;')(cf, nodeCrypto, Buffer);
}

function cfEvent({ uri = '/drop/1', qs = {}, cookies = {}, method = 'GET' } = {}) {
  const querystring = {};
  for (const [k, v] of Object.entries(qs)) querystring[k] = { value: v };
  const c = {};
  for (const [k, v] of Object.entries(cookies)) c[k] = { value: v };
  return { request: { method, uri, querystring, headers: { host: { value: 'shop.example.com' } }, cookies: c } };
}

test('cloudfront function', async () => {
  const handler = await loadCloudFront({ hibira_secret: SECRET });
  const none = await handler(cfEvent({ qs: { a: 'b' } }));
  assert.equal(none.statusCode, 302);
  assert.equal(none.headers.location.value, 'https://ws.hibira.io/wait/app-key/presale?return=https%3A%2F%2Fshop.example.com%2Fdrop%2F1%3Fa%3Db');
  assert.equal((await handler(cfEvent({ method: 'POST' }))).statusCode, 403);

  const pass = fresh();
  const back = await handler(cfEvent({ qs: { a: 'b', hibira_pass: pass } }));
  assert.equal(back.statusCode, 302);
  assert.equal(back.headers.location.value, 'https://shop.example.com/drop/1?a=b');
  assert.equal(back.cookies.hibira_wr_presale.value, pass);
  assert.match(back.cookies.hibira_wr_presale.attributes, /^Path=\/; Max-Age=\d+; HttpOnly; SameSite=Lax; Secure$/);

  const req = cfEvent({ cookies: { hibira_wr_presale: pass } });
  assert.equal(await handler(req), req.request);
  for (const bad of [fresh('other'), sign({ v: 1, room: 'presale', exp: 9e9 }, 'nope'), 'a.b.c', pass.slice(0, -2)]) {
    assert.equal((await handler(cfEvent({ cookies: { hibira_wr_presale: bad } }))).statusCode, 302, bad);
  }

  const rotated = await loadCloudFront({ hibira_secret: 'new-secret', hibira_previous_secret: SECRET });
  const r = cfEvent({ cookies: { hibira_wr_presale: pass } });
  assert.equal(await rotated(r), r.request);
});

test('netlify edge function', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wr-netlify-'));
  const src = (await readFile(new URL('../templates/netlify/netlify/edge-functions/waiting-room.js', import.meta.url), 'utf8'))
    .replace("'@hibira-io/waiting-room/server'", JSON.stringify(new URL('../server.js', import.meta.url).href));
  await writeFile(join(dir, 'fn.mjs'), src);
  const env = { HIBIRA_KEY: 'app-key', HIBIRA_SECRET: SECRET, HIBIRA_ROOM: 'presale' };
  globalThis.Netlify = { env: { get: (k) => env[k] } };
  const { default: fn, config } = await import(pathToFileURL(join(dir, 'fn.mjs')).href);
  assert.deepEqual(config.path, ['/drop', '/drop/*']);
  const context = { next: () => 'origin' };

  const none = await fn(new Request('https://shop.example.com/drop/1'), context);
  assert.equal(none.status, 302);
  assert.match(none.headers.get('location'), /^https:\/\/ws\.hibira\.io\/wait\/app-key\/presale\?return=/);
  const pass = fresh();
  const back = await fn(new Request('https://shop.example.com/drop/1?hibira_pass=' + pass), context);
  assert.equal(back.headers.get('location'), 'https://shop.example.com/drop/1');
  assert.equal(await fn(new Request('https://shop.example.com/drop/1', { headers: { cookie: 'hibira_wr_presale=' + pass } }), context), 'origin');
});

async function loadAkamai() {
  const src = (await readFile(new URL('../templates/akamai/main.js', import.meta.url), 'utf8'))
    .replace("import { crypto } from 'crypto';", '')
    .replace("import { Cookies, SetCookie } from 'cookies';", '')
    .replace('export async function onClientRequest', 'async function onClientRequest');
  class Cookies {
    constructor(h) { this.m = {}; for (const v of [].concat(h || [])) for (const p of v.split(';')) { const i = p.indexOf('='); if (i > 0) this.m[p.slice(0, i).trim()] = p.slice(i + 1).trim(); } }
    get(n) { return this.m[n]; }
  }
  class SetCookie {
    constructor(o) { this.o = o; }
    toHeader() { const o = this.o; return `${o.name}=${o.value}; Path=${o.path}; Max-Age=${o.maxAge}; HttpOnly; Secure; SameSite=${o.sameSite}`; }
  }
  return new Function('crypto', 'Cookies', 'SetCookie', src + '\nreturn onClientRequest;')(globalThis.crypto, Cookies, SetCookie);
}

function akRequest({ path = '/drop/1', query = '', cookie, method = 'GET', vars = {} } = {}) {
  const v = { PMUSER_HIBIRA_KEY: 'app-key', PMUSER_HIBIRA_ROOM: 'presale', PMUSER_HIBIRA_SECRET: SECRET, ...vars };
  const r = { host: 'shop.example.com', path, query, method, responded: null };
  r.getVariable = (k) => v[k];
  r.getHeader = (k) => (k === 'Cookie' && cookie ? [cookie] : undefined);
  r.respondWith = (status, headers, body) => { r.responded = { status, headers, body }; };
  return r;
}

test('akamai edgeworker', async () => {
  const on = await loadAkamai();
  const none = akRequest({ query: 'a=b' });
  await on(none);
  assert.equal(none.responded.status, 302);
  assert.equal(none.responded.headers.location[0], 'https://ws.hibira.io/wait/app-key/presale?return=https%3A%2F%2Fshop.example.com%2Fdrop%2F1%3Fa%3Db');
  const post = akRequest({ method: 'POST' });
  await on(post);
  assert.equal(post.responded.status, 403);

  const pass = fresh();
  const back = akRequest({ query: 'a=b&hibira_pass=' + pass });
  await on(back);
  assert.equal(back.responded.headers.location[0], 'https://shop.example.com/drop/1?a=b');
  assert.match(back.responded.headers['set-cookie'][0], /^hibira_wr_presale=.+; Path=\/; Max-Age=\d+; HttpOnly; Secure; SameSite=Lax$/);

  const ok = akRequest({ cookie: 'x=1; hibira_wr_presale=' + pass });
  await on(ok);
  assert.equal(ok.responded, null);
  for (const bad of [fresh('other'), sign({ v: 1, room: 'presale', exp: 9e9 }, 'nope'), 'a.b.c', pass.slice(0, -2)]) {
    const r = akRequest({ cookie: 'hibira_wr_presale=' + bad });
    await on(r);
    assert.equal(r.responded.status, 302, bad);
  }
  const rotated = akRequest({ cookie: 'hibira_wr_presale=' + pass, vars: { PMUSER_HIBIRA_SECRET: 'new', PMUSER_HIBIRA_PREVIOUS_SECRET: SECRET } });
  await on(rotated);
  assert.equal(rotated.responded, null);
});

test('fastly compute service', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wr-fastly-'));
  const src = (await readFile(new URL('../templates/fastly/src/index.js', import.meta.url), 'utf8'))
    .replace("import { ConfigStore } from 'fastly:config-store';", '')
    .replace("import { SecretStore } from 'fastly:secret-store';", '')
    .replace("'@hibira-io/waiting-room/server'", JSON.stringify(new URL('../server.js', import.meta.url).href))
    .replace("addEventListener('fetch', (event) => event.respondWith(handle(event.request)));", '');
  await writeFile(join(dir, 'svc.mjs'), src);
  const { handle } = await import(pathToFileURL(join(dir, 'svc.mjs')).href);
  const cfg = { app_key: 'app-key', room: 'presale', protect: '/drop,/checkout' };
  const config = { get: (k) => cfg[k] ?? null };
  const secrets = { get: async (k) => (k === 'app_secret' ? { plaintext: () => SECRET } : null) };
  const origin = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (req, init) => { origin.push([new URL(req.url).pathname, init.backend]); return new Response('origin'); };
  try {
    const free = await handle(new Request('https://shop.example.com/about'), { config, secrets });
    assert.equal(await free.text(), 'origin');
    const none = await handle(new Request('https://shop.example.com/drop/1'), { config, secrets });
    assert.equal(none.status, 302);
    assert.match(none.headers.get('location'), /^https:\/\/ws\.hibira\.io\/wait\/app-key\/presale\?return=/);
    const pass = fresh();
    const back = await handle(new Request('https://shop.example.com/checkout?hibira_pass=' + pass), { config, secrets });
    assert.equal(back.headers.get('location'), 'https://shop.example.com/checkout');
    const ok = await handle(new Request('https://shop.example.com/drop/1', { headers: { cookie: 'hibira_wr_presale=' + pass } }), { config, secrets });
    assert.equal(await ok.text(), 'origin');
    assert.deepEqual(origin, [['/about', 'origin'], ['/drop/1', 'origin']]);
  } finally {
    globalThis.fetch = realFetch;
  }
});
