# Hibira waiting room as a Cloudflare Worker

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/hibira-io/waiting-room/tree/main/templates/cloudflare)

A ready-to-deploy Worker that puts a [Hibira](https://hibira.io) waiting room
in front of your site, on your own Cloudflare account. Your site and its code
stay as they are: the Worker sits on the routes you choose, sends visitors
without a pass to the hosted queue page, and passes everyone else through to
your origin.

## How it works

- A visitor opens a protected page, for example `/drop`. With no pass, the
  Worker sends them to the hosted waiting page, where they get a queue number
  and watch the line move.
- When it's their turn, they come back with a signed pass. The Worker checks
  the signature with your app secret (HMAC-SHA256, inside the Worker, with no
  call to Hibira), keeps the pass in an HttpOnly cookie and lets them in.
- The queue, the rate and the buttons to pause, admit or close stay in your
  Hibira portal. The Worker never needs redeploying on sale day.
- Requests outside the protected paths go straight to your origin. A `POST`
  without a pass gets a `403`.

## Deploy

1. In the [Hibira portal](https://hibira.io/console), open your app and create
   a waiting room (for example `presale`). Add your site to its return URLs.
2. Press **Deploy to Cloudflare** above. Cloudflare copies this folder into a
   new repository in your GitHub or GitLab account and asks for:

   | Setting | What to enter |
   | --- | --- |
   | `HIBIRA_KEY` | Your app key, from the app page |
   | `HIBIRA_SECRET` | Your app secret, from the same page (stored as a secret) |
   | `HIBIRA_ROOM` | The room's name, `presale` by default |
   | `PROTECT_PATHS` | Paths that need a pass, comma-separated, `*` matches anything. Default `/drop,/drop/*` |
   | `SKIP_PATHS` | Paths that load without a pass, such as styles and images |
   | `ORIGIN` | Leave empty for a route (step 3). Set it to try the Worker on its `workers.dev` URL |
   | `HIBIRA_LANG` | The waiting page's language, for example `ja`. Empty follows the browser |
   | `FAIL_OPEN` | `true` lets visitors through if the waiting page can't be reached |

3. Put the Worker in front of your site: in the Worker's **Settings →
   Domains & Routes**, add a route such as `shop.example.com/drop*` on your
   zone. Only requests on that route run the Worker, so the rest of your site
   costs nothing extra.

Open the protected page in a private window: you land on the waiting page.
Pause, admit or close the room from the portal and watch it change.

### Without the button

```sh
git clone --depth 1 https://github.com/hibira-io/waiting-room.git
cd waiting-room/templates/cloudflare
npm install
npx wrangler secret put HIBIRA_SECRET
# set HIBIRA_KEY and the other vars in wrangler.jsonc, add your route, then:
npx wrangler deploy
```

For local testing, put `HIBIRA_SECRET=...` in `.dev.vars` and run
`npx wrangler dev --var ORIGIN:https://shop.example.com`.

## Good to know

- **Maintenance and reopening.** Leave the Worker in place during planned
  maintenance: set a maintenance window on the room in the portal and the line
  holds still while visitors keep their place, and the waiting page shows when
  you are back. A warm-up starts the line at a tenth of the pace when it moves
  again and climbs to full speed. Nothing changes in the Worker.
- **Secret rotation.** While you rotate the app secret, add the old one as
  `HIBIRA_PREVIOUS_SECRET` (`npx wrangler secret put HIBIRA_PREVIOUS_SECRET`)
  so passes signed before the rotation keep working. Remove it afterwards.
- **One order per queue number.** The pass carries a ticket ID. Your origin
  receives the `hibira_wr_<room>` cookie and can check it with
  [`verifyPass()`](../../README.md) or `POST /apps/APP_ID/waiting_rooms/ROOM/verify`,
  then refuse a second order with the same ticket ID.
- **Keep the origin behind Cloudflare.** The check runs at the edge, so a
  visitor who can reach your origin directly skips it. Proxy the hostname
  (orange cloud) and, if you can, allow only Cloudflare's IPs at the origin.
- **Cost.** The Workers free plan covers 100,000 requests a day, and only
  requests on your protected routes count. Queued visitors count against
  your Hibira waiting room plan as usual, wherever the gate runs.

## 中文摘要

這是一個可以一鍵部署到你自己 Cloudflare 帳號的 Worker，放在網站前面當等候室的門口。按上方 **Deploy to Cloudflare**，填入 `HIBIRA_KEY`、`HIBIRA_SECRET`、`HIBIRA_ROOM` 和要保護的路徑，再到 Worker 的 **Settings → Domains & Routes** 加上路由（例如 `shop.example.com/drop*`）就完成了。沒有 pass 的訪客會被導到 Hibira 排隊頁，輪到時帶著簽名 pass 回來，Worker 在邊緣直接驗證（不用連回 Hibira）後放行到你的原站。排隊速度、暫停、放人、結束都在 Hibira 後台操作，不用重新部署。Workers 免費方案每天 10 萬次請求，只有受保護路由上的請求會計算。

維護時不用動 Worker：在後台替等候室設定維護時段，隊伍會停住、訪客保留位置，等候頁顯示恢復時間；搭配暖機，恢復時先用十分之一的速度放行，再慢慢加到全速。
