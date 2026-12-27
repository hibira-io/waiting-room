# Hibira waiting room on Akamai EdgeWorkers

An [Akamai EdgeWorker](https://techdocs.akamai.com/edgeworkers/docs) that
puts a Hibira waiting room in front of the paths your property sends to
it, for example `/drop/*`. It checks the visitor's pass in
`onClientRequest` with the EdgeWorkers `crypto` module (HMAC-SHA256), so
your origin never sees visitors who haven't been admitted.

## Set up

Your first [waiting room](https://hibira.io/portal/waiting-rooms) gives you the
key and the secret used below; no app is needed. The secret is shown once, so
copy it then.

1. In Property Manager, add these
   [user-defined variables](https://techdocs.akamai.com/property-mgr/docs/user-defined-vars)
   to the property. Set the secret ones to **Sensitive**, so they never
   appear in logs or responses:

   | Variable | Value |
   | --- | --- |
   | `PMUSER_HIBIRA_KEY` | your site key, on [Connect your site](https://hibira.io/portal/waiting-rooms/site) |
   | `PMUSER_HIBIRA_ROOM` | the room ID, for example `presale` |
   | `PMUSER_HIBIRA_SECRET` | the server secret (Sensitive) |
   | `PMUSER_HIBIRA_PREVIOUS_SECRET` | the old secret during a rotation (Sensitive, optional) |
   | `PMUSER_HIBIRA_LANG` | optional, for example `ja` |

2. Create an EdgeWorker ID, then bundle and upload this folder:

   ```sh
   tar -czvf hibira-waiting-room.tgz main.js bundle.json
   akamai edgeworkers upload --bundle hibira-waiting-room.tgz EDGEWORKER_ID
   akamai edgeworkers activate EDGEWORKER_ID STAGING 1.0.0
   ```

3. Add the EdgeWorkers behavior with that ID under a match rule for the
   protected paths (for example path `/drop/*`), and activate the property.
   Leave static files the page needs (CSS, JS, images) outside the rule.
4. Add your site to the room's return URLs, in the
   [portal](https://hibira.io/portal/waiting-rooms) or with the
   [waiting rooms API](https://hibira.io/guides/waiting-room) (`return_urls`).

## Notes

- Visitors without a valid pass are redirected to the hosted waiting page;
  on their turn they come back with `?hibira_pass=`, which is checked and
  kept in the `hibira_wr_<room>` cookie (HttpOnly, Secure).
- Requests other than GET and HEAD without a pass get a `403`.
- Mobile apps using the Hibira SDKs send the pass as the same cookie.
- The pass format is documented in the
  [package README](../../README.md#verify-anywhere).

中文摘要：Akamai EdgeWorker 在 `onClientRequest` 用內建 `crypto` 模組（HMAC-SHA256）驗證等候室 pass。建立第一個等候室就會拿到 key 和 secret，不用先建立應用程式。key、房間、secret 放在 Property Manager 的 `PMUSER_HIBIRA_*` 變數（secret 設為 Sensitive），把 `main.js` 與 `bundle.json` 打包上傳，再在受保護路徑的規則加上 EdgeWorkers behavior。
