/// <reference types="@fastly/js-compute" />
// Fastly Compute service: a Hibira waiting room in front of the paths in
// PROTECT (default /drop). Visitors without a valid pass go to the hosted
// queue page; when it's their turn they come back with ?hibira_pass=...,
// which is checked here and kept in an HttpOnly cookie. Everything else
// goes straight to your origin backend.
//
// Settings live in a config store "hibira" (app_key, room, protect, lang,
// backend) and the app secret in a secret store "hibira" (app_secret, and
// previous_secret during a rotation), never in the code.
import { ConfigStore } from 'fastly:config-store';
import { SecretStore } from 'fastly:secret-store';
import { protect } from '@hibira-io/waiting-room/server';

addEventListener('fetch', (event) => event.respondWith(handle(event.request)));

async function secretOf(store, name) {
  try {
    const s = await store.get(name);
    return s ? s.plaintext() : null;
  } catch {
    return null;
  }
}

export async function handle(request, { config, secrets } = {}) {
  config = config ?? new ConfigStore('hibira');
  secrets = secrets ?? new SecretStore('hibira');
  const backend = config.get('backend') || 'origin';
  const prefixes = (config.get('protect') || '/drop').split(',').map((p) => p.trim()).filter(Boolean);
  const path = new URL(request.url).pathname;
  if (!prefixes.some((p) => path === p || path.startsWith(p.endsWith('/') ? p : p + '/'))) {
    return fetch(request, { backend });
  }
  const secret = [await secretOf(secrets, 'app_secret'), await secretOf(secrets, 'previous_secret')].filter(Boolean);
  const blocked = await protect(request, {
    appKey: config.get('app_key'),
    room: config.get('room') || 'presale',
    secret,
    lang: config.get('lang') || undefined,
    // An outage between Fastly and Hibira never blocks the site.
    failOpen: config.get('fail_open') === 'true',
  });
  return blocked ?? fetch(request, { backend });
}
