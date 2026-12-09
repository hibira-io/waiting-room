# Hibira waiting room on Fastly Compute

A [Fastly Compute](https://www.fastly.com/documentation/guides/compute/)
service in JavaScript that puts a Hibira waiting room in front of some
paths of your site, for example `/drop`. It checks the visitor's pass at
the edge with `protect()` from `@hibira-io/waiting-room`, so your origin
never sees visitors who haven't been admitted. Other paths go straight to
your origin.

## Set up

1. Copy this folder and run `npm install`.
2. Create the service with `fastly compute init --from .` (or
   `fastly compute publish`, which asks), and add your origin as a backend
   named `origin`.
3. Create a **config store** named `hibira` and link it to the service:

   | Key | Value |
   | --- | --- |
   | `app_key` | your app key |
   | `room` | the room ID, for example `presale` |
   | `protect` | comma-separated path prefixes, default `/drop` |
   | `lang` | optional, for example `ja` |
   | `backend` | optional, the backend name (default `origin`) |
   | `fail_open` | optional, `true` lets visitors through when the waiting page can't be reached |

4. Create a **secret store** named `hibira` with `app_secret` (from your
   app page at hibira.io) and link it. During a secret rotation, add
   `previous_secret` too.
5. `npm run deploy`.
6. Create the room in the portal or with the
   [waiting rooms API](https://hibira.io/guides/waiting-room), with your
   site in `return_urls`.

To try it locally, set `HIBIRA_SECRET` and run `fastly compute serve`
(`fastly.toml` has a local config store and backend).

## Notes

- A pass is valid for 30 minutes by default. If each queue number may check
  out once, record the ticket ID at checkout: your origin can read the pass
  from the `hibira_wr_<room>` cookie.
- Requests other than GET and HEAD without a pass get a `403`.
- Mobile apps using the Hibira SDKs send the pass as the same cookie, so
  this service lets them through too.

中文摘要：Fastly Compute（JavaScript）服務，在邊緣用 `@hibira-io/waiting-room` 的 `protect()` 驗證等候室 pass。設定放在名為 `hibira` 的 config store（`app_key`、`room`、`protect` 路徑等），app secret 放在名為 `hibira` 的 secret store（`app_secret`），程式碼裡不放密鑰。其他路徑直接轉給名為 `origin` 的後端。
