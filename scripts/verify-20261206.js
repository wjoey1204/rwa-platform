// RWA 平台驗證：金融數值、2026-12-09 UI/UX 漸進式揭露改版、
// 動態解釋／計算依據、持有數量上限，以及 docs/frontend 同步。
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

function makeEl(id) {
  const classes = new Set();
  const defaults = {
    'look-token':'A','conc-token':'A','p4-token':'A','m2-bond':'BND011',
    'm2-bps':'100','p4-slider':'100','m2-slider':'100',
    'pf-qty-a':'100','pf-qty-b':'100','exit-sell-qty':'30','exit-premium':'-2','exit-capacity':'20','exit-funds':'90000'
  };
  return {
    id, innerHTML:'', textContent:'', value:defaults[id] || '',
    style:{}, dataset:{}, max:'', open:false, handlers:{}, attrs:{},
    classList:{
      add:c=>classes.add(c), remove:c=>classes.delete(c),
      toggle:(c,force)=>{ if(force===undefined) force=!classes.has(c); force?classes.add(c):classes.delete(c); return force; },
      contains:c=>classes.has(c)
    },
    addEventListener(ev,fn){ this.handlers[ev]=fn; },
    setAttribute(k,v){ this.attrs[k]=v; },
    onclick:null, onchange:null
  };
}
const els = {};
const getEl = id => els[id] || (els[id]=makeEl(id));
const supplyBtns = ['1000','10000','100000'].map(s=>{const b=makeEl('supply-'+s);b.dataset={supply:s};return b;});
const presetBtns = [['100','100'],['500','500'],['1000','0'],['0','1000']].map(([a,b],i)=>{
  const el=makeEl('preset-'+i); el.dataset={a,b}; return el;
});
const concTabs = ['issuer','industry','maturity'].map(v=>{const b=makeEl('conc-tab-'+v);b.dataset={concTab:v};return b;});
const p4Tabs = ['overall','single','contrib','methods'].map(v=>{const b=makeEl('p4-tab-'+v);b.dataset={p4Tab:v};return b;});
const p5Tabs = ['holdings','issuer','industry','rate'].map(v=>{const b=makeEl('p5-tab-'+v);b.dataset={p5Tab:v};return b;});
const navBtns = ['p1','p2','p3','p4','p5'].map(v=>{const b=makeEl('nav-'+v);b.dataset={page:v};return b;});
const pageEls = ['p1','p2','p3','p4','p5'].map(v=>getEl(v));
const methodsDetails = makeEl('methods-details');
let domReady = null;
const plotCalls = [];
const sandbox = {
  console,
  fetch: async url => {
    const name = url.split('/').pop();
    const data = {'bonds.json':BONDS,'cashflows.json':CFS,'pools.json':POOLS_DOC}[name];
    if(!data) throw new Error('unexpected fetch '+url);
    return {json:async()=>data};
  },
  document:{
    getElementById:getEl,
    querySelector:sel => sel==='#p4-panel-methods details' ? methodsDetails : null,
    querySelectorAll:sel => ({
      '.supply-btn':supplyBtns,
      '.pf-preset':presetBtns,
      '[data-conc-tab]':concTabs,
      '[data-p4-tab]':p4Tabs,
      '[data-p5-tab]':p5Tabs,
      'nav button[data-page]':navBtns,
      'nav button':navBtns,
      '.page':pageEls
    }[sel] || []),
    addEventListener:(ev,fn)=>{ if(ev==='DOMContentLoaded') domReady=fn; }
  },
  Plotly:{newPlot:(id,data,layout)=>plotCalls.push({id,data,layout}),Plots:{resize(){}}}
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
const src = fs.readFileSync(path.join(ROOT,'docs','app.js'),'utf8');
vm.runInContext(src + `
;globalThis.__t={
  get supply(){return CURRENT_SUPPLY;}, get pools(){return POOLS;},
  get bondTab(){return bondDetailTab;}, get concTab(){return concTab;},
  get p4Tab(){return p4Tab;}, get p5Tab(){return p5Tab;},
  setBondTab:v=>{bondDetailTab=v;showBond(selectedBondId,false);},
  tokenNav,setSupply,weightedAvgYears,stressOverall,stressSingle,stressSeries,
  contribution,concentrationRows,methodComparison,computePortfolio,parseQty,validateQty,
  renderOverview,renderLook,showBond,renderConc,runM1,runM2,renderM2Summary,
  renderContrib,renderMethods,renderMethodsChart,renderPortfolio,exitScenario,renderExit,loadExitDemo,startRedemption,advanceRedemption
};`, sandbox, {filename:'docs/app.js'});

(async()=>{
  await domReady();
  const T=sandbox.__t;
  const eq=(a,b,m)=>assert.strictEqual(a,b,m+`（實得 ${a}，預期 ${b}）`);
  const ok=(c,m)=>assert.ok(c,m);
  const approx=(a,b,t,m)=>assert.ok(Math.abs(a-b)<=t,`${m}（實得 ${a}，預期 ${b} ± ${t}）`);
  const includes=(id,text,m)=>ok(els[id].innerHTML.includes(text)||els[id].textContent.includes(text),m||`${id} 應包含 ${text}`);
  const excludes=(id,text,m)=>ok(!els[id].innerHTML.includes(text)&&!els[id].textContent.includes(text),m||`${id} 不應包含 ${text}`);

  // 1. 金融驗收基準（2026/11/13、發行量 10,000）
  eq(T.pools.A.pool_nav,103901205.24,'Pool A 資產池估計價值');
  eq(T.pools.B.pool_nav,102206262.46,'Pool B 資產池估計價值');
  eq(T.tokenNav('A'),10390.12,'Token A 指標性淨值');
  eq(T.tokenNav('B'),10220.63,'Token B 指標性淨值');
  eq(T.pools.A.issuer_hhi,0.265,'A 發行人 HHI'); eq(T.pools.B.issuer_hhi,0.0667,'B 發行人 HHI');
  eq(T.pools.A.industry_hhi,1,'A 產業 HHI'); eq(T.pools.B.industry_hhi,0.28,'B 產業 HHI');
  approx(T.pools.A.modified_duration,6.6374,0.0001,'A 修正存續期間');
  approx(T.pools.B.modified_duration,4.9583,0.0001,'B 修正存續期間');
  eq(T.stressOverall('A',100).new_token_nav,9728.54,'A +100 NAV');
  eq(T.stressOverall('B',100).new_token_nav,9732,'B +100 NAV');
  eq(T.stressOverall('A',200).new_token_nav,9119.60,'A +200 NAV');
  eq(T.stressOverall('B',200).new_token_nav,9277.53,'B +200 NAV');
  const contribA=T.contribution('A',100), contribB=T.contribution('B',100);
  approx(contribA.rows.slice(0,2).reduce((s,r)=>s+r.delta,0)/contribA.total_delta*100,74.41,0.01,'A 前兩大損失貢獻');
  approx(contribB.rows.slice(0,2).reduce((s,r)=>s+r.delta,0)/contribB.total_delta*100,23.44,0.01,'B 前兩大損失貢獻');
  const m2=T.stressSingle('A','BND011',100);
  eq(m2.delta_bond_value,-3071932.02,'BND011 單獨衝擊損失');
  eq(m2.new_token_nav,10082.93,'BND011 單獨衝擊後 NAV');
  const p100=T.computePortfolio(100,100);
  eq(p100.total_value,2061074.67,'組合總價值'); eq(p100.industry_rows[0].face_weight,0.733333,'金融保險曝險');
  eq(p100.issuer_hhi,0.0829,'合併發行人 HHI'); eq(p100.industry_hhi,0.5533,'合併產業 HHI');
  eq(p100.stress[1].full_delta,-115020.83,'組合 +100 變動');

  // 2. Page 1 漸進式揭露與動態計算依據
  includes('overview-cards','每單位 Token 指標性淨值'); includes('overview-cards','10,390.12');
  excludes('overview-cards','Asset Pool ID','核心卡片不應塞入 Asset Pool ID');
  includes('overview-summary','兩組資產池的持有總面額皆為新臺幣一億元');
  includes('overview-basis','103,901,205.24 ÷ 10,000 = 10,390.12');
  includes('overview-details','查看 Token A 詳情'); includes('overview-table','資產池估計價值');
  T.setSupply(1000);
  eq(T.tokenNav('A'),103901.21,'發行量 1,000 NAV 連動');
  includes('overview-basis','103,901,205.24 ÷ 1,000 = 103,901.21','計算依據隨發行量更新');
  T.setSupply(100000); eq(T.tokenNav('B'),1022.06,'發行量 100,000 NAV 連動');
  T.setSupply(10000);

  // 3. Page 2 精簡清單、詳情分頁、資料性質與邊界折現率
  includes('look-summary','真實公開資料'); includes('look-table','查看詳情');
  excludes('look-table','基準折現率','精簡清單不應顯示折現率欄');
  excludes('look-table','到期日','精簡清單不應顯示到期日欄');
  includes('bond-detail','基本金融資訊'); includes('bond-detail','真實公開資料');
  T.setBondTab('valuation'); includes('bond-detail','模擬設定'); includes('bond-detail','模型計算');
  includes('bond-detail','查看計算依據');
  els['look-token'].value='B'; T.renderLook(); T.showBond('BND018'); T.setBondTab('valuation');
  includes('bond-detail','低於最短公債','BND018 應顯示邊界規則');
  includes('bond-detail','不外推','BND018 不應誤用插值');
  T.setBondTab('cashflow'); includes('bond-detail','逐期現金流'); includes('bond-detail','bond-chart');
  els['look-token'].value='A'; T.renderLook();

  // 4. Page 3 三個子功能、摘要與 HHI 公式
  includes('conc-summary','最大單一發行人占總面額 40.00%');
  includes('conc-summary','前三大發行人合計占 80.00%');
  includes('conc-issuer-core','HHI 0.2650'); includes('conc-industry-core','金融保險 100.00%');
  includes('conc-issuer-basis','0.4000²'); includes('conc-issuer-basis','不是違約機率');
  concTabs[1].onclick(); eq(T.concTab,'industry','切換產業曝險子頁');
  ok(plotCalls.some(c=>c.id==='conc-industry-chart'),'產業環形圖有渲染');
  concTabs[2].onclick(); includes('conc-maturity-note','並非存續期間');
  includes('conc-maturity-basis','平均剩餘到期年期反映');
  els['conc-token'].value='B'; T.renderConc();
  includes('conc-summary','15 個不同發行人'); includes('conc-summary','金融保險業仍占 46.67%');
  els['conc-token'].value='A'; concTabs[0].onclick();

  // 5. Page 4 四個子功能、核心結果、傳導流程與動態情境
  includes('m1-core','9,728.54'); includes('m1-core','−$ 661.58');
  includes('m1-explain','下降約 6.37%'); includes('m1-basis','-6,615,826.23 ÷ 10,000');
  p4Tabs[1].onclick(); eq(T.p4Tab,'single','切換個別債券衝擊');
  includes('m2-flow','個別債券估計價值變動'); includes('m2-flow','10,082.93');
  includes('m2-summary','各檔債券獨立衝擊彙整（+100 bps）');
  ok(!plotCalls.some(c=>c.id==='m2-chart'),'個別債券敏感度曲線已移除');
  p4Tabs[2].onclick(); includes('contrib-summary','46.43%'); includes('contrib-summary','74.41%');
  includes('contrib-table','每單位 Token 價值變動'); includes('contrib-table','−$ 307.19');
  els['p4-slider'].value='-100'; els['p4-slider'].handlers.input();
  includes('contrib-heading','價值增加貢獻分析','利率下降時貢獻名稱應調整');
  includes('m1-explain','增加約','利率下降時說明應改為增加');
  els['p4-slider'].value='0'; els['p4-slider'].handlers.input();
  includes('contrib-summary','不適用','0 bps 貢獻比例不適用');
  includes('m1-explain','沒有價值變動','0 bps 說明正確');
  els['p4-slider'].value='200'; els['p4-slider'].handlers.input();
  p4Tabs[3].onclick(); includes('methods-core','-13.27%'); includes('methods-core','-12.23%');
  includes('methods-table','108.75','A +200 兩法差異 108.75 萬元');
  ok(!plotCalls.some(c=>c.id==='methods-chart'),'完整比較圖預設不渲染');
  methodsDetails.open=true; methodsDetails.handlers.toggle();
  ok(plotCalls.some(c=>c.id==='methods-chart'),'展開後才渲染完整比較圖');
  els['p4-slider'].value='100'; els['p4-slider'].handlers.input(); p4Tabs[0].onclick();

  // 5b. Page 4 全部 25 bps 間隔情境：A/B 各 17 種，共 34 組
  methodsDetails.open=false;
  for(const pool of ['A','B']){
    els['p4-token'].value=pool;
    for(let bps=-200; bps<=200; bps+=25){
      const overall=T.stressOverall(pool,bps);
      const methods=T.methodComparison(pool,bps);
      const contrib=T.contribution(pool,bps);
      eq(methods.full_pct,overall.delta_pct,`Token ${pool} ${bps} bps 進階比較重新折現同步`);
      eq(methods.duration_pct,overall.duration_approx_pct,`Token ${pool} ${bps} bps 進階比較近似法同步`);
      eq(methods.full_delta,overall.delta_pool_nav,`Token ${pool} ${bps} bps 進階比較金額同步`);
      approx(contrib.total_delta,overall.delta_pool_nav,0.1,`Token ${pool} ${bps} bps 貢獻總額同步`);
      els['p4-slider'].value=String(bps); els['p4-slider'].handlers.input();
      includes('methods-core',(bps>0?'+':'')+bps+' bps',`Token ${pool} ${bps} bps 進階比較畫面同步`);
      includes('contrib-heading',(bps>0?'+':'')+bps+' bps',`Token ${pool} ${bps} bps 貢獻分析畫面同步`);
      if(bps===0){
        includes('contrib-explain','貢獻比例不適用',`Token ${pool} 0 bps 貢獻說明`);
      }else{
        includes('contrib-explain',contrib.rows[0].bond_id,`Token ${pool} ${bps} bps 貢獻解讀含最大來源`);
        includes('contrib-explain',contrib.rows[0].share_pct.toFixed(2)+'%',`Token ${pool} ${bps} bps 貢獻解讀含最大比例`);
      }
    }
  }
  els['p4-token'].value='A'; els['p4-slider'].value='100'; els['p4-slider'].handlers.input();
  includes('contrib-explain','高度集中於少數底層債券','A +100 貢獻解讀應指出高度集中');
  includes('contrib-explain','BND011','A +100 最大損失來源');
  includes('contrib-explain','46.43%','A +100 最大損失比例');
  includes('contrib-explain','74.41%','A +100 前兩大損失比例');
  els['p4-token'].value='B'; els['p4-slider'].handlers.input();
  includes('contrib-explain','較為分散，沒有單一債券主導','B +100 貢獻解讀應指出較分散');
  includes('contrib-explain','BND020','B +100 最大損失來源');
  includes('contrib-explain','12.07%','B +100 最大損失比例');
  includes('contrib-explain','23.44%','B +100 前兩大損失比例');
  els['p4-token'].value='A'; els['p4-slider'].value='100'; els['p4-slider'].handlers.input(); p4Tabs[0].onclick();

  // 5c. 代幣流通與贖回情境驗收案例
  const exitDemo=T.exitScenario(9732,30,-2,20);
  approx(exitDemo.tradePrice,9537.36,0.01,'示範成交單價');
  approx(exitDemo.proceeds,190747.20,0.01,'示範出售所得');
  eq(exitDemo.unfilled,10,'示範未成交單位');
  approx(exitDemo.fillRate,66.67,0.01,'示範成交率');
  approx(exitDemo.discountLoss,3892.80,0.01,'示範折價損失');
  approx(T.exitScenario(9732,30,-2,30).proceeds,286120.80,0.01,'全數成交出售所得');

  T.loadExitDemo();
  includes('exit-summary','190,747.20','示範出售所得畫面');
  includes('exit-summary','66.67%','示範成交率畫面');
  T.startRedemption(); T.advanceRedemption(2); T.advanceRedemption(4);
  includes('exit-redemption','97,320','贖回應付金額');
  includes('exit-redemption','7,320','贖回資金缺口');
  includes('exit-redemption','待付款','資金不足待付款');
  els['exit-funds'].value='100000'; T.renderExit();
  includes('exit-redemption','全額已付','資金足夠全額已付');
  els['p4-token'].value='A'; els['p4-slider'].value='100'; els['p4-slider'].handlers.input(); p4Tabs[0].onclick();

  // 6. Page 5 核心結果、洞察、驗證、零持有與單一 Token
  els['pf-qty-a'].value='100'; els['pf-qty-b'].value='100'; T.renderPortfolio();
  includes('pf-summary','2,061,074.67'); includes('pf-summary','金融保險');
  includes('pf-summary','5.8048'); includes('pf-summary','−$ 115,020.83');
  includes('pf-insight','73.33%'); includes('pf-basis','不可直接平均');
  eq(T.parseQty('10001'),10000,'parseQty 上限為目前發行量');
  ok(T.validateQty('1.5','Token A ').error.includes('非負整數'),'小數持有數量應拒絕');
  ok(T.validateQty('-1','Token A ').error.includes('不得為負數'),'負數持有數量應拒絕');
  ok(T.validateQty('10001','Token A ').error.includes('超過目前模擬發行量'),'超過發行量應拒絕');
  els['pf-qty-a'].value='10001'; T.renderPortfolio();
  includes('pf-error','超過目前模擬發行量'); includes('pf-summary','請調整持有數量');
  els['pf-qty-a'].value='10000'; els['pf-qty-b'].value='0'; T.renderPortfolio();
  T.setSupply(1000);
  includes('pf-error','超過目前模擬發行量 1,000','發行量降低後既有數量應要求調整');
  els['pf-qty-a'].value='100'; els['pf-qty-b'].value='100'; T.setSupply(10000);
  const pA=T.computePortfolio(1000,0);
  eq(pA.issuer_rows.length,5,'只持 A 時只列 A 底層債券');
  eq(pA.industry_rows.length,1,'只持 A 時只列金融保險業');
  els['pf-qty-a'].value='1000'; els['pf-qty-b'].value='0'; T.renderPortfolio();
  includes('pf-insight','單一 Token A 持有情境');
  excludes('pf-insight','持有不同 Token 並不代表','單一 Token 不作跨 Token 結論');
  els['pf-qty-a'].value='0'; els['pf-qty-b'].value='0'; T.renderPortfolio();
  includes('pf-summary','$ 0'); includes('pf-summary','不適用');
  includes('pf-insight','尚未持有任何 Token');
  els['pf-qty-a'].value='100'; els['pf-qty-b'].value='100'; T.renderPortfolio();

  // 7. HTML 結構、術語與 docs/frontend 同步
  const docsHtml=fs.readFileSync(path.join(ROOT,'docs','index.html'),'utf8');
  const frontHtml=fs.readFileSync(path.join(ROOT,'frontend','index.html'),'utf8');
  const docsCss=fs.readFileSync(path.join(ROOT,'docs','styles.css'),'utf8');
  const frontCss=fs.readFileSync(path.join(ROOT,'frontend','styles.css'),'utf8');
  const frontJs=fs.readFileSync(path.join(ROOT,'frontend','app.js'),'utf8');
  eq(docsHtml,frontHtml,'docs/frontend index.html 同步');
  eq(docsCss,frontCss,'docs/frontend styles.css 同步');
  ok(frontJs.includes("fetch('/api/data')"),'Docker 版由 /api/data 載入資料');
  ok(docsHtml.includes('app.js?v=20261218-1'),'script 版本已更新');
  ok(docsHtml.includes('代幣流通與贖回情境'),'HTML 含代幣流通與贖回情境');
  ok(docsHtml.includes('載入示範'),'HTML 含載入示範');
  ok(docsHtml.indexOf('overview-cards')<docsHtml.indexOf('supply-btn'),'發行量設定已移至核心卡片後方');
  ok(!docsHtml.includes('id="m2-chart"'),'HTML 已移除個別債券敏感度曲線');
  ok(!docsHtml.includes('id="conc-hhi-chart"'),'HTML 已移除 HHI 比較圖');
  for(const term of ['資產池估計價值','每單位 Token 指標性淨值','修正存續期間','現金流重新折現法','修正存續期間近似法','集中度指標','模擬發行量']){
    ok(docsHtml.includes(term)||src.includes(term),'統一術語：'+term);
  }
  for(const old of ['Asset Pool NAV','每單位 Token NAV','Full Repricing','Mode 1','Mode 2']){
    ok(!docsHtml.includes(old)&&!src.includes(old),'舊術語已移除：'+old);
  }
  const mainPy=fs.readFileSync(path.join(ROOT,'backend','app','main.py'),'utf8');
  ok(mainPy.includes('@app.get("/api/data")'),'後端提供 /api/data');
  ok(mainPy.includes('qty_a > supply'),'後端驗證持有數量上限');

  console.log('verify-20261206: ALL PASS');
})().catch(e=>{console.error('FAIL:',e.stack||e.message);process.exit(1);});
