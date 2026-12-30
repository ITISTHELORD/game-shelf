/* This Source Code Form is subject to the Mozilla Public License, v. 2.0. */
(()=>{
const make=(tag,txt)=>{const n=document.createElement(tag);if(txt!=null)n.textContent=txt;return n};
const button=(txt,fn)=>{const b=make('button',txt);b.type='button';b.onclick=async()=>{try{await fn()}catch(e){status.textContent=e.message}};return b};
const dlg=make('dialog');dlg.id='advancedDialog';dlg.style.width='min(850px,92vw)';
const body=make('div'),status=make('p');status.setAttribute('role','status');
const header=make('div');header.className='dialogHeader';header.append(make('h2','Shopping intelligence'),button('Close',()=>dlg.close()));dlg.append(header,body,status);document.body.append(dlg);
const open=button('Shopping intelligence',()=>show());document.querySelector('.top .actions').append(open);
function field(parent,name,type,value,opts){
  const label=make('label',name),input=make(type==='select'?'select':'input');if(type==='select'){for(const [v,t] of opts){const o=make('option',t);o.value=v;input.append(o)}}else input.type=type;
  if(type==='checkbox')input.checked=!!value;else input.value=value??'';
  label.append(input);parent.append(label);return input;
}
function section(name){const d=make('section');d.append(make('h3',name));d.style.marginBottom='16px';body.append(d);return d}
const scanner=make('dialog');scanner.id='scanSettingsDialog';scanner.style.width='min(650px,92vw)';
const scanBody=make('div'),scanStatus=make('p');scanStatus.setAttribute('role','status');
const scanHeader=make('div');scanHeader.className='dialogHeader';scanHeader.append(make('h2','Scan settings'),button('Close',()=>scanner.close()));scanner.append(scanHeader,scanBody,scanStatus);document.body.append(scanner);
const scanOpen=document.getElementById('openScanSettings');scanOpen.onclick=()=>showScanSettings();
async function showScanSettings(){
  if(!state)return;scanBody.replaceChildren();scanStatus.textContent='';if(!scanner.open)scanner.showModal();
  const perf=Shelf.performanceSettings(state.performance),cfg=Shelf.advancedSettings(state.advanced);
  const title=make('h3','How should Game Shelf scan?');scanBody.append(title);
  const profile=field(scanBody,'Scan mode','select',perf.profile,[['conservative','Gentle – fewer requests, longer waits'],['adaptive','Balanced (recommended) – automatic speed and rate-limit protection'],['performance','Fast – up to 5 stores at once'],['legacy','Custom / previous settings']]);
  const explain=make('p');const description={conservative:'One worker, longer gaps between visits. Best when stores frequently request verification.',adaptive:'Automatically uses 1–3 workers across different retailers, with cooldowns, adaptive timeouts and scan recovery.',performance:'Up to five different retailers, while respecting the same cooldowns. More browser activity.',legacy:'Uses the custom worker count and advanced options below. Does not use the adaptive retailer pacing engine.'};
  const retry=field(scanBody,'Retry temporary failures safely','checkbox',state.retryFailed),remember=field(scanBody,'Remember scan window monitor and position','checkbox',perf.rememberWindow);
  const more=make('details');more.append(make('summary','Advanced options'));scanBody.append(explain,more);
  const combine=field(more,'Reuse recent confirmed stock checks','checkbox',perf.combine),dynamic=field(more,'Check volatile prices more often; stable items less often','checkbox',perf.dynamic),foreground=field(more,'Bring scan window to foreground (disables parallel scans)','checkbox',state.foregroundScans),learn=field(more,'Learn price layouts from picked prices','checkbox',state.learnPrices),workers=field(more,'Custom worker count (Custom mode only)','select',cfg.workers,[[1,'1'],[2,'2'],[3,'3']]),adaptive=field(more,'Adaptive timeouts','checkbox',cfg.adaptiveTimeouts),anomaly=field(more,'Confirm unusually large price changes','checkbox',cfg.confirmAnomalies),resume=field(more,'Resume interrupted scans','checkbox',cfg.resume),missing=field(more,'After two consecutive missing-page results, recheck automatically','select',perf.missingDays,[[0,'Every scheduled scan'],[1,'Daily'],[3,'Every 3 days (recommended)'],[7,'Weekly']]),priority=field(more,'Extra checks for high-priority or near-target prices','select',cfg.priorityHours,[[0,'Off'],[1,'Every hour'],[2,'Every 2 hours'],[4,'Every 4 hours'],[6,'Every 6 hours'],[12,'Every 12 hours']]);
  const lw=make('details'),lightweight=[];lw.append(make('summary','Lightweight checks for compatible custom stores'),make('p','Only enable where automated requests are permitted. Ambiguous results fall back to a normal page check.'));more.append(lw);
  for(const s of Shelf.visibleStores(state).filter(s=>s.custom&&!/amazon|smythstoys|backmarket|shopto|boox/i.test(s.host))){const input=field(lw,s.name,'checkbox',perf.lightweight.includes(s.id));lightweight.push([s.id,input]);}
  const actions=make('div');actions.className='actions';scanBody.append(actions);
  const statusButton=(text,fn)=>{const b=make('button',text);b.type='button';b.onclick=async()=>{b.disabled=true;try{await fn()}catch(e){scanStatus.textContent=e.message}finally{b.disabled=false;}};return b;};
  function showMode(reset=false){explain.textContent=description[profile.value];workers.disabled=profile.value!=='legacy';if(reset&&profile.value!=='legacy'){adaptive.checked=true;anomaly.checked=true;resume.checked=true;combine.checked=true;workers.value=profile.value==='conservative'?'1':'3';}}
  profile.onchange=()=>showMode(true);showMode();
  async function save(){await send({type:'simpleScanSettings',profile:profile.value,performance:{combine:combine.checked,dynamic:dynamic.checked,rememberWindow:remember.checked,missingDays:Number(missing.value),lightweight:lightweight.filter(x=>x[1].checked).map(x=>x[0])},advanced:{workers:Number(workers.value),adaptiveTimeouts:adaptive.checked,confirmAnomalies:anomaly.checked,resume:resume.checked,priorityHours:Number(priority.value)},retryFailed:retry.checked,foregroundScans:foreground.checked,learnPrices:learn.checked});await refresh();scanStatus.textContent='Scan settings saved.';}
  actions.append(statusButton('Use recommended settings',async()=>{profile.value='adaptive';retry.checked=true;remember.checked=true;foreground.checked=false;learn.checked=true;dynamic.checked=false;missing.value='3';showMode(true);await save();}),statusButton('Save settings',save));
  const permission=statusButton('Enable HTTP rate-limit detection',async()=>{if(!await browser.permissions.request({permissions:['webRequest']}))throw Error('Permission not granted. Page-based detection remains available.');permission.textContent='HTTP rate-limit detection enabled';permission.disabled=true;scanStatus.textContent='HTTP rate-limit detection is enabled.';});
  scanBody.append(permission,make('p','Optional permission detects HTTP 403, 429 and 503 and honours Retry-After headers on Game Shelf scan tabs.'));try{if(await browser.permissions.contains({permissions:['webRequest']})){permission.textContent='HTTP rate-limit detection enabled';permission.disabled=true;}}catch{}
  more.append(statusButton('Forget saved monitor/position',async()=>{await send({type:'resetScanWindow'});scanStatus.textContent='Saved window position cleared.';}),statusButton('Forget learned price layouts',async()=>{if(!confirm('Forget all learned store layouts? Individual listing selections will remain.'))return;await send({type:'clearPriceRules'});await refresh();scanStatus.textContent='Learned layouts cleared.';}));
}

function show(id){
  if(!state)return;body.replaceChildren();status.textContent='';if(!dlg.open)dlg.showModal();
  const counts=state.games.flatMap(g=>g.listings),active=state.games.filter(g=>!g.paused&&!g.collection?.owned&&!g.collection?.archived);
  const overview=section('Overview');
  const lows=counts.filter(l=>{const x=Shelf.priceStats(l);return l.status==='ok'&&x&&x.points>1&&l.cents===x.low}).length;
  const targets=active.filter(g=>g.targetPrice&&g.listings.some(l=>l.status==='ok'&&l.stockState!=='out'&&Shelf.targetValue(l,g.targetPrice,state)!=null&&Shelf.targetValue(l,g.targetPrice,state)<=g.targetPrice.cents)).length;
  overview.append(make('p',active.length+' active products · '+counts.length+' listings · '+lows+' recorded lows · '+targets+' targets reached'));
  for(const [k,v] of Object.entries(state.scanStats||{}))overview.append(make('p','Last '+k+' scan: '+Shelf.runLength(v.durationMs)+' · '+(v.outcomes?v.outcomes.price+' confirmed, '+v.outcomes.unavailable+' unavailable, '+v.outcomes.missing+' missing, '+v.outcomes.errors+' read errors, '+v.outcomes.blocked+' verification, '+v.outcomes.deferred+' deferred':v.checked+' checked, '+v.failed+' unsuccessful attempts, '+v.skipped+' skipped')));
  const recovery=section('Recover older history from backups');const backupFiles=make('input');backupFiles.type='file';backupFiles.multiple=true;backupFiles.accept='.json,application/json';recovery.append(make('p','Merge history from older backup files for listings you still track. Prices, current settings and products are not replaced.'),backupFiles,button('Merge selected histories',async()=>{if(!backupFiles.files.length||backupFiles.files.length>25)throw Error('Select 1–25 JSON backups.');const backups=[];for(const f of backupFiles.files){if(f.size>20*1024*1024)throw Error('Backup exceeds 20 MB.');backups.push(JSON.parse(await f.text()));}if(!confirm('Merge price and stock history into the current watchlist? Existing prices and settings will be kept.'))return;const r=await send({type:'mergeHistory',backups});await refresh();status.textContent='Merged '+r.points+' price points and '+r.events+' events (retention limits still apply).';}));
  const d=section('Product, purchase history and price insights');
  const products=state.games.slice().sort((a,b)=>a.name.localeCompare(b.name));
  if(!products.length){d.append(make('p','Add products to see insights.'));return;}
  const select=field(d,'Product','select',id||products[0].id,products.map(g=>[g.id,g.name+(g.platform?' – '+g.platform:'')]));
  if(!select.value)select.value=products[0].id;
  select.onchange=()=>show(select.value);
  const g=products.find(x=>x.id===select.value), c=Shelf.collectionSettings(g.collection);const interval=field(d,'Product-specific scan interval','select',c.scanHours,[[0,'Use normal schedule'],[1,'Every hour'],[2,'Every 2 hours'],[4,'Every 4 hours'],[6,'Every 6 hours'],[12,'Every 12 hours'],[24,'Daily'],[48,'Every 2 days'],[72,'Every 3 days'],[168,'Weekly']]);
  const owned=field(d,'Owned (stop checking)','checkbox',c.owned),archived=field(d,'Archived (stop checking)','checkbox',c.archived),priority=field(d,'Priority','select',c.priority,[[0,'Normal'],[1,'Medium'],[2,'High']]),tags=field(d,'Tags','text',c.tags),barcode=field(d,'EAN / UPC / ISBN-13','text',c.barcode);
  const cost=field(d,'Purchase price (blank if not purchased)','number',c.purchase?c.purchase.cents/100:'');cost.min='0';cost.step='0.01';
  const currency=field(d,'Purchase currency','select',c.purchase?.currency||state.baseCurrency,Shelf.currencies.map(v=>[v,v])),day=field(d,'Purchase date','date',c.purchase?.day||Shelf.localDay()),shop=field(d,'Purchase retailer','text',c.purchase?.store);
  d.append(button('Save product details',async()=>{if(cost.value!==''&&(!Number.isFinite(Number(cost.value))||Number(cost.value)<0||!day.value))throw Error('Enter a valid purchase price and date.');if(barcode.value&&!/^\d{8,14}$/.test(barcode.value))throw Error('Enter an 8–14 digit barcode.');await send({type:'collectionSettings',id:g.id,settings:{scanHours:Number(interval.value),owned:owned.checked,archived:archived.checked,priority:Number(priority.value),tags:tags.value,barcode:barcode.value,purchase:cost.value===''?null:{cents:Math.round(Number(cost.value)*100),currency:currency.value,day:day.value,store:shop.value}}});await refresh();show(g.id);status.textContent='Product saved.'}));
  const history=section('Recorded price insights');
  for(const l of g.listings){
    const row=make('p'),a=make('a',Shelf.stores.find(s=>s.id===l.store)?.name||l.store);a.href=l.url;a.target='_blank';a.rel='noopener noreferrer';row.append(a);
    const x=Shelf.priceStats(l);
    if(x){const money=n=>Shelf.money(n,l.currency);row.append(document.createTextNode(' · Current '+money(l.cents)+' · Recorded low '+money(x.low)+' ('+Shelf.localDay(x.lowAt)+') · Time-weighted average '+money(x.average)+(x.percent!=null?' · '+(x.percent>=0?x.percent+'% below average':-x.percent+'% above average'):'')+(x.saleRise?' · Recent price rise followed by reduction; check deal carefully.':'')));}
    else row.append(document.createTextNode(' · No recorded price'));
    if(l.fulfillment)row.append(document.createTextNode(' · '+Shelf.fulfillmentLabel(l.fulfillment)));
    else if(l.stockState)row.append(document.createTextNode(' · Last known '+(l.stockState==='in'?'in stock':'out of stock')));if(/^preorder$/i.test(l.availability||''))row.append(document.createTextNode(' · Pre-order'));if(/^discontinued$/i.test(l.availability||''))row.append(document.createTextNode(' · Discontinued'));if(/only\s+\d+\s+left/i.test(l.availability||''))row.append(document.createTextNode(' · '+String(l.availability).slice(0,100)));
    history.append(row);const changes=(state.events||[]).filter(e=>e.url===l.url&&['out-of-stock','back-in-stock'].includes(e.type)).slice(0,10);if(changes.length){const details=make('details');details.append(make('summary','Recent stock timeline'));for(const e of changes)details.append(make('p',new Date(e.at).toLocaleString()+' – '+(e.type==='back-in-stock'?'Back in stock':'Out of stock')));history.append(details);}
  }
  const findSection=section('Find additional listings');
  findSection.append(make('p','Search each enabled retailer by exact title, edition or barcode. Confirm the match before adding a URL.'));
  const query=field(findSection,'Search term','text',c.barcode||[g.name,g.platform].filter(Boolean).join(' '));
  for(const s of Shelf.visibleStores(state))findSection.append(button('Search '+s.name,()=>browser.tabs.create({url:Shelf.searchURL(s,query.value.trim()),active:true})));
  const bulk=section('Bulk add URLs to this product'),urls=make('textarea');urls.rows=5;urls.placeholder='One HTTPS product URL per line';urls.style.width='100%';bulk.append(urls,button('Add URLs',async()=>{const entries=[...new Set(urls.value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean))];if(!entries.length||entries.length>50)throw Error('Paste 1–50 URLs.');const parsed=entries.map(url=>Shelf.canonical(url));const origins=[...new Set(parsed.flatMap(url=>[new URL(url).origin+'/*',...Shelf.origins(Shelf.identify(url))]))];if(!await browser.permissions.request({origins}))throw Error('Website access not granted.');let n=0,issues=[];for(const url of parsed){if(state.games.some(g=>g.listings.some(l=>Shelf.sameListingURL(l.url,url)))){issues.push('Already tracked: '+url);continue;}try{await send({type:'add',url,gameId:g.id});n++}catch(e){issues.push(e.message)}}await refresh();status.textContent=n+' added. '+issues.join(' | ');}));
  const budget=section('Monthly spending');
  const category=field(budget,'Category','select',g.category,Shelf.categories.map(c=>[c,c]));const amount=field(budget,'Monthly budget in '+state.baseCurrency,'number',state.budgets?.[g.category]!=null?state.budgets[g.category]/100:'');amount.min=0;amount.step='0.01';
  category.onchange=()=>{amount.value=state.budgets?.[category.value]!=null?state.budgets[category.value]/100:'';updateSpend()};
  const spend=make('p');budget.append(spend);
  function updateSpend(){const month=Shelf.localDay().slice(0,7);let total=0,unknown=0;for(const item of state.games){const p=item.collection?.purchase;if(item.category!==category.value||!p||!p.day.startsWith(month))continue;const v=Shelf.convert(p.cents,p.currency,state);if(v==null)unknown++;else total+=v;}spend.textContent='Recorded this month: '+Shelf.money(total,state.baseCurrency)+(unknown?' · '+unknown+' purchase(s) without usable exchange rates':'')+(state.budgets?.[category.value]!=null?' · Remaining: '+Shelf.money(state.budgets[category.value]-total,state.baseCurrency):'');}
  updateSpend();budget.append(button('Save budget',async()=>{const budgets={...state.budgets};if(amount.value==='')delete budgets[category.value];else{const n=Math.round(Number(amount.value)*100);if(!Shelf.validCost(n))throw Error('Invalid budget.');budgets[category.value]=n;}await send({type:'budgetSettings',budgets});await refresh();updateSpend();status.textContent='Budget saved.'}));
}
globalThis.openAdvancedProduct=show;
})();
