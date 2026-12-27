# @hibira-io/waiting-room

A virtual waiting room for ticket drops, flash sales and launches, built on
[Hibira](https://hibira.io). When too many people arrive at once, visitors take
a queue number, watch the line move live, and are let in at the rate you
choose. When it's their turn they get a signed pass, and your edge or server
checks it before serving the protected page.

This package has two parts:

- `@hibira-io/waiting-room/server`: checks the pass in **Cloudflare Workers,
  Next.js / Vercel middleware, Deno, Bun or Express**, and sends visitors
  without a valid pass to the queue.
- `@hibira-io/waiting-room`: a small browser client for building your own
  waiting page. Most sites use the hosted page and don't need it.

```sh
npm install @hibira-io/waiting-room
```

## 1. Create a room

Create the room with a signed request to the Hibira HTTP API, signed the same
way as `POST /apps/APP_ID/events` (any Pusher server library can produce the
signature).

```http
POST /apps/APP_ID/waiting_rooms/presale
{
  "admit_per_minute": 300,
  "state": "paused",
  "starts_at": "2026-12-04T12:00:00+09:00",
  "title": "Winter tour presale",
  "return_urls": ["https://shop.example.com/"]
}
```

Use `"state": "open"` to start admitting, `"paused"` to hold the line and
`"closed"` when you're sold out. `POST .../presale/admit {"count": 500}` lets
the next 500 in right away. The full API is in the
[waiting rooms docs](https://github.com/hibira-io/pusher-server/blob/master/docs/waiting-rooms.md).

## 2. Protect the page at the edge

### Cloudflare Worker in front of any site, with no code

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/hibira-io/cloudflare/tree/main/waiting-room)

If your site is behind Cloudflare, whatever it's built with, deploy the
ready-made Worker from [`hibira-io/cloudflare`](https://github.com/hibira-io/cloudflare/tree/main/waiting-room) to your
own account. You enter your site key, secret, room and the paths to protect,
then add a route such as `shop.example.com/drop*`. Nothing changes on your
site.

### Cloudflare Workers

```js
import { protect } from '@hibira-io/waiting-room/server';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/drop')) {
      const blocked = await protect(request, {
        appKey: env.HIBIRA_KEY,
        secret: env.HIBIRA_SECRET,
        room: 'presale',
      });
      if (blocked) return blocked;
    }
    return fetch(request);
  },
};
```

### Next.js middleware

```js
// middleware.js
import { NextResponse } from 'next/server';
import { protect } from '@hibira-io/waiting-room/server';

export async function middleware(request) {
  const blocked = await protect(request, {
    appKey: process.env.HIBIRA_KEY,
    secret: process.env.HIBIRA_SECRET,
    room: 'presale',
  });
  return blocked ?? NextResponse.next();
}

export const config = { matcher: ['/drop/:path*'] };
```

### Express

```js
import { expressWaitingRoom } from '@hibira-io/waiting-room/server';

app.use('/drop', expressWaitingRoom({ appKey: process.env.HIBIRA_KEY, secret: process.env.HIBIRA_SECRET, room: 'presale' }));
app.post('/checkout', (req, res) => {
  // req.hibiraPass = { number, ticketId, expiresAt, ... }
});
```

### Fastify and Koa

```js
import { fastifyWaitingRoom, koaWaitingRoom } from '@hibira-io/waiting-room/server';
const room = { appKey: process.env.HIBIRA_KEY, secret: process.env.HIBIRA_SECRET, room: 'presale' };

// Fastify: on the routes the room protects (request.hibiraPass holds the pass)
fastify.get('/drop', { onRequest: fastifyWaitingRoom(room) }, async (request) => render(request.hibiraPass));

// Koa with koa-mount: in front of the protected paths (ctx.state.hibiraPass)
app.use(mount('/drop', koaWaitingRoom(room)));
```

### Hono, SvelteKit, Astro, Nuxt, Remix and React Router

These run on the Fetch API, so `protect(request, options)` works as it is:
it returns `null` to let the request through, or the `Response` to send.

```js
import { protect } from '@hibira-io/waiting-room/server';
const room = { appKey: process.env.HIBIRA_KEY, secret: process.env.HIBIRA_SECRET, room: 'presale' };

// Hono
app.use('/drop/*', async (c, next) => (await protect(c.req.raw, room)) ?? next());

// SvelteKit: src/hooks.server.js
export async function handle({ event, resolve }) {
  if (event.url.pathname.startsWith('/drop')) {
    const blocked = await protect(event.request, room);
    if (blocked) return blocked;
  }
  return resolve(event);
}

// Astro: src/middleware.js, with defineMiddleware from 'astro:middleware'
// (server output, or pages with prerender = false)
export const onRequest = defineMiddleware(async (context, next) =>
  context.url.pathname.startsWith('/drop') ? ((await protect(context.request, room)) ?? next()) : next());

// Nuxt / Nitro: server/middleware/waiting-room.js (h3 helpers are auto-imported)
export default defineEventHandler(async (event) => {
  if (!event.path.startsWith('/drop')) return;
  const blocked = await protect(toWebRequest(event), room);
  if (blocked) return sendWebResponse(event, blocked);
});

// Remix and React Router 7: in the protected route's loader and action
export async function loader({ request }) {
  const blocked = await protect(request, room);
  if (blocked) throw blocked;
  // ...
}
```

### Go

[`github.com/hibira-io/go/waitingroom`](https://github.com/hibira-io/go/tree/main/waitingroom) has the same check as `net/http`
middleware, with no dependencies. It works with chi, Echo (`echo.WrapMiddleware`),
Gin (`gin.WrapH`) and anything else that takes an `http.Handler`.

```go
import "github.com/hibira-io/go/waitingroom"

room := waitingroom.Guard{AppKey: os.Getenv("HIBIRA_KEY"), Secret: []string{os.Getenv("HIBIRA_SECRET")}, Room: "presale"}
http.Handle("/drop/", room.Middleware(dropHandler))
// in dropHandler: waitingroom.FromContext(r.Context()).Number
```

See its [README](https://github.com/hibira-io/go/tree/main/waitingroom).

What `protect` does:

1. A request without a valid pass is redirected to the hosted waiting page,
   `https://ws.hibira.io/wait/APP_KEY/ROOM?return=<this URL>`. POST and
   other non-GET requests get a `403` instead.
2. When it's their turn, the waiting page sends the visitor back with
   `?hibira_pass=...`. `protect` checks the pass, stores it in an HttpOnly
   cookie (`hibira_wr_<room>`), and redirects to the same URL without the
   parameter.
3. While the cookie holds a valid pass, requests go through (`protect`
   returns `null`).

Passes expire after `pass_ttl_seconds` (30 minutes by default). A pass works
in any browser while it's valid. If each queue number may check out only
once, record `ticketId` at checkout and refuse a repeat. During a secret
rotation, pass `secret: [newSecret, oldSecret]`.

### Netlify, Amazon CloudFront, Fastly, Akamai and frameworks

- Cloudflare, deployable in one click with no code:
  [`hibira-io/cloudflare`](https://github.com/hibira-io/cloudflare/tree/main/waiting-room).
- Netlify Edge Functions: [`templates/netlify`](templates/netlify).
- Amazon CloudFront Functions (the secret stays in a KeyValueStore):
  [`templates/cloudfront`](templates/cloudfront).
- Fastly Compute (settings in a config store, the secret in a secret
  store): [`templates/fastly`](templates/fastly).
- Akamai EdgeWorkers (settings and the secret in Property Manager
  variables): [`templates/akamai`](templates/akamai).
- Mobile apps: the iOS, Android and React Native SDKs queue inside the app
  and hand you the pass; send it to your API as the `hibira_wr_<room>`
  cookie and every gate above lets it through
  ([iOS](https://github.com/hibira-io/hibira-push-ios),
  [Android](https://github.com/hibira-io/hibira-push-android),
  [React Native](https://github.com/hibira-io/react-native)).
- Server frameworks: the Hibira packages for
  [Laravel](https://github.com/hibira-io/laravel),
  [Python (FastAPI, Starlette, Flask)](https://github.com/hibira-io/python),
  [Rails](https://github.com/hibira-io/rails),
  [Django](https://github.com/hibira-io/django),
  [Spring Boot](https://github.com/hibira-io/spring-boot),
  [ASP.NET Core](https://github.com/hibira-io/dotnet),
  [NestJS](https://github.com/hibira-io/nestjs) and
  [Symfony](https://github.com/hibira-io/symfony) each have a waiting room
  middleware with the same behaviour (from their 0.2.0 releases).

### Keep the site open if the waiting page can't be reached

By default a visitor without a pass is always sent to the waiting page. If
the network between your visitors and Hibira fails, that page won't load and
the visitor can't reach yours either. Turn on `failOpen` to let them through
instead:

```js
protect(request, {
  appKey, room: 'presale', secret,
  failOpen: {
    timeoutMs: 1500,   // how long to wait for the waiting page (default 1500)
    cacheSeconds: 15,  // reuse one check per room for this long (default 15)
    onFailOpen: ({ room, url }) => console.warn('waiting room unreachable, letting visitor through', room, url),
  },
});
```

`failOpen: true` uses the defaults. Before redirecting a visitor without a
pass, the guard checks the room's status URL
(`GET https://ws.hibira.io/waitroom/APP_KEY/ROOM`). A timeout, a network
error or a 5xx answer lets the visitor through (`claims` is `null`, and
`decide()` returns `failOpen: true`). One check per room is shared by all
requests and reused for `cacheSeconds`, so a busy site sends at most one
check per room every 15 seconds. Visitors with a valid pass are never
checked. Leave it off for drops where letting everyone in at once would be
worse than a short outage.

### Verify anywhere

```js
import { verifyPass } from '@hibira-io/waiting-room/server';

const claims = await verifyPass(token, { secret, room: 'presale' });
// null, or { appId, room, number, ticketId, issuedAt, expiresAt }
```

The format is `base64url(JSON).base64url(HMAC-SHA256(secret, "hibira-waitroom-pass." + payload))`,
so you can check it in any language. If you'd rather not, call
`POST /apps/APP_ID/waiting_rooms/ROOM/verify` with `{"pass": "..."}`.

## Your own waiting page (optional)

```js
import { joinWaitingRoom } from '@hibira-io/waiting-room';

joinWaitingRoom({
  key: 'APP_KEY',
  room: 'presale',
  onUpdate: ({ position, ahead, etaMinutes, status }) => render(position, etaMinutes),
  onTurn: (turn) => turn.redirect('https://shop.example.com/drop'),
  onClosed: () => showSoldOut(),
});
```

Updates arrive over a WebSocket on the room's cache channel. If the
connection can't be opened (for example, the app is at its connection
limit), the client polls the status endpoint instead. The ticket is saved in
`localStorage`, so a refresh keeps the visitor's place.

## Bots and scalpers

Three room settings (portal room settings, or the signed API: `shuffle`,
`turnstile`, `one_per_user`):

- **Draw places for early arrivals** (`shuffle`): everyone who joins before
  `starts_at` gets a random place when the line starts. `onUpdate` reports
  `drawPending: true` until then.
- **Bot check** (`turnstile`): the hosted page shows a Cloudflare Turnstile
  check before a visitor's first join. Hosted page only.
- **One place per signed-in customer** (`one_per_user`): sign the customer's
  ID on your server and send it along; the same customer gets the same
  place in every browser, and the pass carries `userId`.

```js
import { signUser, waitingRoomUrl, verifyPass } from '@hibira-io/waiting-room/server';

const user = await signUser({ secret: APP_SECRET, room: 'presale', userId: session.customerId });
return Response.redirect(waitingRoomUrl({ appKey: 'APP_KEY', room: 'presale', returnUrl: request.url, user }));

// At checkout:
const claims = await verifyPass(pass, { secret: APP_SECRET, room: 'presale' });
if (!claims || claims.userId !== session.customerId) return deny();
```

With your own waiting page, pass `user` to `joinWaitingRoom({ ..., user })`.

## Access codes and invites

On paid waiting room plans, a room can let some visitors skip the line
(press, staff, VIPs) or be invite-only (a members' presale). Set
`access_codes` and `invite_only` on the room (portal room settings, the
signed API or the MCP server). A shared code is
`{ code, kind: 'skip' | 'join', max_uses, expires_at, label }`: `skip` goes
straight in, `join` gets a normal place in an invite-only line.

For one code per guest, sign invites on your server. Each works once:

```js
import { signInvite, waitingRoomUrl } from '@hibira-io/waiting-room/server';

const code = await signInvite({ secret: APP_SECRET, room: 'presale', inviteId: order.id, kind: 'skip', ttlSeconds: 7 * 86400 });
const link = waitingRoomUrl({ appKey: 'APP_KEY', room: 'presale', returnUrl: 'https://shop.example.com/drop', code });
```

Shared codes go in the link the same way (`code: 'PRESS2026'`), or the
visitor types them on the hosted page. With your own waiting page, pass
`code` to `joinWaitingRoom({ ..., code })`: a code that skips the line goes
straight to `onTurn`, and a refused code in an invite-only room reaches
`onError` with `err.code` (`code_required`, `bad_code`, `code_expired`,
`code_used_up`). The pass keeps its format (`number` is 0 for a visitor who
skipped), so nothing changes at your gate.

## Notes

- Waiting visitors use one connection each, which counts toward your plan's
  connection limit. If the limit is reached, nobody is locked out: the page
  switches to polling.
- Numbers are handed out in order of arrival, including to visitors who
  arrive before `starts_at`, unless the room draws places for early
  arrivals. More tabs don't move anyone forward.
- Tests: `npm test`. A live test against a server: `WR_E2E_HOST=http://localhost:8080 WR_E2E_KEY=... WR_E2E_APP_ID=... WR_E2E_SECRET=... WR_E2E_ROOM=e2e npm run test:e2e`.

## 中文摘要

`@hibira-io/waiting-room` 是建立在 Hibira 上的排隊等候室（類似 Queue-it），適合搶票、限量開賣和新品上市。在 Hibira API 建立房間並設定每分鐘放行人數後，在 Cloudflare Workers、Next.js middleware、Express、Fastify、Koa、Hono、SvelteKit、Astro、Nuxt、Remix 呼叫 `protect()` 或對應的 middleware；Go 用 `github.com/hibira-io/go/waitingroom` 的 `net/http` middleware。沒有通行證（pass）的訪客會被導到 Hibira 託管的等候頁（支援 7 種語言），輪到時會帶著簽名 pass 回到你的網站，並存進 HttpOnly cookie。網站在 Cloudflare 後面的話，不用改程式：按「Deploy to Cloudflare」把 [`hibira-io/cloudflare`](https://github.com/hibira-io/cloudflare/tree/main/waiting-room) 的 Worker 部署到自己的帳號，填入 app key、secret、房間和要保護的路徑，再加上路由即可。想自己設計等候頁的話，可以用 `joinWaitingRoom()`。等候中的訪客會佔用連線數；連線數滿了，頁面會自動改成輪詢，不會有人被擋在外面。

Hibira 連不上時：開啟 `failOpen` 後，沒有 pass 的訪客在被導去等候頁之前，會先檢查房間狀態網址（預設 1.5 秒逾時，結果快取 15 秒）。逾時、網路錯誤或 5xx 時直接放訪客進你的網站，避免網路問題讓整個活動頁打不開。預設關閉。

防機器人與黃牛：房間可開啟「提早到的人抽籤排順位」（`shuffle`）、「加入前機器人驗證」（`turnstile`，僅託管頁）、「每位登入顧客一個位置」（`one_per_user`，用 `signUser()` 在伺服器簽署顧客 ID，pass 會帶 `userId` 供結帳時比對）。

存取碼與邀請（付費等候室方案）：房間設定 `access_codes`（`skip` 直接入場、`join` 可在僅限受邀的隊伍排隊）與 `invite_only`；一位來賓一組的一次性邀請用 `signInvite()` 在伺服器簽發，連結加 `code` 或在 `joinWaitingRoom({ code })` 帶入。新增 Fastly Compute（`templates/fastly`）與 Akamai EdgeWorkers（`templates/akamai`）範本；手機 App 可用 iOS、Android、React Native SDK 排隊，把 pass 當成 `hibira_wr_<room>` cookie 送到你的 API。
