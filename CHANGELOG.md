# Changelog

## Unreleased

## 0.5.0

- Access codes and invites: `joinWaitingRoom({ code })` sends an access code or a signed invite. A code that skips the line goes straight to `onTurn`; a refused code in an invite-only room reaches `onError` with `err.code`. `signInvite()` and `waitingRoomUrl({ code })` in `@hibira-io/waiting-room/server`. Needs a paid waiting room plan.
- Fastly Compute template ([`templates/fastly`](templates/fastly)) and Akamai EdgeWorkers template ([`templates/akamai`](templates/akamai)).

- A complete Cloudflare Worker with a Deploy to Cloudflare button, in [hibira-io/cloudflare](https://github.com/hibira-io/cloudflare/tree/main/waiting-room). It puts the waiting room in front of any site behind Cloudflare, configured with Worker variables (app key, secret, room, protected and skipped paths, optional origin, language, fail-open), with no code to write.

## 0.4.0

- `failOpen` option for `protect()`, `decide()` and the Express, Fastify and Koa middleware: when the waiting page doesn't answer (timeout, network error or 5xx), visitors without a pass are let through instead of being sent to a page that won't load. Off by default. New `queueReachable()` export.

- The Go package moved to [hibira-io/go](https://github.com/hibira-io/go) as `github.com/hibira-io/go/waitingroom`, released with plain `vX.Y.Z` tags. The untagged `go/` folder here is removed.

## 0.3.0

- `fastifyWaitingRoom()` (an `onRequest` hook) and `koaWaitingRoom()` in `@hibira-io/waiting-room/server`.
- README recipes for Hono, SvelteKit, Astro, Nuxt/Nitro, Remix and React Router with `protect()`.
- Go: `github.com/hibira-io/waiting-room/go`, the pass check, `SignUser` and a `net/http` middleware with the same behaviour (tagged `go/v0.1.0`).
- The `lang` option's type accepts `'it'` and `'fr'`: the hosted waiting page now speaks Italian and French.

## 0.2.0

- `signUser()` and `waitingRoomUrl({ user })` for rooms with one place per signed-in customer; `verifyPass` returns `userId` from such passes.
- `joinWaitingRoom({ user })`, and support for rooms that draw places for early arrivals: `onUpdate` reports `drawPending`, and the client asks for its drawn place once the line starts.
- A refused join (sign-in required, bot check failed) stops the client and reports the error code through `onError`.
- `joinWaitingRoom` connects its WebSocket through the edge (`wss://ws-edge.hibira.io`) by default, so queued visitors share edge shards and use the waiting room's own connection pool instead of the app's plan. New `wsHost` option to override it; a custom `host` keeps using that host.

## 0.1.0

- `verifyPass`, `protect` (Cloudflare Workers, Next.js middleware, Deno, Bun), `expressWaitingRoom` and `waitingRoomUrl` in `@hibira-io/waiting-room/server`.
- `joinWaitingRoom` browser client for custom waiting pages, with WebSocket updates and polling fallback.
