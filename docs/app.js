// GitHub Pages 靜態版：沒有後端，計算全部在瀏覽器做（Full Repricing）
// 資料：data/bonds.json（20 檔）、data/cashflows.json（122 筆）、data/pools.json
// 公式與 Docker 版 backend/app/finance.py 完全一致：
//   PV = CF / (1+y)^tau；Macaulay = Σ(τ×PV)/V；Modified = Macaulay/(1+y)
const fmt$ = n => new Intl.NumberFormat('zh-TW',{maximumFractionDigits:2}).format(n);
const fmtInt = n => new Intl.NumberFormat('zh-TW',{maximumFractionDigits:0}).format(n);
const fmtPct = (x,d=2) => (x*100).toFixed(d)+'%';
const fmtBpsPct = x => x.toFixed(2)+'%';
const fmtSignedBps = v => (v>0?'+':'')+v+' bps';
// 發行人簡稱：完整名稱（如「國泰世華商業銀行股份有限公司」）太長，
// 放在橫向長條圖的 y 軸會超出左邊界；軸標籤用簡稱，完整名稱放 hover 提示。
function shortIssuer(name){
  return name.replace('股份有限公司','').replace('臺灣化學纖維','台化').replace('商業銀行','商銀').replace('金融控股','金控')
    .replace('綜合證券','證券').replace('臺灣','台');
}
let BONDS=[], POOLS={}, META=null, CFS_BY_BOND={};
const BONDS_BY_ID={};

async function loadData(){
  const [bonds, cfs, poolsDoc] = await Promise.all([
    fetch('data/bonds.json').then(r=>r.json()),
    fetch('data/cashflows.json').then(r=>r.json()),
    fetch('data/pools.json').then(r=>r.json()),
  ]);
  BONDS=bonds; POOLS=poolsDoc.pools; META=poolsDoc.meta;
  BONDS.forEach(b=>BONDS_BY_ID[b.id]=b);
  cfs.forEach(c=>{(CFS_BY_BOND[c.bond_id]=CFS_BY_BOND[c.bond_id]||[]).push(c);});
}
// ---- 金融計算（與 Python 版相同） ----
function bondValue(id, dy=0){
  const b=BONDS_BY_ID[id]; const y=b.discount_rate+dy;
  return CFS_BY_BOND[id].reduce((s,cf)=>s+cf.cashflow/Math.pow(1+y, cf.tau), 0);
}
function poolValue(pool, dy=0, single=null){
  return BONDS.filter(b=>b.pool===pool).reduce((s,b)=>{
    if(single===null) return s+bondValue(b.id, dy);
    if(b.id===single) return s+bondValue(b.id, dy);
    return s+b.valuation;
  },0);
}
function stressOverall(pool, bps){
  const base=POOLS[pool], dy=bps/10000, v=poolValue(pool, dy);
  return {pool, mode:'overall', bps, base_pool_nav:base.pool_nav, base_token_nav:base.token_nav,
    new_pool_nav:Math.round(v*100)/100, new_token_nav:Math.round(v/base.token_supply*100)/100,
    delta_pool_nav:Math.round((v-base.pool_nav)*100)/100, delta_token_nav:Math.round((v-base.pool_nav)/base.token_supply*100)/100,
    delta_pct:Math.round((v/base.pool_nav-1)*100*10000)/10000,
    duration_approx_pct:Math.round(-base.modified_duration*dy*100*10000)/10000,
    modified_duration:base.modified_duration};
}
function stressSingle(pool, bondId, bps){
  const base=POOLS[pool], bond=BONDS_BY_ID[bondId], dy=bps/10000;
  const nv=bondValue(bondId, dy), np=poolValue(pool, dy, bondId);
  return {pool, mode:'single', bond_id:bondId, bps,
    base_bond_value:bond.valuation, new_bond_value:Math.round(nv*100)/100,
    delta_bond_value:Math.round((nv-bond.valuation)*100)/100,
    delta_bond_pct:Math.round((nv/bond.valuation-1)*100*10000)/10000,
    base_pool_nav:base.pool_nav, new_pool_nav:Math.round(np*100)/100,
    base_token_nav:base.token_nav, new_token_nav:Math.round(np/base.token_supply*100)/100,
    delta_pool_nav:Math.round((np-base.pool_nav)*100)/100,
    delta_token_nav:Math.round((np-base.pool_nav)/base.token_supply*100)/100,
    delta_token_pct:Math.round((np/base.pool_nav-1)*100*10000)/10000,
    bond_modified_duration:bond.modified_duration,
    note:'ΔV_Pool = ΔV_債券；ΔNAV_Token = ΔV_債券 / Token Supply（10,000）'};
}
function singleSeries(pool, bondId){
  return [-200,-100,-50,0,50,100,200].map(bps=>{
    const d=stressSingle(pool, bondId, bps);
    return {bps, token_nav:d.new_token_nav, delta_token_pct:d.delta_token_pct};
  });
}
function contribution(pool, bps){
  const base=POOLS[pool], dy=bps/10000;
  const rows=BONDS.filter(b=>b.pool===pool).map(b=>{
    const nv=bondValue(b.id, dy), d=nv-b.valuation;
    return {bond_id:b.id, base_value:b.valuation, new_value:Math.round(nv*100)/100,
      delta:Math.round(d*100)/100, delta_pct:Math.round((nv/b.valuation-1)*100*10000)/10000, face_weight:b.face_weight_in_pool};
  });
  const total=rows.reduce((s,r)=>s+r.delta,0);
  rows.sort((a,b)=>a.delta-b.delta);
  rows.forEach(r=>r.share_pct= total? Math.round(r.delta/total*100*100)/100 : 0);
  return {pool, bps, base_pool_nav:base.pool_nav, total_delta:Math.round(total*100)/100,
    total_delta_pct:Math.round(total/base.pool_nav*100*10000)/10000, rows};
}
function stressSeries(pool){
  const base=POOLS[pool];
  return {pool, base_token_nav:base.token_nav, modified_duration:base.modified_duration,
    points:[-200,-100,-50,0,50,100,200].map(bps=>{
      const dy=bps/10000, v=poolValue(pool, dy);
      return {bps, pool_nav:Math.round(v*100)/100, token_nav:Math.round(v/base.token_supply*100)/100,
        delta_pct_full:Math.round((v/base.pool_nav-1)*100*10000)/10000,
        delta_pct_duration:Math.round(-base.modified_duration*dy*100*10000)/10000};
    })};
}
// ---- 畫面 ----
function nav(){
  document.querySelectorAll('nav button[data-page]').forEach(b=>b.onclick=()=>{
    document.querySelectorAll('nav button').forEach(x=>x.classList.remove('active')); b.classList.add('active');
    document.querySelectorAll('.page').forEach(p=>p.classList.remove('active'));
    document.getElementById(b.dataset.page).classList.add('active');
    if(b.dataset.page==='p2'){ const s=document.getElementById('look-token'); renderLookGraph(s.value, BONDS.filter(x=>x.pool===s.value)); }
    if(b.dataset.page==='p3') renderConc();
    if(b.dataset.page==='p4'){ runM1(); runM2(); renderContrib(); renderMethods(); }
    if(b.dataset.page==='p5') renderCompare();
  });
}
function table(headers, rows){
  return '<table><thead><tr>'+headers.map(h=>`<th>${h}</th>`).join('')+'</tr></thead><tbody>'+
    rows.map(r=>'<tr>'+r.map(c=>`<td>${c}</td>`).join('')+'</tr>').join('')+'</tbody></table>';
}
function renderOverview(){
  const p=POOLS;
  document.getElementById('overview-cards').innerHTML = ['A','B'].map(k=>{
    const x=p[k];
    return `<div class="card"><h3>Token ${k}　<span class="pill">${x.type}</span></h3><div class="big">$ ${fmt$(x.token_nav)}</div>
    <div class="muted">每單位理論 NAV（基準日 2026/11/13）</div>
    <div class="kv"><span>Asset Pool ID</span><b>${x.pool_id}</b></div>
    <div class="kv"><span>Token ID</span><b>${x.token_id}</b></div>
    <div class="kv"><span>Asset Pool NAV</span><b>$ ${fmt$(x.pool_nav)}</b></div>
    <div class="kv"><span>底層債券</span><b>${x.bond_count} 檔</b></div>
    <div class="kv"><span>總面額</span><b>$ ${fmtInt(x.face_total)}</b></div>
    <div class="kv"><span>Token Supply</span><b>${fmtInt(x.token_supply)}</b></div>
    <div class="kv"><span>發行人 HHI</span><b>${x.issuer_hhi.toFixed(4)}</b></div>
    <div class="kv"><span>產業 HHI</span><b>${x.industry_hhi.toFixed(4)}</b></div>
    <div class="kv"><span>Modified Duration</span><b>${x.modified_duration.toFixed(2)}</b></div></div>`;
  }).join('');
  document.getElementById('overview-table').innerHTML = table(
    ['項目','Token A','Token B'],
    [['Asset Pool ID',p.A.pool_id,p.B.pool_id],['Token ID',p.A.token_id,p.B.token_id],
     ['資產池類型',p.A.type,p.B.type],['底層債券數量','5 檔','15 檔'],
     ['持有總面額','$ 100,000,000','$ 100,000,000'],
     ['Asset Pool NAV','$ '+fmt$(p.A.pool_nav),'$ '+fmt$(p.B.pool_nav)],
     ['每單位 Token NAV','$ '+fmt$(p.A.token_nav),'$ '+fmt$(p.B.token_nav)],
     ['相對面額溢價',fmtPct(p.A.premium_vs_face),fmtPct(p.B.premium_vs_face)],
     ['發行人 HHI',p.A.issuer_hhi.toFixed(4),p.B.issuer_hhi.toFixed(4)],
     ['產業 HHI',p.A.industry_hhi.toFixed(4),p.B.industry_hhi.toFixed(4)],
     ['Macaulay Duration',p.A.macaulay_duration.toFixed(2),p.B.macaulay_duration.toFixed(2)],
     ['Modified Duration',p.A.modified_duration.toFixed(2),p.B.modified_duration.toFixed(2)]]);
}
function renderLook(){
  const sel=document.getElementById('look-token');
  const load=()=>{
    const bonds=BONDS.filter(b=>b.pool===sel.value);
    document.getElementById('look-table').innerHTML = '<table><thead><tr><th>Bond ID</th><th>發行人</th><th>票面利率</th><th>到期日</th><th>持有面額</th><th>面額權重</th><th>基準折現率</th><th>基準價值</th><th>每百元價格</th><th>Mod. Duration</th></tr></thead><tbody>'+
      bonds.map(b=>`<tr class="clickable" data-bond="${b.id}"><td>${b.id}</td><td><a href="${b.tdcc_url}" target="_blank" rel="noopener">${b.issuer}</a></td><td>${fmtPct(b.coupon)}</td><td>${b.maturity_date}</td><td>$ ${fmtInt(b.face)}</td><td>${fmtPct(b.face_weight_in_pool)}</td><td>${fmtPct(b.discount_rate)}</td><td>$ ${fmt$(b.valuation)}</td><td>${b.price_per_100.toFixed(2)}</td><td>${b.modified_duration.toFixed(2)}</td></tr>`).join('')+'</tbody></table>';
    document.querySelectorAll('#look-table tr.clickable').forEach(tr=>tr.onclick=()=>showBond(tr.dataset.bond));
    renderLookGraph(sel.value, bonds);
    if(bonds.length) showBond(bonds[0].id);
  };
  sel.onchange=load; load();
}
function renderLookGraph(pool, bonds){
  // 關係圖：左側 Token 節點，右側為其底層債券，連線表示屬於該資產池
  const n=bonds.length, ys=bonds.map((_,i)=>(i+0.5)/n);
  const lx=[], ly=[];
  ys.forEach(y=>{ lx.push(0,1,null); ly.push(0.5,y,null); });
  Plotly.newPlot('look-graph',[
    {x:lx, y:ly, mode:'lines', line:{color:'#9db8cc', width:1}, hoverinfo:'none'},
    {x:[0].concat(Array(n).fill(1)), y:[0.5].concat(ys), mode:'markers+text',
     marker:{size:[30].concat(Array(n).fill(16)), color:['#0b5fa5'].concat(Array(n).fill('#0e8a6d'))},
     text:['Token '+pool].concat(bonds.map(b=>b.id)), textposition:'middle right',
     textfont:{size:12}, hoverinfo:'text'}],
    {title:'Token '+pool+' — 底層債券關係圖（'+n+' 檔）',
     xaxis:{range:[-0.25,1.45], showgrid:false, zeroline:false, showticklabels:false},
     yaxis:{range:[-0.05,1.05], showgrid:false, zeroline:false, showticklabels:false},
     margin:{t:40,b:10,l:10,r:10}, showlegend:false}, {responsive:true});
}
function showBond(id){
  const b=BONDS_BY_ID[id]; const cfs=CFS_BY_BOND[id];
  document.querySelectorAll('#look-table tr').forEach(tr=>tr.classList.toggle('selected', tr.dataset.bond===id));
  document.getElementById('bond-detail').innerHTML = `<h3>${b.id}　明細</h3>
    <div class="kv"><span>所屬資產池</span><b>Token ${b.pool}（${b.pool==='A'?'集中型':'分散型'}）</b></div>
    <div class="kv"><span>發行人</span><b><a href="${b.tdcc_url}" target="_blank" rel="noopener">${b.issuer}</a></b></div>
    <div class="kv"><span>產業別</span><b>${b.industry}</b></div>
    <div class="kv"><span>原始代碼／ISIN</span><b>${b.original_code} ／ ${b.isin}</b></div>
    <div class="kv"><span>清償順位／還本方式</span><b>${b.seniority} ／ ${b.repayment}</b></div>
    ${b.credit_rating?`<div class="kv"><span>信用評等</span><b>${b.credit_rating_url?`<a href="${b.credit_rating_url}" target="_blank" rel="noopener">${b.credit_rating}（${b.credit_rating_agency}）</a>`:`${b.credit_rating}（${b.credit_rating_agency}）`}${b.credit_rating_date?`（評等日期 ${b.credit_rating_date}）`:''}${b.credit_rating_bond?`；債券評等 ${b.credit_rating_bond}${b.credit_rating_bond_date?`（評等日期 ${b.credit_rating_bond_date}）`:''}`:''}</b></div>`:`<div class="kv"><span>信用評等</span><b>未查得公開評等資料</b></div>`}
    <div class="kv"><span>發行日／到期日</span><b>${b.issue_date} ／ ${b.maturity_date}</b></div>
    <div class="kv"><span>票面利率／基準折現率</span><b>${fmtPct(b.coupon)} ／ ${fmtPct(b.discount_rate)}</b></div>
    <div class="kv"><span>持有面額／基準價值</span><b>$ ${fmtInt(b.face)} ／ $ ${fmt$(b.valuation)}</b></div>
    <div class="kv"><span>每百元價格／未來期數</span><b>${b.price_per_100.toFixed(2)} ／ ${b.future_periods} 期</b></div>
    <div class="kv"><span>Macaulay／Modified Duration</span><b>${b.macaulay_duration.toFixed(2)} ／ ${b.modified_duration.toFixed(2)}</b></div>
    <div class="kv"><span>TDCC 條款來源</span><b><a href="${b.tdcc_url}" target="_blank" rel="noopener">開啟 TDCC 文件</a></b></div>
    <div style="margin-top:10px">`+ table(['付款日','期初本金','票息','還本','現金流','τ（年）','現值 PV'],
      cfs.map(c=>[c.payment_date,'$ '+fmtInt(c.balance_before),'$ '+fmt$(c.interest),'$ '+fmtInt(c.principal),'$ '+fmt$(c.cashflow),c.tau.toFixed(4),'$ '+fmt$(c.pv)])) + `</div>`;
  Plotly.newPlot('bond-chart',[{x:cfs.map(c=>c.payment_date), y:cfs.map(c=>c.pv), type:'bar', name:'每期現值 PV', marker:{color:'#0b5fa5'}}],{title:b.id+' 每期現金流現值', xaxis:{title:'付款日'}, yaxis:{title:'現值（元）'}, margin:{t:40}}, {responsive:true});
}
function renderConc(){
  const p=POOLS;
  // 四個區塊：Token A/B × 發行人 HHI / 產業 HHI（第五章 5.3 真實值）
  document.getElementById('hhi-cards').innerHTML = [
    ['Token A','發行人 HHI',p.A.issuer_hhi,'發行人相對集中。'],
    ['Token B','發行人 HHI',p.B.issuer_hhi,'發行人相對分散。'],
    ['Token A','產業 HHI',p.A.industry_hhi,'產業集中於單一產業。'],
    ['Token B','產業 HHI',p.B.industry_hhi,'產業分布於多個產業。'],
  ].map(([tok,label,v,note])=>`<div class="card"><h3>${tok}　${label}</h3><div class="big">${v.toFixed(4)}</div><div class="muted">${note}</div></div>`).join('') +
  `<div class="card"><h3>提醒</h3><div class="muted">集中度較低不代表整體金融風險一定較低，利率風險與信用風險要分開看。面額權重 HHI：A ${p.A.bond_weight_hhi_face.toFixed(4)}、B ${p.B.bond_weight_hhi_face.toFixed(4)}，與發行人 HHI 一致（每檔債券為不同發行人）。</div></div>`;
  // HHI 比較長條圖（分組，Token A vs B）
  Plotly.newPlot('conc-hhi-chart',[
    {x:['發行人 HHI','產業 HHI'], y:[p.A.issuer_hhi, p.A.industry_hhi], type:'bar', name:'Token A', marker:{color:'#0b5fa5'}},
    {x:['發行人 HHI','產業 HHI'], y:[p.B.issuer_hhi, p.B.industry_hhi], type:'bar', name:'Token B', marker:{color:'#0e8a6d'}}],
    {title:'HHI 比較（Token A vs Token B）', barmode:'group', yaxis:{title:'HHI', range:[0,1.1]}, margin:{t:40}}, {responsive:true});
  const sel=document.getElementById('conc-token');
  const load=()=>{
    const pool=POOLS[sel.value];
    const weights=BONDS.filter(b=>b.pool===sel.value).map(b=>({bond_id:b.id, face:b.face, face_weight:b.face_weight_in_pool, valuation:b.valuation, value_weight:b.valuation/pool.pool_nav}));
    // 發行人曝險橫向長條圖：按真實發行人名稱分組（每檔債券為不同發行人）。
    // y 軸用發行人簡稱＋Bond ID（完整名稱放 hover 提示），並依債券檔數動態加高圖表，
    // 避免長名稱超出左邊界、15 檔時標籤擠在一起。
    const maxW=Math.max(...weights.map(w=>w.face_weight*100));
    const chartH=weights.length*36+110;
    document.getElementById('conc-chart').style.height=chartH+'px';
    Plotly.newPlot('conc-chart',[{x:weights.map(w=>w.face_weight*100),
      y:weights.map(w=>shortIssuer(BONDS_BY_ID[w.bond_id].issuer)+'（'+w.bond_id+'）'),
      text:weights.map(w=>BONDS_BY_ID[w.bond_id].issuer),
      hovertemplate:'%{text}<br>面額權重 %{x:.2f}%<extra></extra>',
      type:'bar', orientation:'h', name:'面額權重 %', marker:{color:'#0b5fa5'}}],
      {title:'Token '+sel.value+' 發行人曝險（面額權重）',
       xaxis:{title:'面額權重（%）', range:[0, Math.ceil(maxW*1.2)]},
       // y 軸不設標題：圖表左上方的「發行人」標註已依要求刪除，
       // y 軸刻度本身就是發行人簡稱＋Bond ID。
       yaxis:{title:'', automargin:true, tickfont:{size:12}},
       margin:{t:40,l:170,r:30,b:50}, height:chartH}, {responsive:true});
    // 產業曝險環形圖：依 TWSE 產業別，由面額權重彙總的真實占比
    const indShares={};
    BONDS.filter(b=>b.pool===sel.value).forEach(b=>{ indShares[b.industry]=(indShares[b.industry]||0)+b.face_weight_in_pool; });
    const indLabels=Object.keys(indShares).sort((x,y)=>indShares[y]-indShares[x]);
    const indValues=indLabels.map(k=>Math.round(indShares[k]*10000)/100);
    const indHhi=indLabels.reduce((s,k)=>s+indShares[k]*indShares[k],0);
    Plotly.newPlot('conc-industry-chart',[{values:indValues, labels:indLabels, type:'pie', hole:0.45, textinfo:'label+percent'}],{title:'Token '+sel.value+' 產業曝險（面額權重）', margin:{t:40}}, {responsive:true});
    document.getElementById('conc-industry-note').innerHTML =
      `<p class="muted">依上圖面額權重計算之產業 HHI 為 ${indHhi.toFixed(4)}；第五章 5.3 產業 HHI 為 ${pool.industry_hhi.toFixed(4)}${Math.abs(indHhi-pool.industry_hhi)<0.00005?'（一致）':'，差異來自產業歸類口徑'}。產業分類依證交所產業別，MOPS 原始分類無法反映本質者依主要營業項目歸類（台塑石化歸入油電燃氣業，遠東投資歸入一般投資業）。</p>`;
    document.getElementById('conc-table').innerHTML = table(['債券','持有面額','面額權重','估值','估值權重'],
      weights.map(w=>[w.bond_id,'$ '+fmtInt(w.face),fmtPct(w.face_weight),'$ '+fmt$(w.valuation),fmtPct(w.value_weight)]));
    // 前三大曝險（面額權重；權重相同時以估值高者排序，面額權重以小數 4 位取整比較，避免浮點誤差亂序）
    const byW=[...weights].sort((a,b)=> (Math.round(b.face_weight*10000)-Math.round(a.face_weight*10000)) || (b.valuation-a.valuation) || (a.bond_id<b.bond_id?-1:1));
    const top3=byW.slice(0,3);
    let cumTop=0;
    const top3IssuerRows=top3.map((w,i)=>{ cumTop+=w.face_weight; return [i+1, BONDS_BY_ID[w.bond_id].issuer+'（'+w.bond_id+'）', fmtPct(w.face_weight), '$ '+fmt$(w.valuation), fmtPct(cumTop)]; });
    top3IssuerRows.push(['—','前三大合計','','',fmtPct(cumTop)]);
    const indTotals={};
    BONDS.filter(b=>b.pool===sel.value).forEach(b=>{ const t=indTotals[b.industry]||(indTotals[b.industry]={n:0,w:0,v:0}); t.n++; t.w+=b.face_weight_in_pool; t.v+=b.valuation; });
    const indTop=Object.entries(indTotals).sort((a,b)=> (Math.round(b[1].w*10000)-Math.round(a[1].w*10000)) || (b[1].v-a[1].v)).slice(0,3);
    let cumInd=0;
    const top3IndRows=indTop.map(([k,t],i)=>{ cumInd+=t.w; return [i+1, k, t.n+' 檔', fmtPct(t.w), fmtPct(cumInd)]; });
    top3IndRows.push(['—','前三大合計','','',fmtPct(cumInd)]);
    document.getElementById('conc-top3').innerHTML =
      `<div class="top3-grid"><div><h4>發行人前三大</h4>${table(['排名','發行人','面額權重','估值','累計權重'],top3IssuerRows)}</div>`+
      `<div><h4>產業前三大</h4>${table(['排名','產業','檔數','面額權重','累計權重'],top3IndRows)}</div></div>`+
      `<p class="muted">按面額權重排序；面額權重相同時以估值高者居前。${indTop.length<3?`Token ${sel.value} 僅 ${Object.keys(indTotals).length} 種產業，故產業前三大只有 ${indTop.length} 列。`:''}</p>`;
    // 期限分布：依剩餘年期分組（基準日 2026/11/13），面額權重
    const baseDate=new Date(2026,10,13);
    const buckets=[['2 年以下',0,2],['2–5 年',2,5],['5–8 年',5,8],['8 年以上',8,Infinity]];
    const bRows=buckets.map(([label,lo,hi])=>{
      const bs=BONDS.filter(b=>b.pool===sel.value).filter(b=>{ const y=(new Date(b.maturity_date+'T00:00:00')-baseDate)/86400000/365; return y>=lo && y<hi; });
      return {label, n:bs.length, w:bs.reduce((s,b)=>s+b.face_weight_in_pool,0), f:bs.reduce((s,b)=>s+b.face,0)};
    });
    Plotly.newPlot('conc-maturity-chart',[{x:bRows.map(r=>r.label), y:bRows.map(r=>Math.round(r.w*10000)/100), text:bRows.map(r=>r.n+' 檔'), textposition:'outside', type:'bar', name:'面額權重 %', marker:{color:'#0b5fa5'}}],{title:'Token '+sel.value+' 期限分布（面額權重）', xaxis:{title:'剩餘年期'}, yaxis:{title:'面額權重（%）', range:[0,100]}, margin:{t:40}}, {responsive:true});
    document.getElementById('conc-maturity-table').innerHTML = table(['剩餘年期','檔數','持有面額','面額權重'], bRows.map(r=>[r.label, r.n, '$ '+fmtInt(r.f), fmtPct(r.w)]));
  };
  sel.onchange=load; load();
}
let m1Bps=100;
function runM1(){
  const pool=document.getElementById('m1-token').value;
  const d=stressOverall(pool, m1Bps);
  const cls=d.delta_pct<0?'neg':'pos';
  document.getElementById('m1-result').innerHTML = table(['','基準','變動後（'+fmtSignedBps(m1Bps)+'）','變動'],
    [['Asset Pool NAV','$ '+fmt$(d.base_pool_nav),'$ '+fmt$(d.new_pool_nav),'<span class="'+cls+'">$ '+fmt$(d.delta_pool_nav)+'</span>'],
     ['每單位 Token NAV','$ '+fmt$(d.base_token_nav),'$ '+fmt$(d.new_token_nav),'<span class="'+cls+'">$ '+fmt$(d.delta_token_nav)+'</span>'],
     ['Token NAV 變動率','—','—','<span class="'+cls+'">'+fmtBpsPct(d.delta_pct)+'</span>'],
     ['Duration 一階近似','—','—',fmtBpsPct(d.duration_approx_pct)+'（僅供對照）']]) +
    `<p class="muted">Modified Duration ${d.modified_duration.toFixed(2)}；Full Repricing 與 Duration 近似的差距來自凸性，bps 愈大差距愈明顯。</p>`;
}
function runM2(){
  const pool=document.getElementById('m2-token').value;
  const bond=document.getElementById('m2-bond').value;
  const bps=parseInt(document.getElementById('m2-bps').value||'100',10);
  if(!bond) return;
  const d=stressSingle(pool, bond, bps);
  const b=BONDS_BY_ID[bond];
  // Duration 一階近似（該債券，僅供對照）：−Modified Duration × dy × 基準債券價值
  const dy=bps/10000;
  const approxDelta=-d.bond_modified_duration*dy*d.base_bond_value;
  const approxBondValue=d.base_bond_value+approxDelta;
  const approxTokenNav=d.base_token_nav+approxDelta/10000;
  document.getElementById('m2-result').innerHTML =
    `<div class="callout blue">傳導：${bond}（${b.issuer}，基準折現率 ${fmtPct(b.discount_rate)}，Modified Duration ${d.bond_modified_duration.toFixed(2)}）價值變動 <b>$ ${fmt$(d.delta_bond_value)}</b>（${fmtBpsPct(d.delta_bond_pct)}） → Asset Pool NAV 變動 <b>$ ${fmt$(d.delta_pool_nav)}</b> → 每單位 Token NAV 由 $ ${fmt$(d.base_token_nav)} 變為 <b>$ ${fmt$(d.new_token_nav)}</b>（${fmtBpsPct(d.delta_token_pct)}，每單位 ${fmt$(d.delta_token_nav)} 元）。<br>${d.note}</div>` +
    table(['','基準','變動後','變動'],
    [[bond+' 價值（Full Repricing）','$ '+fmt$(d.base_bond_value),'$ '+fmt$(d.new_bond_value),'$ '+fmt$(d.delta_bond_value)],
     [bond+' 價值（Duration 一階近似，僅供對照）','$ '+fmt$(d.base_bond_value),'$ '+fmt$(approxBondValue),'$ '+fmt$(approxDelta)],
     ['Asset Pool NAV','$ '+fmt$(d.base_pool_nav),'$ '+fmt$(d.new_pool_nav),'$ '+fmt$(d.delta_pool_nav)],
     ['每單位 Token NAV','$ '+fmt$(d.base_token_nav),'$ '+fmt$(d.new_token_nav),'$ '+fmt$(d.delta_token_nav)],
     ['每單位 Token NAV（Duration 近似，僅供對照）','$ '+fmt$(d.base_token_nav),'$ '+fmt$(approxTokenNav),'$ '+fmt$(approxDelta/10000)]]) +
    `<p class="muted">Duration 近似法是一階線性近似、未納入凸性，bps 愈大與 Full Repricing 的差距愈大；上表以 Full Repricing 為準。</p>`;
  // 敏感度曲線：只調該債券時，Token NAV 隨 bps 變化的 Full Repricing 結果
  const pts=singleSeries(pool, bond);
  Plotly.newPlot('m2-chart',[
    {x:pts.map(p=>p.bps), y:pts.map(p=>p.token_nav), mode:'lines+markers', name:'每單位 Token NAV', marker:{color:'#0b5fa5'}},
    {x:[bps], y:[d.new_token_nav], mode:'markers', marker:{size:13, color:'#b03a2e'}, name:'目前情境（'+fmtSignedBps(bps)+'）'}],
    {title:bond+' 單獨衝擊：每單位 Token NAV 隨折現率變動（Full Repricing）',
     xaxis:{title:'該債券折現率變動（bps）'}, yaxis:{title:'每單位 Token NAV（元）'}, margin:{t:40}}, {responsive:true});
}
function fillM2Bonds(){
  const pool=document.getElementById('m2-token').value;
  const sel=document.getElementById('m2-bond');
  sel.innerHTML=BONDS.filter(b=>b.pool===pool).map(b=>`<option value="${b.id}">${b.id}（面額 $ ${fmtInt(b.face)}）</option>`).join('');
  if(pool==='A') sel.value='BND011';
  if(pool==='B') sel.value='BND020';
  runM2();
}
function renderContrib(){
  // 數據隨 Mode 1 的 bps 變動，不再固定 +100 bps
  const pool=document.getElementById('contrib-token').value;
  const d=contribution(pool, m1Bps);
  document.getElementById('contrib-heading').textContent='貢獻分析（整體 '+fmtSignedBps(m1Bps)+'，數據隨 Mode 1 變動）';
  const maxRow=d.rows.reduce((a,b)=>Math.abs(b.delta)>Math.abs(a.delta)?b:a, d.rows[0]);
  Plotly.newPlot('contrib-chart',[{x:d.rows.map(r=>r.bond_id), y:d.rows.map(r=>r.delta), type:'bar', name:'價值變動（元）', marker:{color: m1Bps>=0 ? '#b03a2e' : '#0e8a6d'}}],{title:'Token '+pool+'　整體 '+fmtSignedBps(m1Bps)+'：每檔債券價值變動貢獻', xaxis:{title:'債券'}, yaxis:{title:'變動（元）'}, margin:{t:40}}, {responsive:true});
  document.getElementById('contrib-table').innerHTML = table(['債券','基準價值','變動後價值','變動','變動率','佔總變動'],
    d.rows.map(r=>[r.bond_id,'$ '+fmt$(r.base_value),'$ '+fmt$(r.new_value),'$ '+fmt$(r.delta),fmtBpsPct(r.delta_pct),r.share_pct.toFixed(1)+'%'])) +
    (d.total_delta===0
      ? `<p class="muted">目前 bps 為 0，整體利率不變，各債券價值無變動。</p>`
      : `<p class="muted">合計變動 $ ${fmt$(d.total_delta)}（${fmtBpsPct(d.total_delta_pct)}）。影響最大的是 ${maxRow.bond_id}，佔 ${maxRow.share_pct.toFixed(1)}%。</p>`);
}
// ---- 第五章 5.5：兩種估值方法比較（Duration 近似法 vs 現金流重新折現法） ----
// 資料來源：5.4.2_5.5 Excel「組合壓力測試結果」「壓力測試圖表」。
// delta_pct_* 在此為百分點單位（如 -3.3187 表示 -3.3187%）。
// 估值差異（萬元）不用四捨五入後的變動率相減（會在 0.01 萬元邊界上失真，
// 如 A +200 會算成 108.74 而 Excel 為 108.75），改用未四捨五入的變動金額：
// Duration 近似法變動金額 = −Modified Duration × dy × pool_nav；
// 重新折現法變動金額 = 該情境 pool_nav − 基準 pool_nav；差取絕對值 ÷ 10000。
function renderMethods(){
  const pool=document.getElementById('methods-token').value;
  const s=stressSeries(pool), base=POOLS[pool];
  const at=bps=>s.points.find(p=>p.bps===bps);
  document.getElementById('methods-table').innerHTML = table(['利率情境','Duration 近似法變動率','重新折現法變動率','估值差異（萬元）'],
    [50,100,200].map(bps=>{
      const p=at(bps);
      const durDelta=-base.modified_duration*(bps/10000)*base.pool_nav;
      const fullDelta=p.pool_nav-base.pool_nav;
      const diffWan=Math.abs(durDelta-fullDelta)/10000;
      return ['+'+bps+' bps', fmtBpsPct(p.delta_pct_duration), fmtBpsPct(p.delta_pct_full), diffWan.toFixed(2)];
    }));
  const sa=stressSeries('A'), sb=stressSeries('B');
  Plotly.newPlot('methods-chart',[
    {x:sa.points.map(p=>p.bps), y:sa.points.map(p=>p.delta_pct_duration), mode:'lines+markers', name:'Token A — Duration 近似法'},
    {x:sa.points.map(p=>p.bps), y:sa.points.map(p=>p.delta_pct_full), mode:'lines+markers', name:'Token A — 現金流重新折現法'},
    {x:sb.points.map(p=>p.bps), y:sb.points.map(p=>p.delta_pct_duration), mode:'lines+markers', name:'Token B — Duration 近似法'},
    {x:sb.points.map(p=>p.bps), y:sb.points.map(p=>p.delta_pct_full), mode:'lines+markers', name:'Token B — 現金流重新折現法'}],
    {title:'利率變動 vs Token NAV 變動率：Duration 近似法 vs 現金流重新折現法（第五章 5.5）', xaxis:{title:'利率變動（bps）'}, yaxis:{title:'Token NAV 變動率（%）'}, margin:{t:50}}, {responsive:true});
}
function renderCompare(){
  const a=POOLS.A, b=POOLS.B;
  const sa=stressSeries('A'), sb=stressSeries('B');
  const at=(bps)=>sa.points.find(p=>p.bps===bps).delta_pct_full;
  const bt=(bps)=>sb.points.find(p=>p.bps===bps).delta_pct_full;
  // 最大價值損失貢獻債券（整體 +100 bps，Full Repricing 真實值）
  const ca=contribution('A',100), cb=contribution('B',100);
  const maxRow=(c)=>c.rows[0].bond_id+'（$ '+fmt$(c.rows[0].delta)+'，佔 '+c.rows[0].share_pct.toFixed(1)+'%）';
  document.getElementById('compare-table').innerHTML = table(['項目','Token A','Token B'],
    [['資產池類型',a.type,b.type],['底層債券數量','5 檔','15 檔'],['持有總面額','$ 100,000,000','$ 100,000,000'],
     ['基準 Token NAV','$ '+fmt$(a.token_nav),'$ '+fmt$(b.token_nav)],
     ['發行人 HHI',a.issuer_hhi.toFixed(4),b.issuer_hhi.toFixed(4)],
     ['產業 HHI',a.industry_hhi.toFixed(4),b.industry_hhi.toFixed(4)],
     ['Modified Duration',a.modified_duration.toFixed(2),b.modified_duration.toFixed(2)],
     ['+50 bps Token NAV 變動率',fmtBpsPct(at(50)),fmtBpsPct(bt(50))],
     ['+100 bps Token NAV 變動率',fmtBpsPct(at(100)),fmtBpsPct(bt(100))],
     ['+200 bps Token NAV 變動率',fmtBpsPct(at(200)),fmtBpsPct(bt(200))],
     ['最大價值損失貢獻債券（整體 +100 bps）',maxRow(ca),maxRow(cb)]]);
  Plotly.newPlot('compare-chart',[
    {x:sa.points.map(p=>p.bps), y:sa.points.map(p=>p.delta_pct_full), mode:'lines+markers', name:'Token A（Full Repricing）'},
    {x:sb.points.map(p=>p.bps), y:sb.points.map(p=>p.delta_pct_full), mode:'lines+markers', name:'Token B（Full Repricing）'}],
    {title:'利率變動 vs Token NAV 變動率（Full Repricing，真實資料重算）', xaxis:{title:'利率變動（bps）'}, yaxis:{title:'Token NAV 變動率（%）'}, margin:{t:40}}, {responsive:true});
}
document.addEventListener('DOMContentLoaded', async ()=>{
  nav();
  await loadData();
  renderOverview(); renderLook(); renderConc();
  // 拉條：-200 至 +200 bps，每 25 bps 一格；拖動即時更新
  const m1Slider=document.getElementById('m1-slider');
  m1Slider.addEventListener('input',()=>{ m1Bps=parseInt(m1Slider.value,10); document.getElementById('m1-bps-label').textContent=fmtSignedBps(m1Bps); runM1(); renderContrib(); });
  document.getElementById('m1-token').onchange=runM1;
  const m2Slider=document.getElementById('m2-slider');
  const syncM2Slider=()=>{ const v=parseInt(m2Slider.value,10); document.getElementById('m2-bps').value=v; document.getElementById('m2-bps-label').textContent=fmtSignedBps(v); };
  m2Slider.addEventListener('input',()=>{ syncM2Slider(); runM2(); });
  document.getElementById('m2-token').onchange=fillM2Bonds;
  document.getElementById('m2-bond').onchange=runM2;
  document.getElementById('m2-bps').onchange=()=>{ let v=parseInt(document.getElementById('m2-bps').value||'100',10); if(isNaN(v)) v=100; v=Math.max(-200,Math.min(200,Math.round(v/25)*25)); document.getElementById('m2-bps').value=v; m2Slider.value=v; document.getElementById('m2-bps-label').textContent=fmtSignedBps(v); runM2(); };
  document.getElementById('m2-run').onclick=runM2;
  document.getElementById('contrib-token').onchange=renderContrib;
  document.getElementById('methods-token').onchange=renderMethods;
  fillM2Bonds(); runM1(); renderContrib(); renderMethods(); renderCompare();
});
