"""RWA 平台金融計算引擎（純 Python，不依賴 Streamlit）

資料來源：5.4.2 Excel（基準日 2026/11/13）
- 折現率 y_i：5.4.1 以 TPEx 公債 YTM 線性插值
- 估值：逐期現金流折現 PV = CF / (1+y)^tau，tau = 付款日與基準日相差天數 / 365
- Duration：Macaulay = sum(tau*PV)/V，Modified = Macaulay/(1+y)，資產池為估值加權
- 壓力測試：一律 Full Repricing（重算每筆現金流），不是只用 Duration 一階近似；
  Duration 估計只並列顯示，方便比較誤差。
- BND018 例外：剩餘年期 1.79 年低於最短公債 1.933 年，折現率取最低殖利率 1.5525%，未外推。
"""
from __future__ import annotations

import json
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parents[1] / "data"


def _load(name: str):
    return json.loads((DATA_DIR / name).read_text(encoding="utf-8"))


def load_all():
    bonds = _load("bonds.json")
    cashflows = _load("cashflows.json")
    pools_doc = _load("pools.json")
    return bonds, cashflows, pools_doc


BONDS, CASHFLOWS, POOLS_DOC = load_all()
POOLS = POOLS_DOC["pools"]
META = POOLS_DOC["meta"]

BONDS_BY_ID = {b["id"]: b for b in BONDS}
CFS_BY_BOND: dict[str, list[dict]] = {}
for cf in CASHFLOWS:
    CFS_BY_BOND.setdefault(cf["bond_id"], []).append(cf)


def bond_value(bond_id: str, dy: float = 0.0) -> float:
    """單一債券在折現率變動 dy（小數，如 +100bps = 0.01）下的 Full Repricing 價值。"""
    bond = BONDS_BY_ID[bond_id]
    y = bond["discount_rate"] + dy
    return sum(cf["cashflow"] / (1 + y) ** cf["tau"] for cf in CFS_BY_BOND[bond_id])


def pool_value(pool: str, dy: float = 0.0, single_bond: str | None = None) -> float:
    """資產池價值。dy 套用到全部債券（整體情境），或只套用到 single_bond（個別情境）。"""
    total = 0.0
    for bond in BONDS:
        if bond["pool"] != pool:
            continue
        if single_bond is None:
            total += bond_value(bond["id"], dy)
        elif bond["id"] == single_bond:
            total += bond_value(bond["id"], dy)
        else:
            total += bond["valuation"]
    return total


def stress_overall(pool: str, bps: int) -> dict:
    base = POOLS[pool]
    dy = bps / 10_000
    new_value = pool_value(pool, dy)
    mod = base["modified_duration"]
    return {
        "pool": pool,
        "mode": "overall",
        "bps": bps,
        "base_pool_nav": base["pool_nav"],
        "base_token_nav": base["token_nav"],
        "new_pool_nav": round(new_value, 2),
        "new_token_nav": round(new_value / base["token_supply"], 2),
        "delta_pool_nav": round(new_value - base["pool_nav"], 2),
        "delta_token_nav": round((new_value - base["pool_nav"]) / base["token_supply"], 2),
        "delta_pct": round((new_value / base["pool_nav"] - 1) * 100, 4),
        "duration_approx_pct": round(-mod * dy * 100, 4),
        "modified_duration": mod,
    }


def stress_single(pool: str, bond_id: str, bps: int) -> dict:
    base = POOLS[pool]
    bond = BONDS_BY_ID[bond_id]
    dy = bps / 10_000
    new_bond_value = bond_value(bond_id, dy)
    new_pool = pool_value(pool, dy, single_bond=bond_id)
    return {
        "pool": pool,
        "mode": "single",
        "bond_id": bond_id,
        "bps": bps,
        "base_bond_value": bond["valuation"],
        "new_bond_value": round(new_bond_value, 2),
        "delta_bond_value": round(new_bond_value - bond["valuation"], 2),
        "delta_bond_pct": round((new_bond_value / bond["valuation"] - 1) * 100, 4),
        "base_pool_nav": base["pool_nav"],
        "new_pool_nav": round(new_pool, 2),
        "base_token_nav": base["token_nav"],
        "new_token_nav": round(new_pool / base["token_supply"], 2),
        "delta_pool_nav": round(new_pool - base["pool_nav"], 2),
        "delta_token_nav": round((new_pool - base["pool_nav"]) / base["token_supply"], 2),
        "delta_token_pct": round((new_pool / base["pool_nav"] - 1) * 100, 4),
        "bond_modified_duration": bond["modified_duration"],
        "note": "ΔV_Pool = ΔV_債券；ΔNAV_Token = ΔV_債券 / Token Supply（10,000）",
    }


def contribution(pool: str, bps: int) -> dict:
    """整體利率變動下，每檔債券對資產池價值變動的貢獻（Full Repricing）。"""
    base = POOLS[pool]
    dy = bps / 10_000
    rows = []
    total_delta = 0.0
    for bond in BONDS:
        if bond["pool"] != pool:
            continue
        new_v = bond_value(bond["id"], dy)
        delta = new_v - bond["valuation"]
        total_delta += delta
        rows.append({
            "bond_id": bond["id"],
            "base_value": bond["valuation"],
            "new_value": round(new_v, 2),
            "delta": round(delta, 2),
            "delta_pct": round((new_v / bond["valuation"] - 1) * 100, 4),
            "face_weight": bond["face_weight_in_pool"],
        })
    rows.sort(key=lambda r: r["delta"])
    for r in rows:
        r["share_pct"] = round(r["delta"] / total_delta * 100, 2) if total_delta else 0.0
    return {
        "pool": pool, "bps": bps,
        "base_pool_nav": base["pool_nav"],
        "total_delta": round(total_delta, 2),
        "total_delta_pct": round(total_delta / base["pool_nav"] * 100, 4),
        "rows": rows,
    }


def stress_series(pool: str) -> dict:
    base = POOLS[pool]
    points = []
    for bps in [-200, -100, -50, 0, 50, 100, 200]:
        dy = bps / 10_000
        v = pool_value(pool, dy)
        points.append({
            "bps": bps,
            "pool_nav": round(v, 2),
            "token_nav": round(v / base["token_supply"], 2),
            "delta_pct_full": round((v / base["pool_nav"] - 1) * 100, 4),
            "delta_pct_duration": round(-base["modified_duration"] * dy * 100, 4),
        })
    return {"pool": pool, "base_token_nav": base["token_nav"], "modified_duration": base["modified_duration"], "points": points}
