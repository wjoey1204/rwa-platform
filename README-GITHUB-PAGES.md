# 部署到 GitHub Pages（靜態版）

GitHub Pages 只能放靜態網站，不能跑 Python／FastAPI／Docker，
所以這個版本把計算搬到瀏覽器：`docs/app.js` 用跟 Docker 版
`backend/app/finance.py` 完全相同的公式做現金流重新折現法（Full Repricing），
資料就是 `docs/data/*.json`（20 檔債券、122 筆現金流）。
五頁功能、數字、圖表都一樣。

## 檔案

```
docs/
├── index.html          # 五頁介面（跟 Docker 版 frontend/index.html 相同）
├── styles.css
├── app.js              # 靜態版：讀 data/*.json，在瀏覽器算壓力測試
├── .nojekyll           # 告訴 GitHub Pages 不要用 Jekyll 處理
└── data/
    ├── bonds.json
    ├── cashflows.json
    └── pools.json
.github/workflows/deploy-pages.yml   # 可選：自動部署
```

## 方法 A：最簡單（不用寫指令以外的設定）

1. 把整個 `rwa-platform/` 推上 GitHub（見下方指令）。
2. GitHub repo → **Settings → Pages**。
3. **Build and deployment → Source** 選 **Deploy from a branch**，
   Branch 選 `main`，資料夾選 **`/docs`**，按 Save。
4. 等 1–2 分鐘，頁面頂端會出現網址，格式通常是
   `https://<你的帳號>.github.io/<repo 名稱>/`。

> 注意：如果 Source 已經選成 GitHub Actions，就不要再選 Deploy from a branch，
> 兩種只要選一種。

## 方法 B：用 GitHub Actions 自動部署

1. 同樣把整個專案推上 GitHub。
2. **Settings → Pages → Source** 選 **GitHub Actions**。
3. 之後每次 push 到 `main`，`.github/workflows/deploy-pages.yml`
   就會自動把 `docs/` 部署上去。

## 推上 GitHub 的指令

在 `rwa-platform/` 資料夾裡執行（先在 GitHub 開一個空 repo，不要加 README）：

```bash
git init
git add .
git commit -m "RWA 平台：Docker 版 + GitHub Pages 靜態版"
git branch -M main
git remote add origin https://github.com/<你的帳號>/<repo 名稱>.git
git push -u origin main
```

## 驗證數字（靜態版與 Docker 版一致）

- Token A：資產池估計價值 103,901,205.24 元，每單位 Token 指標性淨值 10,390.12 元，修正存續期間 6.64
- Token B：資產池估計價值 102,206,262.46 元，每單位 Token 指標性淨值 10,220.63 元，修正存續期間 4.96
- 整體 +100 bps：A −6.37%（每單位 Token 指標性淨值 9,728.54 元），B −4.78%（每單位 Token 指標性淨值 9,732.00 元）
- 個別 BND011 +100 bps：BND011 −3,071,932 元，Token A 每單位 10,082.93 元

本地先測（不用推上 GitHub 也能看）：

```bash
cd docs
python3 -m http.server 8000
# 開 http://localhost:8000
```

不要用 `file://` 直接點開 `index.html`，瀏覽器會擋 `fetch('data/...')`，
要用上面那個 http.server 或推上 GitHub Pages 才看得到資料。

## 常見問題

- **頁面打開是空白／只有標題**：通常是 `data/*.json` 沒一起推上去，
  或是用 `file://` 開的。檢查 repo 裡有沒有 `docs/data/` 三個 JSON。
- **404**：確認 Pages 的 Branch 是 `main`、資料夾是 `/docs`，
  且網址後面有 repo 名稱（例如 `...github.io/rwa-platform/`），
  不是帳號首頁。
- **圖表出不來**：Plotly 是用 CDN 載入，需要連網；表格與數字不受影響。
- **改數字後要更新**：改 `scripts/build_data.py` 重新產出 JSON，
  同步複製到 `backend/data/` 與 `docs/data/`，再 push 一次。
