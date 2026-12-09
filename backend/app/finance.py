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


def _eff_supply(base: dict, supply: int | None) -> int:
    """每單位 Token NAV 採用的發行量。預設用 pools.json 的 token_supply（10,000，
    第二章 2.4 基準假設）；第三章 F1 保留參數調整彈性時由呼叫端傳入。"""
    if supply is None:
        return base["token_supply"]
    if supply <= 0:
        raise ValueError("supply 必須為正整數")
    return supply


def stress_overall(pool: str, bps: int, supply: int | None = None) -> dict:
    base = POOLS[pool]
    s = _eff_supply(base, supply)
    dy = bps / 10_000
    new_value = pool_value(pool, dy)
    mod = base["modified_duration"]
    return {
        "pool": pool,
        "mode": "overall",
        "bps": bps,
        "base_pool_nav": base["pool_nav"],
        "base_token_nav": round(base["pool_nav"] / s, 2),
        "new_pool_nav": round(new_value, 2),
        "new_token_nav": round(new_value / s, 2),
        "delta_pool_nav": round(new_value - base["pool_nav"], 2),
        "delta_token_nav": round((new_value - base["pool_nav"]) / s, 2),
        "delta_pct": round((new_value / base["pool_nav"] - 1) * 100, 4),
        "duration_approx_pct": round(-mod * dy * 100, 4),
        "modified_duration": mod,
    }


def stress_single(pool: str, bond_id: str, bps: int, supply: int | None = None) -> dict:
    base = POOLS[pool]
    s = _eff_supply(base, supply)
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
        "base_token_nav": round(base["pool_nav"] / s, 2),
        "new_token_nav": round(new_pool / s, 2),
        "delta_pool_nav": round(new_pool - base["pool_nav"], 2),
        "delta_token_nav": round((new_pool - base["pool_nav"]) / s, 2),
        "delta_token_pct": round((new_pool / base["pool_nav"] - 1) * 100, 4),
        "bond_modified_duration": bond["modified_duration"],
        "note": f"ΔV_Pool = ΔV_債券；ΔNAV_Token = ΔV_債券 / Token Supply（{s:,}）",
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
    rows.sort(key=lambda r: abs(r["delta"]), reverse=True)
    for r in rows:
        r["share_pct"] = round(r["delta"] / total_delta * 100, 2) if total_delta else 0.0
    return {
        "pool": pool, "bps": bps,
        "base_pool_nav": base["pool_nav"],
        "total_delta": round(total_delta, 2),
        "total_delta_pct": round(total_delta / base["pool_nav"] * 100, 4),
        "rows": rows,
    }


def mode2_summary(pool: str, supply: int | None = None) -> dict:
    """各檔債券獨立衝擊彙整（+100 bps，見 5.4.2_5.5「損失貢獻彙整表」）。

    每檔債券單獨折現率 +100 bps 的獨立衝擊結果，與 /api/stress?mode=single
    單檔結果一致；每單位變動與衝擊後 NAV 隨發行量連動。
    """
    s = _eff_supply(POOLS[pool], supply)
    total = stress_overall(pool, 100, s)["delta_pool_nav"]
    rows = []
    for bond in BONDS:
        if bond["pool"] != pool:
            continue
        d = stress_single(pool, bond["id"], 100, s)
        rows.append({
            "bond_id": bond["id"],
            "base_value": d["base_bond_value"],
            "delta": d["delta_bond_value"],
            "per_unit_delta": round(d["delta_bond_value"] / s, 2),
            "share_pct": round(d["delta_bond_value"] / total * 100, 2) if total else 0.0,
            "post_token_nav": d["new_token_nav"],
            "post_delta_pct": d["delta_token_pct"],
        })
    rows.sort(key=lambda r: abs(r["delta"]), reverse=True)
    return {"pool": pool, "bps": 100, "supply": s, "rows": rows}


def portfolio(qty_a: int, qty_b: int, supply: int | None = None) -> dict:
    """投資人跨 Token 組合（第三章 F5，Page 5 Investor Portfolio）。

    持有份額 = 持有單位數 / Token Supply；每檔債券持有價值 = 份額 × 基準價值，
    持有面額 = 份額 × 持有面額。發行人／產業曝險與 HHI 以持有面額權重彙總
    （與 Page 3／第五章 5.2、5.3 口徑一致）；整體 Modified Duration 以持有
    價值加權；壓力測試為 Full Repricing（Duration 近似並列對照）。
    持有數量為 0 時總價值為 0，Duration 與 HHI 皆為 0。
    持有數量必須是非負整數，且不得超過模擬發行量。
    """
    s = _eff_supply(POOLS["A"], supply)
    if not isinstance(qty_a, int) or not isinstance(qty_b, int):
        raise ValueError("持有數量必須是非負整數")
    if qty_a < 0 or qty_b < 0:
        raise ValueError("持有數量不得為負數")
    if qty_a > s or qty_b > s:
        raise ValueError(f"持有數量不得超過模擬發行量 {s:,} 單位")
    share = {"A": qty_a / s, "B": qty_b / s}
    token_nav = {k: round(POOLS[k]["pool_nav"] / s, 2) for k in ("A", "B")}
    # 各 Token 部位價值與總價值皆由底層債券穿透加總（第三章 F5），不用
    # 「持有數量 × 四捨五入後的每單位 Token NAV」相乘，以免四捨五入誤差累積
    #（100 單位時兩種算法差約 0.05 元）。
    value = {"A": 0.0, "B": 0.0}
    total_face = 0.0
    dur_num = 0.0
    issuer_rows: list[dict] = []
    industry: dict[str, dict] = {}
    for bond in BONDS:
        sh = share[bond["pool"]]
        hv = sh * bond["valuation"]
        hf = sh * bond["face"]
        value[bond["pool"]] += hv
        total_face += hf
        dur_num += hv * bond["modified_duration"]
        if sh > 0:
            issuer_rows.append({
                "bond_id": bond["id"], "pool": bond["pool"], "issuer": bond["issuer"],
                "industry": bond["industry"], "holding_face": round(hf, 2),
                "holding_value": round(hv, 2),
                "modified_duration": bond["modified_duration"],
            })
            agg = industry.setdefault(bond["industry"], {"bond_count": 0, "holding_face": 0.0, "holding_value": 0.0})
            agg["bond_count"] += 1
            agg["holding_face"] += hf
            agg["holding_value"] += hv
    total_face = round(total_face, 2)
    value = {k: round(v, 2) for k, v in value.items()}
    # 總價值取兩部位四捨五入後之和，使卡片上「A 部位＋B 部位＝總價值」精確成立
    #（與未四捨五入原始加總相差至多 0.01 元）。
    total_value = round(value["A"] + value["B"], 2)
    for r in issuer_rows:
        r["face_weight"] = round(r["holding_face"] / total_face, 6) if total_face else 0.0
        r["value_weight"] = round(r["holding_value"] / total_value, 6) if total_value else 0.0
    issuer_rows.sort(key=lambda r: (-r["face_weight"], -r["holding_value"], r["bond_id"]))
    industry_rows = [
        {"industry": k, "bond_count": v["bond_count"], "holding_face": round(v["holding_face"], 2),
         "holding_value": round(v["holding_value"], 2),
         "face_weight": round(v["holding_face"] / total_face, 6) if total_face else 0.0,
         "value_weight": round(v["holding_value"] / total_value, 6) if total_value else 0.0}
        for k, v in industry.items()
    ]
    industry_rows.sort(key=lambda r: (-r["face_weight"], -r["holding_value"], r["industry"]))
    issuer_hhi = round(sum(r["face_weight"] ** 2 for r in issuer_rows), 4) if total_face else 0.0
    industry_hhi = round(sum(r["face_weight"] ** 2 for r in industry_rows), 4) if total_face else 0.0
    modified_duration = round(dur_num / total_value, 4) if total_value else 0.0
    stress = []
    for bps in (50, 100, 200):
        dy = bps / 10_000
        new_value = 0.0
        for bond in BONDS:
            new_value += share[bond["pool"]] * bond_value(bond["id"], dy)
        new_value = round(new_value, 2)
        # 變動金額由四捨五入後的顯示值相減，使表內「變動後－基準＝變動」精確成立
        full_delta = round(new_value - total_value, 2)
        dur_delta = round(-modified_duration * dy * total_value, 2)
        stress.append({
            "bps": bps, "new_value": new_value,
            "full_delta": full_delta,
            "full_delta_pct": round(full_delta / total_value * 100, 4) if total_value else 0.0,
            "duration_delta": dur_delta,
            "duration_delta_pct": round(-modified_duration * dy * 100, 4),
        })
    return {
        "qty_a": qty_a, "qty_b": qty_b, "supply": s,
        "pro_rata_a": round(share["A"] * 100, 6), "pro_rata_b": round(share["B"] * 100, 6),
        "token_nav_a": token_nav["A"], "token_nav_b": token_nav["B"],
        "value_a": value["A"], "value_b": value["B"],
        "weight_a": round(value["A"] / total_value, 6) if total_value else 0.0,
        "weight_b": round(value["B"] / total_value, 6) if total_value else 0.0,
        "total_value": total_value, "total_face": total_face,
        "modified_duration": modified_duration,
        "issuer_hhi": issuer_hhi, "industry_hhi": industry_hhi,
        "issuer_rows": issuer_rows, "industry_rows": industry_rows,
        "stress": stress,
    }


def stress_series(pool: str, supply: int | None = None) -> dict:
    base = POOLS[pool]
    s = _eff_supply(base, supply)
    points = []
    for bps in [-200, -100, -50, 0, 50, 100, 200]:
        dy = bps / 10_000
        v = pool_value(pool, dy)
        points.append({
            "bps": bps,
            "pool_nav": round(v, 2),
            "token_nav": round(v / s, 2),
            "delta_pct_full": round((v / base["pool_nav"] - 1) * 100, 4),
            "delta_pct_duration": round(-base["modified_duration"] * dy * 100, 4),
        })
    return {"pool": pool, "base_token_nav": round(base["pool_nav"] / s, 2), "modified_duration": base["modified_duration"], "points": points}
