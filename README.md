# RWA 債券資產池資訊穿透與金融風險分析平台

> 研究模擬平台，非交易所。**不用 Streamlit**，後端是 FastAPI + Python 金融計算引擎，
> 前端是靜態 HTML/CSS/JS（Plotly 圖表），整站包成一個 Docker 容器。

## 一、跑起來（Docker，建議）

```bash
docker compose up --build
# 開瀏覽器：http://localhost:8000
# 停止：docker compose down
```

只用 Docker 指令也可以：

```bash
docker build -t rwa-platform .
docker run -p 8000:8000 rwa-platform
```

## 二、不用 Docker 時（本地測試）

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn backend.app.main:app --reload --port 8000
```

## 三、架構

```
rwa-platform/
├── Dockerfile / docker-compose.yml   # 單一容器：python:3.12-slim + uvicorn，port 8000
├── requirements.txt                  # fastapi + uvicorn（只有這兩個）
├── backend/
│   ├── app/
│   │   ├── main.py                   # FastAPI：/api/* + 靜態前端
│   │   └── finance.py                # 計算引擎：估值、Duration、Full Repricing
│   └── data/
│       ├── bonds.json                # 20 檔債券（含估值、Duration）
│       ├── cashflows.json            # 122 筆逐期現金流
│       └── pools.json                # A/B 池合計、HHI、基準日與資料來源
├── frontend/
│   ├── index.html                    # 五頁介面
│   ├── styles.css
│   └── app.js                        # 呼叫 /api，畫表與 Plotly 圖
└── scripts/build_data.py             # 由 5.4.2 Excel 重新產出 backend/data/*.json
```

為什麼是單一容器而不是前後端分兩個容器？這是課程專題的 Demo 平台，
資料是靜態研究模型、沒有資料庫、沒有登入，前後端放同一容器最容易在
課堂電腦上跑起來，也最容易交代架構。報告 6.1 可以這樣寫，並註明：
若未來要接真實交易、錢包或資料庫，再拆成前端 / 後端 / 資料庫三個服務。

## 四、五頁功能（對應第六章 6.2–6.5）

| 頁面 | 功能 | 資料／計算 |
|---|---|---|
| Page 1 Token 總覽 | Token A/B 基本資訊、估值、HHI、Duration | 5.4.2 估值；Duration 由現金流加權算出 |
| Page 2 底層資產穿透 | 選 Token 看 5／15 檔債券，點一檔看逐期現金流與 PV 圖 | 122 筆現金流；TDCC 條款連結 |
| Page 3 集中度分析 | 發行人／產業 HHI、面額權重長條圖 | HHI 來自 5.3；權重由 5.4.2 面額計算 |
| Page 4 利率壓力測試 | Mode 1 整體情境；Mode 2 個別債券情境；貢獻分析 | **一律 Full Repricing**，Duration 估計只並列對照 |
| Page 5 Token 比較 | A/B 比較表、利率變動 vs NAV 變動率折線圖 | −200 至 +200 bps 全重算 |

## 五、已驗證的關鍵數字（基準日 2026/11/13）

|  | Token A（集中型） | Token B（分散型） |
|---|---|---|
| 底層債券 | 5 檔 | 15 檔 |
| 總面額 | 100,000,000 元 | 100,000,000 元 |
| Asset Pool NAV | **103,901,205.24 元** | **102,206,262.46 元** |
| 每單位 Token NAV | **10,390.12 元** | **10,220.63 元** |
| Token Supply | 10,000 | 10,000 |
| 發行人 HHI | 0.2650 | 0.0667 |
| 產業 HHI | 1.0000 | 0.2800 |
| Macaulay Duration | 6.76 | 5.05 |
| Modified Duration | **6.64** | **4.96** |

### 利率壓力測試（Full Repricing，真實資料重算）

| 情境 | Token A | Token B |
|---|---|---|
| +50 bps | −3.25%（NAV 10,052.43 元） | −2.43%（NAV 9,971.85 元） |
| +100 bps | **−6.37%（NAV 9,728.54 元）** | **−4.78%（NAV 9,732.00 元）** |
| +200 bps | −12.23%（NAV 9,119.60 元） | −9.23%（NAV 9,277.53 元） |

Mode 2 範例（真實資料）：只讓 **BND011 折現率 +100 bps**，其餘不變，
BND011 價值 −3,071,932.02 元，Asset Pool NAV 降至 100,829,273.22 元，
每單位 Token NAV 由 10,390.12 元降至 10,082.93 元（−2.96%）。

> 注意：先前 ChatGPT 對話中 BND011 的 −60 萬元，是「假設個別債券估值
> 2,000 萬元、Duration 3」的示意，不是 5.4.2 的真實數字。本平台
> 一律用真實現金流重算，報告與 Demo 請用上表的數字。

### 貢獻分析（整體 +100 bps，Token A）

BND011 −3,071,932 元（46.4%）、BND012 −1,851,032 元（28.0%）、
BND015 −698,909 元（10.6%）、BND013 −674,112 元（10.2%）、
BND014 −319,842 元（4.8%），合計 −6,615,826 元。

## 六、API（給報告 6.1 與 Demo 用）

- `GET /api/health`、`GET /api/meta`
- `GET /api/tokens`、`GET /api/tokens/{A|B}`
- `GET /api/bonds/{BND001…BND020}`（含逐期現金流）
- `GET /api/concentration/{A|B}`
- `GET /api/stress?pool=A&mode=overall&bps=100`
- `GET /api/stress?pool=A&mode=single&bond_id=BND011&bps=100`
- `GET /api/contribution?pool=A&bps=100`
- `GET /api/stress-series?pool=A`、`GET /api/compare`

## 七、方法與限制（寫進報告 5.4.2／6.1 要交代的）

- 折現率：5.4.1 以 TPEx 2026/11/13 五筆公債 YTM 線性插值。
- 估值：PV = CF ÷ (1+y)^τ，τ = 付款日與基準日相差天數 ÷ 365；
  年度票息 = 付息前本金 × 票面利率；BND003／004／007／009 分兩次各還 50%。
- BND018 剩餘年期 1.79 年，低於最短公債 1.933 年，折現率直接取最低殖利率 1.5525%，未外推。
- 忽略信用利差、假日順延、逐張取整、稅費；屬研究模型估值，非市場價或實際交割金額。
- 組合 B 每檔 6,666,666.67 元為比例化持有部位，不一定符合票面單位。
- 不含交易、現金管理、負債管理、Token 贖回、錢包連接、智能合約、鏈上交易功能。
  現階段資產池估值定義為池內債券估值總和。

## 八、期末 Demo 流程

首頁介紹兩種 Token → 點 Token A 看背後 5 檔債券並點一檔看明細 →
看集中度（HHI 差異）→ 整體利率壓力測試 +100 bps →
個別債券壓力測試（只調 BND011）→ 看貢獻分析（哪檔影響最大）→
比較 Token A 與 B。

## 九、開發確認清單

必要 9 項（Token 資訊、穿透、20 檔明細、曝險、HHI、Duration、
Pool／Token NAV、整體壓力測試、A/B 比較）與核心特色 2 項
（個別債券壓力測試、貢獻分析）皆已實作；選做 2 項
（自行組合 Token、錢包／鏈上交易）未做，刻意不做交易功能。

## 十、GitHub Pages 靜態版

GitHub Pages 不能跑 FastAPI／Docker，靜態版在 `docs/`：
計算改由 `docs/app.js` 在瀏覽器做，公式與 `backend/app/finance.py` 相同，
數字已驗證與 Docker 版一致。部署步驟見 `README-GITHUB-PAGES.md`。
