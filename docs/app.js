// RWA 底層資產風險透明化與壓力測試平台
// GitHub Pages 靜態版：計算全部在瀏覽器執行；Docker 版僅資料載入方式不同。
// 金融公式與 backend/app/finance.py 一致：PV = CF / (1+y)^tau。
const fmt$ = n => new Intl.NumberFormat('zh-TW',{maximumFractionDigits:2}).format(n);
const fmtInt = n => new Intl.NumberFormat('zh-TW',{maximumFractionDigits:0}).format(n);
const fmtPct = (x,d=2) => (x*100).toFixed(d)+'%';
const fmtBpsPct = x => x.toFixed(2)+'%';
const fmtSignedBps = v => (v>0?'+':'')+v+' bps';
const money = n => '$ '+fmt$(n);
const money2 = n => '$ '+new Intl.NumberFormat('zh-TW',{minimumFractionDigits:2,maximumFractionDigits:2}).format(n);
const signedMoney = n => (n>0?'+':n<0?'−':'')+'$ '+fmt$(Math.abs(n));
const deltaClass = n => n<0?'neg':n>0?'pos':'';
const tag = (type,label) => `<span class="tag ${type}">${label}</span>`;
const realTag = () => tag('real','真實公開資料');
const simTag = () => tag('simulated','模擬設定');
const modelTag = () => tag('model','模型計算');
const formula = html => `<div class="formula">${html}</div>`;
const metricCard = (label,value,note='') => `<div class="card"><div class="metric-label">${label}</div><div class="big">${value}</div>${note?`<div class="muted">${note}</div>`:''}</div>`;

function shortIssuer(name){
  return name.replace('股份有限公司','').replace('臺灣化學纖維','台化').replace('商業銀行','商銀').replace('金融控股','金控')
    .replace('綜合證券','證券').replace('臺灣','台');
}

let BONDS=[], POOLS={}, META=null, CFS_BY_BOND={};
const BONDS_BY_ID={};
let CURRENT_SUPPLY=10000;
const SUPPLY_OPTIONS=[1000,10000,100000];
let selectedBondId=null;
let bondDetailTab='basic';
let concTab='issuer';
let p4Tab='overall';
let p5Tab='holdings';
let p4Bps=100;
let m2Bps=100;

function tokenNav(pool){ return Math.round(POOLS[pool].pool_nav/CURRENT_SUPPLY*100)/100; }
function proRataStr(){ return (100/CURRENT_SUPPLY).toFixed(3).replace(/0+$/,'').replace(/\.$/,'')+'%'; }
function weightedAvgYears(pool){
  return BONDS.filter(b=>b.pool===pool).reduce((s,b)=>s+b.remaining_years_ch4*b.face_weight_in_pool,0);
}
function setSupply(v){
  if(!SUPPLY_OPTIONS.includes(v)) return;
  CURRENT_SUPPLY=v;
  document.querySelectorAll('.supply-btn').forEach(b=>b.classList.toggle('active',parseInt(b.dataset.supply,10)===v));
  if(!BONDS.length) return;
  renderOverview();
  runM1(); runM2(); renderContrib(); renderMethods(); renderM2Summary();
  renderPortfolio();
}

async function loadData(){
  const [bonds,cfs,poolsDoc]=await Promise.all([
    fetch('data/bonds.json').then(r=>r.json()),
    fetch('data/cashflows.json').then(r=>r.json()),
    fetch('data/pools.json').then(r=>r.json()),
  ]);
  BONDS=bonds; POOLS=poolsDoc.pools; META=poolsDoc.meta;
  BONDS.forEach(b=>BONDS_BY_ID[b.id]=b);
  cfs.forEach(c=>{(CFS_BY_BOND[c.bond_id]=CFS_BY_BOND[c.bond_id]||[]).push(c);});
}

// ---- 金融計算（與 Python 版相同） ----
function bondValue(id,dy=0){
  const b=BONDS_BY_ID[id], y=b.discount_rate+dy;
  return CFS_BY_BOND[id].reduce((s,cf)=>s+cf.cashflow/Math.pow(1+y,cf.tau),0);
}
function poolValue(pool,dy=0,single=null){
  return BONDS.filter(b=>b.pool===pool).reduce((s,b)=>{
    if(single===null) return s+bondValue(b.id,dy);
    return s+(b.id===single?bondValue(b.id,dy):b.valuation);
  },0);
}
function stressOverall(pool,bps){
  const base=POOLS[pool], dy=bps/10000, v=poolValue(pool,dy);
  return {pool,mode:'overall',bps,base_pool_nav:base.pool_nav,base_token_nav:tokenNav(pool),
    new_pool_nav:Math.round(v*100)/100,new_token_nav:Math.round(v/CURRENT_SUPPLY*100)/100,
    delta_pool_nav:Math.round((v-base.pool_nav)*100)/100,
    delta_token_nav:Math.round((v-base.pool_nav)/CURRENT_SUPPLY*100)/100,
    delta_pct:Math.round((v/base.pool_nav-1)*100*10000)/10000,
    duration_approx_pct:Math.round(-base.modified_duration*dy*100*10000)/10000,
    modified_duration:base.modified_duration};
}
function stressSingle(pool,bondId,bps){
  const base=POOLS[pool], bond=BONDS_BY_ID[bondId], dy=bps/10000;
  const nv=bondValue(bondId,dy), np=poolValue(pool,dy,bondId);
  return {pool,mode:'single',bond_id:bondId,bps,
    base_bond_value:bond.valuation,new_bond_value:Math.round(nv*100)/100,
    delta_bond_value:Math.round((nv-bond.valuation)*100)/100,
    delta_bond_pct:Math.round((nv/bond.valuation-1)*100*10000)/10000,
    base_pool_nav:base.pool_nav,new_pool_nav:Math.round(np*100)/100,
    base_token_nav:tokenNav(pool),new_token_nav:Math.round(np/CURRENT_SUPPLY*100)/100,
    delta_pool_nav:Math.round((np-base.pool_nav)*100)/100,
    delta_token_nav:Math.round((np-base.pool_nav)/CURRENT_SUPPLY*100)/100,
    delta_token_pct:Math.round((np/base.pool_nav-1)*100*10000)/10000,
    bond_modified_duration:bond.modified_duration,
    note:'ΔV<sub>資產池</sub> = ΔV<sub>債券</sub>；ΔNAV<sub>Token</sub> = ΔV<sub>債券</sub> ÷ 模擬發行量（'+fmtInt(CURRENT_SUPPLY)+'）'};
}
function contribution(pool,bps){
  const base=POOLS[pool], dy=bps/10000;
  const rows=BONDS.filter(b=>b.pool===pool).map(b=>{
    const nv=bondValue(b.id,dy), d=nv-b.valuation;
    return {bond_id:b.id,issuer:b.issuer,base_value:b.valuation,new_value:Math.round(nv*100)/100,
      delta:Math.round(d*100)/100,delta_pct:Math.round((nv/b.valuation-1)*100*10000)/10000,
      face_weight:b.face_weight_in_pool};
  });
  const total=rows.reduce((s,r)=>s+r.delta,0);
  rows.sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta));
  rows.forEach(r=>r.share_pct=total?Math.round(r.delta/total*100*100)/100:0);
  return {pool,bps,base_pool_nav:base.pool_nav,total_delta:Math.round(total*100)/100,
    total_delta_pct:Math.round(total/base.pool_nav*100*10000)/10000,rows};
}
function stressSeries(pool){
  const base=POOLS[pool];
  return {pool,base_token_nav:tokenNav(pool),modified_duration:base.modified_duration,
    points:[-200,-100,-50,0,50,100,200].map(bps=>{
      const dy=bps/10000, v=poolValue(pool,dy);
      return {bps,pool_nav:Math.round(v*100)/100,token_nav:Math.round(v/CURRENT_SUPPLY*100)/100,
        delta_pct_full:Math.round((v/base.pool_nav-1)*100*10000)/10000,
        delta_pct_duration:Math.round(-base.modified_duration*dy*100*10000)/10000};
    })};
}
function concentrationRows(pool){
  const base=POOLS[pool];
  const issuer=BONDS.filter(b=>b.pool===pool).map(b=>({
    bond_id:b.id,issuer:b.issuer,industry:b.industry,face:b.face,
    face_weight:b.face_weight_in_pool,valuation:b.valuation,
    value_weight:b.valuation/base.pool_nav
  })).sort((a,b)=>(Math.round(b.face_weight*10000)-Math.round(a.face_weight*10000))||(b.valuation-a.valuation)||a.bond_id.localeCompare(b.bond_id));
  const industryMap={};
  BONDS.filter(b=>b.pool===pool).forEach(b=>{
    const x=industryMap[b.industry]||(industryMap[b.industry]={industry:b.industry,bond_count:0,face:0,face_weight:0,valuation:0,value_weight:0});
    x.bond_count++; x.face+=b.face; x.face_weight+=b.face_weight_in_pool;
    x.valuation+=b.valuation; x.value_weight+=b.valuation/base.pool_nav;
  });
  const industry=Object.values(industryMap).sort((a,b)=>(Math.round(b.face_weight*10000)-Math.round(a.face_weight*10000))||(b.valuation-a.valuation));
  return {issuer,industry};
}
function maturityRows(pool){
  const baseDate=new Date(2026,10,13);
  return [['2 年以下',0,2],['2–5 年',2,5],['5–8 年',5,8],['8 年以上',8,Infinity]].map(([label,lo,hi])=>{
    const bs=BONDS.filter(b=>b.pool===pool).filter(b=>{
      const y=(new Date(b.maturity_date+'T00:00:00')-baseDate)/86400000/365;
      return y>=lo&&y<hi;
    });
    return {label,n:bs.length,w:bs.reduce((s,b)=>s+b.face_weight_in_pool,0),f:bs.reduce((s,b)=>s+b.face,0)};
  });
}

// ---- 共用畫面工具 ----
function table(headers,rows){
  return '<table><thead><tr>'+headers.map(h=>`<th>${h}</th>`).join('')+'</tr></thead><tbody>'+
    rows.map(r=>'<tr>'+r.map(c=>`<td>${c}</td>`).join('')+'</tr>').join('')+'</tbody></table>';
}
function kv(label,value){ return `<div class="kv"><span>${label}</span><b>${value}</b></div>`; }
function setupTabs(selector,attr,callback){
  document.querySelectorAll(selector).forEach(btn=>{
    btn.onclick=()=>{
      document.querySelectorAll(selector).forEach(x=>x.classList.toggle('active',x===btn));
      callback(btn.dataset[attr]);
    };
  });
}
function nav(){
  document.querySelectorAll('nav button[data-page]').forEach(b=>b.onclick=()=>{
    document.querySelectorAll('nav button').forEach(x=>x.classList.remove('active'));
    b.classList.add('active');
    document.querySelectorAll('.page').forEach(p=>p.classList.remove('active'));
    document.getElementById(b.dataset.page).classList.add('active');
    if(b.dataset.page==='p2') renderLook();
    if(b.dataset.page==='p3') renderConc();
    if(b.dataset.page==='p4'){ runM1(); runM2(); renderContrib(); renderMethods(); }
    if(b.dataset.page==='p5') renderPortfolio();
  });
}

// ---- Page 1 ----
function tokenFeature(pool){
  return pool==='A'
    ? '5 檔債券全屬金融保險業，配置較集中，利率敏感度較高。'
    : '15 檔債券分布於七個產業，發行人與產業配置較分散。';
}
function renderOverview(){
  const p=POOLS;
  document.getElementById('overview-cards').innerHTML=['A','B'].map(k=>{
    const x=p[k];
    return `<article class="card">
      <h3>Token ${k}　<span class="pill">${x.type}</span></h3>
      <div class="metric-label">每單位 Token 指標性淨值（Indicative NAV per Token）${modelTag()}</div>
      <div class="big">${money(tokenNav(k))}</div>
      <div class="muted">研究基準日 2026/11/13；不是實際市場交易價格。</div>
      <div class="core-list">
        <div><span>底層債券數量</span><b>${x.bond_count} 檔</b></div>
        <div><span>主要配置特性</span><b>${k==='A'?'金融保險業集中':'多產業分散'}</b></div>
        <div><span>修正存續期間</span><b>${x.modified_duration.toFixed(2)}</b></div>
      </div>
      <p class="muted">${tokenFeature(k)}</p>
    </article>`;
  }).join('');
  document.getElementById('overview-summary').innerHTML=
    `<strong>兩種 Token 的差異：</strong>兩組資產池的持有總面額皆為新臺幣一億元。Token A 的底層資產集中於金融保險業，修正存續期間 ${p.A.modified_duration.toFixed(2)}，高於 Token B 的 ${p.B.modified_duration.toFixed(2)}，代表相同小幅利率變動下，Token A 的估計價值敏感度較高；Token B 則具有較分散的發行人及產業配置。`;
  document.getElementById('overview-basis').innerHTML=`
    <div class="basis-grid">${['A','B'].map(k=>{const x=p[k];return `<div class="basis-card"><h4>Token ${k}</h4>
      ${formula(`資產池估計價值 = Σ 底層債券估計價值 = ${money(x.pool_nav)}`)}
      ${formula(`每單位指標性淨值 = ${fmt$(x.pool_nav)} ÷ ${fmtInt(CURRENT_SUPPLY)} = ${fmt$(tokenNav(k))} 元`)}
      ${formula(`每單位按比例經濟權益 = 1 ÷ ${fmtInt(CURRENT_SUPPLY)} = ${proRataStr()}`)}
      </div>`;}).join('')}</div>
    <p class="muted">對應書面報告第四章資產池建置、5.3、5.4、5.5.4、6.2.1。資產池估計價值為模型計算，模擬發行量為專題設定；指標性淨值不代表市場成交價格。</p>`;
  document.getElementById('overview-details').innerHTML=['A','B'].map(k=>{
    const x=p[k];
    return `<details class="disclosure"><summary>查看 Token ${k} 詳情</summary><div class="disclosure-body">
      ${kv('Asset Pool ID',x.pool_id)}${kv('Token ID',x.token_id)}
      ${kv('資產池估計價值 '+modelTag(),money(x.pool_nav))}
      ${kv('持有總面額 '+simTag(),money(x.face_total))}
      ${kv('模擬發行量 '+simTag(),fmtInt(CURRENT_SUPPLY)+' 單位')}
      ${kv('每單位按比例經濟權益 '+simTag(),proRataStr())}
      ${kv('發行人集中度指標（HHI）',x.issuer_hhi.toFixed(4))}
      ${kv('產業集中度指標（HHI）',x.industry_hhi.toFixed(4))}
      ${kv('Macaulay Duration',x.macaulay_duration.toFixed(4))}
      ${kv('修正存續期間',x.modified_duration.toFixed(4))}
      ${kv('相對面額溢價',fmtPct(x.premium_vs_face))}
    </div></details>`;
  }).join('');
  document.getElementById('overview-table').innerHTML=table(['項目','Token A','Token B'],[
    ['Asset Pool ID',p.A.pool_id,p.B.pool_id],['Token ID',p.A.token_id,p.B.token_id],
    ['資產池類型',p.A.type,p.B.type],['底層債券數量','5 檔','15 檔'],
    ['持有總面額',money(p.A.face_total),money(p.B.face_total)],
    ['資產池估計價值',money(p.A.pool_nav),money(p.B.pool_nav)],
    ['模擬發行量',fmtInt(CURRENT_SUPPLY),fmtInt(CURRENT_SUPPLY)],
    ['每單位按比例經濟權益',proRataStr(),proRataStr()],
    ['每單位 Token 指標性淨值',money(tokenNav('A')),money(tokenNav('B'))],
    ['相對面額溢價',fmtPct(p.A.premium_vs_face),fmtPct(p.B.premium_vs_face)],
    ['發行人集中度指標（HHI）',p.A.issuer_hhi.toFixed(4),p.B.issuer_hhi.toFixed(4)],
    ['產業集中度指標（HHI）',p.A.industry_hhi.toFixed(4),p.B.industry_hhi.toFixed(4)],
    ['Macaulay Duration',p.A.macaulay_duration.toFixed(4),p.B.macaulay_duration.toFixed(4)],
    ['修正存續期間',p.A.modified_duration.toFixed(4),p.B.modified_duration.toFixed(4)]
  ]);
}

// ---- Page 2 ----
function renderLook(){
  const sel=document.getElementById('look-token');
  const pool=sel.value, bonds=BONDS.filter(b=>b.pool===pool), base=POOLS[pool];
  document.getElementById('look-summary').innerHTML=
    `<strong>Token ${pool}（${base.pool_id}）</strong>對應 ${bonds.length} 檔底層債券，資產池估計價值 ${money(base.pool_nav)}。債券條款為真實公開資料；持有面額是研究模擬設定；折現率與估計價值為模型計算。`;
  document.getElementById('look-table').innerHTML=
    '<table><thead><tr><th>Bond ID</th><th>發行人</th><th>票面利率</th><th>面額權重</th><th>基準估計價值</th><th>操作</th></tr></thead><tbody>'+
    bonds.map(b=>`<tr class="clickable" data-bond="${b.id}"><td>${b.id}</td><td>${b.issuer}</td><td>${fmtPct(b.coupon)}</td><td>${fmtPct(b.face_weight_in_pool)}</td><td>${money(b.valuation)}</td><td><button class="btn small bond-detail-btn" data-bond="${b.id}">查看詳情</button></td></tr>`).join('')+
    '</tbody></table>';
  document.querySelectorAll('#look-table tr.clickable').forEach(tr=>tr.onclick=()=>showBond(tr.dataset.bond));
  document.querySelectorAll('.bond-detail-btn').forEach(btn=>btn.onclick=e=>{ if(e&&e.stopPropagation)e.stopPropagation(); showBond(btn.dataset.bond); });
  renderLookGraph(pool,bonds);
  const next=bonds.some(b=>b.id===selectedBondId)?selectedBondId:bonds[0].id;
  showBond(next,false);
}
function renderLookGraph(pool,bonds){
  const n=bonds.length, ys=bonds.map((_,i)=>(i+0.5)/n), lx=[], ly=[];
  ys.forEach(y=>{lx.push(0,1,null);ly.push(0.5,y,null);});
  Plotly.newPlot('look-graph',[
    {x:lx,y:ly,mode:'lines',line:{color:'#9db8cc',width:1},hoverinfo:'none'},
    {x:[0].concat(Array(n).fill(1)),y:[0.5].concat(ys),mode:'markers+text',
     marker:{size:[32].concat(Array(n).fill(17)),color:['#0b5fa5'].concat(bonds.map(b=>b.id===selectedBondId?'#b03a2e':'#0e8a6d'))},
     text:['Token '+pool].concat(bonds.map(b=>b.id)),textposition:'middle right',textfont:{size:12},
     customdata:[null].concat(bonds.map(b=>b.id)),hovertemplate:'%{text}<extra></extra>'}
  ],{title:'Token '+pool+'（'+POOLS[pool].pool_id+'）— 底層債券關係圖（'+n+' 檔）',
     xaxis:{range:[-0.25,1.45],showgrid:false,zeroline:false,showticklabels:false},
     yaxis:{range:[-0.05,1.05],showgrid:false,zeroline:false,showticklabels:false},
     margin:{t:40,b:10,l:10,r:10},showlegend:false},{responsive:true});
  const gd=document.getElementById('look-graph');
  if(gd&&typeof gd.on==='function'){
    gd.on('plotly_click',ev=>{
      const id=ev&&ev.points&&ev.points[0]&&ev.points[0].customdata;
      if(id) showBond(id);
    });
  }
}
function yieldBasisHtml(b){
  const yields=[...(META.gov_yields||[])].sort((a,c)=>a.remaining_years-c.remaining_years);
  const t=b.remaining_years_ch4;
  if(!yields.length) return '';
  if(t<=yields[0].remaining_years){
    return `<p>剩餘年期 ${t.toFixed(2)} 年低於最短公債 ${yields[0].remaining_years.toFixed(3)} 年，依模型邊界規則直接採用最低殖利率 ${fmtPct(yields[0].ytm,4)}，不外推。</p>`+
      formula(`y = ${fmtPct(yields[0].ytm,4)}`);
  }
  if(t>=yields[yields.length-1].remaining_years){
    const last=yields[yields.length-1];
    return `<p>剩餘年期高於最長公債觀測點，依模型邊界規則採用 ${fmtPct(last.ytm,4)}。</p>`+formula(`y = ${fmtPct(last.ytm,4)}`);
  }
  let lo=yields[0],hi=yields[yields.length-1];
  for(let i=0;i<yields.length-1;i++){ if(t>=yields[i].remaining_years&&t<=yields[i+1].remaining_years){lo=yields[i];hi=yields[i+1];break;} }
  return `<p>以模型採用的剩餘年期 ${t.toFixed(2)} 年，在公債殖利率觀測點之間線性插值。</p>`+
    formula(`y = ${fmtPct(lo.ytm,4)} + (${fmtPct(hi.ytm,4)} − ${fmtPct(lo.ytm,4)}) × (${t.toFixed(2)} − ${lo.remaining_years.toFixed(3)}) ÷ (${hi.remaining_years.toFixed(3)} − ${lo.remaining_years.toFixed(3)}) = ${fmtPct(b.discount_rate,4)}`);
}
function bondBasisHtml(b,cfs){
  const baseDate=new Date(2026,10,13), maturity=new Date(b.maturity_date+'T00:00:00');
  const days=Math.round((maturity-baseDate)/86400000), exactYears=days/365;
  const first=cfs[0];
  const pvSum=cfs.reduce((s,c)=>s+c.pv,0);
  return `
    <h4>剩餘到期年期（TTM）</h4>
    ${formula(`TTM = (${b.maturity_date} − 2026-11-13) ÷ 365 = ${fmtInt(days)} ÷ 365 = ${exactYears.toFixed(4)} 年`)}
    <p class="muted">折現率插值採第四章整理之剩餘年期 ${b.remaining_years_ch4.toFixed(2)} 年。</p>
    <h4>基準折現率</h4>${yieldBasisHtml(b)}
    <h4>票息與逐期現金流</h4>
    ${formula(`票息 = 期初本金 × 票面利率；以首期為例：${fmt$(first.balance_before)} × ${fmtPct(b.coupon)} = ${fmt$(first.interest)} 元`)}
    ${formula(`現金流 = 票息 + 還本；首期：${fmt$(first.interest)} + ${fmt$(first.principal)} = ${fmt$(first.cashflow)} 元`)}
    <h4>現金流現值與債券估計價值</h4>
    ${formula(`PV = Σ CF<sub>t</sub> ÷ (1 + y)<span class="superscript">τ<sub>t</sub></span>`)}
    ${formula(`首期 PV = ${fmt$(first.cashflow)} ÷ (1 + ${fmtPct(b.discount_rate,4)})<span class="superscript">${first.tau.toFixed(4)}</span> = ${fmt$(first.pv)} 元`)}
    ${formula(`債券估計價值 = Σ PV = ${fmt$(pvSum)} 元`)}
    ${formula(`每百元價格 = ${fmt$(b.valuation)} ÷ ${fmt$(b.face)} × 100 = ${b.price_per_100.toFixed(2)}`)}
    <h4>Duration</h4>
    ${formula(`Macaulay Duration = Σ(τ × PV) ÷ V = ${b.macaulay_duration.toFixed(4)}`)}
    ${formula(`修正存續期間 = ${b.macaulay_duration.toFixed(4)} ÷ (1 + ${fmtPct(b.discount_rate,4)}) = ${b.modified_duration.toFixed(4)}`)}
    <p class="muted">對應書面報告第四章債券資料建置、5.1、5.4、6.2.2。模型忽略信用利差、假日順延、稅費與逐張取整。</p>`;
}
function showBond(id,resetTab=true){
  const b=BONDS_BY_ID[id]; if(!b) return;
  selectedBondId=id;
  if(resetTab) bondDetailTab='basic';
  document.querySelectorAll('#look-table tr').forEach(tr=>tr.classList.toggle('selected',tr.dataset.bond===id));
  const cfs=CFS_BY_BOND[id];
  const ratingHtml=b.credit_rating
    ? `${kv('發行人評等 '+realTag(),(b.credit_rating_url?`<a href="${b.credit_rating_url}" target="_blank" rel="noopener">${b.credit_rating}</a>`:b.credit_rating))}
       ${kv('評等機構',b.credit_rating_agency||'—')}${kv('評等日期',b.credit_rating_date||'未提供')}
       ${b.credit_rating_bond?kv('債券評等 '+realTag(),b.credit_rating_bond+(b.credit_rating_bond_date?'（'+b.credit_rating_bond_date+'）':'')):''}`
    : kv('信用評等','未查得公開評等資料');
  const panels={
    basic:`${kv('所屬資產池','Token '+b.pool+'（'+POOLS[b.pool].pool_id+'）')}
      ${kv('發行人 '+realTag(),`<a href="${b.tdcc_url}" target="_blank" rel="noopener">${b.issuer}</a>`)}
      ${kv('產業別 '+realTag(),b.industry)}${kv('原始代碼 '+realTag(),b.original_code)}
      ${kv('ISIN '+realTag(),b.isin)}${kv('票面利率 '+realTag(),fmtPct(b.coupon))}
      ${kv('發行日 '+realTag(),b.issue_date)}${kv('到期日 '+realTag(),b.maturity_date)}
      ${kv('還本方式 '+realTag(),b.repayment)}`,
    credit:`${ratingHtml}${kv('清償順位 '+realTag(),b.seniority)}
      ${kv('資料來源',b.issuer_source||'TDCC 條款文件')}
      ${kv('TDCC 文件',`<a href="${b.tdcc_url}" target="_blank" rel="noopener">開啟 TDCC 文件</a>`)}
      <p class="muted">信用評等只作資料揭露，本研究估值模型未另外納入信用利差或違約機率。</p>`,
    valuation:`${kv('持有面額 '+simTag(),money(b.face))}${kv('面額權重 '+simTag(),fmtPct(b.face_weight_in_pool))}
      ${kv('剩餘年期 '+modelTag(),b.remaining_years_ch4.toFixed(2)+' 年')}
      ${kv('基準折現率 '+modelTag(),fmtPct(b.discount_rate,4))}
      ${kv('基準估計價值 '+modelTag(),money(b.valuation))}
      ${kv('每百元價格 '+modelTag(),b.price_per_100.toFixed(2))}
      ${kv('Macaulay Duration '+modelTag(),b.macaulay_duration.toFixed(4))}
      ${kv('修正存續期間 '+modelTag(),b.modified_duration.toFixed(4))}
      <details class="disclosure"><summary>查看計算依據：折現率、估值與 Duration</summary><div class="disclosure-body">${bondBasisHtml(b,cfs)}</div></details>`,
    cashflow:`<div class="chart"><div id="bond-chart" style="height:340px"></div></div>
      <div class="table-scroll">${table(['付款日','期初本金','票息','還本','現金流','τ（年）','現值 PV'],
        cfs.map(c=>[c.payment_date,money(c.balance_before),money(c.interest),money(c.principal),money(c.cashflow),c.tau.toFixed(4),money(c.pv)]))}</div>
      <details class="disclosure"><summary>查看計算依據：票息、現金流與現值</summary><div class="disclosure-body">${bondBasisHtml(b,cfs)}</div></details>`
  };
  const tabs=[['basic','基本金融資訊'],['credit','信用與資料來源'],['valuation','估值與利率敏感度'],['cashflow','逐期現金流']];
  document.getElementById('bond-detail').innerHTML=`
    <h3>${b.id}　${b.issuer}</h3>
    <p class="muted">Token ${b.pool} 底層債券；先顯示基本資訊，其餘依需求切換。</p>
    <div class="detail-tabs" role="tablist">${tabs.map(([key,label])=>`<button class="detail-tab ${bondDetailTab===key?'active':''}" data-bond-tab="${key}" role="tab">${label}</button>`).join('')}</div>
    <div>${panels[bondDetailTab]}</div>`;
  document.querySelectorAll('#bond-detail [data-bond-tab]').forEach(btn=>btn.onclick=()=>{
    bondDetailTab=btn.dataset.bondTab; showBond(selectedBondId,false);
  });
  if(bondDetailTab==='cashflow'){
    Plotly.newPlot('bond-chart',[{x:cfs.map(c=>c.payment_date),y:cfs.map(c=>c.pv),type:'bar',name:'每期現值 PV',marker:{color:'#0b5fa5'}}],
      {title:b.id+' 每期現金流現值',xaxis:{title:'付款日'},yaxis:{title:'現值（元）'},margin:{t:40}},{responsive:true});
  }
  const pool=document.getElementById('look-token').value;
  if(b.pool===pool) renderLookGraph(pool,BONDS.filter(x=>x.pool===pool));
}

// ---- Page 3 ----
function hhiBasisHtml(title,rows,weights,hhi){
  const terms=weights.map(w=>w.toFixed(4)+'²').join(' + ');
  return `<p>${title}採持有面額權重計算；集中度指標愈高代表配置愈集中，但不是違約機率。</p>`+
    formula(`HHI = ${terms} = ${hhi.toFixed(4)}`)+
    `<p class="muted">權重依序為：${rows.join('、')}。面額權重反映模擬配置；估值權重另受模型估計價值影響。對應書面報告 4.4、5.2、5.3、6.3.1。</p>`;
}
function renderConc(){
  const pool=document.getElementById('conc-token').value, base=POOLS[pool];
  const {issuer,industry}=concentrationRows(pool);
  const topIssuer=issuer.slice(0,3), topIndustry=industry.slice(0,3);
  const topIssuerWeight=topIssuer.reduce((s,r)=>s+r.face_weight,0);
  const wAvg=weightedAvgYears(pool);
  document.getElementById('conc-summary').innerHTML=pool==='A'
    ? `<strong>Token A 核心結果：</strong>最大單一發行人占總面額 ${fmtPct(issuer[0].face_weight)}，前三大發行人合計占 ${fmtPct(topIssuerWeight)}，且所有底層債券皆屬於金融保險業。`
    : `<strong>Token B 核心結果：</strong>資產分布於 ${issuer.length} 個不同發行人及 ${industry.length} 個產業，配置較 Token A 分散，但${industry[0].industry}業仍占 ${fmtPct(industry[0].face_weight)}。`;
  document.getElementById('conc-issuer-core').textContent=`HHI ${base.issuer_hhi.toFixed(4)}｜最大 ${fmtPct(issuer[0].face_weight)}｜前三大 ${fmtPct(topIssuerWeight)}`;
  document.getElementById('conc-industry-core').textContent=`HHI ${base.industry_hhi.toFixed(4)}｜最大產業 ${industry[0].industry} ${fmtPct(industry[0].face_weight)}`;
  document.getElementById('conc-maturity-core').textContent=`加權平均剩餘年期約 ${wAvg.toFixed(1)} 年`;
  document.querySelectorAll('[data-conc-tab]').forEach(b=>b.classList.toggle('active',b.dataset.concTab===concTab));
  ['issuer','industry','maturity'].forEach(k=>document.getElementById('conc-panel-'+k).classList.toggle('active',k===concTab));

  let cum=0;
  const issuerTopRows=topIssuer.map((r,i)=>{cum+=r.face_weight;return [i+1,r.issuer+'（'+r.bond_id+'）',fmtPct(r.face_weight),money(r.valuation),fmtPct(cum)];});
  issuerTopRows.push(['—','前三大合計','','',fmtPct(cum)]);
  document.getElementById('conc-top3-issuer').innerHTML=table(['排名','發行人','面額權重','估計價值','累計權重'],issuerTopRows);
  cum=0;
  const industryTopRows=topIndustry.map((r,i)=>{cum+=r.face_weight;return [i+1,r.industry,r.bond_count+' 檔',fmtPct(r.face_weight),fmtPct(cum)];});
  industryTopRows.push(['—','前三大合計','','',fmtPct(cum)]);
  document.getElementById('conc-top3-industry').innerHTML=table(['排名','產業','檔數','面額權重','累計權重'],industryTopRows)+
    (industry.length<3?`<p class="muted">Token ${pool} 僅 ${industry.length} 種產業，故前三大只有 ${industry.length} 列。</p>`:'');
  document.getElementById('conc-table').innerHTML=table(['債券','持有面額','面額權重','估計價值','估值權重'],
    issuer.map(r=>[r.bond_id,money(r.face),fmtPct(r.face_weight),money(r.valuation),fmtPct(r.value_weight)]));
  document.getElementById('conc-issuer-basis').innerHTML=hhiBasisHtml('發行人集中度指標',
    issuer.map(r=>shortIssuer(r.issuer)+' '+fmtPct(r.face_weight)),issuer.map(r=>r.face_weight),base.issuer_hhi);
  document.getElementById('conc-industry-basis').innerHTML=hhiBasisHtml('產業集中度指標',
    industry.map(r=>r.industry+' '+fmtPct(r.face_weight)),industry.map(r=>r.face_weight),base.industry_hhi);
  const bRows=maturityRows(pool);
  document.getElementById('conc-maturity-table').innerHTML=table(['剩餘年期','檔數','持有面額','面額權重'],
    bRows.map(r=>[r.label,r.n,money(r.f),fmtPct(r.w)]));
  document.getElementById('conc-maturity-note').textContent=
    `加權平均剩餘到期年期（面額加權）：Token ${pool} 約 ${wAvg.toFixed(1)} 年。此數值僅為期限的粗略比較，並非存續期間（修正存續期間為 ${base.modified_duration.toFixed(2)}）。`;
  document.getElementById('conc-maturity-basis').innerHTML=
    formula(`加權平均剩餘年期 = Σ（面額權重 × 剩餘年期）= ${wAvg.toFixed(4)} 年`)+
    `<p>平均剩餘到期年期反映底層債券距離最終到期日的時間；修正存續期間則衡量債券價值對利率變動的敏感程度，兩者並不相同。Token ${pool} 修正存續期間為 ${base.modified_duration.toFixed(4)}。</p>`;

  if(concTab==='issuer'){
    const maxW=Math.max(...issuer.map(r=>r.face_weight*100)), chartH=issuer.length*36+110;
    document.getElementById('conc-chart').style.height=chartH+'px';
    Plotly.newPlot('conc-chart',[{x:issuer.map(r=>r.face_weight*100),
      y:issuer.map(r=>shortIssuer(r.issuer)+'（'+r.bond_id+'）'),text:issuer.map(r=>r.issuer),
      hovertemplate:'%{text}<br>面額權重 %{x:.2f}%<extra></extra>',type:'bar',orientation:'h',marker:{color:'#0b5fa5'}}],
      {title:'Token '+pool+' 發行人曝險（面額權重）',xaxis:{title:'面額權重（%）',range:[0,Math.ceil(maxW*1.2)]},
       yaxis:{title:'',automargin:true,tickfont:{size:12}},margin:{t:40,l:170,r:30,b:50},height:chartH},{responsive:true});
  }else if(concTab==='industry'){
    Plotly.newPlot('conc-industry-chart',[{values:industry.map(r=>Math.round(r.face_weight*10000)/100),
      labels:industry.map(r=>r.industry),type:'pie',hole:0.45,textinfo:'label+percent'}],
      {title:'Token '+pool+' 產業曝險（面額權重）',margin:{t:40}},{responsive:true});
    document.getElementById('conc-industry-note').innerHTML=`<p class="muted">依面額權重計算之產業集中度指標（HHI）為 ${base.industry_hhi.toFixed(4)}。</p>`;
  }else{
    Plotly.newPlot('conc-maturity-chart',[{x:bRows.map(r=>r.label),y:bRows.map(r=>Math.round(r.w*10000)/100),
      text:bRows.map(r=>r.n+' 檔'),textposition:'outside',type:'bar',marker:{color:'#0b5fa5'}}],
      {title:'Token '+pool+' 期限分布（面額權重）',xaxis:{title:'剩餘年期'},yaxis:{title:'面額權重（%）',range:[0,100]},margin:{t:40}},{responsive:true});
  }
}

// ---- Page 4 ----
function p4Pool(){ return document.getElementById('p4-token').value; }
function scenarioExplain(pool,bps,deltaPct){
  if(bps===0) return `目前利率情境為 0 bps，Token ${pool} 指標性淨值沒有價值變動。`;
  const direction=bps>0?'上升':'下降', result=deltaPct<0?'下降':'增加';
  return `假設所有底層債券的折現率同步${direction} ${Math.abs(bps/100).toFixed(2)} 個百分點，Token ${pool} 的指標性淨值模型估計${result}約 ${Math.abs(deltaPct).toFixed(2)}%。`;
}
function runM1(){
  const pool=p4Pool(), d=stressOverall(pool,p4Bps), cls=deltaClass(d.delta_pct);
  document.getElementById('m1-core').innerHTML=
    metricCard('衝擊前每單位指標性淨值',money(d.base_token_nav),'Token '+pool)+
    metricCard('衝擊後每單位指標性淨值',money(d.new_token_nav),fmtSignedBps(p4Bps)+' 情境')+
    metricCard('每單位價值變動',`<span class="${cls}">${signedMoney(d.delta_token_nav)}</span>`,'現金流重新折現法')+
    metricCard('價值變動率',`<span class="${cls}">${fmtBpsPct(d.delta_pct)}</span>`,'模型估計');
  document.getElementById('m1-explain').innerHTML='<strong>結果解讀：</strong>'+scenarioExplain(pool,p4Bps,d.delta_pct)+
    ` 修正存續期間 ${d.modified_duration.toFixed(2)}，用於衡量價值對利率變動的敏感程度。`;
  document.getElementById('m1-result').innerHTML=table(['','基準','變動後（'+fmtSignedBps(p4Bps)+'）','變動'],[
    ['資產池估計價值',money(d.base_pool_nav),money(d.new_pool_nav),`<span class="${cls}">${signedMoney(d.delta_pool_nav)}</span>`],
    ['每單位 Token 指標性淨值',money(d.base_token_nav),money(d.new_token_nav),`<span class="${cls}">${signedMoney(d.delta_token_nav)}</span>`],
    ['價值變動率','—','—',`<span class="${cls}">${fmtBpsPct(d.delta_pct)}</span>`],
    ['修正存續期間近似法','—','—',fmtBpsPct(d.duration_approx_pct)+'（僅供對照）']
  ]);
  document.getElementById('m1-basis').innerHTML=
    formula(`V<sub>債券</sub> = Σ CF<sub>t</sub> ÷ (1 + y + Δy)<span class="superscript">τ<sub>t</sub></span>`)+
    formula(`資產池估計價值變動 = ${fmt$(d.new_pool_nav)} − ${fmt$(d.base_pool_nav)} = ${fmt$(d.delta_pool_nav)} 元`)+
    formula(`每單位指標性淨值變動 = ${fmt$(d.delta_pool_nav)} ÷ ${fmtInt(CURRENT_SUPPLY)} = ${fmt$(d.delta_token_nav)} 元`)+
    formula(`價值變動率 = ${fmt$(d.delta_pool_nav)} ÷ ${fmt$(d.base_pool_nav)} = ${fmtBpsPct(d.delta_pct)}`)+
    `<p class="muted">Δy = ${fmtSignedBps(p4Bps)} = ${(p4Bps/10000).toFixed(4)}。對應書面報告 5.4、5.5、6.3.2；僅模擬折現率平行變動，不納入信用利差、違約與流動性。</p>`;
}

let exitRedemption=null;
function exitScenario(nav,sellQty,premiumPct,capacity){
  const tradePrice=nav*(1+premiumPct/100);
  const filled=Math.min(sellQty,capacity);
  const unfilled=sellQty-filled;
  return {nav,sellQty,premiumPct,capacity,tradePrice,filled,unfilled,
    proceeds:tradePrice*filled,fillRate:sellQty?filled/sellQty*100:0,
    discountLoss:(nav-tradePrice)*filled,indicativeValue:nav*sellQty};
}
function exitInputs(){
  const sellRaw=document.getElementById('exit-sell-qty').value;
  const capRaw=document.getElementById('exit-capacity').value;
  const premium=Number(document.getElementById('exit-premium').value);
  const sell=Number(sellRaw), capacity=Number(capRaw);
  let error='';
  if(sellRaw===''||!Number.isInteger(sell)||sell<0) error='欲出售單位數必須是非負整數。';
  else if(capRaw===''||!Number.isInteger(capacity)||capacity<0) error='假設可成交量必須是非負整數。';
  else if(!Number.isFinite(premium)||premium<=-100) error='折溢價率必須大於 -100%。';
  return {sell,capacity,premium,error};
}
function currentExit(){
  const pool=p4Pool(), d=stressOverall(pool,p4Bps), inp=exitInputs();
  return {pool,bps:p4Bps,nav:d.new_token_nav,...inp,
    result:inp.error?null:exitScenario(d.new_token_nav,inp.sell,inp.premium,inp.capacity)};
}
function renderExit(){
  const x=currentExit(), err=document.getElementById('exit-error');
  err.textContent=x.error; err.classList.toggle('show',!!x.error);
  const startBtn=document.getElementById('exit-redeem-start');
  if(x.error){
    document.getElementById('exit-summary').innerHTML=metricCard('請調整輸入','—',x.error);
    document.getElementById('exit-explain').innerHTML='<strong>結果解讀：</strong>輸入修正後即可試算出售與未成交部位。';
    document.getElementById('exit-basis').innerHTML='';
    startBtn.disabled=true;
  }else{
    const r=x.result;
    document.getElementById('exit-summary').innerHTML=
      metricCard('壓測後每單位指標性淨值',money2(r.nav),'Token '+x.pool+'　'+fmtSignedBps(x.bps))+
      metricCard('假設成交單價',money2(r.tradePrice),'折溢價率 '+(r.premiumPct>0?'+':'')+r.premiumPct+'%')+
      metricCard('模擬出售所得',money2(r.proceeds),'成交 '+fmtInt(r.filled)+' / '+fmtInt(r.sellQty)+' 單位')+
      metricCard('成交率',r.fillRate.toFixed(2)+'%','未成交 '+fmtInt(r.unfilled)+' 單位仍列在持倉')+
      metricCard(r.discountLoss>=0?'已成交部位折價損失':'已成交部位溢價收益',money2(Math.abs(r.discountLoss)),'與指標性淨值之差額')+
      metricCard('整筆指標性價值',money2(r.indicativeValue),fmtInt(r.sellQty)+' 單位 × '+money2(r.nav));
    document.getElementById('exit-explain').innerHTML='<strong>結果解讀：</strong>'+
      `欲出售 ${fmtInt(r.sellQty)} 單位中，假設可成交 ${fmtInt(r.capacity)} 單位，實際模擬成交 ${fmtInt(r.filled)} 單位，先取得 ${money2(r.proceeds)}；`+
      (r.unfilled>0?`其餘 ${fmtInt(r.unfilled)} 單位未成交、仍列在持倉，可帶入下方贖回試算。`:'本次假設下全數成交，沒有未成交部位。')+
      ' 本試算採單一價格、給定可成交量、未計交易費。';
    document.getElementById('exit-basis').innerHTML=
      formula(`假設成交單價 = ${fmt$(r.nav)} × (1 + (${r.premiumPct}%)) = ${fmt$(r.tradePrice)} 元`)+
      formula(`模擬成交量 = min(${fmtInt(r.sellQty)}, ${fmtInt(r.capacity)}) = ${fmtInt(r.filled)} 單位`)+
      formula(`出售金額 = ${fmt$(r.tradePrice)} × ${fmtInt(r.filled)} = ${fmt$(r.proceeds)} 元`)+
      formula(`成交率 = ${fmtInt(r.filled)} ÷ ${fmtInt(r.sellQty)} = ${r.fillRate.toFixed(2)}%`)+
      formula(`${r.discountLoss>=0?'折價損失':'溢價收益'} = |${fmt$(r.nav)} − ${fmt$(r.tradePrice)}| × ${fmtInt(r.filled)} = ${fmt$(Math.abs(r.discountLoss))} 元`)+
      '<p class="muted">折溢價與可成交量為比較用假設，未以真實成交紀錄回測。</p>';
    startBtn.disabled=r.unfilled<=0||!!exitRedemption;
    startBtn.textContent=r.unfilled>0?`以未成交 ${fmtInt(r.unfilled)} 單位試算贖回`:'全數成交，無未成交部位';
  }
  renderRedemption();
}
function renderRedemption(){
  const box=document.getElementById('exit-redemption');
  const stageBtns=[0,2,4].map(n=>document.getElementById('exit-stage-'+n));
  if(!exitRedemption){
    box.innerHTML='<p class="muted">尚未建立贖回申請。先完成上方出售試算，再以未成交部位建立申請。</p>';
    stageBtns.forEach(b=>{b.disabled=true;b.classList.remove('active');});
    return;
  }
  const r=exitRedemption, funds=Number(document.getElementById('exit-funds').value);
  const fundsValid=Number.isFinite(funds)&&funds>=0;
  let status='已提出申請，尚未確認應付金額。', paid=0, gap=null;
  if(r.stage>=2){
    if(r.stage>=4&&fundsValid&&funds>=r.amount){status='交割資金足夠，模擬全額已付。';paid=r.amount;gap=0;}
    else if(r.stage>=4&&fundsValid){status='交割資金不足，整筆維持待付款，不作部分付款。';gap=r.amount-funds;}
    else status='應付金額已確認並鎖定，等待交割檢查。';
  }
  stageBtns.forEach((b,i)=>{const stage=[0,2,4][i];b.disabled=stage<=r.stage||(r.stage>=4&&fundsValid&&funds>=r.amount);b.classList.toggle('active',stage===r.stage);});
  box.innerHTML='<div class="cards metric-cards">'+
    metricCard('贖回申請','Token '+r.pool,fmtInt(r.units)+' 單位　'+fmtSignedBps(r.bps)+' 情境')+
    metricCard('每單位指標性淨值',money2(r.nav),'申請時估值情境')+
    metricCard(r.stage>=2?'已確認應付金額（鎖定）':'預估應付金額',money2(r.amount),fmtInt(r.units)+' 單位 × '+money2(r.nav))+
    metricCard('已付金額',money2(paid),r.stage>=4?(paid?'全額已付':'待付款'):'尚未交割')+
    (gap===null?'':metricCard('資金缺口',money2(gap),'可用交割資金 '+money2(funds)))+
    '</div><div class="callout blue"><strong>贖回狀態：</strong>'+status+
    (fundsValid?'':' 可用交割資金必須是非負數。')+
    ' 贖回待收款與出售折價損失是不同概念，不可混為同一種損失。</div>';
}
function startRedemption(){
  const x=currentExit();
  if(x.error||!x.result||x.result.unfilled<=0||exitRedemption) return;
  exitRedemption={pool:x.pool,bps:x.bps,nav:x.nav,units:x.result.unfilled,amount:x.nav*x.result.unfilled,stage:0};
  renderExit();
}
function advanceRedemption(stage){
  if(!exitRedemption||stage<=exitRedemption.stage) return;
  exitRedemption.stage=stage;
  renderRedemption();
}
function loadExitDemo(){
  document.getElementById('p4-token').value='B';
  p4Bps=100;
  document.getElementById('p4-slider').value='100';
  document.getElementById('p4-bps-label').textContent='+100 bps';
  document.getElementById('exit-sell-qty').value='30';
  document.getElementById('exit-premium').value='-2';
  document.getElementById('exit-capacity').value='20';
  document.getElementById('exit-funds').value='90000';
  exitRedemption=null;
  fillM2Bonds();runM1();renderContrib();renderMethods();renderExit();
}
function fillM2Bonds(){
  const pool=p4Pool(), sel=document.getElementById('m2-bond');
  const previous=sel.value;
  sel.innerHTML=BONDS.filter(b=>b.pool===pool).map(b=>`<option value="${b.id}">${b.id}（面額 ${money(b.face)}）</option>`).join('');
  sel.value=BONDS_BY_ID[previous]&&BONDS_BY_ID[previous].pool===pool?previous:(pool==='A'?'BND011':'BND020');
  runM2(); renderM2Summary();
}
function runM2(){
  const pool=p4Pool(), bond=document.getElementById('m2-bond').value;
  if(!bond||!BONDS_BY_ID[bond]) return;
  const d=stressSingle(pool,bond,m2Bps), b=BONDS_BY_ID[bond], cls=deltaClass(d.delta_token_pct);
  const steps=[
    ['個別債券估計價值變動',signedMoney(d.delta_bond_value),bond+' '+fmtSignedBps(m2Bps)],
    ['資產池估計價值變動',signedMoney(d.delta_pool_nav),'其他債券維持基準價值'],
    ['每單位 Token 指標性淨值變動',signedMoney(d.delta_token_nav),'除以模擬發行量 '+fmtInt(CURRENT_SUPPLY)],
    ['Token 指標性淨值',money(d.base_token_nav)+' → '+money(d.new_token_nav),fmtBpsPct(d.delta_token_pct)]
  ];
  document.getElementById('m2-flow').innerHTML='<div class="flow">'+steps.map((s,i)=>
    `<div class="flow-step"><div class="metric-label">${s[0]}</div><div class="flow-value ${i<3?cls:''}">${s[1]}</div><div class="muted">${s[2]}</div></div>`+(i<3?'<div class="flow-arrow">→</div>':'')
  ).join('')+'</div>';
  document.getElementById('m2-explain').innerHTML=m2Bps===0
    ? `<strong>結果解讀：</strong>${bond} 折現率不變，Token ${pool} 指標性淨值沒有價值變動。`
    : `<strong>結果解讀：</strong>${bond}（${b.issuer}）折現率${m2Bps>0?'上升':'下降'} ${Math.abs(m2Bps)} bps 時，其估計價值變動 ${signedMoney(d.delta_bond_value)}，完整傳導至資產池；每單位 Token ${pool} 指標性淨值由 ${money(d.base_token_nav)} 變為 ${money(d.new_token_nav)}（${fmtBpsPct(d.delta_token_pct)}）。`;
  document.getElementById('m2-result').innerHTML=table(['','基準','變動後','變動'],[
    [bond+' 估計價值',money(d.base_bond_value),money(d.new_bond_value),signedMoney(d.delta_bond_value)],
    ['資產池估計價值',money(d.base_pool_nav),money(d.new_pool_nav),signedMoney(d.delta_pool_nav)],
    ['每單位 Token 指標性淨值',money(d.base_token_nav),money(d.new_token_nav),signedMoney(d.delta_token_nav)],
    ['Token 指標性淨值變動率','—','—',fmtBpsPct(d.delta_token_pct)]
  ])+`<p class="muted">${bond} 基準折現率 ${fmtPct(b.discount_rate,4)}，修正存續期間 ${d.bond_modified_duration.toFixed(4)}。</p>`;
  document.getElementById('m2-basis').innerHTML=
    formula(`ΔV<sub>${bond}</sub> = ${fmt$(d.new_bond_value)} − ${fmt$(d.base_bond_value)} = ${fmt$(d.delta_bond_value)} 元`)+
    formula(`ΔV<sub>資產池</sub> = ΔV<sub>${bond}</sub> = ${fmt$(d.delta_pool_nav)} 元`)+
    formula(`ΔNAV<sub>Token</sub> = ${fmt$(d.delta_bond_value)} ÷ ${fmtInt(CURRENT_SUPPLY)} = ${fmt$(d.delta_token_nav)} 元`)+
    formula(`Token 變動率 = ${fmt$(d.delta_pool_nav)} ÷ ${fmt$(d.base_pool_nav)} = ${fmtBpsPct(d.delta_token_pct)}`)+
    `<p class="muted">對應書面報告 5.4、5.5、6.3.2。${d.note}。</p>`;
}
function renderM2Summary(){
  const pool=p4Pool(), total=stressOverall(pool,100).delta_pool_nav;
  const rows=BONDS.filter(b=>b.pool===pool).map(b=>{
    const d=stressSingle(pool,b.id,100);
    return {bond_id:b.id,base_value:d.base_bond_value,delta:d.delta_bond_value,
      per_unit:d.delta_bond_value/CURRENT_SUPPLY,share:total?d.delta_bond_value/total*100:0,
      post_token_nav:d.new_token_nav,post_delta_pct:d.delta_token_pct};
  }).sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta));
  document.getElementById('m2-summary').innerHTML=
    `<h3>各檔債券獨立衝擊彙整（+100 bps）</h3>`+
    table(['債券','基準估計價值','價值變動','每單位變動','佔整體 +100 bps 變動','獨立衝擊後指標性淨值','變動率'],
      rows.map(r=>[r.bond_id,money(r.base_value),signedMoney(r.delta),signedMoney(r.per_unit),r.share.toFixed(2)+'%',money(r.post_token_nav),fmtBpsPct(r.post_delta_pct)]));
}
function contributionExplain(pool,bps,top,top2Share){
  const change=bps>0?'損失':'價值增加';
  let concentration;
  if(top.share_pct>=40||top2Share>=70) concentration='高度集中於少數底層債券';
  else if(top.share_pct>=25||top2Share>=50) concentration='明顯集中於少數底層債券';
  else if(top.share_pct>=15||top2Share>=35) concentration='有一定集中程度，但仍由多檔債券共同形成';
  else concentration='較為分散，沒有單一債券主導整體結果';
  return `<strong>結果解讀：</strong>Token ${pool} 在 ${fmtSignedBps(bps)} 情境下，${change}${concentration}；最大單一來源為 ${top.bond_id}（${top.issuer}），占 ${top.share_pct.toFixed(2)}%，前兩大合計占 ${top2Share.toFixed(2)}%。`;
}
function renderContrib(){
  const pool=p4Pool(), d=contribution(pool,p4Bps);
  const isLoss=p4Bps>0, isGain=p4Bps<0;
  const title=p4Bps===0?'價值變動貢獻分析':isLoss?'損失來源分析':'價值增加貢獻分析';
  document.getElementById('contrib-heading').textContent=title+'（整體 '+fmtSignedBps(p4Bps)+'，與整體壓力測試同步）';
  const top=d.rows[0], top2Share=d.total_delta?d.rows.slice(0,2).reduce((s,r)=>s+r.delta,0)/d.total_delta*100:0;
  document.getElementById('contrib-summary').innerHTML=p4Bps===0
    ? metricCard('資產池總變動',money(0),'0 bps 情境')+metricCard('最大單一來源','不適用','沒有價值變動')+metricCard('最大貢獻比例','不適用','分母為 0')+metricCard('前兩大貢獻比例','不適用','分母為 0')
    : metricCard(isLoss?'資產池總損失':'資產池總價值增加',signedMoney(d.total_delta),fmtBpsPct(d.total_delta_pct))+
      metricCard(isLoss?'最大單一損失來源':'最大單一價值增加來源',top.bond_id,top.issuer)+
      metricCard('最大單一貢獻比例',top.share_pct.toFixed(2)+'%',signedMoney(top.delta))+
      metricCard('前兩大貢獻比例',top2Share.toFixed(2)+'%',d.rows.slice(0,2).map(r=>r.bond_id).join('、'));
  document.getElementById('contrib-explain').innerHTML=p4Bps===0
    ? '<strong>結果解讀：</strong>目前利率情境為 0 bps，各債券沒有價值變動，貢獻比例不適用。'
    : contributionExplain(pool,p4Bps,top,top2Share);
  if(p4Tab==='contrib'){
    Plotly.newPlot('contrib-chart',[{x:d.rows.map(r=>r.bond_id),y:d.rows.map(r=>r.delta),type:'bar',
      name:'價值變動（元）',marker:{color:isLoss?'#b03a2e':isGain?'#0e8a6d':'#5d6d7e'}}],
      {title:'Token '+pool+'　整體 '+fmtSignedBps(p4Bps)+'：每檔債券價值變動貢獻',xaxis:{title:'債券'},yaxis:{title:'變動（元）'},margin:{t:40}},{responsive:true});
  }
  document.getElementById('contrib-table').innerHTML=table(['債券','基準估計價值','變動後估計價值','變動','每單位 Token 價值變動','變動率','佔總變動'],
    d.rows.map(r=>[r.bond_id,money(r.base_value),money(r.new_value),signedMoney(r.delta),signedMoney(r.delta/CURRENT_SUPPLY),fmtBpsPct(r.delta_pct),p4Bps===0?'不適用':r.share_pct.toFixed(2)+'%']));
  document.getElementById('contrib-basis').innerHTML=p4Bps===0
    ? '<p>0 bps 時總變動為 0，個別貢獻比例的分母為 0，因此顯示「不適用」，不解讀為 0%。</p>'
    : formula(`個別債券貢獻金額 = 變動後估計價值 − 基準估計價值`)+
      formula(`${top.bond_id} 貢獻比例 = ${fmt$(top.delta)} ÷ ${fmt$(d.total_delta)} = ${top.share_pct.toFixed(2)}%`)+
      formula(`前兩大貢獻比例 = ${top2Share.toFixed(2)}%`)+
      `<p class="muted">對應書面報告 5.4、5.5、6.3.2。Token 與利率情境與整體壓力測試同步。</p>`;
}
function methodComparison(pool,bps){
  const base=POOLS[pool], overall=stressOverall(pool,bps);
  const durationDelta=-base.modified_duration*(bps/10000)*base.pool_nav;
  const fullDelta=overall.delta_pool_nav;
  return {bps,duration_pct:overall.duration_approx_pct,full_pct:overall.delta_pct,
    duration_delta:durationDelta,full_delta:fullDelta,diff:Math.abs(durationDelta-fullDelta),
    diff_wan:Math.abs(durationDelta-fullDelta)/10000};
}
function renderMethods(){
  const pool=p4Pool(), current=methodComparison(pool,p4Bps);
  document.getElementById('methods-core').innerHTML=
    metricCard('目前情境',fmtSignedBps(p4Bps),'Token '+pool)+
    metricCard('修正存續期間近似法',fmtBpsPct(current.duration_pct),'一階線性估計')+
    metricCard('現金流重新折現法',fmtBpsPct(current.full_pct),'平台主要分析依據')+
    metricCard('估計金額差異',money(current.diff),'約 '+current.diff_wan.toFixed(2)+' 萬元');
  let explain;
  if(p4Bps===0) explain='目前情境為 0 bps，兩種方法皆顯示沒有價值變動。';
  else if(p4Bps>0) explain='修正存續期間近似法屬於一階線性估計，在利率上升情境下會高估價值損失；現金流重新折現法逐筆重算，能反映非線性關係，因此平台採後者作為主要分析依據。';
  else explain='修正存續期間近似法屬於一階線性估計，在利率下降情境下會低估價值增加；現金流重新折現法逐筆重算，能反映非線性關係，因此平台採後者作為主要分析依據。';
  document.getElementById('methods-explain').innerHTML='<strong>結果解讀：</strong>'+explain;
  document.getElementById('methods-table').innerHTML=table(['利率情境','修正存續期間近似法變動率','現金流重新折現法變動率','估值差異（萬元）'],
    [50,100,200].map(bps=>{const m=methodComparison(pool,bps);return ['+'+bps+' bps',fmtBpsPct(m.duration_pct),fmtBpsPct(m.full_pct),m.diff_wan.toFixed(2)];}));
  document.getElementById('methods-basis').innerHTML=
    formula(`修正存續期間近似法：ΔV ÷ V ≈ −修正存續期間 × Δy = −${POOLS[pool].modified_duration.toFixed(4)} × ${(p4Bps/10000).toFixed(4)} = ${fmtBpsPct(current.duration_pct)}`)+
    formula(`現金流重新折現法：ΔV = Σ CF<sub>t</sub> ÷ (1 + y + Δy)<span class="superscript">τ<sub>t</sub></span> − V = ${fmt$(current.full_delta)} 元`)+
    formula(`兩法估計金額差異 = |${fmt$(current.duration_delta)} − (${fmt$(current.full_delta)})| = ${fmt$(current.diff)} 元`)+
    `<p class="muted">對應書面報告 5.4、5.5、6.3.2。近似法未納入凸性，利率變動愈大，差異通常愈明顯。</p>`;
  const chartDetails=document.querySelector('#p4-panel-methods details');
  if(chartDetails&&chartDetails.open) renderMethodsChart();
}
function renderMethodsChart(){
  const sa=stressSeries('A'), sb=stressSeries('B');
  Plotly.newPlot('methods-chart',[
    {x:sa.points.map(p=>p.bps),y:sa.points.map(p=>p.delta_pct_duration),mode:'lines+markers',name:'Token A — 修正存續期間近似法'},
    {x:sa.points.map(p=>p.bps),y:sa.points.map(p=>p.delta_pct_full),mode:'lines+markers',name:'Token A — 現金流重新折現法'},
    {x:sb.points.map(p=>p.bps),y:sb.points.map(p=>p.delta_pct_duration),mode:'lines+markers',name:'Token B — 修正存續期間近似法'},
    {x:sb.points.map(p=>p.bps),y:sb.points.map(p=>p.delta_pct_full),mode:'lines+markers',name:'Token B — 現金流重新折現法'}
  ],{title:'利率變動 vs Token 指標性淨值變動率：兩種估值方法比較',xaxis:{title:'利率變動（bps）'},yaxis:{title:'變動率（%）'},margin:{t:50}},{responsive:true});
}

// ---- Page 5 ----
function parseQty(v){
  let n=parseInt(v,10);
  if(isNaN(n)||n<0) n=0;
  if(n>CURRENT_SUPPLY) n=CURRENT_SUPPLY;
  return n;
}
function validateQty(raw,label){
  if(raw===''||raw===null||raw===undefined) return {value:0,error:''};
  const n=Number(raw);
  if(!Number.isFinite(n)||!Number.isInteger(n)) return {value:0,error:label+'持有數量必須是非負整數。'};
  if(n<0) return {value:0,error:label+'持有數量不得為負數。'};
  if(n>CURRENT_SUPPLY) return {value:n,error:label+'持有數量 '+fmtInt(n)+' 超過目前模擬發行量 '+fmtInt(CURRENT_SUPPLY)+'，請調整至上限以內。'};
  return {value:n,error:''};
}
function computePortfolio(qtyA,qtyB){
  const share={A:qtyA/CURRENT_SUPPLY,B:qtyB/CURRENT_SUPPLY};
  const r2=x=>Math.round(x*100)/100,r4=x=>Math.round(x*10000)/10000,r6=x=>Math.round(x*1000000)/1000000;
  const value={A:0,B:0}; let totalFace=0,durNum=0;
  const issuerRows=[],industry={};
  BONDS.forEach(b=>{
    const sh=share[b.pool],hv=sh*b.valuation,hf=sh*b.face;
    value[b.pool]+=hv; totalFace+=hf; durNum+=hv*b.modified_duration;
    if(sh>0){
      issuerRows.push({bond_id:b.id,pool:b.pool,issuer:b.issuer,industry:b.industry,
        holding_face:r2(hf),holding_value:r2(hv),modified_duration:b.modified_duration});
      const agg=industry[b.industry]||(industry[b.industry]={bond_count:0,holding_face:0,holding_value:0});
      agg.bond_count++;agg.holding_face+=hf;agg.holding_value+=hv;
    }
  });
  totalFace=r2(totalFace);value.A=r2(value.A);value.B=r2(value.B);
  const totalValue=r2(value.A+value.B);
  issuerRows.forEach(r=>{r.face_weight=totalFace?r6(r.holding_face/totalFace):0;r.value_weight=totalValue?r6(r.holding_value/totalValue):0;});
  issuerRows.sort((a,b)=>(b.face_weight-a.face_weight)||(b.holding_value-a.holding_value)||a.bond_id.localeCompare(b.bond_id));
  const industryRows=Object.entries(industry).map(([k,v])=>({industry:k,bond_count:v.bond_count,
    holding_face:r2(v.holding_face),holding_value:r2(v.holding_value),
    face_weight:totalFace?r6(v.holding_face/totalFace):0,value_weight:totalValue?r6(v.holding_value/totalValue):0}));
  industryRows.sort((a,b)=>(b.face_weight-a.face_weight)||(b.holding_value-a.holding_value)||a.industry.localeCompare(b.industry));
  const issuerHhi=totalFace?r4(issuerRows.reduce((s,r)=>s+r.face_weight*r.face_weight,0)):0;
  const industryHhi=totalFace?r4(industryRows.reduce((s,r)=>s+r.face_weight*r.face_weight,0)):0;
  const md=totalValue?r4(durNum/totalValue):0;
  const stress=[50,100,200].map(bps=>{
    const dy=bps/10000;let nv=0;
    BONDS.forEach(b=>{nv+=share[b.pool]*bondValue(b.id,dy);});
    nv=r2(nv);
    const fullDelta=r2(nv-totalValue),durDelta=r2(-md*dy*totalValue);
    return {bps,new_value:nv,full_delta:fullDelta,
      full_delta_pct:totalValue?r4(fullDelta/totalValue*100):0,
      duration_delta:durDelta,duration_delta_pct:r4(-md*dy*100)};
  });
  return {qty_a:qtyA,qty_b:qtyB,supply:CURRENT_SUPPLY,
    pro_rata_a:r6(share.A*100),pro_rata_b:r6(share.B*100),
    token_nav_a:tokenNav('A'),token_nav_b:tokenNav('B'),
    value_a:value.A,value_b:value.B,
    weight_a:totalValue?r6(value.A/totalValue):0,weight_b:totalValue?r6(value.B/totalValue):0,
    total_value:totalValue,total_face:totalFace,modified_duration:md,
    issuer_hhi:issuerHhi,industry_hhi:industryHhi,issuer_rows:issuerRows,industry_rows:industryRows,stress};
}
function clearPortfolioDetails(message){
  document.getElementById('pf-industry-card').style.display='none';
  document.getElementById('pf-holdings').innerHTML='<p class="muted">'+message+'</p>';
  document.getElementById('pf-issuer-chart').innerHTML='';
  document.getElementById('pf-top3-issuer').innerHTML='';
  document.getElementById('pf-issuer-table').innerHTML='';
  document.getElementById('pf-top3-industry').innerHTML='';
  document.getElementById('pf-industry-table').innerHTML='';
  document.getElementById('pf-stress-table').innerHTML='';
  document.getElementById('pf-basis').innerHTML='<p class="muted">'+message+'</p>';
}
function renderPortfolio(){
  const inputA=document.getElementById('pf-qty-a'),inputB=document.getElementById('pf-qty-b');
  inputA.max=CURRENT_SUPPLY;inputB.max=CURRENT_SUPPLY;
  const va=validateQty(inputA.value,'Token A '),vb=validateQty(inputB.value,'Token B ');
  const qtyA=va.value,qtyB=vb.value,error=va.error||vb.error;
  const errorEl=document.getElementById('pf-error');
  errorEl.textContent=error;errorEl.classList.toggle('show',!!error);
  inputA.setAttribute('aria-invalid',va.error?'true':'false');
  inputB.setAttribute('aria-invalid',vb.error?'true':'false');
  const d=computePortfolio(error?0:qtyA,error?0:qtyB);
  document.getElementById('pf-supply-note').textContent=
    '目前模擬發行量為 '+fmtInt(CURRENT_SUPPLY)+' 單位（Page 1 進階參數）；每單位指標性淨值：A '+money(d.token_nav_a)+'、B '+money(d.token_nav_b)+'。持有數量上限同為 '+fmtInt(CURRENT_SUPPLY)+' 單位，且僅接受非負整數。';
  document.querySelectorAll('[data-p5-tab]').forEach(b=>b.classList.toggle('active',b.dataset.p5Tab===p5Tab));
  ['holdings','issuer','industry','rate'].forEach(k=>document.getElementById('pf-panel-'+k).classList.toggle('active',k===p5Tab));
  if(error){
    document.getElementById('pf-summary').innerHTML=metricCard('投資組合估計總價值','請調整持有數量',error);
    document.getElementById('pf-insight').textContent='目前持有數量不符合模擬發行量上限，計算已暫停；調整數量後會自動重新計算。';
    clearPortfolioDetails('請先修正持有數量。');
    return;
  }
  const s100=d.stress.find(s=>s.bps===100);
  const topIndustry=d.industry_rows[0];
  document.getElementById('pf-summary').innerHTML=
    metricCard('投資組合估計總價值',money(d.total_value),d.total_value?'持有面額 '+money(d.total_face):'尚未持有任何 Token')+
    metricCard('最大產業曝險',topIndustry?topIndustry.industry:'不適用',topIndustry?fmtPct(topIndustry.face_weight)+'（面額權重）':'零持有時不計算')+
    metricCard('整體修正存續期間',d.total_value?d.modified_duration.toFixed(4):'不適用',d.total_value?'以持有價值加權':'零持有時不計算')+
    metricCard('+100 bps 估計價值變動',d.total_value?signedMoney(s100.full_delta):'不適用',d.total_value?fmtBpsPct(s100.full_delta_pct)+'（現金流重新折現法）':'零持有時不計算');
  if(!d.total_value){
    document.getElementById('pf-insight').textContent='尚未持有任何 Token。輸入持有數量後，系統會穿透底層債券，合併計算整體價值、曝險、集中度與利率敏感度；零持有時 HHI 與 Duration 顯示不適用。';
    clearPortfolioDetails('尚未持有任何 Token，請在上方輸入持有數量。');
    return;
  }
  document.getElementById('pf-industry-card').style.display='';
  const topIssuer=d.issuer_rows[0];
  if(qtyA>0&&qtyB>0){
    document.getElementById('pf-insight').innerHTML=
      `<strong>投資組合洞察：</strong>目前同時持有 Token A 與 Token B，但底層資產仍有 ${fmtPct(topIndustry.face_weight)} 的面額曝險集中於${topIndustry.industry}業，最大單一發行人為 ${topIssuer.issuer}（${fmtPct(topIssuer.face_weight)}），顯示持有不同 Token 並不代表產業風險已充分分散。整體利率上升 100 bps 時，估計價值變動 ${signedMoney(s100.full_delta)}（${fmtBpsPct(s100.full_delta_pct)}）。`;
  }else{
    const held=qtyA>0?'A':'B';
    document.getElementById('pf-insight').innerHTML=
      `<strong>投資組合洞察：</strong>目前為單一 Token ${held} 持有情境，合併曝險等於 Token ${held} 本身（發行人 HHI ${d.issuer_hhi.toFixed(4)}、產業 HHI ${d.industry_hhi.toFixed(4)}）；此情境不作跨 Token 共同曝險結論。整體利率上升 100 bps 時，估計價值變動 ${signedMoney(s100.full_delta)}（${fmtBpsPct(s100.full_delta_pct)}）。`;
  }
  Plotly.newPlot('pf-industry-chart',[{values:d.industry_rows.map(r=>Math.round(r.face_weight*10000)/100),
    labels:d.industry_rows.map(r=>r.industry),type:'pie',hole:0.45,textinfo:'label+percent'}],
    {title:'合併產業曝險（面額權重）',margin:{t:40}},{responsive:true});
  document.getElementById('pf-industry-note').innerHTML=
    `<p class="muted">合併產業集中度指標（HHI）${d.industry_hhi.toFixed(4)}；合併發行人 HHI ${d.issuer_hhi.toFixed(4)}。HHI 依穿透後底層權重重新計算，不是兩種 Token HHI 的平均。</p>`;
  document.getElementById('pf-holdings').innerHTML=table(['Token','持有數量','每單位指標性淨值','持有估計價值','價值權重','按比例經濟權益'],[
    ['Token A',fmtInt(qtyA),money(d.token_nav_a),money(d.value_a),fmtPct(d.weight_a),d.pro_rata_a.toFixed(2)+'%'],
    ['Token B',fmtInt(qtyB),money(d.token_nav_b),money(d.value_b),fmtPct(d.weight_b),d.pro_rata_b.toFixed(2)+'%'],
    ['合計',fmtInt(qtyA+qtyB),'—',money(d.total_value),'100.00%','—']
  ]);
  if(p5Tab==='issuer'){
    const rows=d.issuer_rows,maxW=Math.max(...rows.map(r=>r.face_weight*100)),chartH=rows.length*36+110;
    document.getElementById('pf-issuer-chart').style.height=chartH+'px';
    Plotly.newPlot('pf-issuer-chart',[{x:rows.map(r=>r.face_weight*100),
      y:rows.map(r=>shortIssuer(r.issuer)+'（'+r.bond_id+'）'),text:rows.map(r=>r.issuer),
      hovertemplate:'%{text}<br>面額權重 %{x:.2f}%<extra></extra>',type:'bar',orientation:'h',marker:{color:'#0b5fa5'}}],
      {title:'合併發行人曝險（面額權重）',xaxis:{title:'面額權重（%）',range:[0,Math.ceil(maxW*1.2)]},
       yaxis:{title:'',automargin:true,tickfont:{size:12}},margin:{t:40,l:170,r:30,b:50},height:chartH},{responsive:true});
  }
  let cum=0;
  const topIssuerRows=d.issuer_rows.slice(0,3).map((r,i)=>{cum+=r.face_weight;return [i+1,r.issuer+'（'+r.bond_id+'）',fmtPct(r.face_weight),money(r.holding_value),fmtPct(cum)];});
  topIssuerRows.push(['—','前三大合計','','',fmtPct(cum)]);
  document.getElementById('pf-top3-issuer').innerHTML=table(['排名','發行人','面額權重','持有估計價值','累計權重'],topIssuerRows);
  document.getElementById('pf-issuer-table').innerHTML=table(['債券','所屬','發行人','持有面額','面額權重','持有估計價值','價值權重'],
    d.issuer_rows.map(r=>[r.bond_id,'Token '+r.pool,r.issuer,money(r.holding_face),fmtPct(r.face_weight),money(r.holding_value),fmtPct(r.value_weight)]));
  cum=0;
  const topIndustryRows=d.industry_rows.slice(0,3).map((r,i)=>{cum+=r.face_weight;return [i+1,r.industry,r.bond_count+' 檔',fmtPct(r.face_weight),fmtPct(cum)];});
  topIndustryRows.push(['—','前三大合計','','',fmtPct(cum)]);
  document.getElementById('pf-top3-industry').innerHTML=table(['排名','產業','檔數','面額權重','累計權重'],topIndustryRows);
  document.getElementById('pf-industry-table').innerHTML=table(['產業','檔數','持有面額','面額權重','持有估計價值','價值權重'],
    d.industry_rows.map(r=>[r.industry,r.bond_count,money(r.holding_face),fmtPct(r.face_weight),money(r.holding_value),fmtPct(r.value_weight)]));
  document.getElementById('pf-stress-table').innerHTML=table(['利率情境','變動後估計總價值','現金流重新折現法變動','變動率','修正存續期間近似法變動','兩法差異'],
    d.stress.map(s=>['+'+s.bps+' bps',money(s.new_value),signedMoney(s.full_delta),fmtBpsPct(s.full_delta_pct),signedMoney(s.duration_delta),money(Math.abs(s.full_delta-s.duration_delta))]))+
    '<p class="muted">主要結果採現金流重新折現法；近似法僅供對照。僅衡量基準利率平行變動，不納入信用利差、違約與流動性。</p>';
  document.getElementById('pf-basis').innerHTML=
    formula(`持有經濟權益 = 持有單位數 ÷ 模擬發行量；A：${fmtInt(qtyA)} ÷ ${fmtInt(CURRENT_SUPPLY)} = ${d.pro_rata_a.toFixed(2)}%；B：${fmtInt(qtyB)} ÷ ${fmtInt(CURRENT_SUPPLY)} = ${d.pro_rata_b.toFixed(2)}%`)+
    formula(`投資組合估計價值 = ${fmt$(d.value_a)} + ${fmt$(d.value_b)} = ${fmt$(d.total_value)} 元`)+
    formula(`穿透後底層資產持有面額 = Σ（持有經濟權益 × 底層債券持有面額）= ${fmt$(d.total_face)} 元`)+
    formula(`合併權重 = 穿透後持有面額 ÷ ${fmt$(d.total_face)}；最大產業 ${topIndustry.industry} = ${fmtPct(topIndustry.face_weight)}`)+
    formula(`合併發行人 HHI = Σ（穿透後發行人面額權重）² = ${d.issuer_hhi.toFixed(4)}`)+
    formula(`合併產業 HHI = Σ（穿透後產業面額權重）² = ${d.industry_hhi.toFixed(4)}`)+
    formula(`整體修正存續期間 = Σ（持有估計價值 × 債券修正存續期間）÷ ${fmt$(d.total_value)} = ${d.modified_duration.toFixed(4)}`)+
    formula(`+100 bps 壓力測試：${fmt$(s100.new_value)} − ${fmt$(d.total_value)} = ${fmt$(s100.full_delta)} 元（${fmtBpsPct(s100.full_delta_pct)}）`)+
    '<p class="muted">合併 HHI 必須重新計算穿透後底層資產權重，不可直接平均 Token A 與 Token B 的 HHI。對應書面報告第三章 F5、5.2、5.3、5.4、5.5、6.3.3。</p>';
}

// ---- 初始化 ----
document.addEventListener('DOMContentLoaded',async()=>{
  nav();
  await loadData();
  document.querySelectorAll('.supply-btn').forEach(b=>b.onclick=()=>setSupply(parseInt(b.dataset.supply,10)));
  document.getElementById('look-token').onchange=()=>{selectedBondId=null;bondDetailTab='basic';renderLook();};
  document.getElementById('conc-token').onchange=renderConc;
  setupTabs('[data-conc-tab]','concTab',v=>{concTab=v;renderConc();});
  setupTabs('[data-p4-tab]','p4Tab',v=>{
    p4Tab=v;
    document.querySelectorAll('#p4 .tab-panel').forEach(p=>p.classList.toggle('active',p.id==='p4-panel-'+v));
    if(v==='overall')runM1(); if(v==='single'){runM2();renderM2Summary();}
    if(v==='contrib')renderContrib(); if(v==='methods')renderMethods();
  });
  setupTabs('[data-p5-tab]','p5Tab',v=>{p5Tab=v;renderPortfolio();});
  document.getElementById('p4-token').onchange=()=>{fillM2Bonds();runM1();renderContrib();renderMethods();renderExit();};
  const p4Slider=document.getElementById('p4-slider');
  p4Slider.addEventListener('input',()=>{
    p4Bps=parseInt(p4Slider.value,10);
    document.getElementById('p4-bps-label').textContent=fmtSignedBps(p4Bps);
    runM1();renderContrib();renderMethods();renderExit();
  });
  const m2Slider=document.getElementById('m2-slider');
  const syncM2=v=>{
    m2Bps=Math.max(-200,Math.min(200,Math.round(v/25)*25));
    m2Slider.value=m2Bps;
    document.getElementById('m2-bps').value=m2Bps;
    document.getElementById('m2-bps-label').textContent=fmtSignedBps(m2Bps);
    runM2();
  };
  m2Slider.addEventListener('input',()=>syncM2(parseInt(m2Slider.value,10)));
  document.getElementById('m2-bond').onchange=runM2;
  document.getElementById('m2-bps').onchange=()=>syncM2(parseInt(document.getElementById('m2-bps').value||'100',10));
  document.getElementById('m2-run').onclick=runM2;
  const methodsDetails=document.querySelector('#p4-panel-methods details');
  if(methodsDetails&&methodsDetails.addEventListener) methodsDetails.addEventListener('toggle',()=>{if(methodsDetails.open)renderMethodsChart();});
  const pfQtyA=document.getElementById('pf-qty-a'),pfQtyB=document.getElementById('pf-qty-b');
  pfQtyA.addEventListener('input',renderPortfolio);
  pfQtyB.addEventListener('input',renderPortfolio);
  document.querySelectorAll('.pf-preset').forEach(b=>b.onclick=()=>{
    pfQtyA.value=b.dataset.a;pfQtyB.value=b.dataset.b;renderPortfolio();
  });
  ['exit-sell-qty','exit-premium','exit-capacity'].forEach(id=>document.getElementById(id).addEventListener('input',renderExit));
  document.getElementById('exit-funds').addEventListener('input',renderRedemption);
  document.getElementById('exit-demo').onclick=loadExitDemo;
  document.getElementById('exit-redeem-start').onclick=startRedemption;
  document.getElementById('exit-stage-0').onclick=()=>advanceRedemption(0);
  document.getElementById('exit-stage-2').onclick=()=>advanceRedemption(2);
  document.getElementById('exit-stage-4').onclick=()=>advanceRedemption(4);
  document.getElementById('exit-redeem-reset').onclick=()=>{exitRedemption=null;renderExit();};
  renderOverview();renderLook();renderConc();
  fillM2Bonds();runM1();renderContrib();renderMethods();renderExit();renderPortfolio();
});
