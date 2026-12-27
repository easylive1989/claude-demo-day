# Claude Community Taiwan 年終 Demo Day 網站

12/30 Taipei Claude Meetup 年終聚會用的投稿、作品牆、人氣投票與主螢幕輪播系統。

## 架構

```
靜態前端 (frontend/)  ──fetch JSON──▶  Google Apps Script Web App (backend/src/)  ──▶  Google Sheet
```

| 頁面 | 用途 |
|---|---|
| `index.html` | 作品牆（首頁），手機為作品列表。預設不公開，由後台開關 |
| `submit.html` | 投稿頁，只收作品連結，檢查 Luma 報名名單，每人限投 1 件（上限可在後台「設定」改） |
| `work.html?id=` | 作品詳情、iframe 試玩、投票（輸入報名 Email，每人 5 票） |
| `screen.html` | 主螢幕：輪播作品、拍手煙火 |
| `admin.html` | 管理後台：開關投稿／作品牆／投票、審核投稿、規則、Luma 名單 |

試算表工作表：`Submitters`、`Works`、`Votes`、`Config`、`LumaList`。

API（`?action=` 或 POST body 的 `action`）：

- GET `works`、`work&id=`、`state`
- POST `submit`、`vote`、`myvotes`、`admin`（`op`: overview / updateWork / addWork / setConfig / importLuma）

POST 一律用 `Content-Type: text/plain` 送 JSON，避開 Apps Script 不支援的 CORS preflight。

## 本機開發

```bash
npm test          # 後端單元測試（在 Node 模擬 Apps Script）
npm run dev       # http://localhost:8787 ，後台密碼 admin
./dev/seed.sh     # 塞幾件測試作品
```

本機資料存在 `dev/data.json`，刪掉就重來。

只想看每個階段的畫面，執行 `npm run demo`：附好十件範例投稿（七件已通過、三件待審）和票數，在後台切換階段即可。資料只在記憶體，每次啟動都重新開始。兩種方式都不會連到正式的 Google Sheet。

## 部署

### 後端（Apps Script）

1. `npx @google/clasp login`
2. 到 https://script.google.com/home/usersettings 開啟 Google Apps Script API
3. `npx @google/clasp create --type sheets --title "Demo Day 投稿資料" --rootDir backend/src`
4. `npx @google/clasp push -f`
5. 在 Apps Script 編輯器執行 `setup`，授權後到執行紀錄看 `ADMIN_PASSWORD`
6. `npx @google/clasp deploy -d "v1"`，取得 Web App 網址（`https://script.google.com/macros/s/…/exec`）
7. 之後更新程式：`npm run deploy:backend`（沿用同一個網址）

### 前端

把 Web App 網址填進 `frontend/assets/js/config.js` 的 `PROD_API_URL`，再把 `frontend/` 放到任何靜態主機（GitHub Pages 等）。必須是 HTTPS，主螢幕才能用麥克風。

GitHub Actions 部署時會用 `scripts/stamp-assets.sh` 替 CSS、JS 網址加上 commit 版本號，避免瀏覽器把新頁面配到快取裡的舊程式。

## 活動當天操作

### 主螢幕電腦

1. 接上投影機或外接螢幕，系統的顯示器設定選「延伸」（不要用「鏡像」）。
2. 用 Chrome 從後台按「開主螢幕」。只有一個螢幕時會直接全螢幕播放，按 `Esc` 或 `F` 回到後台。
3. 有外接螢幕時會先問要開在哪裡（第一次要允許「管理視窗」權限）。選外接螢幕，到那個螢幕按一次「開始輪播」就會全螢幕，後台留在原本的螢幕。
4. 第一次要允許麥克風。操作按鍵前，先點一下主螢幕視窗。其他按鍵：空白鍵／→ 下一件、← 上一件、`P` 暫停、`K` 立刻拍手煙火。
5. 網址參數：`?d=15`（每件秒數）、`?fw=25`（拍手煙火秒數）。
6. 斷線時會用最後一次的作品清單繼續輪播。

### 後台時間表

| 時間 | 後台操作 |
|---|---|
| 活動前 | 「Luma 報名名單」貼上 Luma 匯出的 CSV；「工作人員新增作品」放範例煙火 |
| 現場 | 在「待審」試玩後按「通過」或「不通過」，通過的才會上作品牆；審過後發現問題可以「改回待審」。不通過的不佔件數，投稿者可以重投 |
| 12/30 00:00 | 投稿自動截止（12/29 晚上 12 點），要改時間到後台「設定」；接著審完剩下的待審作品 |
| 19:40 | 作品牆自動公開，只顯示審核通過的作品；要改時間到後台「設定」，也可以隨時手動公開或關閉 |
| 20:00 | 投票自動開放；要改時間到後台「設定」，也可以隨時手動開關 |
| 20:25 | 投票期間後台「即時票數」每 10 秒更新一次；時間到自動關閉，要延長就到後台「設定」把關閉時間往後改，或按「重新開放投票」 |
| 20:35 | 在後台按「開啟頒獎動畫」，會用新分頁打開 [award_ceremony](https://github.com/easylive1989/award_ceremony) 並帶入前 3 名；網站本身不公開名次 |

## 壓力測試

```bash
node dev/loadtest.mjs --api <Web App 網址> --voters 75 --votes 5 --mode spread --seconds 300 --readers 20
```

需要先公開作品牆並開放投票；作品少於 5 件時，要暫時把 Config 的 `allow_repeat` 改成 TRUE。測試用的是假 Email，所以也要暫時關掉 Luma 名單檢查。測試票的 `vote_id` 都以 `loadtest-` 開頭，測完要清掉 Votes 工作表裡的這些列。

2026/12/21 對正式後端的結果：

| 情境 | 成功率 | 投票延遲 p50 / p90 / 最慢 | 票數核對 |
|---|---|---|---|
| 75 人 5 分鐘內各投 5 票，20 支手機輪詢 | 100% | 2.8s / 4.9s / 8.1s | 一致 |
| 75 人 2 分鐘內各投 5 票 | 95% | 9.9s / 25.6s / 27.8s | 一致 |
| 75 人同一秒各投 5 票（極端） | 89% | 9.8s / 26.4s / 29.9s | 一致 |
| 75 人 3 分鐘內各投 5 票，30% 的票同時重送兩次（模擬回應遺失） | 99%（失敗的是 BUSY，前端會自動補送） | 7.7s / 13.8s / 27.1s | 一致，重送不重複計 |

瓶頸：試算表同時新增資料列會互相覆蓋，所以寫入必須排隊，整體約每秒 3.5 票。
讀取與規則檢查都在鎖外進行；同一人同時送出而多寫的票，算票時只承認最早的 5 票、同作品不重複計。
作品牆與狀態查詢約 1 秒，不受投票影響。

投票頁不等後端：按下就先顯示已投（實測 3ms），票記在 localStorage 的 `demoday.pending`，背景送出。
每票帶前端產生的 `vote_id`，後端看到同一個編號就回成功、不再寫；就算兩個重送同時寫進試算表，算票時也只算一次。
確定失敗（例如投票剛好關閉）會把畫面改回來並提示；網路或忙碌造成的失敗會留在佇列，重新連線、回到頁面或下次打開網站時自動補送。
`--dup 0.3` 可以模擬重送。

投稿：核對名單等讀取都在鎖外完成，鎖內只確認件數和寫入，每次最多等鎖 8 秒。
投稿頁遇到忙碌或 20 秒沒回應會自動重送，最多 5 分鐘。每次投稿帶 `submit_id`（後端拿來當 `work_id`），重送只算一件。
寫入佔鎖超過 10 秒時，後台會顯示紅色警告和「前往終止」按鈕。Apps Script 不能由程式解開別人的鎖，只能到「執行項目」手動終止；實測終止後約 12 到 25 秒鎖會放開。
更新時要先部署後端再推前端：舊後端不認得 `submit_id`，重送會變成兩件。

## 已知限制

- 作品牆未公開時，API 只給已投稿作品的名稱、作者、類型和是否待審，主螢幕也不播作品；但審核通過的作品，連結仍可開啟。
- 投票以 Luma 報名的 Email 認人，不寄驗證信：知道別人報名 Email 的人，可以用掉對方的票，也查得到對方投了哪些作品。試算表的 `voter_id` 是 Email 算出的代碼，不直接寫出誰投給誰。
- Claude Artifact 只准 claude.ai 嵌入：作品頁改成「開新分頁試玩」的卡片，主螢幕改放那件作品的大 QR Code。作者自己產生的 `/embed` 連結則照常嵌入。
- 其他禁止被 iframe 嵌入的網站，作品頁會顯示空白，請用「新分頁試玩」；主螢幕遇到時按空白鍵跳過。
