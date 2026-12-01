"""由 5.4.2 Excel 重新產出 backend/data/*.json。

用法：
    python3 scripts/build_data.py "5.4.2______________________1.xlsx"

說明：
- 讀取「債券資料」「逐期現金流」「估值結果」「公債利率」四張表。
- Duration 由現金流現值加權計算，不直接抄 Excel（Excel 5.4.2 本身沒有 Duration 欄位）：
  Macaulay = Σ(τ×PV)/V，Modified = Macaulay/(1+y)。
- 資產池 HHI 發行人／產業取自第五章 5.3（寫在程式內常數），
  並同時算出面額權重 HHI 供對照；在本模型中兩者數值一致。
- 產出後請用 `python3 -m backend.app` 或 API 自行核對 A/B 池合計。
"""
from __future__ import annotations

import json
import sys
from collections import defaultdict
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "backend" / "data"

ISSUER_HHI = {"A": 0.2650, "B": 0.0667}
INDUSTRY_HHI = {"A": 1.0000, "B": 0.2800}

# 發行人名稱與產業別：取自各債券之 TDCC 條款文件（bonds.json 的 tdcc_url），
# 產業依 TWSE 產業別歸類。5.4.2 Excel 本身未列發行人名稱與產業別。
# 注意：依此分類由面額權重算出的 Pool B 產業 HHI 為 0.2711，與第五章 5.3
# 的 0.2800 有差距（歸類口徑不同，例如台塑石化歸入塑膠工業或能源業）；
# 平台顯示的產業 HHI 仍採 5.3 之值，並加註說明，見 docs/app.js。
ISSUER_INFO = {
    "BND001": ("台灣電力股份有限公司", "油電燃氣"),
    "BND002": ("遠鼎投資股份有限公司", "其他"),
    "BND003": ("臺灣化學纖維股份有限公司", "塑膠工業"),
    "BND004": ("台塑石化股份有限公司", "塑膠工業"),
    "BND005": ("中國信託金融控股股份有限公司", "金融保險"),
    "BND006": ("富邦綜合證券股份有限公司", "金融保險"),
    "BND007": ("南亞科技股份有限公司", "半導體"),
    "BND008": ("中國鋼鐵股份有限公司", "鋼鐵工業"),
    "BND009": ("台灣中油股份有限公司", "油電燃氣"),
    "BND010": ("遠傳電信股份有限公司", "通信網路"),
    "BND011": ("國泰世華商業銀行股份有限公司", "金融保險"),
    "BND012": ("台北富邦商業銀行股份有限公司", "金融保險"),
    "BND013": ("玉山商業銀行股份有限公司", "金融保險"),
    "BND014": ("第一商業銀行股份有限公司", "金融保險"),
    "BND015": ("臺灣新光商業銀行股份有限公司", "金融保險"),
    "BND016": ("臺灣土地銀行股份有限公司", "金融保險"),
    "BND017": ("中國信託商業銀行股份有限公司", "金融保險"),
    "BND018": ("聯邦商業銀行股份有限公司", "金融保險"),
    "BND019": ("遠東國際商業銀行股份有限公司", "金融保險"),
    "BND020": ("板信商業銀行股份有限公司", "金融保險"),
}
# 信用評等（僅收錄已查證者）：BND005 twAA-、BND017 twAA+，皆為中華信評，
# 見 Taiwan Ratings 2024-09-24 評等確認（中信金控與中信銀評等獲確認；展望「穩定」）
# 及其 TDCC 條款文件。BND004、BND008 的 TDCC 文件未載明評等，其 Taiwan Ratings
# 頁面亦無法讀取，故不收錄評等，不臆測。
CREDIT_RATING = {
    "BND005": {"credit_rating": "twAA-", "credit_rating_agency": "中華信用評等",
               "credit_rating_url": "https://www.taiwanratings.com/portal/front/viewMemberProfileArticle/31739?utm_source=chatgpt.com"},
    "BND017": {"credit_rating": "twAA+", "credit_rating_agency": "中華信用評等",
               "credit_rating_url": "https://www.taiwanratings.com/portal/front/viewMemberProfileArticle/31739?utm_source=chatgpt.com"},
}


def main(excel_path: str) -> None:
    wb = openpyxl.load_workbook(excel_path, data_only=True)
    ws = wb["公債利率"]
    gov = [
        {"code": r[0], "remaining_years": r[1], "ytm": r[2], "original_years": r[3], "source": r[4]}
        for r in list(ws.iter_rows(values_only=True))[4:]
        if r[0] and str(r[0]).startswith("A")
    ]
    wsb = wb["債券資料"]
    rows = list(wsb.iter_rows(values_only=True))
    h = [i for i, r in enumerate(rows) if r and r[0] == "Bond ID"][0]
    bond_rows = [r for r in rows[h + 1:] if r[0] and str(r[0]).startswith("BND")]

    wsv = wb["估值結果"]
    rowsv = list(wsv.iter_rows(values_only=True))
    hv = [i for i, r in enumerate(rowsv) if r and r[0] == "Bond ID"][0]
    val = {
        r[0]: {"valuation": r[7], "price_per_100": r[8], "premium": r[9], "future_periods": r[6]}
        for r in rowsv[hv + 1:] if r[0] and str(r[0]).startswith("BND")
    }

    wsc = wb["逐期現金流"]
    rowsc = list(wsc.iter_rows(values_only=True))
    hc = [i for i, r in enumerate(rowsc) if r and r[0] == "Bond ID"][0]
    cfs = [
        {"bond_id": r[0], "pool": r[1], "period": r[2], "payment_date": r[3].strftime("%Y-%m-%d"),
         "face": r[4], "coupon": r[5], "discount_rate": r[6], "balance_before": r[7],
         "interest": r[8], "principal": r[9], "principal_ratio": r[10],
         "cashflow": r[11], "tau": r[12], "pv": r[13]}
        for r in rowsc[hc + 1:] if r[0]
    ]
    by: dict[str, list[dict]] = defaultdict(list)
    for c in cfs:
        by[c["bond_id"]].append(c)

    bonds = []
    for r in bond_rows:
        bid = r[0]
        lst = by[bid]
        v = sum(x["pv"] for x in lst)
        mac = sum(x["tau"] * x["pv"] for x in lst) / v
        mod = mac / (1 + r[11])
        vv = val[bid]
        issuer, industry = ISSUER_INFO[bid]
        bond = {
            "id": bid, "pool": r[1],
            "issuer": issuer, "industry": industry, "issuer_source": "TDCC 條款文件",
            "issue_date": r[2].strftime("%Y-%m-%d"), "maturity_date": r[3].strftime("%Y-%m-%d"),
            "coupon": r[4], "face": r[5], "remaining_years_ch4": r[6],
            "discount_rate": r[11], "tdcc_url": r[12],
            "valuation": vv["valuation"], "price_per_100": vv["price_per_100"],
            "premium_vs_face": vv["premium"], "future_periods": vv["future_periods"],
            "macaulay_duration": round(mac, 6), "modified_duration": round(mod, 6),
            "face_weight_in_pool": r[5] / 100_000_000,
        }
        bond.update(CREDIT_RATING.get(bid, {}))
        bonds.append(bond)
    bonds.sort(key=lambda x: x["id"])

    pools = {}
    for pool in ("A", "B"):
        bs = [b for b in bonds if b["pool"] == pool]
        total = sum(b["valuation"] for b in bs)
        face = sum(b["face"] for b in bs)
        mac = sum(b["valuation"] * b["macaulay_duration"] for b in bs) / total
        mod = sum(b["valuation"] * b["modified_duration"] for b in bs) / total
        pools[pool] = {
            "pool_id": f"POOL-{pool}", "pool": pool, "token_id": f"RWA-TOKEN-{pool}",
            "type": "集中型資產池" if pool == "A" else "分散型資產池",
            "bond_count": len(bs), "face_total": face, "pool_nav": round(total, 2),
            "token_supply": 10000, "token_nav": round(total / 10000, 2),
            "premium_vs_face": round(total / face - 1, 6),
            "issuer_hhi": ISSUER_HHI[pool], "industry_hhi": INDUSTRY_HHI[pool],
            "bond_weight_hhi_face": round(sum(b["face_weight_in_pool"] ** 2 for b in bs), 6),
            "macaulay_duration": round(mac, 6), "modified_duration": round(mod, 6),
            "bond_ids": [b["id"] for b in bs],
        }
    meta = {
        "project": "RWA 債券資產池資訊穿透與金融風險分析平台",
        "benchmark_date": "2026-11-13",
        "source": "5.4.2 Excel：第四章表4-2、4-3；TDCC 發行辦法；TPEx 2026/11/13 公債 YTM；5.4.1 線性插值折現率；5.4.2 逐期現金流折現",
        "notes": [
            "HHI 發行人／產業數值來自第五章 5.3，非 5.4.2 Excel 直接計算；發行人 HHI 與面額權重 HHI 在本模型中數值一致（每檔債券為不同發行人）。",
            "BND018 剩餘年期 1.79 年低於最短公債 1.933 年，折現率直接取最低殖利率 1.5525%，未外推。",
            "忽略信用利差、假日順延、逐張取整、稅費；屬研究模型估值，非市場價。",
            "組合 B 每檔 6,666,666.67 元為比例化持有部位。",
            "Modified Duration 由 5.4.2 現金流現值加權計算：Macaulay = Σ(τ×PV)/V，Modified = Macaulay/(1+y)；資產池 Duration 為估值加權。",
        ],
        "gov_yields": gov,
    }
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "bonds.json").write_text(json.dumps(bonds, ensure_ascii=False, indent=2), encoding="utf-8")
    (OUT / "cashflows.json").write_text(json.dumps(cfs, ensure_ascii=False, indent=2), encoding="utf-8")
    (OUT / "pools.json").write_text(json.dumps({"meta": meta, "pools": pools}, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"寫出 {len(bonds)} 檔債券、{len(cfs)} 筆現金流")
    print(f"A: {pools['A']['pool_nav']:,.2f} / B: {pools['B']['pool_nav']:,.2f}")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        raise SystemExit("用法：python3 scripts/build_data.py <5.4.2 Excel 路徑>")
    main(sys.argv[1])
