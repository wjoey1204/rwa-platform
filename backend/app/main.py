"""RWA 平台後端：FastAPI + 靜態前端（不使用 Streamlit）

啟動（Docker 外本地測試）：uvicorn app.main:app --reload --port 8000
啟動（Docker）：docker compose up --build，開 http://localhost:8000
"""
from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from . import finance as fin

BASE_DIR = Path(__file__).resolve().parents[2]
FRONTEND_DIR = BASE_DIR / "frontend"

app = FastAPI(title="RWA Asset Pool Risk Analytics Platform", version="1.0.0")


@app.get("/api/health")
def health():
    return {"status": "ok", "benchmark_date": fin.META["benchmark_date"]}


@app.get("/api/meta")
def meta():
    return fin.META


@app.get("/api/data")
def platform_data():
    """Docker 版前端使用的完整研究資料，與 GitHub Pages 靜態 JSON 相同。"""
    return {
        "meta": fin.META,
        "pools": fin.POOLS,
        "bonds": fin.BONDS,
        "cashflows": fin.CASHFLOWS,
    }


@app.get("/api/tokens")
def tokens():
    return {"pools": fin.POOLS, "bonds": fin.BONDS}


@app.get("/api/tokens/{pool}")
def token_detail(pool: str):
    pool = pool.upper()
    if pool not in fin.POOLS:
        raise HTTPException(404, "pool 必須是 A 或 B")
    bonds = [b for b in fin.BONDS if b["pool"] == pool]
    return {"pool": fin.POOLS[pool], "bonds": bonds}


@app.get("/api/bonds/{bond_id}")
def bond_detail(bond_id: str):
    bond_id = bond_id.upper()
    if bond_id not in fin.BONDS_BY_ID:
        raise HTTPException(404, "找不到這檔債券")
    return {"bond": fin.BONDS_BY_ID[bond_id], "cashflows": fin.CFS_BY_BOND[bond_id]}


@app.get("/api/concentration/{pool}")
def concentration(pool: str):
    pool = pool.upper()
    if pool not in fin.POOLS:
        raise HTTPException(404, "pool 必須是 A 或 B")
    base = fin.POOLS[pool]
    bonds = [b for b in fin.BONDS if b["pool"] == pool]
    return {
        "pool": pool,
        "issuer_hhi": base["issuer_hhi"],
        "industry_hhi": base["industry_hhi"],
        "bond_weight_hhi_face": base["bond_weight_hhi_face"],
        "note": "發行人 HHI 與產業 HHI 來自第五章 5.3；面額權重 HHI 由 5.4.2 面額計算，"
                "在本模型中與發行人 HHI 數值一致（每檔債券為不同發行人）。"
                "集中度低不代表整體風險一定低，利率風險與信用風險需分開看。",
        "weights": [
            {"bond_id": b["id"], "face": b["face"], "face_weight": b["face_weight_in_pool"],
             "valuation": b["valuation"], "value_weight": round(b["valuation"] / base["pool_nav"], 6)}
            for b in bonds
        ],
    }


@app.get("/api/stress")
def stress(pool: str = "A", mode: str = "overall", bond_id: str | None = None, bps: int = 100, supply: int = 10000):
    pool = pool.upper()
    if pool not in fin.POOLS:
        raise HTTPException(404, "pool 必須是 A 或 B")
    if bps < -500 or bps > 500:
        raise HTTPException(400, "bps 建議在 -500 至 +500 之間")
    if supply not in (1000, 10000, 100000):
        raise HTTPException(400, "supply 須為 1,000、10,000 或 100,000")
    if mode == "overall":
        return fin.stress_overall(pool, bps, supply)
    if mode == "single":
        if not bond_id or bond_id.upper() not in fin.BONDS_BY_ID:
            raise HTTPException(400, "個別情境需指定有效的 bond_id")
        bond = fin.BONDS_BY_ID[bond_id.upper()]
        if bond["pool"] != pool:
            raise HTTPException(400, "這檔債券不在指定的資產池")
        return fin.stress_single(pool, bond_id.upper(), bps, supply)
    raise HTTPException(400, "mode 必須是 overall 或 single")


@app.get("/api/portfolio")
def portfolio(qty_a: int = 100, qty_b: int = 100, supply: int = 10000):
    """投資人跨 Token 組合（第三章 F5，Page 5）：依持有單位數穿透合併計算。"""
    if supply not in (1000, 10000, 100000):
        raise HTTPException(400, "supply 須為 1,000、10,000 或 100,000")
    if qty_a < 0 or qty_b < 0:
        raise HTTPException(400, "持有數量不得為負數")
    if qty_a > supply or qty_b > supply:
        raise HTTPException(400, f"持有數量不得超過模擬發行量 {supply:,} 單位")
    return fin.portfolio(qty_a, qty_b, supply)


@app.get("/api/mode2-summary")
def mode2_summary(pool: str = "A", supply: int = 10000):
    pool = pool.upper()
    if pool not in fin.POOLS:
        raise HTTPException(404, "pool 必須是 A 或 B")
    if supply not in (1000, 10000, 100000):
        raise HTTPException(400, "supply 須為 1,000、10,000 或 100,000")
    return fin.mode2_summary(pool, supply)


@app.get("/api/contribution")
def contribution(pool: str = "A", bps: int = 100):
    pool = pool.upper()
    if pool not in fin.POOLS:
        raise HTTPException(404, "pool 必須是 A 或 B")
    return fin.contribution(pool, bps)


@app.get("/api/stress-series")
def stress_series(pool: str = "A", supply: int = 10000):
    pool = pool.upper()
    if pool not in fin.POOLS:
        raise HTTPException(404, "pool 必須是 A 或 B")
    if supply not in (1000, 10000, 100000):
        raise HTTPException(400, "supply 須為 1,000、10,000 或 100,000")
    return fin.stress_series(pool, supply)


@app.get("/api/compare")
def compare(supply: int = 10000):
    if supply not in (1000, 10000, 100000):
        raise HTTPException(400, "supply 須為 1,000、10,000 或 100,000")
    # 回傳的 pools 依選定發行量調整每單位 Token NAV（資產池 NAV 不變）
    pools = {}
    for k, a in fin.POOLS.items():
        p = dict(a)
        p["token_supply"] = supply
        p["token_nav"] = round(a["pool_nav"] / supply, 2)
        pools[k] = p
    return {
        "pools": pools,
        "series": {"A": fin.stress_series("A", supply), "B": fin.stress_series("B", supply)},
        "conclusion": "兩池總面額同為 1 億元，但配置、剩餘年期、票面利率與現金流結構不同，"
                      "利率敏感度不同；集中度風險與利率風險是兩種不同的風險，"
                      "分散程度較高不代表利率敏感度一定較低。",
    }


# 靜態前端：放在最後，避免蓋掉 /api
if FRONTEND_DIR.exists():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIR), html=True), name="frontend")


@app.get("/")
def root():
    index = FRONTEND_DIR / "index.html"
    if index.exists():
        return FileResponse(index)
    return {"message": "RWA 平台後端已啟動，前端檔案尚未建立"}
