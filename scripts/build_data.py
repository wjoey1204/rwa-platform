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
# 產業依證交所產業別；MOPS 原始分類無法反映本質者，依主要營業項目歸類
# （正式專題 4.2）：台塑石化（BND004）歸入油電燃氣業、遠東投資（BND002）
# 歸入一般投資業。依此分類由面額權重算出的 Pool B 產業 HHI 為 0.2800，
# 與第五章 5.3 一致（(7/15)²+(3/15)²+5×(1/15)²=63/225）。
ISSUER_INFO = {
    "BND001": ("台灣電力股份有限公司", "油電燃氣"),
    "BND002": ("遠鼎投資股份有限公司", "一般投資"),
    "BND003": ("臺灣化學纖維股份有限公司", "塑膠工業"),
    "BND004": ("台塑石化股份有限公司", "油電燃氣"),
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
# 信用評等：取自正式專題附錄 A（表 A-1、A-2），評等對象皆為發行人，
# 另 BND015 同時有債券評等 twA-。14 檔有評等，6 檔未查得公開評等資料
# （BND001、002、003、007、009、010），未查得者不收錄、不臆測。
# 評等日期為附錄所載日期；無日期者該欄位留空。BND004、BND008 的評等
# 來自中華信評（原先 TDCC 文件未載、網站無法讀取，後由附錄 A 查得）。
# BND004 依文件表 4-2 與附錄 A-1 為 twAA（長期），無減號（與 BND005、
# BND008 的 twAA- 不同）；BND015 債券評等 twA- 之日期 2024/04/22 見附錄。
CREDIT_RATING = {
    "BND004": {"credit_rating": "twAA（長期）/ twA-1+（短期）", "credit_rating_agency": "中華信用評等",
               "credit_rating_date": "2026-10-19",
               "credit_rating_url": "https://www.taiwanratings.com/portal/front/memberProfile?ratingId=6042"},
    "BND005": {"credit_rating": "twAA-（長期）/ twA-1+（短期）", "credit_rating_agency": "中華信用評等",
               "credit_rating_date": "2026-09-24",
               "credit_rating_url": "https://www.taiwanratings.com/portal/front/viewMemberProfileArticle/31739?utm_source=chatgpt.com"},
    "BND006": {"credit_rating": "twAA+", "credit_rating_agency": "中華信用評等",
               "credit_rating_date": "2025-11-28"},
    "BND008": {"credit_rating": "twAA-（長期）/ twA-1+（短期）", "credit_rating_agency": "中華信用評等",
               "credit_rating_date": "2025-04-24",
               "credit_rating_url": "https://www.taiwanratings.com/portal/front/memberProfile?ratingId=5926"},
    "BND011": {"credit_rating": "twAA+", "credit_rating_agency": "中華信用評等",
               "credit_rating_date": "2024-10-29"},
    "BND012": {"credit_rating": "twAA+", "credit_rating_agency": "中華信用評等"},
    "BND013": {"credit_rating": "twAA+", "credit_rating_agency": "中華信用評等"},
    "BND014": {"credit_rating": "twAA+", "credit_rating_agency": "中華信用評等",
               "credit_rating_date": "2024-10-16"},
    "BND015": {"credit_rating": "twA+", "credit_rating_agency": "中華信用評等",
               "credit_rating_date": "2024-03-07", "credit_rating_bond": "twA-",
               "credit_rating_bond_date": "2024-04-22"},
    "BND016": {"credit_rating": "twAA+", "credit_rating_agency": "中華信用評等",
               "credit_rating_date": "2025-12-18"},
    "BND017": {"credit_rating": "twAA+（長期）/ twA-1+（短期）", "credit_rating_agency": "中華信用評等",
               "credit_rating_date": "2026-09-24",
               "credit_rating_url": "https://www.taiwanratings.com/portal/front/viewMemberProfileArticle/31739?utm_source=chatgpt.com"},
    "BND018": {"credit_rating": "twA+", "credit_rating_agency": "中華信用評等",
               "credit_rating_date": "2025-01-17"},
    "BND019": {"credit_rating": "A+(twn)", "credit_rating_agency": "惠譽信評"},
    "BND020": {"credit_rating": "A-(twn) / F1(twn)", "credit_rating_agency": "惠譽信評",
               "credit_rating_date": "2026-06-06"},
}

# 原始代碼、ISIN、清償順位與還本方式：取自正式專題附錄 A（表 A-1、A-2）。
# 清償順位：BND001–010 為無擔保普通公司債；金融債依附錄所載主／一般／次順位。
# 還本方式：分期還本 4 檔（BND003、004 第 9、10 年各 50%；BND007 第 4、5 年
# 各 50%；BND009 第 9、10 年各 50%），其餘 16 檔到期一次還本。
BOND_META = {
    "BND001": {"original_code": "B903AI", "isin": "TW000B903AI5", "seniority": "普通（無擔保）", "repayment": "到期一次還本"},
    "BND002": {"original_code": "B92366", "isin": "TW000B923663", "seniority": "普通（無擔保）", "repayment": "到期一次還本"},
    "BND003": {"original_code": "B702AV", "isin": "TW000B702AV4", "seniority": "普通（無擔保）", "repayment": "分期還本（第 9、10 年各還本 50%）"},
    "BND004": {"original_code": "B712FZ", "isin": "TW000B712FZ3", "seniority": "普通（無擔保）", "repayment": "分期還本（第 9、10 年各還本 50%）"},
    "BND005": {"original_code": "B95468", "isin": "TW000B954684", "seniority": "普通（無擔保）", "repayment": "到期一次還本"},
    "BND006": {"original_code": "B93922", "isin": "TW000B939222", "seniority": "普通（無擔保）", "repayment": "到期一次還本"},
    "BND007": {"original_code": "B68125", "isin": "TW000B681253", "seniority": "普通（無擔保）", "repayment": "分期還本（第 4、5 年各還本 50%）"},
    "BND008": {"original_code": "B801AW", "isin": "TW000B801AW2", "seniority": "普通（無擔保）", "repayment": "到期一次還本"},
    "BND009": {"original_code": "B718BU", "isin": "TW000B718BU0", "seniority": "普通（無擔保）", "repayment": "分期還本（第 9、10 年各還本 50%）"},
    "BND010": {"original_code": "B94665", "isin": "TW000B946656", "seniority": "普通（無擔保）", "repayment": "到期一次還本"},
    "BND011": {"original_code": "G179C7", "isin": "TW000G179C71", "seniority": "次順位", "repayment": "到期一次還本"},
    "BND012": {"original_code": "G107CM", "isin": "TW000G107CM6", "seniority": "主順位", "repayment": "到期一次還本"},
    "BND013": {"original_code": "G102BL", "isin": "TW000G102BL1", "seniority": "一般順位", "repayment": "到期一次還本"},
    "BND014": {"original_code": "G159AB", "isin": "TW000G159AB4", "seniority": "一般順位", "repayment": "到期一次還本"},
    "BND015": {"original_code": "G11664", "isin": "TW000G116644", "seniority": "次順位", "repayment": "到期一次還本"},
    "BND016": {"original_code": "G12743", "isin": "TW000G127435", "seniority": "主順位", "repayment": "到期一次還本"},
    "BND017": {"original_code": "G11488", "isin": "TW000G114888", "seniority": "主順位", "repayment": "到期一次還本"},
    "BND018": {"original_code": "G10924", "isin": "TW000G109243", "seniority": "一般順位", "repayment": "到期一次還本"},
    "BND019": {"original_code": "G139AP", "isin": "TW000G139AP6", "seniority": "次順位", "repayment": "到期一次還本"},
    "BND020": {"original_code": "G12529", "isin": "TW000G125298", "seniority": "次順位", "repayment": "到期一次還本"},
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
        bond.update(BOND_META.get(bid, {}))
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
