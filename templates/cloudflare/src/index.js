// Cloudflare Worker: a Hibira waiting room in front of your site.
//
// Put the Worker on the routes you want to protect (for example
// shop.example.com/drop*). Visitors without a valid pass go to the hosted
// queue page; when it's their turn they come back with a signed pass, which
// is checked here (HMAC-SHA256, no call to Hibira) and kept in an HttpOnly
// cookie. Everyone else goes straight to your origin.
//
// Settings are Worker variables (see wrangler.jsonc); the app secret is the
// HIBIRA_SECRET secret.
import { protect } from '@hibira-io/waiting-room/server';

export default {
  async fetch(request, env) {
    const config = readConfig(env);
    if (!config.ok) return misconfigured(config.missing);

    const url = new URL(request.url);
    if (isProtected(url.pathname, config)) {
      const blocked = await protect(request, config.room);
      if (blocked) return blocked;
    }
    return forward(request, url, config.origin);
  },
};

export function readConfig(env) {
  const missing = ['HIBIRA_KEY', 'HIBIRA_SECRET'].filter((k) => !env[k]);
  if (missing.length) return { ok: false, missing };
  return {
    ok: true,
    room: {
      appKey: env.HIBIRA_KEY,
      secret: [env.HIBIRA_SECRET, env.HIBIRA_PREVIOUS_SECRET].filter(Boolean),
      room: env.HIBIRA_ROOM || 'presale',
      lang: env.HIBIRA_LANG || undefined,
      host: env.HIBIRA_HOST || undefined,
      failOpen: isOn(env.FAIL_OPEN),
    },
    protect: patterns(env.PROTECT_PATHS ?? '/*'),
    skip: patterns(env.SKIP_PATHS ?? ''),
    origin: env.ORIGIN ? new URL(env.ORIGIN) : null,
  };
}

export function isProtected(pathname, { protect: include, skip }) {
  return include.some((re) => re.test(pathname)) && !skip.some((re) => re.test(pathname));
}

function patterns(list) {
  return String(list)
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => new RegExp('^' + p.split('*').map(escape).join('.*') + '$'));
}

function escape(s) {
  return s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
}

function isOn(v) {
  return ['1', 'true', 'yes', 'on'].includes(String(v ?? '').trim().toLowerCase());
}

// On a route, fetch(request) goes on to your origin. With ORIGIN set (for a
// workers.dev URL or a custom domain the Worker owns), the request goes to
// that host instead, path and query unchanged.
function forward(request, url, origin) {
  if (!origin) return fetch(request);
  const target = new URL(url.pathname + url.search, origin);
  return fetch(new Request(target, request), { redirect: 'manual' });
}

function misconfigured(missing) {
  return new Response(`Hibira waiting room: set ${missing.join(' and ')} on this Worker.\n`, {
    status: 500,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });
}
