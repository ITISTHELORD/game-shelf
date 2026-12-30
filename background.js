/*
This Source Code Form is subject to the terms of the Mozilla Public
License, v. 2.0. If a copy of the MPL was not distributed with this
file, You can obtain one at https://mozilla.org/MPL/2.0/.
*/
let state, running=false, stop=false, scanWindowId=null, scanAnchorId=null, queue=Promise.resolve(), scanWindowOpening=null;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const ready=browser.storage.local.get('shelf').then(async r=>{state=Shelf.migrate(r.shelf || Shelf.fresh());if(["1.0.27","1.0.28","1.0.29","1.0.30"].includes(browser.runtime.getManifest?.().version))Shelf.upgradeScanPreferences(state,!r.shelf);await browser.storage.local.set({shelf:state});});
let scanNotices=null,scanStartedAt=null;
const listingUndo=new Map();let scanRemovedIds=new Set();
async function deliverNotice(title,message,target=null,listing=null){
  if(scanNotices){
    scanNotices.push({title,message,target,listing});
    await mutate(()=>{state.lastSummary={at:scanStartedAt,partial:true,inProgress:true,items:scanNotices.slice(-500).map(({title,message,listing})=>({title,message,...(listing?{listingId:listing.listingId,url:listing.url,cents:listing.cents,currency:listing.currency}:{})}))};});
    if(state.notificationMode==='summary')return true;
  }
  return alert(title,message);
}
let rateJob=null,rateBase=null;
async function refreshRates(force=false){
  await ready;if(state.fxMode!=='auto')return {ok:true,manual:true};
  if(rateJob){const activeBase=rateBase,result=await rateJob;return state.fxMode==='auto'&&state.baseCurrency!==activeBase?refreshRates(force):result;}
  if(!force&&Date.now()-(state.fxAttemptAt||0)<3600000)return {ok:true,cached:true};
  if(!force&&Date.now()-(state.fxUpdatedAt||0)<12*3600000)return {ok:true,cached:true};
  const base=state.baseCurrency;rateBase=base;
  rateJob=(async()=>{
    await mutate(()=>{state.fxAttemptAt=Date.now();});
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
    try{
      const response=await fetch('https://api.frankfurter.dev/v2/rates?base='+encodeURIComponent(base),{credentials:'omit',referrerPolicy:'no-referrer',signal:controller.signal});
      if(!response.ok)throw Error('Exchange-rate service returned HTTP '+response.status+'.');
      const rates=Shelf.parseOnlineRates(await response.json(),base);
      await mutate(()=>{if(state.baseCurrency!==base||state.fxMode!=='auto')return;state.exchangeRates=rates;state.fxUpdatedAt=Date.now();state.fxError='';});
      return {ok:true};
    }catch(e){await mutate(()=>{if(state.baseCurrency===base&&state.fxMode==='auto')state.fxError='Rates could not refresh. Cached rates remain usable for up to 7 days. '+e.message;});return {error:e.message};}
    finally{clearTimeout(timer);}
  })().finally(()=>{rateJob=null;});
  return rateJob;
}
async function mutate(fn){const job=queue.then(async()=>{await ready;const result=await fn();await browser.storage.local.set({shelf:state});return result;});queue=job.catch(()=>{});return job;}
const find=id=>{for(const g of state.games){const l=g.listings.find(l=>l.id===id);if(l)return {g,l};}return null;};
async function progress(data){await browser.storage.local.set({progress:data});}
async function inject(tabId){if(scanTabs.has(tabId)&&readInjected.has(tabId))return;await browser.tabs.executeScript(tabId,{file:'core.js',runAt:'document_start'});await browser.tabs.executeScript(tabId,{code:`Shelf.configureStores(${JSON.stringify(state.customStores||[])},${JSON.stringify(state.storeOverrides||{})})`,runAt:'document_start'});await browser.tabs.executeScript(tabId,{file:'reader.js',runAt:'document_start'});if(scanTabs.has(tabId))readInjected.set(tabId,true);}
const shoptoJobs=new Map(),shoptoAttempts=new Map();
async function prepareShoptoCurrency(tabId,currency=null){
  await ready;
  if(shoptoJobs.has(tabId))return shoptoJobs.get(tabId);
  const job=(async()=>{
    const tab=await browser.tabs.get(tabId),product=Shelf.shoptoProduct(tab.url);if(!product)return null;
    let store;try{store=Shelf.identify(tab.url);}catch{return null;}
    const existing=state.games.flatMap(g=>g.listings).find(l=>Shelf.sameListingURL(l.url,tab.url));
    const pending=shoptoAttempts.get(tabId);if(tab.status==='loading'&&pending?.target===tab.url)return null;
    const desired=currency||existing?.currency||store.currency;
    if(desired!=='EUR'||(state.hiddenStores||[]).includes(store.id))return null;
    if(!await browser.permissions.contains({origins:[product.origin+'/*']}))return null;
    await browser.tabs.executeScript(tabId,{file:'shopto.js',runAt:'document_start'});
    const [target]=await browser.tabs.executeScript(tabId,{code:`GameShelfShopTo.currencyURL(${JSON.stringify(desired)},location.href)`});
    if(typeof target!=='string'||!Shelf.sameListingURL(tab.url,target)||!/\/eur(?:\/|$)/i.test(new URL(target).pathname))return null;
    const key=product.origin+'|'+product.language+'|'+product.id,previous=shoptoAttempts.get(tabId),now=Date.now();
    const attempts=previous?.key===key&&now-previous.at<90000?previous.count:0;
    if(attempts>=2)throw Error('ShopTo keeps reverting to pounds. Automatic currency switching stopped; the previous price was kept.');
    shoptoAttempts.set(tabId,{key,count:attempts+1,at:now,target});
    // Re-check the tab before navigating so a late event cannot send the user backwards.
    const latest=await browser.tabs.get(tabId);if(latest.url!==tab.url)return null;
    if(target===tab.url)await browser.tabs.reload(tabId);else await browser.tabs.update(tabId,{url:target});
    return target;
  })();
  shoptoJobs.set(tabId,job);try{return await job;}finally{if(shoptoJobs.get(tabId)===job)shoptoJobs.delete(tabId);}
}
browser.tabs.onUpdated?.addListener((tabId,change)=>{if(change.status==='loading'||change.url)readInjected.delete(tabId);if(change.status==='complete')prepareShoptoCurrency(tabId).catch(()=>{});});
browser.tabs.onRemoved?.addListener(tabId=>{shoptoAttempts.delete(tabId);readInjected.delete(tabId);httpResults.delete(tabId);scanTabs.delete(tabId);});
async function rememberPriceLayout(url,currency,selector){
  if(state.learnPrices===false)return;
  const rule={origin:new URL(url).origin,store:Shelf.identify(url).id,currency,selector};
  if(!Shelf.validPriceRules([rule]).length)return;
  const same=r=>r.origin===rule.origin&&r.store===rule.store&&r.currency===rule.currency;
  if((state.sitePriceRules||[]).some(r=>same(r)&&r.selector===selector))return;
  await mutate(()=>{
    if(state.learnPrices===false)return;
    const previous=Shelf.validPriceRules(state.sitePriceRules),others=previous.filter(r=>!same(r)),layouts=previous.filter(same).filter(r=>r.selector!==selector);
    state.sitePriceRules=Shelf.validPriceRules([...others,...layouts.slice(-4),rule]);
  });
}
async function readTab(tabId, selector='', currency=null,waitForCurrency=true,combineStock=false,currentTab=null){
  const initialTab=currentTab||await browser.tabs.get(tabId),knownURL=scanTabs.get(tabId)||initialTab.url;const changed=knownURL&&!Shelf.shoptoProduct(knownURL)?null:await prepareShoptoCurrency(tabId,currency);
  if(changed){
    if(!waitForCurrency)throw Error('ShopTo is switching to euros; waiting for its euro price.');
    let loaded=false;
    for(let i=0;i<20;i++){await sleep(500);const t=await browser.tabs.get(tabId);if(t.status==='complete'&&t.url===changed){loaded=true;break;}}
    if(!loaded)throw Error('ShopTo is switching to euros. Wait for the page to load and try again.');
  }
  await inject(tabId);

  let opts={};
  try{const url=knownURL||initialTab.url,s=Shelf.identify(url);opts={combineStock,heal:!!state.extras?.heal,autoShipping:!!state.extras?.autoShipping,country:state.extras?.autoShipping?state.extras.shippingCountry:'',rules:(state.storeTools?.[s.id]?.rules||[]).filter(r=>r.enabled).sort((a,b)=>b.evidence.length-a.evidence.length||b.createdAt-a.createdAt).map(r=>({...Shelf.ruleSpec(r),enabled:true}))};}catch{}
  let [r]=await browser.tabs.executeScript(tabId,{code:`GameShelfReader.read(${JSON.stringify(selector)}, location.href, ${JSON.stringify(currency)}, ${JSON.stringify(state.learnPrices!==false?state.sitePriceRules||[]:[])}, ${JSON.stringify(opts)})`,runAt:'document_start'});
  if(state.extras?.heal&&selector&&r?.status==='error'&&!r.terminal){const [fallback]=await browser.tabs.executeScript(tabId,{code:'GameShelfReader.read("",location.href,'+JSON.stringify(currency)+',[],'+JSON.stringify(opts)+')'});if(fallback?.status==='ok'&&fallback.currency===currency&&/structured data|Buy New purchase box|main offer|Product price element|selected Boox|Verified custom/i.test(fallback.source||''))r={...fallback,source:'Automatic fallback: '+fallback.source};}
  if(r?.status==='ok'&&selector&&r.learnedSelector)await rememberPriceLayout(r.url,r.currency,r.learnedSelector).catch(()=>{});
  if(r?.url&&Shelf.shoptoProduct(r.url)){const existing=state.games.flatMap(g=>g.listings).find(l=>l.currency===r.currency&&Shelf.sameListingURL(l.url,r.url));if(existing)r.url=existing.url;}
  return r;
}
// Tests use already-open, user-selected product tabs; no automated additional visits.
const ruleTrials=new Map();
function ruleStore(id){const s=Shelf.visibleStores(state).find(x=>x.id===id);if(!s)throw Error('Choose an active store.');return s;}
function allowedCustomRules(s){return (s.custom||s.id==='very')&&!/amazon|smythstoys|backmarket|shopto|boox/i.test(s.host);}
function trialKey(id,r){return id+'\n'+Shelf.ruleKey(r);}
async function testStoreRule(m){
  if(running||discovering)throw Error('Finish the current scan first.');
  const s=ruleStore(m.storeId);if(!allowedCustomRules(s))throw Error('Custom extraction rules are not enabled for this retailer; its protected reader is retained.');
  const rule=Shelf.ruleSpec(m.rule),tab=await browser.tabs.get(m.tabId),url=Shelf.canonical(tab.url);
  if(Shelf.identify(url).id!==s.id)throw Error('Open a product from this exact store.');
  if(!await browser.permissions.contains({origins:[new URL(url).origin+'/*']}))throw Error('Allow website access first.');
  await inject(tab.id);
  const [preview]=await browser.tabs.executeScript(tab.id,{code:'GameShelfReader.inspectRule('+JSON.stringify(rule)+',location.href)',runAt:'document_idle'});
  const current=await browser.tabs.get(tab.id);
  if(!Shelf.sameListingURL(url,current.url))throw Error('Product page changed during testing.');
  const candidate=preview?.candidate,base=preview?.baseline;
  const manual=m.expectedCents!=null&&Shelf.validCost(m.expectedCents),expected=base?.cents??(manual?m.expectedCents:null);
  const accepted=!!candidate&&Shelf.sameListingURL(candidate.url,url)&&candidate.currency===rule.currency&&expected!=null&&candidate.cents===expected&&(!base||base.currency===rule.currency)&&(!manual||candidate.cents===m.expectedCents);
  const key=trialKey(s.id,rule),now=Date.now();
  let evidence=(ruleTrials.get(key)||[]).filter(x=>now-x.at<30*60000);
  if(accepted){evidence=evidence.filter(x=>!Shelf.sameListingURL(x.url,url));evidence.push({url,cents:candidate.cents,at:now,kind:base?'automatic':'manual'});evidence=evidence.slice(-6);ruleTrials.set(key,evidence);while(ruleTrials.size>100)ruleTrials.delete(ruleTrials.keys().next().value);}
  return {ok:true,preview:preview||{},accepted,tests:evidence.length,message:accepted?'Verified against '+(base?'independent built-in reading':'your confirmed visible price')+'.':candidate?'Price did not match a trusted baseline or your confirmed price.':'No safe, unambiguous exact-product rule result.'};
}
async function approveStoreRule(m){
  return mutate(()=>{if(running||discovering)throw Error('Finish the current scan first.');const s=ruleStore(m.storeId);if(!allowedCustomRules(s))throw Error('This retailer uses a protected reader.');
    const spec=Shelf.ruleSpec(m.rule),key=trialKey(s.id,spec),evidence=Shelf.ruleEvidence((ruleTrials.get(key)||[]).filter(x=>Date.now()-x.at<30*60000),s.id);
    if(evidence.length<2)throw Error('Test this exact rule successfully on two different product pages first.');
    state.storeTools||={};const old=Shelf.storeTools(state.storeTools[s.id],s);old.rules=[{...spec,enabled:true,evidence,createdAt:Date.now()},...old.rules.filter(r=>Shelf.ruleKey(r)!==Shelf.ruleKey(spec)).map(r=>({...r,enabled:false}))].slice(0,12);state.storeTools[s.id]=old;ruleTrials.delete(key);return {ok:true};
  });
}

async function discoverProduct(id,query){
  await ready;if(running||discovering)throw Error('Finish the current check or discovery first.');
  const g=state.games.find(x=>x.id===id);if(!g)throw Error('Product no longer exists.');await loadPacing();
  const stores=Shelf.visibleStores(state).filter(s=>['amazonIE','amazonUK','smyths','cex'].includes(s.id)||Shelf.searchTemplate(state.storeTools?.[s.id]?.search,s));const suggestions=[],issues=[];
  discovering=true;try{
    for(const s of stores){
      const custom=Shelf.searchTemplate(state.storeTools?.[s.id]?.search,s);const url=custom?custom.replace("{query}",encodeURIComponent(query)):Shelf.searchURL(s,query),origin=new URL(url).origin,key=Shelf.retailerKey(url),profile=state.performance?.profile||'legacy';if(profile!=='legacy'&&retailerReady(key)>Date.now()){const wait=retailerReady(key)-Date.now();if(wait>15000){issues.push(s.name+': retailer cooldown');continue;}await sleep(wait);}
      if(!await browser.permissions.contains({origins:[origin+'/*']})){issues.push(s.name+': permission missing');continue;}
      let tab;try{
        if(headersAttached&&browser.tabs.update){tab=await browser.tabs.create({url:'about:blank',active:false});scanTabs.set(tab.id,url);await browser.tabs.update(tab.id,{url});}else{tab=await browser.tabs.create({url,active:false});scanTabs.set(tab.id,url);}let loaded=false;
        for(let i=0;i<20;i++){await sleep(500);const t=await browser.tabs.get(tab.id);if(t.status==='complete'){loaded=true;break;}}
        if(httpResults.has(tab.id)){if(profile!=='legacy')await rememberCooldown(key,httpResults.get(tab.id),url,profile);issues.push(s.name+': retailer restriction');continue;}if(!loaded){if(profile!=='legacy')await rememberCooldown(key,{status:'error',errorReason:'timeout'},url,profile);issues.push(s.name+': search timed out');continue;}
        const t=await browser.tabs.get(tab.id);if(new URL(t.url).origin!==origin){issues.push(s.name+': redirected');continue;}
        await inject(tab.id);const [rows]=await browser.tabs.executeScript(tab.id,{code:'GameShelfReader.discoveryCandidates()'});if(profile!=='legacy'){const [failure]=await browser.tabs.executeScript(tab.id,{code:'GameShelfReader.discoveryFailure()'});if(failure?.status==='blocked'){await rememberCooldown(key,failure,url,profile);issues.push(s.name+': verification required');continue;}await rememberCooldown(key,{status:'ok'},url,profile);}
        for(const row of (Array.isArray(rows)?rows:[])){
          try{if(Shelf.identify(row.url).id!==s.id||!Shelf.discoveryMatch(g,row)||state.games.some(g=>g.listings.some(l=>Shelf.sameListingURL(l.url,row.url)))||suggestions.some(r=>r.url===row.url))continue;suggestions.push({...row,store:s.name});}catch{}
        }
        if(!rows?.length)issues.push(s.name+': no readable results or verification required');
      }catch(e){issues.push(s.name+': '+e.message)}finally{if(tab){scanTabs.delete(tab.id);httpResults.delete(tab.id);readInjected.delete(tab.id);await browser.tabs.remove(tab.id).catch(()=>{})}}
    }
    return {ok:true,suggestions:suggestions.slice(0,50),issues};
  }finally{discovering=false;await schedule();}
}
let discovering=false;
async function readStockTab(tabId){
  await inject(tabId);
  const [reading]=await browser.tabs.executeScript(tabId,{code:'GameShelfReader.readStock(location.href,true)',runAt:'document_start'});
  return reading;
}
async function openShelf(){
  const url=browser.runtime.getURL('dashboard.html'), tabs=await browser.tabs.query({});
  const tab=tabs.find(t=>t.url===url);
  if(tab){await browser.windows.update(tab.windowId,{focused:true});await browser.tabs.update(tab.id,{active:true});}
  else await browser.tabs.create({url});
}
async function alert(title,message){
  try{if(state?.extras?.externalAlerts)sendNtfy(title,message).catch(e=>browser.storage.local.set({externalAlertError:e.message}));await browser.notifications.create(crypto.randomUUID(),{type:'basic',iconUrl:browser.runtime.getURL('icon.png'),title,message});return true;}
  catch(e){await browser.storage.local.set({notificationError:e.message});return false;}
}
let scanBounds=null,boundsTimer=null;
async function saveScanBounds(id){
  if(!state.performance?.rememberWindow||!browser.windows.get||id==null)return;
  try{const b=Shelf.windowBounds(await browser.windows.get(id));if(b&&JSON.stringify(b)!==JSON.stringify(scanBounds)){scanBounds=b;await browser.storage.local.set({scanWindowBounds:b});}}catch{}
}
async function createScanWindow(){
  const options={url:browser.runtime.getURL('scan.html'),type:'normal',focused:!!state.foregroundScans,titlePreface:'Game Shelf scan · '};
  let saved=null;if(state.performance?.rememberWindow){try{saved=Shelf.windowBounds((await browser.storage.local.get('scanWindowBounds')).scanWindowBounds);}catch{}}
  let win;try{win=await browser.windows.create({...options,...(saved||{})});}catch(e){if(!saved)throw e;win=await browser.windows.create(options);}
  scanWindowId=win.id;scanAnchorId=win.tabs?.[0]?.id;scanBounds=saved;
  if(typeof setInterval==='function'&&state.performance?.rememberWindow&&browser.windows.get){boundsTimer=setInterval(()=>saveScanBounds(win.id),1500);await saveScanBounds(win.id);}
}
// Firefox has no onBoundsChanged API; periodic bounds capture and the final close capture handle moves.
const scanTabs=new Map(),httpResults=new Map(),readInjected=new Map();
let headersAttached=false;
function onScanHeaders(d){
  if(!scanTabs.has(d.tabId)||d.type!=='main_frame')return;
  if(d.statusCode===429||d.statusCode===403||d.statusCode===503){
    const retryAfter=(d.responseHeaders||[]).find(h=>h.name.toLowerCase()==='retry-after')?.value;
    httpResults.set(d.tabId,{status:'blocked',httpStatus:d.statusCode,retryAfter,terminal:true,error:'HTTP '+d.statusCode+' — retailer asked us to slow down or denied access. Deferred.'});
  }
}
function attachHeaders(){if(headersAttached||!browser.webRequest?.onHeadersReceived)return;try{browser.webRequest.onHeadersReceived.addListener(onScanHeaders,{urls:['https://*/*'],types:['main_frame']},['responseHeaders']);headersAttached=true;}catch{}}
browser.permissions.onAdded?.addListener(attachHeaders);attachHeaders();

let pacingData={},pacingReady=false,deferredChecks={},pacingWrite=Promise.resolve();
async function loadPacing(){if(pacingReady)return;try{const r=await browser.storage.local.get('retailerCooldowns');pacingData=r.retailerCooldowns||{};const d=await browser.storage.local.get('deferredPriceChecks');deferredChecks=d.deferredPriceChecks||{};}catch{}pacingReady=true;}
function retailerReady(key){return Math.max(pacingData[key]?.until||0,pacingData[key]?.gapUntil||0);}
async function persistPacing(){
  pacingWrite=pacingWrite.catch(()=>{}).then(()=>browser.storage.local.set({retailerCooldowns:{...pacingData},deferredPriceChecks:{...deferredChecks}}));
  await pacingWrite;
}
async function rememberCooldown(key,result,url,profile){
  const next=Shelf.cooldownAfter(pacingData[key],result);
  pacingData[key]={...next,gapUntil:Date.now()+Shelf.pacingPolicy(url,profile).gap};
  await persistPacing();
}
async function deferListing(listing,due){
  if(!Number.isFinite(due)||due<=Date.now()||Object.keys(deferredChecks).length>=2000&&!deferredChecks[listing.id])return;
  deferredChecks[listing.id]={due:Math.max(deferredChecks[listing.id]?.due||0,due)};
  await persistPacing();
}
async function apply(id,reading,stockOnly=false,options={}){
  let notice,targetNotice,stockNotice,outNotice,cheapestNotice,fulfillmentSuffix='';
  await mutate(()=>{
    const found=find(id);if(!found)return;
    const {g,l}=found;if(options.checkpoint&&state.scanCheckpoint)state.scanCheckpoint.ids=state.scanCheckpoint.ids.filter(x=>x!==id);if(options.readMs!=null)l.readMs=Math.round((l.readMs||options.readMs)*0.7+options.readMs*0.3);if(running&&(g.paused||g.collection?.owned||g.collection?.archived||scanRemovedIds.has(l.id)))return;
    if(stockOnly&&!l.stockWatch)return;
    if(reading.url){
      let same=false;
      try{same=Shelf.sameListingURL(Shelf.canonical(reading.url),l.url);}catch{} // A redirect may point outside the supported region.
      if(!same)reading={status:'error',error:stockOnly?'Store redirected to a different product.':'Store redirected to a different product. Original price retained.'};
    }
    const mismatch=(['ok','unavailable','in','out'].includes(reading.status)||(stockOnly&&reading.fulfillment))?Shelf.identityProblem(l.identity,reading.identity,l.identityLocked):'';if(mismatch)reading={status:'error',error:mismatch};
    const at=Date.now();
    const wasOut=l.stockState==='out';const priorLowest=state.extras?.cheapest?Shelf.lowest(g.listings,state):[];
    const change=stockOnly?null:Shelf.record(l,reading,at);if(!stockOnly)Shelf.rememberDelivered(l,state,at);
    if(stockOnly){
      l.stockCheck={at,status:reading.status,message:reading.error||''};
      if(['in','out','unknown'].includes(reading.status)&&reading.fulfillment&&Shelf.smythsProduct(l.url)){
        const channels=Shelf.validFulfillment(reading.fulfillment);
        if(channels)l.fulfillment=channels;
      }
    }
    const label=l.fulfillment&&Shelf.fulfillmentLabel(l.fulfillment);
    if(label)fulfillmentSuffix=' · '+label;
    const stockReading=stockOnly?{status:reading.status==='out'?'unavailable':reading.status==='in'?'ok':reading.status,availability:reading.status==='in'?'InStock':undefined}:{...reading,status:l.status};
    const backInStock=Shelf.stockChange(l,stockReading,at);
    if(!stockOnly&&options.combineStock&&l.stockWatch&&['ok','unavailable'].includes(l.status)){
      const status=l.fulfillment?Shelf.fulfillmentState(l.fulfillment):reading.stockObservation?.status||
        (l.stockState==='out'&&reading.status==='unavailable'&&reading.unavailableReason!=='no-featured-offer'?'out':Shelf.availabilityState(reading.availability));
      if(['in','out'].includes(status)||l.fulfillment)l.stockCheck={at,status,message:status==='unknown'?label:''};
    }
    if(l.stockState==='out')delete l.pendingTargetRestock;
    if(backInStock&&state.extras?.stockTarget)l.pendingTargetRestock=true;
    const confirmedTargetRestock=state.extras?.stockTarget&&l.pendingTargetRestock&&!stockOnly&&reading.status==='ok'&&l.status==='ok'&&Shelf.availabilityState(reading.availability)==='in'&&g.targetPrice&&Shelf.targetValue(l,g.targetPrice,state)!=null&&Shelf.targetValue(l,g.targetPrice,state)<=g.targetPrice.cents;
    if(confirmedTargetRestock)delete l.pendingTargetRestock;
    if((state.extras?.stockTarget?confirmedTargetRestock:backInStock)&&state.notifications&&(state.stockAlerts||(l.stockWatch&&state.stockWatchAlerts!==false))){
      const store=Shelf.stores.find(s=>s.id===l.store)?.name||l.store;
      stockNotice={game:g.name,message:store+(!stockOnly&&l.status==='ok'?': '+Shelf.money(l.cents,l.currency):' · Item is available again.')};
      if(!stockOnly&&l.status==='ok')stockNotice.listing={listingId:l.id,url:l.url,cents:l.cents,currency:l.currency};
    }
    if(!wasOut&&l.stockState==='out'&&state.notifications&&state.outOfStockAlerts)outNotice={game:g.name,store:Shelf.stores.find(s=>s.id===l.store)?.name||l.store};
    // History is independent of notification preferences; only confirmed transitions are logged.
    const stockType=backInStock?'back-in-stock':!wasOut&&l.stockState==='out'?'out-of-stock':null;
    if(stockType){
      state.events.unshift({id:crypto.randomUUID(),at:Date.now(),type:stockType,game:g.name,platform:g.platform,store:l.store,storeName:Shelf.stores.find(s=>s.id===l.store)?.name,currency:l.currency,url:l.url,listingId:l.id});
      state.events=state.events.slice(0,10000);
    }
    if(!stockOnly&&reading.status==='ok'&&l.status==='ok'&&Shelf.targetCrossing(g,l,state))targetNotice={listingId:l.id,gameId:g.id,game:g.name,store:Shelf.stores.find(s=>s.id===l.store)?.name||l.store,cents:l.cents,currency:l.currency,url:l.url,deliveredTotal:g.targetPrice.delivered?Shelf.delivered(l,state):null,target:{...g.targetPrice}};
    if(change&&state.notifications&&state.extras?.cheapest&&change.price<change.old&&priorLowest.length&&!priorLowest.includes(l.id)&&Shelf.lowest(g.listings,state).includes(l.id))cheapestNotice={game:g.name,store:Shelf.stores.find(s=>s.id===l.store)?.name||l.store,listingId:l.id,url:l.url,cents:l.cents,currency:l.currency};
    if(change){
      const event={id:crypto.randomUUID(),at:Date.now(),game:g.name,platform:g.platform,store:l.store,storeName:Shelf.stores.find(s=>s.id===l.store)?.name,currency:l.currency,url:l.url,listingId:l.id,...change};
      state.events.unshift(event);state.events=state.events.slice(0,10000);
      if(state.notifications && (change.price<change.old || state.notifyIncreases!==false) && (Shelf.convert(Math.abs(change.price-change.old),l.currency,state)??-1)>=state.notificationThreshold)notice=event;
    }
  });
  if(targetNotice){
    const n=targetNotice,ok=await deliverNotice('Target price reached · '+n.game,n.store+': '+Shelf.money(n.deliveredTotal??n.cents,n.currency)+(n.target.delivered?' estimated delivered':'')+' — at or below your '+Shelf.money(n.target.cents,n.target.currency)+' target.'+fulfillmentSuffix,n,n);
    if(!ok)await mutate(()=>{const found=find(n.listingId);if(found&&JSON.stringify(found.g.targetPrice)===JSON.stringify(n.target))found.l.targetReached=false;});
  }
  if(notice&&!targetNotice){const s=Shelf.stores.find(s=>s.id===notice.store);await deliverNotice(`${notice.price<notice.old?'Price dropped':'Price increased'} · ${notice.game}`,`${s.name}: ${Shelf.money(notice.old,notice.currency)} → ${Shelf.money(notice.price,notice.currency)}${notice.platform?' · '+notice.platform:''}`+fulfillmentSuffix,null,{listingId:notice.listingId,url:notice.url,cents:notice.price,currency:notice.currency});}
  if(cheapestNotice)await deliverNotice('New cheapest tracked listing · '+cheapestNotice.game,cheapestNotice.store+': '+Shelf.money(cheapestNotice.cents,cheapestNotice.currency)+fulfillmentSuffix,null,cheapestNotice);
  if(outNotice)await deliverNotice('Out of stock · '+outNotice.game,outNotice.store+(fulfillmentSuffix||': item is now unavailable.'));
  if(stockNotice)await deliverNotice('Back in stock · '+stockNotice.game,stockNotice.message+fulfillmentSuffix,null,stockNotice.listing);
}
let lightweightUnsuitable=new Set();
async function lightweightPrice(listing,combineStock){
  const cfg=state.performance||{},store=Shelf.identify(listing.url),url=new URL(listing.url);
  // Only explicitly enabled, static custom stores. Never use on dynamic stores, variants or saved selectors.
  if(!store.custom||!cfg.lightweight?.includes(store.id)||listing.selector||listing.identityLocked||state.extras?.autoShipping||state.storeTools?.[store.id]?.rules?.some(r=>r.enabled)||url.search||/amazon|smythstoys|backmarket|shopto|boox/i.test(url.hostname)||lightweightUnsuitable.has(store.id))return null;
  let timer;const controller=new AbortController();
  try{
    timer=setTimeout(()=>controller.abort(),8000);
    const response=await fetch(listing.url,{credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',signal:controller.signal});
    if([403,429,503].includes(response.status))return {status:'blocked',httpStatus:response.status,retryAfter:response.headers.get('Retry-After'),terminal:true,error:'HTTP '+response.status+' — retailer asked us to slow down or denied access. Deferred.'};
    if(response.status===404)return {status:'error',errorReason:'not-found',terminal:true,error:'HTTP 404; last known price retained.'};
    if(!response.ok||!response.headers.get('Content-Type')?.includes('text/html')){lightweightUnsuitable.add(store.id);return null;}
    // Bounded streaming prevents large pages from consuming memory.
    const reader=response.body?.getReader();if(!reader){lightweightUnsuitable.add(store.id);return null;}
    const decoder=new TextDecoder();let size=0,html='';
    try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>2*1024*1024){await reader.cancel();lightweightUnsuitable.add(store.id);return null;}html+=decoder.decode(value,{stream:true});}html+=decoder.decode();}finally{reader.releaseLock();}
    if(/<title[^>]*>[^<]*(?:captcha|access denied|just a moment|verify|robot check|too many requests)/i.test(html))return {status:'blocked',terminal:true,error:'Store verification or rate limit detected. Deferred.'};
    const result=Shelf.staticOffer(html,listing);
    if(!result||Shelf.priceAnomaly(listing,result)){lightweightUnsuitable.add(store.id);return null;}
    return result;
  }catch{lightweightUnsuitable.add(store.id);return null;}finally{if(timer!=null)clearTimeout(timer);}
}
async function visit(listing,stockOnly=false,combineStock=false){
  let tab,titledWindow=null;
  try{
    const store=Shelf.identify(listing.url);
    const invalid=smythsRedirect(listing,listing.url);
    if(invalid)return invalid;
    if(!await browser.permissions.contains({origins:[new URL(listing.url).origin+'/*']}))return {status:'error',error:'Website access missing. Click Refresh and allow website access, or use Manage stores → Allow website. This also enables automatic checks.'};
    if(!stockOnly&&state.performance?.profile&&state.performance.profile!=='legacy'&&state.performance.lightweight?.includes(store.id)&&!lightweightUnsuitable.has(store.id)&&!listing.selector&&!new URL(listing.url).search&&store.custom&&!listing.identityLocked&&!state.extras?.autoShipping&&!state.storeTools?.[store.id]?.rules?.some(r=>r.enabled)&&!/amazon|smythstoys|backmarket|shopto|boox/i.test(new URL(listing.url).hostname)){const result=await lightweightPrice(listing,combineStock);if(result)return result;await sleep(Shelf.pacingPolicy(listing.url,state.performance.profile).gap);if(stop)return {status:'error',error:'Check cancelled'};}
    if(scanWindowId==null){
      if(!scanWindowOpening)scanWindowOpening=createScanWindow().finally(()=>{scanWindowOpening=null;});
      await scanWindowOpening;
    }else if(state.foregroundScans){
      await browser.windows.update(scanWindowId,{focused:true,state:'normal'});
    }
    if(Shelf.smythsProduct?.(listing.url)&&scanWindowId!=null){
      titledWindow=scanWindowId;
      scanWindowTitle(titledWindow,scanLabel(listing));
    }
    // Selecting a tab and focusing its window are separate operations.
    if(headersAttached&&browser.tabs.update){tab=await browser.tabs.create({url:'about:blank',active:true,windowId:scanWindowId});scanTabs.set(tab.id,listing.url);await browser.tabs.update(tab.id,{url:listing.url});}else{tab=await browser.tabs.create({url:listing.url,active:true,windowId:scanWindowId});scanTabs.set(tab.id,listing.url);}
    const started=Date.now(),policy=Shelf.scanPolicy?.(listing.url)||{settleMs:0,minimumMs:0,verificationMs:0};
    const adaptive=state.advanced?.adaptiveTimeouts&&listing.readMs?Math.max(12000,Math.min(45000,listing.readMs*4)):20000;
    // Unknown loading screens can still be verification. A confirmed redirect
    // is terminal even during that grace period (see readPage below).
    let deadline=started+Math.max(adaptive,policy.verificationMs),last=null,stable=null,verificationStarted=null,waitingVerification=false,anomaly=null;
    const readPage=async()=>{
      // Check the actual tab before injecting anything. A category can contain
      // several valid-looking offers, none of which belongs to this watch.
      const current=policy.verificationMs&&browser.tabs.get?await browser.tabs.get(tab.id):null;
      const redirect=smythsRedirect(listing,current?.url);
      if(redirect)return redirect;
      return stockOnly?readStockTab(tab.id):readTab(tab.id,listing.selector,listing.currency,false,combineStock,current);
    };
    const finishPrice=async result=>{
      if(combineStock&&result.status==='ok'&&!result.stockObserved&&!result.fulfillment&&Shelf.availabilityState(result.availability)==='unknown'&&!httpResults.has(tab.id)){
        let timer;
        try{
          const observation=await Promise.race([readStockTab(tab.id),new Promise(resolve=>{timer=setTimeout(()=>resolve(null),Math.max(1,Math.min(2000,deadline-Date.now())));})]);
          const redirect=smythsRedirect(listing,observation?.url);
          if(redirect)return httpResults.get(tab.id)||redirect;
          if(observation?.url&&Shelf.sameListingURL(observation.url,listing.url)){
            if(observation.fulfillment)result={...result,fulfillment:observation.fulfillment};
            if(['in','out'].includes(observation.status))result={...result,stockObservation:observation,availability:observation.status==='in'?'InStock':'OutOfStock'};
          }
        }catch{}finally{if(timer!=null)clearTimeout(timer);}
      }
      return httpResults.get(tab.id)||result;
    };
    const verificationProgress=async label=>{if(typeof progress==='function'){const {progress:current}=await browser.storage.local.get('progress');await progress({...current,running:true,label:scanLabel(listing)+' · '+label});}};
    while(Date.now()<deadline && !stop){
      await sleep(Math.min(last?750:250,Math.max(0,deadline-Date.now())));
      if(stop||Date.now()>=deadline)break;
      if(httpResults.has(tab.id))return httpResults.get(tab.id);
      let timer;
      try{
        // Read rendered content during loading; slow images/trackers must not hold up a valid price.
        last=await Promise.race([
          readPage(),
          new Promise(resolve=>{timer=setTimeout(()=>resolve({status:'error',errorReason:'timeout',terminal:true,error:stockOnly?'Stock check timed out.':policy.verificationMs?'Smyths check timed out; last known price retained.':'Price check timed out after 20 seconds; last known price retained.'}),Math.max(1,deadline-Date.now()));})
        ]);
      }catch(e){readInjected.delete(tab.id);last={status:'error',error:'Could not read this store page: '+e.message};}
      finally{if(timer!=null)clearTimeout(timer);}
      if(stop)break;
      if(httpResults.has(tab.id))return httpResults.get(tab.id);
      // The document may have navigated while the content script was running.
      const redirect=smythsRedirect(listing,last?.url);
      if(redirect)return redirect;
      if(!stockOnly&&state.advanced?.confirmAnomalies&&Shelf.priceAnomaly(listing,last)){const key=last.currency+':'+last.cents;if(!anomaly||anomaly.key!==key){anomaly={key,at:Date.now()};continue;}if(Date.now()-anomaly.at<1200)continue;}else anomaly=null;
      if(last?.httpStatus===429||last?.httpStatus===503)return last;
      if(last?.status==='blocked'&&policy.verificationMs){
        if(verificationStarted==null){verificationStarted=Date.now();deadline=Math.max(deadline,verificationStarted+policy.verificationMs);await verificationProgress('Waiting for Smyths verification to finish…');}
        waitingVerification=true;stable=null;continue;
      }
      if(stockOnly){
        if(last?.status==='in'||last?.status==='out'||(last?.status==='unknown'&&last.fulfillment)){
          const key=JSON.stringify([last.status,last.url,last.fulfillment?.delivery,last.fulfillment?.collection]);
          if(!stable||stable.key!==key)stable={key,since:Date.now()};
          if(Date.now()-stable.since>=Math.max(750,policy.settleMs)&&Date.now()-started>=policy.minimumMs)return last;
        }else{
          stable=null;
          if(last?.status==='blocked'||(last?.terminal&&!waitingVerification)||last?.errorReason==='not-found')return last;
        }
        continue;
      }
      // A navigation error or temporary stock message is not proof that a CAPTCHA finished.
      if(waitingVerification&&last?.status!=='ok'&&last?.status!=='unavailable'&&last?.errorReason!=='not-found'){stable=null;continue;}
      if((last?.status==='ok'||(policy.verificationMs&&last?.status==='unavailable'))&&policy.settleMs){
        const key=JSON.stringify([last.status,last.url,last.currency,last.cents,last.variantId,last.availability,last.fulfillment?.delivery,last.fulfillment?.collection]);
        if(!stable||stable.key!==key)stable={key,since:Date.now()};
        if(Date.now()-started>=policy.minimumMs&&Date.now()-stable.since>=policy.settleMs){
          if(waitingVerification)await verificationProgress('Verification finished · reading Smyths price…');
          return finishPrice(last);
        }
        continue;
      }
      if(last?.status!=='ok')stable=null;
      if(last?.status==='ok'||last?.status==='blocked'||last?.status==='unavailable'||last?.terminal)return finishPrice(last);
    }
    if(stop)return {status:'error',error:stockOnly?'Stock check cancelled.':'Check cancelled; last price retained.'};
    if(waitingVerification)return {status:'blocked',error:'Smyths verification did not finish within 3 minutes. Open the listing and complete any requested check.'};
    if(stockOnly)return last&&['unknown','error','blocked'].includes(last.status)?last:{status:'unknown',error:'The store did not show a stable stock status.'};
    if(last?.status==='ok'||(policy.verificationMs&&last?.status==='unavailable'))return {status:'error',errorReason:'timeout',error:'Product price did not settle before timeout; last known price retained.'};
    return last || {status:'error',errorReason:'timeout',error:policy.verificationMs?'Smyths did not show a readable product price in time. Previous price retained.':'No product price found within 20 seconds.'};

  }catch(e){return {status:'error',error:'Page check failed: '+e.message};}
  finally{
    if(titledWindow!==null&&titledWindow===scanWindowId)scanWindowTitle(titledWindow);
    if(tab){scanTabs.delete(tab.id);httpResults.delete(tab.id);readInjected.delete(tab.id);await browser.tabs.remove(tab.id).catch(()=>{});}
  }
}
async function scanWindowTitle(id,label=''){
  // The retailer controls the page title. Keep the requested game visible even
  // when the page redirects, and restore the generic prefix on every exit.
  const titlePreface='Game Shelf scan · '+(label?label.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ')+' · ':'');
  try{await browser.windows?.update?.(id,{titlePreface});}catch{} // Window closed or title updates unsupported.
}
function scanLabel(listing){
  const sku=Shelf.smythsProduct?.(listing.url);
  const store=Shelf.stores?.find(s=>s.id===listing.store)?.name||listing.store||'Smyths';
  return (listing.game||listing.productTitle||'Product')+' — '+store+(sku?' #'+sku:'');
}
function smythsRedirect(listing,actual){
  if(!actual||!Shelf.smythsProduct)return null;
  const expected=Shelf.smythsProduct(listing.url);
  if(!expected&&listing.store!=='smyths')return null;
  let url;
  try{url=new URL(actual);}catch{return null;}
  if(url.protocol!=='https:'||!['www.smythstoys.com','smythstoys.com'].includes(url.hostname))return null;
  const sku=Shelf.smythsProduct(actual);
  let destination='';
  if(sku){
    if(expected&&sku!==expected)destination='another product (#'+sku+')';
    else if(expected&&actual!==listing.url){
      let same=false;
      try{same=Shelf.sameListingURL(Shelf.canonical(actual),listing.url);}catch{}
      if(!same)destination='a different region or product option';
    }
  }else if(/\/c(?:\/|$)/i.test(url.pathname)){
    const category=url.pathname.match(/\/c\/([a-z0-9-]+)\/?$/i)?.[1];
    destination=category?'the '+category.slice(0,80).replace(/-/g,' ')+' category':'a category page';
  }else if(/\/(?:search|search-results)(?:\/|$)/i.test(url.pathname))destination='a search page';
  else if(/^\/(?:ie(?:\/en-ie)?)?\/?$/i.test(url.pathname))destination='the home page';
  if(!destination)return null;
  return {status:'error',errorReason:'not-found',terminal:true,error:scanLabel(listing)+' opened '+destination+'. Check the saved product link. Previous readings were kept.'};
}
async function checkAll(scheduled=false,gameId=null,listingId=null,failedOnly=false,stockOnly=false,priorityOnly=false,deferredOnly=false){
  await ready;if(running||discovering)return;
  const stockDueAtStart=state.nextStockDue,combineStock=state.performance?.profile!=="legacy"&&state.performance?.combine!==false;
  running=true;stop=false;scanNotices=[];scanStartedAt=Date.now();scanRemovedIds=new Set();
  let done=0,total=0,checked=0,failed=0,skipped=0,runFailed=false,uniqueTotal=0;const outcomes=new Map();const outcomeSummary=()=>Shelf.scanBreakdown(outcomes,uniqueTotal,Math.max(0,total-uniqueTotal));
  const startedAt=Date.now(),retryIds=new Set(),attemptedIds=new Set();
  const report=label=>progress({running,done,total,checked,failed,skipped,outcomes:outcomeSummary(),label,etaSeconds:running&&total>done?Math.ceil((total-done)*(done?(Date.now()-startedAt)/done:(state.scanAverageMs||8000))/1000):null});
  try{
    await report(stockOnly?'Preparing stock checks…':'Preparing price checks…');await loadPacing();lightweightUnsuitable=new Set();
    if(!stockOnly)await refreshRates();
    let list=Shelf.scanListings(state,{gameId,listingId,failedOnly,stockOnly,priorityOnly,scheduled:scheduled&&!deferredOnly&&!priorityOnly});if(deferredOnly){const due=Date.now();list=list.filter(l=>deferredChecks[l.id]&&Math.max(deferredChecks[l.id].due,retailerReady(Shelf.retailerKey(l.url)))<=due);}
    const blocked=new Set();
    const checkpoint=state.advanced?.resume&&!deferredOnly&&!priorityOnly&&!stockOnly&&!gameId&&!listingId&&!failedOnly;
    if(checkpoint&&state.scanCheckpoint?.ids?.length){const pending=new Set(state.scanCheckpoint.ids);list=list.filter(l=>pending.has(l.id));}
    if(checkpoint)await mutate(()=>{state.scanCheckpoint={ids:list.map(l=>l.id),at:Date.now()};});
    total=list.length;uniqueTotal=total;
    await report('Starting checks…');
    const markDone=async listing=>{if(deferredOnly&&deferredChecks[listing.id]){delete deferredChecks[listing.id];await persistPacing();}if(checkpoint)await mutate(()=>{if(state.scanCheckpoint)state.scanCheckpoint.ids=state.scanCheckpoint.ids.filter(id=>id!==listing.id);});};
    async function checkOne(listing){
      if(stop)return;
      const current=find(listing.id);
      if(current&&scheduled&&!stockOnly&&!deferredOnly&&!priorityOnly&&!gameId&&!listingId&&!failedOnly&&!retryIds.has(listing.id)&&state.performance?.profile!=="legacy"&&Shelf.deferMissing(current.l,state.performance?.missingDays)){outcomes.set(listing.id,"missing");done++;skipped++;await markDone(listing);await report("Previously missing listing · waiting for scheduled recheck");return;}
      if(current&&state.performance?.profile!=="legacy"&&((stockOnly&&scheduled&&combineStock&&current.l.stockCheck?.at&&["in","out"].includes(current.l.stockCheck.status)&&Date.now()-current.l.stockCheck.at<15*60000)||(!stockOnly&&scheduled&&!deferredOnly&&!failedOnly&&!gameId&&!listingId&&!priorityOnly&&state.performance?.dynamic&&Shelf.stableListing(current.l,current.g)))){outcomes.set(listing.id,"skipped");done++;skipped++;await markDone(listing);await report("Reusing recent confirmed observation");return;}
      if(scanRemovedIds.has(listing.id)||!current||current.g.paused||current.g.collection?.archived||current.g.collection?.owned||(stockOnly&&!current.l.stockWatch)||(!stockOnly&&!failedOnly&&!retryIds.has(listing.id)&&!deferredOnly&&!scheduled&&!gameId&&!listingId&&Date.now()-(listing.lastAttempt||0)<60000)){
        outcomes.set(listing.id,"skipped");done++;skipped++;await markDone(listing);await report('Skipped a removed or recently checked listing');return;
      }
      await report(scanLabel(listing));
      const started=Date.now();
      const notVisited=blocked.has(listing.store);let result=notVisited?{status:'blocked',error:'Store requested verification earlier in this run. Open the listing and retry later.'}:await visit(listing,stockOnly,combineStock&&listing.stockWatch);
      if(stop)return;
      if(scanRemovedIds.has(listing.id)){outcomes.set(listing.id,'skipped');done++;skipped++;await markDone(listing);return;}
      if(result.status==='blocked')blocked.add(listing.store);
      await apply(listing.id,result,stockOnly,{checkpoint,readMs:!stockOnly&&result.status==='ok'&&state.advanced?.adaptiveTimeouts?Date.now()-started:null,combineStock});attemptedIds.add(listing.id);outcomes.set(listing.id,notVisited?'deferred':Shelf.scanOutcome(find(listing.id)?.l,result,stockOnly));
      if(stockOnly?['in','out'].includes(result.status):find(listing.id)?.l.status==='ok')checked++;else failed++;
      done++;await report(done===total?'Checks finished':'Checking next eligible listing…');
      if(state.performance?.profile==='legacy'&&done<total&&!blocked.has(listing.store))await sleep(250);return result;
    }
    const profile=state.performance?.profile||'legacy',paced=profile!=='legacy';
    const workers=state.foregroundScans||stockOnly?1:paced?Shelf.pacingPolicy('https://example.com',profile).limit:state.advanced?.workers||1;
    const exclusive=l=>Shelf.pacingPolicy(l.url,profile).exclusive;
    const gapUntil=new Map();let pressure=0,clean=0;
    async function pass(items){
      const pending=[...items],active=new Map();
      const host=l=>Shelf.retailerKey(l.url);
      while((pending.length||active.size)&&!stop){
        const now=Date.now();
        // Long cooldowns are deferred, not retried during the same run.
        if(paced)for(let i=pending.length-1;i>=0;i--){const l=pending[i],c=pacingData[host(l)];if(c?.until>now&&c.until-now>15000){pending.splice(i,1);outcomes.set(l.id,'deferred');done++;skipped++;if(!deferredOnly&&scheduled&&!stockOnly&&state.retryFailed)await deferListing(l,c.until);if(!deferredOnly)await markDone(l);await report('Retailer cooldown · listing deferred');}}
        const limit=profile==='adaptive'?Math.max(1,Math.min(workers,2+Math.floor(clean/5)-pressure)):workers;
        let launched=false;
        while(pending.length&&active.size<limit&&!stop){
          if([...active.values()].some(x=>x.exclusive))break;
          const i=pending.findIndex(l=>!active.has(host(l))&&(!paced||Math.max(gapUntil.get(host(l))||0,retailerReady(host(l)))<=Date.now()));
          if(i<0)break;
          const l=pending[i],key=host(l),solo=exclusive(l);
          if(solo&&active.size)break;
          pending.splice(i,1);
          const job=checkOne(l).then(async result=>{
            if(paced&&result){if(result.status==='blocked'||result.errorReason==='timeout'){pressure=Math.min(2,pressure+1);clean=0;}else if(result.status==='ok'||['in','out','unavailable'].includes(result.status)){clean++;if(clean%5===0)pressure=Math.max(0,pressure-1);}
              await rememberCooldown(key,result,l.url,profile);if(deferredOnly){delete deferredChecks[l.id];if(result.status==='blocked'){for(const id of Object.keys(deferredChecks)){const f=find(id);if(f&&Shelf.retailerKey(f.l.url)===key)delete deferredChecks[id];}}await persistPacing();}else if(scheduled&&!stockOnly&&state.retryFailed&&pacingData[key]?.until>Date.now())await deferListing(l,pacingData[key].until);else if(deferredChecks[l.id]){delete deferredChecks[l.id];await persistPacing();}}
            return {key};
          }).catch(error=>({key,error})).finally(()=>{gapUntil.set(key,Date.now()+(paced?Shelf.pacingPolicy(l.url,profile).gap:0));});
          active.set(key,{job,exclusive:solo});launched=true;
          if(solo)break;
        }
        if(active.size){
          const result=await Promise.race([...active.values()].map(x=>x.job));active.delete(result.key);if(result.error){await Promise.allSettled([...active.values()].map(x=>x.job));throw result.error;}
        }else if(pending.length&&!launched){
          const next=Math.min(...pending.map(l=>Math.max(gapUntil.get(host(l))||0,retailerReady(host(l)))));
          await sleep(Math.max(100,Math.min(1000,next-Date.now())));
        }
      }
      if(active.size)await Promise.allSettled([...active.values()].map(x=>x.job));
    }
    await pass(list);
    if(!stop&&!stockOnly&&scheduled&&state.retryFailed){
      const retry=list.filter(l=>(!paced||!pacingData[Shelf.retailerKey(l.url)]||pacingData[Shelf.retailerKey(l.url)].until<=Date.now())&&find(l.id)?.l.status==='error'&&find(l.id)?.l.errorReason!=='not-found'&&!find(l.id)?.l.error?.startsWith('Website access missing'));
      for(const l of retry)retryIds.add(l.id);total+=retry.length;
      await pass(retry);
    }

  }catch(e){runFailed=true;await browser.storage.local.set({runError:e.message});}
  finally{
    try{
    const notices=scanNotices||[];scanNotices=null;
    // One read-failure notice per completed scan, after retries have settled.
    // Stock unavailability is not a read failure; recovered retries stay quiet.
    const issues=stockOnly?[]:Array.from(attemptedIds).map(id=>find(id)).filter(f=>f&&!f.g.paused&&['error','blocked'].includes(f.l.status));
    if(!stop&&!runFailed&&issues.length&&state.notifications&&state.notifyScanFailures!==false){
      const names=Array.from(new Set(issues.map(f=>Shelf.stores.find(s=>s.id===f.l.store)?.name||f.l.store)));
      const blocked=issues.some(f=>f.l.status==='blocked');
      await alert('Game Shelf · '+issues.length+' price check'+(issues.length===1?'':'s')+' need attention',names.slice(0,3).join(', ')+(names.length>3?' and '+(names.length-3)+' more':'')+'. '+(blocked?'A store requested verification. Open the affected listing in Firefox, complete any check, then Retry failed.':'Open the grid to see the errors and Retry failed.')+' Last known prices were kept.');
    }
    if(notices.length){
      await mutate(()=>{state.lastSummary={at:scanStartedAt,partial:stop||runFailed,inProgress:false,items:notices.slice(-500).map(({title,message,listing})=>({title,message,...(listing?{listingId:listing.listingId,url:listing.url,cents:listing.cents,currency:listing.currency}:{})}))};});
      if(state.notifications&&state.notificationMode==='summary'){
        const ok=await alert('Game Shelf · '+notices.length+' alert'+(notices.length===1?'':'s')+(stop||runFailed?' · partial scan':''),notices.slice(0,3).map(n=>n.title+' — '+n.message).join('\n')+(notices.length>3?'\nOpen the grid to see all alerts.':''));
        if(!ok)await mutate(()=>{for(const n of notices){const f=n.target&&find(n.target.listingId);if(f&&JSON.stringify(f.g.targetPrice)===JSON.stringify(n.target.target))f.l.targetReached=false;}});
      }
    }
    }finally{
      await closeScanWindow();
      try{
        await mutate(()=>{
          const finishedAt=Date.now();
          state.lastCheck={startedAt,finishedAt,durationMs:Math.max(0,finishedAt-startedAt),partial:stop||runFailed};
          state.scanStats||={};const kind=stockOnly?"stock":deferredOnly?"retry":priorityOnly?"priority":gameId||listingId?"single":"full";state.scanStats[kind]={...state.lastCheck,checked,failed,skipped,outcomes:outcomeSummary()};state.scanJournal=Shelf.journalEntries([{...state.scanStats[kind],kind},...(state.scanJournal||[])]);
          if(state.advanced?.resume&&!deferredOnly&&!priorityOnly&&!stockOnly&&!gameId&&!listingId&&!failedOnly&&!runFailed)delete state.scanCheckpoint;
          if(scheduled&&stockOnly&&state.nextStockDue===stockDueAtStart){
            state.nextStockDue=Shelf.nextScheduled(finishedAt,state.stockPlan,stockDueAtStart);
          }
          if(!stockOnly){
            if(done)state.scanAverageMs=(finishedAt-startedAt)/done;
            if(!deferredOnly&&!priorityOnly&&!gameId&&!listingId)state.lastRun=finishedAt;
            if(scheduled&&!deferredOnly)state.nextDue=Shelf.nextScheduled(finishedAt,state.scanPlan);
          }
        });
      }finally{
        running=false;
        await report(runFailed?'Checks interrupted':stop?'Checks stopped':total?'Checks finished':'No listings to check');
        await schedule();
      }
    }
}
}
// Keep any tabs the user moved into the scan window; remove only our anchor.
async function closeScanWindow(){
  const id=scanWindowId,anchor=scanAnchorId;if(boundsTimer!=null&&typeof clearInterval==='function')clearInterval(boundsTimer);boundsTimer=null;await saveScanBounds(id);scanWindowId=null;scanAnchorId=null;
  if(id==null)return;
  try {
    const tabs=await browser.tabs.query({windowId:id});
    if(tabs.every(t=>t.id===anchor))await browser.windows.remove(id);
    else if(anchor!=null)await browser.tabs.remove(anchor).catch(()=>{});
  } catch(e) { /* The user may already have closed the window. */ }
}
browser.windows.onRemoved.addListener(id=>{if(id===scanWindowId){stop=true;if(boundsTimer!=null&&typeof clearInterval==="function")clearInterval(boundsTimer);boundsTimer=null;scanWindowId=null;scanAnchorId=null;}});
async function schedulePriority(){await ready;if(state.advanced?.priorityHours||state.extras?.stockPriority||Shelf.hasExtraSchedule(state)||(state.performance?.profile!=='legacy'&&state.performance?.dynamic))browser.alarms.create("shelf-priority",{periodInMinutes:60});else await browser.alarms.clear("shelf-priority");}
async function schedule(){
  await ready;await loadPacing();
  const retryDue=state.performance?.profile!=='legacy'&&state.retryFailed&&state.scanPlan?.mode!=='manual'?Object.entries(deferredChecks).map(([id,e])=>{const f=find(id);return f&&!f.g.paused&&!f.g.collection?.owned&&!f.g.collection?.archived?Math.max(e.due,retailerReady(Shelf.retailerKey(f.l.url))):null;}).filter(Number.isFinite):[];
  if(retryDue.length)browser.alarms.create('shelf-deferred',{when:Math.max(Date.now()+1000,Math.min(...retryDue))});else await browser.alarms.clear('shelf-deferred');
  for(const [name,due] of [['shelf-schedule',state.nextDue],['shelf-stock-schedule',state.nextStockDue]]){
    if(due==null)await browser.alarms.clear(name);
    else browser.alarms.create(name,{when:Math.max(Date.now()+1000,due)});
  }
}
// Recover a missed one-shot alarm while Firefox stays open.
function checkOverdueSchedule(){
  if(!state||running||discovering)return false;
  const now=Date.now();
  if(state.nextDue!=null&&state.nextDue<=now){
    checkAll(true);
    return true;
  }
  if(state.nextStockDue!=null&&state.nextStockDue<=now){
    checkAll(true,null,null,false,true);
    return true;
  }
  return false;
}
browser.alarms.onAlarm.addListener(a=>{
  if(a.name==='shelf-schedule-recovery')checkOverdueSchedule();
  if(a.name==='shelf-schedule'&&state?.nextDue!=null&&state.nextDue<=Date.now())checkAll(true);
  if(a.name==='shelf-stock-schedule'&&state?.nextStockDue!=null&&state.nextStockDue<=Date.now()){if(state.performance?.profile!=='legacy'&&state.performance?.combine&&state.nextDue!=null&&state.nextDue<=Date.now())checkAll(true);else checkAll(true,null,null,false,true);}
  if(a.name==='shelf-priority'&&!running&&!discovering){if(state.extras?.stockPriority&&Shelf.scanListings(state,{priorityOnly:true,stockOnly:true}).length)checkAll(false,null,null,false,true,true);else if((state.advanced?.priorityHours||state.performance?.dynamic||Shelf.hasExtraSchedule(state))&&Shelf.scanListings(state,{priorityOnly:true}).length)checkAll(false,null,null,false,false,true);}
  if(a.name==='shelf-deferred'&&!running&&!discovering&&state.performance?.profile!=='legacy'&&state.retryFailed&&state.scanPlan?.mode!=='manual')checkAll(false,null,null,false,false,false,true);
  if(a.name==='shelf-fx')refreshRates(true);
  if(a.name==='shelf-backup')writeBackup();
});
browser.notifications.onClicked.addListener(()=>openShelf());
async function saveStore(input){
        const s=Shelf.customStore(input);
        if(!await browser.permissions.contains({origins:['https://'+s.host+'/*']}))throw Error('Allow this website in Firefox first.');
        const existing=Shelf.stores.find(x=>(x.host===s.host || 'www.'+x.host===s.host) && (x.pathPrefix||'')===(s.pathPrefix||''));
        if(existing){
          if(state.hiddenStores.includes(existing.id)){
            state.hiddenStores=state.hiddenStores.filter(id=>id!==existing.id);
            state.storeOverrides[existing.id]={name:s.name,region:s.region,currency:s.currency,pathPrefix:existing.pathPrefix||''};
            Shelf.configureStores(state.customStores,state.storeOverrides);
          }
          return {ok:true};
        }
        const proposed=[...state.customStores,s];
        try{Shelf.configureStores(proposed,state.storeOverrides);if(state.games.some(g=>g.listings.some(l=>Shelf.identify(l.url).id!==l.store)))throw Error('This region path would move existing listings to a different store. Remove those listings first or choose a different path.');}
        catch(e){Shelf.configureStores(state.customStores,state.storeOverrides);throw e;}
        state.customStores=proposed;return {ok:true};
}
// The background owns the pending request so closing the popup cannot lose it.
async function finishPendingStore(){
  return mutate(async()=>{
    const pending=state.pendingStore;if(!pending)return state.storeAddStatus?.error?{error:state.storeAddStatus.message}:{ok:true};
    if(Date.now()-pending.at>10*60000){delete state.pendingStore;return {ok:true};}
    if(!await browser.permissions.contains({origins:['https://'+pending.store.host+'/*']}))return {pending:true};
    try{await saveStore(pending.store);state.storeAddStatus={at:Date.now(),message:'Store added: '+pending.store.name};}
    catch(e){state.storeAddStatus={at:Date.now(),message:e.message,error:true};}
    delete state.pendingStore;return {ok:!state.storeAddStatus.error,error:state.storeAddStatus.error?state.storeAddStatus.message:undefined};
  });
}
browser.permissions.onAdded?.addListener(()=>{attachDownloadListener();finishPendingStore();});
let backupRotationQueue=Promise.resolve();
async function rememberCompletedBackup(item,info){
  if(!state.extras?.backupKeep||!browser.downloads?.removeFile||!Number.isInteger(item.id)||!info.filename||typeof item.filename!=='string')return;
  const name=String(info.filename).replace(/\\/g,'/');
  if(!/^.+\/game-shelf-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z\.json$/.test(name)||!item.filename.replace(/\\/g,'/').endsWith('/'+name))return;
  backupRotationQueue=backupRotationQueue.catch(()=>{}).then(async()=>{
    const {managedBackups=[]}=await browser.storage.local.get('managedBackups');
    const entries=[{id:item.id,filename:item.filename,at:Date.now()},...managedBackups.filter(x=>x.id!==item.id)].slice(0,200);
    await browser.storage.local.set({managedBackups:entries});
    const keep=state.extras?.backupKeep;if(!keep)return;
    const retained=[];
    for(const [i,e] of entries.entries()){
      if(i<keep){retained.push(e);continue;}
      try{const [current]=await browser.downloads.search({id:e.id});if(!current||current.state!=='complete'||current.filename!==e.filename)continue;await browser.downloads.removeFile(e.id);}catch{retained.push(e);}
    }
    await browser.storage.local.set({managedBackups:retained});
  });
  await backupRotationQueue;
}
function ntfyEndpoint(value){
  const u=new URL(String(value||'').trim());if(u.origin!=='https://ntfy.sh'||u.username||u.password||u.search||u.hash||!/^\/[A-Za-z0-9_-]{10,64}$/.test(u.pathname))throw Error('Use an unguessable ntfy.sh topic URL (10–64 letters, digits, underscores or hyphens).');
  return u.href;
}
async function sendNtfy(title,message,force=false){
  if(!force&&!state.extras?.externalAlerts)return;
  const {ntfyURL}=await browser.storage.local.get('ntfyURL');if(!ntfyURL){if(force)throw Error('Connect a topic first.');return;}
  const url=ntfyEndpoint(ntfyURL);if(!await browser.permissions.contains({origins:['https://ntfy.sh/*']}))throw Error('Allow ntfy.sh first.');
  const c=new AbortController(),timer=setTimeout(()=>c.abort(),8000);
  try{const r=await fetch(url,{method:'POST',body:String(title+'\n'+message).slice(0,2000),headers:{'Content-Type':'text/plain; charset=utf-8'},credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',signal:c.signal});if(!r.ok)throw Error('ntfy returned HTTP '+r.status);}finally{clearTimeout(timer);}
}
let backupBusy=false;
async function writeBackup(force=false){
  await ready;if(backupBusy)return {error:'A backup is already running.'};
  backupBusy=true;
  try{
  const config=Shelf.validBackupSettings(state.backup);
  if(!force&&!config.enabled)return {ok:true};
  if(!await browser.permissions.contains({permissions:['downloads']}))return {error:'Allow backup downloads in Backup settings first.'};
  const {backupStatus={}}=await browser.storage.local.get('backupStatus');
  if(backupStatus.status==='Saving'&&backupStatus.id!=null){const [active]=await browser.downloads.search({id:backupStatus.id});if(active?.state==='in_progress')return {error:'A backup is still downloading.'};await finishBackupDownload(active);if(!force&&active?.state==='complete')return {ok:true};}
  const interval=(config.frequency==='weekly'?7:1)*86400000;
  if(!force&&Date.now()-(backupStatus.completedAt||0)<interval)return {ok:true};
  if(!await browser.permissions.contains({permissions:['downloads']}))return {error:'Allow backup downloads in Backup settings first.'};
  attachDownloadListener();let url;
  try{
    const snapshot=JSON.parse(JSON.stringify(state));delete snapshot.pendingStore;delete snapshot.storeAddStatus;delete snapshot.scanCheckpoint;delete snapshot.bulkUndo;if(snapshot.extras){snapshot.extras.externalAlerts=false;snapshot.extras.backupKeep=0;}Shelf.validateBackup(snapshot);
    const stamp=new Date().toISOString().replace(/[:.]/g,'-');
    const filename=config.folder+'/game-shelf-'+stamp+'.json';
    url=URL.createObjectURL(new Blob([JSON.stringify(snapshot,null,2)],{type:'application/json'}));
    const id=await browser.downloads.download({url,filename,saveAs:false,conflictAction:'uniquify'});
    await browser.storage.local.set({backupStatus:{...backupStatus,id,filename,status:'Saving',attemptAt:Date.now()}});
    // Inspect completion after registering the ID to cover very fast downloads too.
    const [item]=await browser.downloads.search({id});await finishBackupDownload(item);
    return {ok:true};
  }catch(e){await browser.storage.local.set({backupStatus:{...backupStatus,status:'Failed: '+e.message}});return {error:e.message};}
  finally{if(url)setTimeout(()=>URL.revokeObjectURL(url),60000);}
  }finally{backupBusy=false;}
}
async function finishBackupDownload(item){
  if(!item)return;const {backupStatus}=await browser.storage.local.get('backupStatus');if(backupStatus?.id!==item.id)return;
  if(item.state==='complete'){await browser.storage.local.set({backupStatus:{...backupStatus,status:'Saved',completedAt:Date.now()}});await rememberCompletedBackup(item,backupStatus).catch(()=>{});}
  else if(item.state==='interrupted')await browser.storage.local.set({backupStatus:{...backupStatus,status:'Failed: '+(item.error||'download interrupted')}});
}
let downloadListenerAttached=false;
function attachDownloadListener(){if(downloadListenerAttached||!browser.downloads?.onChanged)return;downloadListenerAttached=true;
  browser.downloads.onChanged.addListener(async delta=>{if(!delta.state)return;const {backupStatus}=await browser.storage.local.get('backupStatus');if(backupStatus?.id===delta.id){const [item]=await browser.downloads.search({id:delta.id});await finishBackupDownload(item);}});
}
attachDownloadListener();

browser.runtime.onMessage.addListener((m,sender)=>{
  // Only this extension's own UI can change the watchlist.
  if(!sender.url?.startsWith(browser.runtime.getURL('')))return;
  return (async()=>{
    await ready;
    switch(m.type){
      case 'stageStore':await mutate(()=>{state.pendingStore={store:Shelf.customStore(m.store),at:Date.now()};delete state.storeAddStatus;});return await finishPendingStore();
      case 'finishStore':return await finishPendingStore();
      case 'cancelStore':return await mutate(()=>{delete state.pendingStore;return {ok:true};});
      case 'targetPrice':return await mutate(()=>{
        const g=state.games.find(g=>g.id===m.id);if(!g)throw Error('Product no longer exists.');
        if(m.cents==null)delete g.targetPrice;
        else{if(!Number.isSafeInteger(m.cents)||m.cents<0||!Shelf.validCurrency(m.currency))throw Error('Enter a valid non-negative target price.');g.targetPrice={cents:m.cents,currency:m.currency,...(m.delivered===true?{delivered:true}:{})};}
        for(const l of g.listings)delete l.targetReached;return {ok:true};
      });
      case 'ntfySettings':{const url=m.url?ntfyEndpoint(m.url):'';if(url&&!await browser.permissions.contains({origins:['https://ntfy.sh/*']}))throw Error('Allow ntfy.sh first.');await browser.storage.local.set({ntfyURL:url});await mutate(()=>{state.extras=Shelf.extrasSettings({...state.extras,externalAlerts:!!url&&m.enabled===true});});return {ok:true};}
      case 'ntfyTest':await sendNtfy('Game Shelf test','External notifications are connected.',true);return {ok:true};
      case 'ntfyStatus':{const r=await browser.storage.local.get('ntfyURL');return {configured:!!r.ntfyURL};}
      case 'extrasSettings':{const r=await mutate(()=>{const previous=state.extras||{};state.extras=Shelf.extrasSettings({...m.settings,externalAlerts:previous.externalAlerts});if(previous.shippingCountry!==state.extras.shippingCountry){for(const g of state.games)for(const l of g.listings)if(l.shippingAuto){l.shippingCents=null;l.shippingAuto=false;delete l.shippingCountry;}}return {ok:true};});await schedulePriority();return r;}
      case 'discoverProduct':return await discoverProduct(m.id,String(m.query||'').trim().slice(0,250));
      case 'bulkCollection':return await mutate(()=>{if(running)throw Error('Stop scanning before bulk editing.');const ids=new Set(Array.isArray(m.ids)?m.ids:[]);const affected=state.games.filter(g=>ids.has(g.id));state.bulkUndo=affected.map(g=>({id:g.id,collection:g.collection||{},paused:!!g.paused}));for(const g of affected){const c=Shelf.collectionSettings(g.collection);if(typeof m.owned==='boolean')c.owned=m.owned;if(typeof m.archived==='boolean')c.archived=m.archived;if([0,1,2].includes(m.priority))c.priority=m.priority;g.collection=c;}return {ok:true,count:affected.length};});
      case 'undoBulkCollection':return await mutate(()=>{if(running)throw Error('Stop scanning first.');for(const x of state.bulkUndo||[]){const g=state.games.find(g=>g.id===x.id);if(g){g.collection=Shelf.collectionSettings(x.collection);g.paused=x.paused;}}delete state.bulkUndo;return {ok:true};});
      case 'suggestStoreRules':{if(running||discovering)throw Error('Finish the current scan first.');const s=ruleStore(m.storeId);if(!allowedCustomRules(s))throw Error('This store uses its protected reader.');const t=await browser.tabs.get(m.tabId),url=Shelf.canonical(t.url);if(Shelf.identify(url).id!==s.id)throw Error('Choose a product page from this exact retailer.');if(!await browser.permissions.contains({origins:[new URL(url).origin+'/*']}))throw Error('Allow website access first.');await inject(t.id);const [suggestions]=await browser.tabs.executeScript(t.id,{code:'GameShelfReader.suggestRules(location.href,'+JSON.stringify(s.currency)+')'});if(!Shelf.sameListingURL((await browser.tabs.get(t.id)).url,url))throw Error('Product page changed during preview.');return {ok:true,suggestions:Array.isArray(suggestions)?suggestions.slice(0,8):[]};}
      case 'previewStorePage':{if(running||discovering)throw Error('Finish the current scan first.');const s=ruleStore(m.storeId),t=await browser.tabs.get(m.tabId),url=Shelf.canonical(t.url);if(Shelf.identify(url).id!==s.id)throw Error('Choose an open page from this exact retailer.');if(!await browser.permissions.contains({origins:[new URL(url).origin+'/*']}))throw Error('Allow website access first.');await inject(t.id);const [reading]=await browser.tabs.executeScript(t.id,{code:'GameShelfReader.read("",location.href,'+JSON.stringify(s.currency)+',[],'+JSON.stringify({country:state.extras?.shippingCountry||'',autoShipping:false,rules:(state.storeTools?.[s.id]?.rules||[]).filter(r=>r.enabled).map(r=>({...Shelf.ruleSpec(r),enabled:true}))})+')'});if(!Shelf.sameListingURL((await browser.tabs.get(t.id)).url,url))throw Error('Product page changed during preview.');return {ok:true,reading};}
      case 'testStoreRule':return await testStoreRule(m);
      case 'approveStoreRule':return await approveStoreRule(m);
      case 'storeToolSettings':return await mutate(()=>{if(running||discovering)throw Error('Finish the current scan first.');const s=ruleStore(m.storeId),old=Shelf.storeTools(state.storeTools?.[s.id],s);if(m.search&& !Shelf.searchTemplate(m.search,s))throw Error('Search template must be HTTPS on this retailer and contain exactly one {query}.');state.storeTools||={};state.storeTools[s.id]=Shelf.storeTools({...old,search:m.search,delivery:m.delivery},s);if(m.country!==undefined){if(m.country&&!/^[A-Z]{2}$/.test(m.country))throw Error('Choose a valid country code.');if(state.extras?.shippingCountry!==m.country)for(const g of state.games)for(const l of g.listings)if(l.shippingAuto){l.shippingCents=null;l.shippingAuto=false;delete l.shippingCountry;}state.extras=Shelf.extrasSettings({...state.extras,shippingCountry:m.country});}return {ok:true};});
      case 'toggleStoreRule':return await mutate(()=>{if(running||discovering)throw Error('Finish the scan first.');const s=ruleStore(m.storeId),old=Shelf.storeTools(state.storeTools?.[s.id],s);const rule=old.rules.find(r=>Shelf.ruleKey(r)===m.key);if(!rule)throw Error('Rule no longer exists.');if(m.enabled&&rule.evidence.length<2)throw Error('Retest this rule on two product pages.');if(m.enabled){if(m.exclusive)for(const x of old.rules)x.enabled=x===rule;else rule.enabled=true;}else rule.enabled=false;state.storeTools[s.id]=old;return {ok:true};});
      case 'productImageSettings':return await mutate(()=>{state.showProductImages=m.enabled===true;return {ok:true};});
      case 'listingIdentity':return await mutate(()=>{if(running)throw Error('Finish the scan first.');const f=find(m.id);if(!f)throw Error('Listing no longer exists.');if(m.clear===true){f.l.identity={};f.l.identityLocked=false;}else{if(m.locked&&!Object.keys(Shelf.identityFields(f.l.identity)).length)throw Error('Refresh this listing to detect a product identity first.');f.l.identityLocked=m.locked===true;}return {ok:true};});
      case 'simpleScanSettings':{const r=await mutate(()=>{if(running||discovering)throw Error('Finish the current scan first.');Shelf.scanProfileSettings(state,m.profile,{performance:m.performance,advanced:m.advanced,retryFailed:m.retryFailed,foregroundScans:m.foregroundScans,learnPrices:m.learnPrices});return {ok:true};});await schedulePriority();await schedule();return r;}
      case 'performanceSettings':{const r=await mutate(()=>{if(running||discovering)throw Error('Finish the current scan first.');state.performance=Shelf.performanceSettings(m.settings);return {ok:true};});await schedulePriority();await schedule();return r;}
      case 'resetScanWindow':if(running)throw Error('Finish the scan before resetting its position.');await browser.storage.local.remove('scanWindowBounds');scanBounds=null;return {ok:true};
      case 'advancedSettings':{const r=await mutate(()=>{if(running)throw Error('Stop scanning before changing scanner settings.');state.advanced=Shelf.advancedSettings(m.settings);return {ok:true};});await schedulePriority();return r;}
      case 'mergeHistory':if(running)throw Error('Stop scanning before merging history.');if(!Array.isArray(m.backups)||m.backups.length>25)throw Error('Choose up to 25 backups.');return await mutate(()=>({ok:true,...Shelf.mergeHistory(state,m.backups)}));
      case 'collectionSettings':{const r=await mutate(()=>{const g=state.games.find(g=>g.id===m.id);if(!g)throw Error('Product no longer exists.');g.collection=Shelf.collectionSettings({...g.collection,...m.settings});return {ok:true};});await schedulePriority();return r;}
      case 'budgetSettings':return await mutate(()=>{state.budgets=Shelf.budgetSettings(m.budgets);return {ok:true};});
      case 'trackingSettings':return await mutate(()=>{
        if(m.notificationMode!==undefined){if(!['individual','summary'].includes(m.notificationMode))throw Error('Choose a notification style.');state.notificationMode=m.notificationMode;}
        for(const key of ['stockAlerts','stockWatchAlerts','outOfStockAlerts','retryFailed','compareDelivered','notifyScanFailures','foregroundScans','learnPrices'])if(m[key]!==undefined)state[key]=!!m[key];
        return {ok:true};
      });
      case 'pauseProduct':return await mutate(()=>{const g=state.games.find(g=>g.id===m.id);if(!g)throw Error('Product no longer exists.');g.paused=!!m.paused;return {ok:true};});
      case 'listingDetails':return await mutate(()=>{
        const f=find(m.id);if(!f)throw Error('Listing no longer exists.');
        if(m.shippingCents!=null&&!Shelf.validCost(m.shippingCents))throw Error('Enter a valid delivery cost.');
        f.l.details=String(m.details||'').trim().slice(0,160);f.l.shippingAuto=false;f.l.shippingCents=m.shippingCents;f.l.shippingCurrency=f.l.currency;
        if(typeof m.stockWatch==='boolean')f.l.stockWatch=m.stockWatch;
        return {ok:true};
      });
      case 'notifyIncreases':return await mutate(()=>{state.notifyIncreases=!!m.enabled;return {ok:true};});
      case 'theme':return await mutate(()=>{state.theme=Shelf.validTheme(m.theme);return {ok:true};});
      case 'backupSettings':return await mutate(async()=>{const config=Shelf.validBackupSettings(m.config);if(config.enabled&&!await browser.permissions.contains({permissions:['downloads']}))throw Error('Allow downloads to enable automatic backups.');state.backup=config;return {ok:true};});
      case 'backupNow':return await writeBackup(true);
      case 'backupStatus':return await browser.storage.local.get('backupStatus');
      case 'help':await browser.tabs.create({url:browser.runtime.getURL('help.html')});return {ok:true};

      case 'moveStore':return await mutate(()=>{
        const ids=Shelf.visibleStores(state).map(s=>s.id),at=ids.indexOf(m.id),to=at+(m.direction===-1?-1:1);
        if(at>=0&&to>=0&&to<ids.length){[ids[at],ids[to]]=[ids[to],ids[at]];state.storeOrder=ids;}return {ok:true};
      });
      case 'refreshRates':return await refreshRates(true);
      case 'productSort':return await mutate(()=>{if(!Shelf.validSort(m.value))throw Error('Choose a valid sort order.');state.productSort=m.value;return {ok:true};});
      case 'scheduleSettings':{
        const plan=Shelf.validateSchedule(m.plan,m.stockOnly===true);
        await mutate(()=>{
          const due=Shelf.nextScheduled(Date.now(),plan);
          if(m.stockOnly){state.stockPlan=plan;state.nextStockDue=due;}
          else{state.scanPlan=plan;state.scanTime=plan.times[0]||'22:00';state.scheduleVersion=4;state.nextDue=due;}
        });
        await schedule();return {ok:true};
      }
      case 'internationalSettings':{
        if(!Shelf.validCurrency(m.baseCurrency)||!['auto','manual'].includes(m.fxMode))throw Error('Choose a currency and rate mode.');
        const rates={};
        for(const [currency,value] of Object.entries(m.rates||{})){
          if(!Shelf.validCurrency(currency)||!Number.isFinite(value)||value<=0)throw Error('Each custom rate must be a positive number.');
          rates[currency]={value,at:Date.now(),source:'override'};
        }
        await mutate(()=>{if(state.baseCurrency!==m.baseCurrency){state.exchangeRates={};state.fxUpdatedAt=null;state.fxAttemptAt=null;}state.baseCurrency=m.baseCurrency;state.fxMode=m.fxMode;state.manualRates=rates;state.fxError='';});
        if(m.fxMode==='auto')refreshRates(true);return {ok:true};
      }
      case 'editStore':return await mutate(()=>{
        if(running)throw Error('Stop the scan before editing stores.');
        const old=Shelf.stores.find(s=>s.id===m.id);if(!old)throw Error('Store no longer exists.');
        const name=String(m.name||'').trim().slice(0,60),region=String(m.region||'').trim().slice(0,60);
        if(!name||!Shelf.validCurrency(m.currency))throw Error('Enter a name and valid currency.');
        // Existing host/path identity stays stable so saved selectors and histories stay attached.
        const details={name,region,currency:m.currency,pathPrefix:old.pathPrefix||''};
        if(old.custom)Object.assign(state.customStores.find(s=>s.id===old.id),details);
        else state.storeOverrides[old.id]=details;
        Shelf.configureStores(state.customStores,state.storeOverrides);return {ok:true};
      });
      case 'listingCurrency':return await mutate(()=>{
        if(running)throw Error('Stop the scan before changing a listing currency.');
        const found=find(m.id);if(!found||!Shelf.validCurrency(m.currency))throw Error('Choose a valid listing and currency.');
        const l=found.l;if(l.currency!==m.currency){l.history.forEach(h=>{h.currency ||= l.currency;});l.currency=m.currency;l.cents=null;delete l.previous;delete l.changedAt;l.status='pending';l.error='Currency changed — refresh this listing.';}return {ok:true};
      });
      case 'storeColor':return await mutate(()=>{
        if(!Shelf.stores.some(s=>s.id===m.id)||!Shelf.validColor(m.color))throw Error('Choose a valid store colour.');
        state.storeColors[m.id]=m.color;return {ok:true};
      });
      case 'removeStore':return await mutate(()=>{
        if(running)throw Error('Stop the current scan before deleting a store.');
        const store=Shelf.stores.find(s=>s.id===m.id);if(!store)throw Error('Store no longer exists.');
        for(const g of state.games)g.listings=g.listings.filter(l=>l.store!==m.id);
        for(const e of state.events)if(e.store===m.id&&!e.storeName)e.storeName=store.name;
        if(store.custom){state.customStores=state.customStores.filter(s=>s.id!==m.id);delete state.storeColors[m.id];Shelf.configureStores(state.customStores,state.storeOverrides);}
        else if(!state.hiddenStores.includes(m.id))state.hiddenStores.push(m.id);
        return {ok:true};
      });
      case 'restoreStore':return await mutate(()=>{
        if(!Shelf.stores.slice(0,5).some(s=>s.id===m.id))throw Error('Unknown built-in store.');
        state.hiddenStores=state.hiddenStores.filter(id=>id!==m.id);return {ok:true};
      });
      case 'addStore':return await mutate(()=>saveStore(m.store));
      case 'clearPriceRules':return await mutate(()=>{state.sitePriceRules=[];return {ok:true};});
      case 'state':return {state,running,listingUndoTokens:Array.from(listingUndo.keys())};
      case 'dismissListingUndo':return await mutate(()=>{listingUndo.clear();return {ok:true};});
      case 'open':await openShelf();return {ok:true};
      case 'read':{
        const t=await browser.tabs.get(m.tabId);Shelf.canonical(t.url);
        const {picked}=await browser.storage.local.get('picked');
        const url=Shelf.canonical(t.url),existing=state.games.flatMap(g=>g.listings).find(l=>Shelf.sameListingURL(l.url,url));
        const selector=m.automatic?'':picked?.url&&Shelf.sameListingURL(picked.url,url)?picked.selector:(existing?.selector||'');
        return {reading:await readTab(m.tabId,selector,existing?.currency),selector};
      }
      case 'pick':{
        const t=await browser.tabs.get(m.tabId),url=Shelf.canonical(t.url);
        (async()=>{
          await prepareShoptoCurrency(t.id);
          const current=await browser.tabs.get(t.id);if(Shelf.shoptoProduct(t.url)&&(current.status!=='complete'||current.url!==t.url)){await browser.storage.local.set({pickerError:'ShopTo is switching to euros. Wait for the page to load, then choose the price.'});return;}
          await inject(t.id);
          const existing=state.games.flatMap(g=>g.listings).find(l=>Shelf.sameListingURL(l.url,url));
          const [pick]=await browser.tabs.executeScript(t.id,{code:`GameShelfReader.pick(${JSON.stringify(existing?.currency||null)},${state.learnPrices!==false})`});
          if(pick){
            await browser.storage.local.set({picked:{url,...pick}});
            if(pick.learnedSelector)await rememberPriceLayout(url,pick.result.currency,pick.learnedSelector);
          }
        })().catch(e=>browser.storage.local.set({pickerError:e.message}));
        return {ok:true};
      }
      case 'add':{
        const hasShipping=Object.prototype.hasOwnProperty.call(m,'shippingCents');
        if(hasShipping&&m.shippingCents!=null&&(!Shelf.validCost(m.shippingCents)||!Shelf.validCurrency(m.shippingCurrency)))throw Error('Enter a valid delivery cost and currency.');
        const saveShipping=l=>{if(hasShipping){l.shippingAuto=false;l.shippingAuto=false;l.shippingCents=m.shippingCents;l.shippingCurrency=m.shippingCurrency||l.currency;}};
        const saveStockWatch=l=>{if(typeof m.stockWatch==='boolean')l.stockWatch=m.stockWatch;};
        const target=Shelf.canonical(m.url),existing=state.games.flatMap(g=>g.listings).find(l=>Shelf.sameListingURL(l.url,target));
        if(Shelf.identify(target).id==='smyths'&&!Shelf.smythsProduct(target))throw Error('Open the individual Smyths product page before saving it.');
        if(m.selector===''){const {picked}=await browser.storage.local.get('picked');if(picked?.url&&Shelf.sameListingURL(picked.url,target))await browser.storage.local.remove('picked');}
        if(existing){
          await mutate(()=>{const found=find(existing.id);if(found){if(m.selector!==undefined)found.l.selector=String(m.selector||'').slice(0,1000);saveShipping(found.l);saveStockWatch(found.l);}});
          if(m.reading?.url&&Shelf.sameListingURL(m.reading.url,target))await apply(existing.id,m.reading);
          return {ok:true,updated:true};
        }
        return await mutate(()=>{
        const url=Shelf.canonical(m.url),store=Shelf.identify(url);
        if(state.hiddenStores.includes(store.id))throw Error('This store was deleted. Restore it in Manage stores first.');
        if(state.games.some(g=>g.listings.some(l=>Shelf.sameListingURL(l.url,url))))throw Error('This exact listing is already tracked.');
        let g=state.games.find(g=>g.id===m.gameId);
        if(m.gameId && !g)throw Error('That game no longer exists.');
        if(!g){if(!String(m.name||'').trim())throw Error('Enter a game name.');g={category:Shelf.categories.includes(m.category)?m.category:'Games',createdAt:Date.now(),id:crypto.randomUUID(),name:String(m.name).trim().slice(0,200),platform:String(m.platform||'').slice(0,80),listings:[]};}
        const l={id:crypto.randomUUID(),url,store:store.id,currency:store.currency,cents:null,selector:String(m.selector||'').slice(0,1000),history:[],status:'pending'};
        if(m.reading?.url&&Shelf.sameListingURL(m.reading.url,url)){Shelf.record(l,m.reading);Shelf.stockChange(l,{...m.reading,status:l.status});}
        saveShipping(l);
        saveStockWatch(l);
        g.listings.push(l);if(!state.games.some(x=>x.id===g.id))state.games.push(g);
        return {ok:true};
        });
      }
      case 'removeGame':return await mutate(()=>{
        const id=m.id||m.gameId;
        state.games=state.games.filter(g=>g.id!==id);
        for(const [token,saved] of listingUndo){
          if(saved.gameId===id)listingUndo.delete(token);
        }
        return {ok:true};
      });
      case 'quickRemoveListing':return await mutate(()=>{
        const found=find(m.id||m.listingId);if(!found)return {ok:true,removed:false};
        const {g,l}=found,token=crypto.randomUUID();
        listingUndo.set(token,{gameId:g.id,index:g.listings.indexOf(l),listing:JSON.parse(JSON.stringify(l))});
        while(listingUndo.size>100)listingUndo.delete(listingUndo.keys().next().value);
        g.listings=g.listings.filter(item=>item.id!==l.id);if(running)scanRemovedIds.add(l.id);
        return {ok:true,removed:true,token};
      });
      case 'undoRemoveListing':return await mutate(()=>{
        const saved=listingUndo.get(m.token);if(!saved)throw Error('This removal can no longer be undone.');
        const g=state.games.find(g=>g.id===saved.gameId);if(!g)throw Error('The product row was removed. Restore it from a backup if needed.');
        if(!Shelf.stores.some(s=>s.id===saved.listing.store)||(state.hiddenStores||[]).includes(saved.listing.store))throw Error('Restore this store before undoing its listing removal.');
        if(state.games.some(g=>g.listings.some(l=>l.id===saved.listing.id||Shelf.sameListingURL(l.url,saved.listing.url))))throw Error('This listing is already tracked.');
        g.listings.splice(Math.min(saved.index,g.listings.length),0,saved.listing);listingUndo.delete(m.token);
        return {ok:true};
      });
      case 'removeListing':return await mutate(()=>{
        const found=find(m.id||m.listingId);
        if(found&&(!m.gameId||found.g.id===m.gameId)){
          found.g.listings=found.g.listings.filter(l=>l.id!==found.l.id);
          if(running)scanRemovedIds.add(found.l.id);
        }
        return {ok:true};
      });
      case 'rename':return await mutate(()=>{const g=state.games.find(g=>g.id===m.id);if(g && String(m.name||'').trim()){g.name=String(m.name).trim().slice(0,200);g.platform=String(m.platform||'').slice(0,80);g.category=Shelf.categories.includes(m.category)?m.category:(g.category||'Games');}return {ok:true};});
      case 'settings':{
        if(!Shelf.validTime(m.scanTime))throw Error('Choose a valid daily scan time.');
        if(!Number.isSafeInteger(m.notificationThreshold)||m.notificationThreshold<0)throw Error('Enter a non-negative price threshold with up to two decimals.');
        await mutate(()=>{state.notificationThreshold=m.notificationThreshold;});
        await schedule();return {ok:true};
      }
      case 'notifications':return await mutate(()=>{state.notifications=!!m.enabled;return {ok:true};});
      case 'check':if(running||discovering)throw Error('A check is already running.');if(m.gameId&&!state.games.some(g=>g.id===m.gameId))throw Error('Game no longer exists.');if(m.listingId&&!find(m.listingId))throw Error('Listing no longer exists.');if(m.gameId&&m.listingId&&find(m.listingId)?.g.id!==m.gameId)throw Error('Listing does not belong to that game.');for(const l of Shelf.scanListings(state,m)){
        if(!await browser.permissions.contains({origins:[new URL(l.url).origin+'/*']}))throw Error('Website access missing for '+new URL(l.url).hostname+'. Click Refresh and allow access, or use Manage stores → Allow website.');
      }if(running)throw Error('A check is already running.');checkAll(false,m.gameId,m.listingId,!!m.failedOnly,!!m.stockOnly);return {ok:true};
      case 'stop':stop=true;return {ok:true};
      case 'test':return {ok:await alert('Game Shelf · Test alert','Price-change notifications will appear here. Click to open your grid.')};
      case 'import':if(running||discovering)throw Error('Stop the current price check before importing.');return await mutate(()=>{const restored=Shelf.validateBackup(m.data);listingUndo.clear();state=restored;if(["1.0.27","1.0.28","1.0.29","1.0.30"].includes(browser.runtime.getManifest?.().version))Shelf.upgradeScanPreferences(state,false);Shelf.configureStores(state.customStores,state.storeOverrides);schedule();return {ok:true};});
      default:throw Error('Unknown request.');
    }
  })().catch(e=>({error:e.message}));
});
ready.then(async()=>{if(state.advanced?.priorityHours||state.extras?.stockPriority||Shelf.hasExtraSchedule(state)||(state.performance?.profile!=='legacy'&&state.performance?.dynamic))await schedulePriority();finishPendingStore();browser.alarms.create('shelf-backup',{periodInMinutes:60});writeBackup();await progress({running:false,label:'Ready'});browser.alarms.create('shelf-fx',{periodInMinutes:720});browser.alarms.create('shelf-schedule-recovery',{periodInMinutes:2});refreshRates();if(state.advanced?.resume&&state.scanCheckpoint?.ids?.length)checkAll(false);else if(!checkOverdueSchedule())await schedule();});
