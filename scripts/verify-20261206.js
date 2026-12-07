// 2026-12-06 改版驗證（靜態版 docs/app.js）：Node VM + DOM/Plotly/fetch stub。
// 驗證項目：標題與 Token ID 已改為文件版、發行量切換器（1,000/10,000/100,000）
// 全站連動、加權平均剩餘年期、Page 5 投資人跨 Token 組合（第三章 F5）、
// 既有數值（NAV/HHI/Duration/壓力測試）未變。
// 用法：node scripts/verify-20261206.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'docs', 'data');
const readJSON = f => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
const BONDS = readJSON('bonds.json');
const CFS = readJSON('cashflows.json');
const POOLS_DOC = readJSON('pools.json');

// ---- stubs ----
function makeEl(id) {
  const el = {
    id, innerHTML: '', textContent: '',
    value: id === 'm2-bps' ? '100' : 'A',
    style: {}, dataset: {},
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener() {}, onclick: null, onchange: null,
  };
  return el;
}
const els = {};
const supplyBtns = ['1000', '10000', '100000'].map(s => {
  const b = makeEl('supply-' + s);
  b.dataset = { supply: s };
  b.classList = { add() {}, remove() {}, toggle() {} };
  return b;
});
let domReady = null;
const sandbox = {
  console,
  fetch: async (url) => {
    const name = url.split('/').pop();
    const data = { 'bonds.json': BONDS, 'cashflows.json': CFS, 'pools.json': POOLS_DOC }[name];
    if (!data) throw new Error('unexpected fetch ' + url);
    return { json: async () => data };
  },
  document: {
    getElementById: (id) => els[id] || (els[id] = makeEl(id)),
    querySelectorAll: (sel) => (sel === '.supply-btn' ? supplyBtns : []),
    addEventListener: (ev, fn) => { if (ev === 'DOMContentLoaded') domReady = fn; },
  },
  Plotly: { newPlot() {} },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

const src = fs.readFileSync(path.join(ROOT, 'docs', 'app.js'), 'utf8');
const expose = `
;globalThis.__t = {
  get supply(){ return CURRENT_SUPPLY; },
  get pools(){ return POOLS; },
  tokenNav, proRataStr, weightedAvgYears, setSupply,
  stressOverall, stressSingle, stressSeries, contribution,
  renderOverview, renderConc, renderMethods, runM1, renderContrib, renderM2Summary,
  computePortfolio, renderPortfolio, parseQty,
};`;
vm.runInContext(src + expose, sandbox, { filename: 'docs/app.js' });

(async () => {
  await domReady(); // loadData + 初次渲染
  const T = sandbox.__t;
  const eq = (a, b, msg) => assert.strictEqual(a, b, msg + `（實得 ${a}，預期 ${b}）`);
  const ok = (c, msg) => assert.ok(c, msg);
  const approx = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}（實得 ${a}，預期 ${b} ± ${tol}）`);

  // 1. Token ID 已改為文件版 TKN-A/TKN-B
  eq(T.pools.A.token_id, 'TKN-A', 'Token A ID');
  eq(T.pools.B.token_id, 'TKN-B', 'Token B ID');
  eq(T.pools.A.token_supply, 10000, '預設發行量仍為 10,000');
  ok(!JSON.stringify(T.pools).includes('RWA-TOKEN'), 'pools.json 不再有 RWA-TOKEN');

  // 2. 預設（10,000）每單位 Token NAV 不變
  eq(T.tokenNav('A'), 10390.12, '預設 Token A NAV');
  eq(T.tokenNav('B'), 10220.63, '預設 Token B NAV');
  eq(T.proRataStr(), '0.01%', '預設每單位按比例權益');
  ok(els['overview-cards'].innerHTML.includes('TKN-A'), '總覽卡片顯示 TKN-A');
  ok(els['overview-cards'].innerHTML.includes('10,390.12'), '總覽卡片顯示預設 NAV');
  ok(els['nav-callout'].textContent.includes('10,390.12'), '說明列顯示預設 NAV');

  // 3. 切換 1,000：每單位 NAV ×10，資產池 NAV 不變
  T.setSupply(1000);
  eq(T.supply, 1000, '發行量切為 1,000');
  eq(T.tokenNav('A'), 103901.21, '1,000 單位 Token A NAV');
  eq(T.tokenNav('B'), 102206.26, '1,000 單位 Token B NAV');
  eq(T.proRataStr(), '0.1%', '1,000 單位按比例權益');
  ok(els['overview-cards'].innerHTML.includes('103,901.21'), '總覽卡片隨發行量更新');
  ok(els['nav-callout'].textContent.includes('1,000'), '說明列隨發行量更新');
  const s1 = T.stressOverall('A', 100);
  eq(s1.base_token_nav, 103901.21, 'M1 基準 NAV（1,000）');
  approx(s1.new_token_nav, 97285.38, 0.01, 'M1 +100 新 NAV（1,000）');
  eq(s1.delta_pct, -6.3674, 'M1 變動率不受發行量影響');

  // 4. 切換 100,000：每單位 NAV ÷10
  T.setSupply(100000);
  eq(T.tokenNav('A'), 1039.01, '100,000 單位 Token A NAV');
  eq(T.tokenNav('B'), 1022.06, '100,000 單位 Token B NAV');
  eq(T.proRataStr(), '0.001%', '100,000 單位按比例權益');
  const ss = T.stressSingle('A', 'BND011', 100);
  approx(ss.new_token_nav, 1008.29, 0.01, 'M2 BND011 +100 新 NAV（100,000）');
  ok(ss.note.includes('100,000'), 'M2 註解發行量連動');

  // 5. 切回預設，既有數值全數不變
  T.setSupply(10000);
  const o = T.stressOverall('A', 100);
  eq(o.base_pool_nav, 103901205.24, 'Pool A NAV');
  eq(o.new_token_nav, 9728.54, 'M1 +100 Token A NAV');
  eq(o.delta_pool_nav, -6615826.23, 'M1 +100 Pool A 變動');
  eq(o.delta_pct, -6.3674, 'M1 +100 變動率');
  const ob = T.stressOverall('B', 100);
  eq(ob.new_token_nav, 9732, 'M1 +100 Token B NAV');
  eq(ob.delta_pct, -4.7808, 'M1 +100 B 變動率');
  const m2 = T.stressSingle('A', 'BND011', 100);
  eq(m2.new_token_nav, 10082.93, 'M2 BND011 +100 Token NAV');
  eq(m2.delta_bond_value, -3071932.02, 'M2 BND011 +100 損失');
  const c = T.contribution('A', 100);
  eq(c.total_delta, -6615826.23, '貢獻分析合計');
  eq(c.rows[0].bond_id, 'BND011', '最大貢獻 BND011');
  eq(c.rows[0].share_pct, 46.43, 'BND011 佔比 46.43%');
  const ser = T.stressSeries('B');
  eq(ser.points.find(p => p.bps === 100).token_nav, 9732, 'Series B +100 Token NAV');

  // 6. 加權平均剩餘到期年期（第四章 4.4.3）
  approx(T.weightedAvgYears('A'), 7.332, 0.001, 'A 加權平均年期');
  approx(T.weightedAvgYears('B'), 5.4873, 0.001, 'B 加權平均年期');
  eq(T.weightedAvgYears('A').toFixed(1), '7.3', 'A 顯示約 7.3 年');
  eq(T.weightedAvgYears('B').toFixed(1), '5.5', 'B 顯示約 5.5 年');
  T.renderConc();
  ok(els['conc-maturity-note'].textContent.includes('約 7.3 年'), '期限分布註解顯示約 7.3 年');
  ok(els['conc-maturity-note'].textContent.includes('並非存續期間'), '期限分布註解標明並非存續期間');

  // 7. 兩法比較在預設發行量下不變
  T.renderMethods();
  ok(els['methods-table'].innerHTML.includes('28.05'), '兩法比較 A +100 差異 28.05 萬元');

  // 8. Page 5 投資人跨 Token 組合（第三章 F5）：各持 100 單位，預設發行量 10,000
  const p100 = T.computePortfolio(100, 100);
  eq(p100.total_value, 2061074.67, '組合總價值（100/100）');
  eq(p100.value_a, 1039012.05, 'Token A 部位價值');
  eq(p100.value_b, 1022062.62, 'Token B 部位價值');
  eq(p100.total_face, 2000000, '組合持有面額');
  eq(p100.modified_duration, 5.8048, '整體 Modified Duration');
  eq(p100.issuer_hhi, 0.0829, '合併發行人 HHI');
  eq(p100.industry_hhi, 0.5533, '合併產業 HHI');
  eq(p100.issuer_rows[0].bond_id, 'BND011', '最大發行人 BND011');
  eq(p100.issuer_rows[0].face_weight, 0.2, 'BND011 面額權重 20%');
  eq(p100.industry_rows[0].industry, '金融保險', '最大產業金融保險');
  eq(p100.industry_rows[0].face_weight, 0.733333, '金融保險面額權重 73.33%');
  eq(p100.industry_rows[1].industry, '油電燃氣', '第二產業油電燃氣');
  eq(p100.stress[1].bps, 100, '壓力測試 +100 bps');
  eq(p100.stress[1].new_value, 1946053.84, '+100 變動後總價值');
  eq(p100.stress[1].full_delta, -115020.83, '+100 Full Repricing 變動');
  eq(p100.stress[1].full_delta_pct, -5.5806, '+100 變動率');
  eq(p100.stress[1].duration_delta, -119641.26, '+100 Duration 近似變動');
  eq(p100.stress[0].full_delta, -58647.19, '+50 Full Repricing 變動');
  eq(p100.stress[2].full_delta, -221362.18, '+200 Full Repricing 變動');
  eq(p100.pro_rata_a, 1, '持有 100 單位 = 資產池 1%');
  // 邊界：只持有一邊、零持有
  const pA = T.computePortfolio(1000, 0);
  eq(pA.total_value, 10390120.52, '只持 A 1,000：總價值 = Token A ×10');
  eq(pA.modified_duration, 6.6374, '只持 A：Duration = Token A');
  eq(pA.issuer_hhi, 0.265, '只持 A：發行人 HHI = Token A');
  eq(pA.industry_hhi, 1, '只持 A：產業 HHI = Token A');
  const pB = T.computePortfolio(0, 1000);
  eq(pB.total_value, 10220626.25, '只持 B 1,000：總價值 = Token B ×10');
  eq(pB.modified_duration, 4.9583, '只持 B：Duration = Token B');
  const p0 = T.computePortfolio(0, 0);
  eq(p0.total_value, 0, '零持有：總價值 0');
  eq(p0.modified_duration, 0, '零持有：Duration 0');
  eq(p0.issuer_hhi, 0, '零持有：HHI 0');
  const p500 = T.computePortfolio(500, 500);
  eq(p500.total_value, 10305373.38, '各持 500：總價值');
  eq(p500.modified_duration, 5.8048, '各持 500：Duration 與 100/100 相同');
  eq(p500.issuer_hhi, 0.0829, '各持 500：HHI 與 100/100 相同');
  // 發行量連動：價值隨發行量縮放，Duration 與 HHI 不變
  T.setSupply(1000);
  const pS1 = T.computePortfolio(100, 100);
  eq(pS1.total_value, 20610746.77, '發行量 1,000：總價值 ×10');
  eq(pS1.modified_duration, 5.8048, '發行量 1,000：Duration 不變');
  eq(pS1.issuer_hhi, 0.0829, '發行量 1,000：HHI 不變');
  T.setSupply(100000);
  eq(T.computePortfolio(100, 100).total_value, 206107.47, '發行量 100,000：總價值 ÷10');
  T.setSupply(10000);
  // 數量解析邊界
  eq(T.parseQty(''), 0, '空字串視為 0');
  eq(T.parseQty('abc'), 0, '非數字視為 0');
  eq(T.parseQty('-5'), 0, '負數視為 0');
  eq(T.parseQty('1000001'), 1000000, '超過上限截為 1,000,000');
  eq(T.parseQty('250'), 250, '正常數量');
  // 畫面渲染：100/100
  els['pf-qty-a'].value = '100'; els['pf-qty-b'].value = '100';
  T.renderPortfolio();
  ok(els['pf-summary'].innerHTML.includes('2,061,074.67'), '摘要卡片顯示總價值');
  ok(els['pf-summary'].innerHTML.includes('5.80'), '摘要卡片顯示整體 Duration');
  ok(els['pf-summary'].innerHTML.includes('0.0829'), '摘要卡片顯示發行人 HHI');
  ok(els['pf-issuer-table'].innerHTML.includes('BND011'), '發行人表有 BND011');
  ok(els['pf-issuer-table'].innerHTML.includes('20.00%'), '發行人表 BND011 權重 20%');
  ok(els['pf-top3'].innerHTML.includes('金融保險'), '前三大有金融保險');
  ok(els['pf-top3'].innerHTML.includes('73.33%'), '前三大金融保險 73.33%');
  ok(els['pf-stress-table'].innerHTML.includes('-115,020.83'), '壓力表 +100 變動');
  ok(els['pf-stress-table'].innerHTML.includes('-5.58%'), '壓力表 +100 變動率');
  ok(els['pf-insight'].textContent.includes('73.33%'), '洞察指出金融保險 73.33%');
  ok(els['pf-insight'].textContent.includes('共同的底層風險'), '洞察指出跨 Token 共同風險');
  ok(els['pf-supply-note'].textContent.includes('10,000'), '持有說明顯示目前發行量');
  // 畫面渲染：零持有顯示提示
  els['pf-qty-a'].value = '0'; els['pf-qty-b'].value = '0';
  T.renderPortfolio();
  ok(els['pf-summary'].innerHTML.includes('請輸入持有數量'), '零持有摘要提示');
  ok(els['pf-insight'].textContent.includes('尚未持有'), '零持有洞察提示');
  els['pf-qty-a'].value = '100'; els['pf-qty-b'].value = '100';

  // 9. 標題與版本參數
  for (const f of ['docs/index.html', 'frontend/index.html']) {
    const html = fs.readFileSync(path.join(ROOT, f), 'utf8');
    ok(html.includes('多資產池債券代幣化之價值傳導與金融風險分析平台'), f + ' 標題已改');
    ok(!html.includes('RWA 債券資產池資訊穿透與金融風險分析平台'), f + ' 無舊標題');
    ok(html.includes('app.js?v=20261207-3'), f + ' script 版本參數已更新');
    ok(!html.includes('app.js?v=20261207-2'), f + ' 無舊 script 版本參數');
    ok(html.includes('supply-btn'), f + ' 有發行量切換按鈕');
    ok(html.includes('conc-maturity-note'), f + ' 有加權平均年期註解欄位');
    ok(html.includes('pf-qty-a'), f + ' 有投資人組合持有數量輸入');
    ok(html.includes('pf-preset'), f + ' 有投資人組合預設按鈕');
    ok(html.includes('Page 5　投資人組合'), f + ' 導覽列已改投資人組合');
    ok(!html.includes('Token 比較'), f + ' 無舊 Page 5 Token 比較');
    ok(!html.includes('compare-table'), f + ' 無舊比較表');
  }
  const poolsRaw = fs.readFileSync(path.join(DATA, 'pools.json'), 'utf8');
  ok(poolsRaw.includes('多資產池債券代幣化之價值傳導與金融風險分析平台'), 'pools.json meta.project 已改');

  // 10. Page 4 Mode 1 與貢獻分析 Token 選擇雙向同步
  els['m1-token'].value = 'B';
  els['m1-token'].onchange();
  eq(els['contrib-token'].value, 'B', '改 Mode 1 Token → 貢獻分析跟著切到 B');
  ok(els['contrib-table'].innerHTML.includes('BND020'), '貢獻分析切到 B 後顯示 BND020');
  ok(!els['contrib-table'].innerHTML.includes('BND011'), '貢獻分析切到 B 後不再顯示 BND011');
  els['contrib-token'].value = 'A';
  els['contrib-token'].onchange();
  eq(els['m1-token'].value, 'A', '改貢獻分析 Token → Mode 1 跟著切回 A');
  ok(els['contrib-table'].innerHTML.includes('BND011'), '貢獻分析切回 A 後顯示 BND011');
  ok(!els['contrib-table'].innerHTML.includes('BND020'), '貢獻分析切回 A 後不再顯示 BND020');

  // 11. 新版 5.4.2_5.5：貢獻表每單位 Token 價值變動 + Mode 2 獨立衝擊彙整（+100 bps）
  T.renderContrib();
  ok(els['contrib-table'].innerHTML.includes('每單位 Token 價值變動'), '貢獻表有每單位 Token 價值變動欄');
  ok(els['contrib-table'].innerHTML.includes('BND011'), '貢獻表有 BND011');
  ok(els['contrib-table'].innerHTML.includes('-307.19'), '貢獻表 BND011 每單位變動 -307.19');
  T.renderM2Summary();
  ok(els['m2-summary'].innerHTML.includes('各檔債券獨立衝擊彙整（+100 bps）'), 'Mode 2 彙整表標題');
  ok(els['m2-summary'].innerHTML.includes('10,082.93'), '彙整表 BND011 獨立衝擊後 NAV 10,082.93');
  ok(els['m2-summary'].innerHTML.includes('-2.96%'), '彙整表 BND011 變動率 -2.96%');
  els['m2-token'].value = 'B';
  T.renderM2Summary();
  ok(els['m2-summary'].innerHTML.includes('BND020'), '彙整表切到 B 有 BND020');
  ok(els['m2-summary'].innerHTML.includes('10,161.63'), '彙整表切到 B：BND020 獨立衝擊後 NAV 10,161.63');
  // 發行量連動：切 1,000 時每單位變動 ×10
  els['m2-token'].value = 'A';
  T.setSupply(1000);
  T.renderM2Summary();
  ok(els['m2-summary'].innerHTML.includes('-3,071.93'), '發行量 1,000：BND011 每單位變動 -3,071.93');
  T.setSupply(10000);

  console.log('verify-20261206: ALL PASS');
})().catch(e => { console.error('FAIL:', e.message); process.exit(1); });
