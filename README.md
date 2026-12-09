# RWA 底層資產風險透明化與壓力測試平台

> 多資產池債券代幣化之價值傳導與金融風險分析平台。研究模擬平台，非交易所；
> 未實際持有債券、未發行真實 Token，所示經濟權益不代表法律所有權或實際請求權。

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

```text
rwa-platform/
├── Dockerfile / docker-compose.yml
├── requirements.txt
├── backend/
│   ├── app/
│   │   ├── main.py          # FastAPI：/api/* + 靜態前端
│   │   └── finance.py       # 金融計算引擎與參數驗證
│   └── data/
│       ├── bonds.json       # 20 檔債券
│       ├── cashflows.json   # 122 筆逐期現金流
│       └── pools.json       # 資產池、集中度、基準日與資料來源
├── frontend/                # Docker 版介面，由 /api/data 載入研究資料
├── docs/                    # GitHub Pages 靜態版，含同一份 JSON 資料
└── scripts/
    ├── build_data.py
    └── verify-20261206.js   # 金融數值與 UI/UX 改版驗證
```

Docker 版與 GitHub Pages 版共用同一套介面與互動計算邏輯；差別只在資料載入：
Docker 版呼叫 FastAPI `/api/data`，靜態版讀取 `docs/data/*.json`。後端 API 仍保留
估值、集中度、壓力測試、貢獻分析與投資組合計算端點。

## 四、五頁功能與資訊層級

介面採漸進式揭露：核心結果與白話解讀預設顯示，詳細圖表收在子頁籤，
公式、變數、實際數值代入、假設與報告章節收在「查看計算依據」。

| 頁面 | 核心功能 | 詳細／進階內容 |
|---|---|---|
| Page 1 Token 總覽 | Token A/B 指標性淨值、配置特性、修正存續期間、差異摘要 | Token 詳情、完整比較、模擬發行量設定、價值計算依據 |
| Page 2 底層資產穿透 | Token—債券關係圖、精簡債券清單 | 基本資訊、信用來源、估值敏感度、逐期現金流四個子頁籤 |
| Page 3 集中度分析 | 集中度摘要 | 發行人曝險、產業曝險、期限結構三個子頁籤；HHI 公式 |
| Page 4 利率壓力測試 | 整體壓力測試核心結果 | 個別債券衝擊、損失來源、進階模型比較三個子頁籤 |
| Page 5 投資人組合 | 組合價值、最大產業、整體 Duration、+100 bps 變動、動態洞察 | 持有部位、合併發行人、合併產業、利率風險四個子頁籤 |

統一術語：資產池估計價值、每單位 Token 指標性淨值、修正存續期間、
現金流重新折現法、修正存續期間近似法、集中度指標（HHI）、模擬發行量。

Page 5 持有數量僅接受非負整數，且不得超過目前模擬發行量；靜態版與
FastAPI 後端均同步驗證。

## 五、已驗證的關鍵數字（基準日 2026/11/13、模擬發行量 10,000）

|  | Token A（集中型） | Token B（分散型） |
|---|---:|---:|
| 底層債券 | 5 檔 | 15 檔 |
| 持有總面額 | 100,000,000 元 | 100,000,000 元 |
| 資產池估計價值 | **103,901,205.24 元** | **102,206,262.46 元** |
| 每單位 Token 指標性淨值 | **10,390.12 元** | **10,220.63 元** |
| 發行人集中度指標（HHI） | 0.2650 | 0.0667 |
| 產業集中度指標（HHI） | 1.0000 | 0.2800 |
| 修正存續期間 | **6.6374** | **4.9583** |
| +100 bps 指標性淨值 | **9,728.54 元** | **9,732.00 元** |
| +200 bps 指標性淨值 | **9,119.60 元** | **9,277.53 元** |
| +100 bps 前兩大損失貢獻 | **74.41%** | **23.44%** |

其他驗收值：

- BND011 單獨 +100 bps：價值減少 3,071,932.02 元，Token A 指標性淨值降至 10,082.93 元。
- Token A、B 各持有 100 單位：組合估計總價值 2,061,074.67 元。
- 合併金融保險業曝險 73.33%；合併發行人 HHI 0.0829；合併產業 HHI 0.5533。
- 組合 +100 bps 估計價值變動 −115,020.83 元（−5.58%）。

## 六、API

- `GET /api/health`、`GET /api/meta`、`GET /api/data`
- `GET /api/tokens`、`GET /api/tokens/{A|B}`
- `GET /api/bonds/{BND001…BND020}`（含逐期現金流）
- `GET /api/concentration/{A|B}`
- `GET /api/stress?pool=A&mode=overall&bps=100&supply=10000`
- `GET /api/stress?pool=A&mode=single&bond_id=BND011&bps=100&supply=10000`
- `GET /api/contribution?pool=A&bps=100`
- `GET /api/mode2-summary?pool=A&supply=10000`
- `GET /api/portfolio?qty_a=100&qty_b=100&supply=10000`
- `GET /api/stress-series?pool=A&supply=10000`、`GET /api/compare?supply=10000`

## 七、方法與限制

- 折現率以 TPEx 2026/11/13 五筆公債殖利率線性插值；BND018 剩餘年期低於
  最短公債觀測點，採邊界殖利率 1.5525%，不外推。
- 估值採逐期現金流折現；壓力測試主要結果採現金流重新折現法，
  修正存續期間近似法僅作進階對照。
- 忽略信用利差、違約、流動性、假日順延、逐張取整、稅費與交易成本。
- 債券條款為真實公開資料；持有面額與 Token 發行量為模擬設定；
  估計價值、HHI、Duration 與壓力測試為模型計算結果。
- 不含交易、錢包、智能合約、鏈上交易、真實代幣發行或法律所有權移轉。

## 八、驗證

```bash
node scripts/verify-20261206.js
```

驗證涵蓋金融驗收值、五頁漸進式揭露、子頁籤、動態白話解釋與計算依據、
利率上升／下降／0 bps、零持有與單一 Token、持有數量上限，以及
`docs/` 與 `frontend/` 介面同步。

## 九、GitHub Pages 靜態版

線上站：https://wjoey1204.github.io/rwa-platform/

GitHub Pages 由 `main` 分支的 `/docs` 目錄部署。靜態版在瀏覽器內使用與
後端相同的金融公式計算，數字已與 Docker 版及書面報告驗收值核對。
