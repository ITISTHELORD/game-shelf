/* This Source Code Form is subject to the Mozilla Public License, v. 2.0. */
const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
const event=()=>({addListener(){}});let disk={},handler,clock=Date.now(),created=[],windowRect={left:-1800,top:25,width:1200,height:800,state:'normal'},failSaved=false;const alarms=new Map();
class FakeDate extends Date{constructor(...a){super(...(a.length?a:[clock]));}static now(){return clock;}}
const browser={permissions:{contains:async()=>true},storage:{local:{get:async k=>({[k]:structuredClone(disk[k])}),set:async o=>Object.assign(disk,structuredClone(o)),remove:async k=>delete disk[k]}},runtime:{getURL:p=>'moz-extension://test/'+p,onMessage:{addListener:f=>handler=f}},alarms:{clear:async k=>alarms.delete(k),create:(k,o)=>alarms.set(k,o),onAlarm:event()},notifications:{onClicked:event(),create:async()=>{}},windows:{onRemoved:event(),get:async()=>windowRect,create:async o=>{created.push(o);if(failSaved&&o.left!=null)throw Error('Display gone');return {id:7,tabs:[{id:1}]};},remove:async()=>{}},tabs:{query:async()=>[]}};
const ctx=vm.createContext({browser,URL,Intl,Date:FakeDate,crypto:globalThis.crypto,AbortController,fetch:async()=>{throw Error('offline')},clearTimeout:()=>{},setTimeout:(fn,ms)=>{queueMicrotask(()=>{clock+=ms;fn()});return 1},setImmediate});
for(const f of ['core','background'])vm.runInContext(fs.readFileSync(__dirname+'/../'+f+'.js','utf8'),ctx);
const run=s=>vm.runInContext(s,ctx),send=m=>handler(m,{url:'moz-extension://test/dashboard.html'}),flush=()=>new Promise(r=>setImmediate(r));
(async()=>{
await run('ready');for(let i=0;i<8;i++)await flush();
await send({type:'addStore',store:{host:'amazon.ie',name:'Amazon IE',currency:'EUR'}});
await send({type:'addStore',store:{host:'very.ie',name:'Very',currency:'EUR'}});
await send({type:'addStore',store:{host:'ie.webuy.com',name:'CeX',currency:'EUR'}});
for(const [url,name] of [['https://www.amazon.ie/dp/B0TEST1234','A'],['https://www.very.ie/test/1','B'],['https://ie.webuy.com/product-detail?id=1234','C'],['https://www.amazon.ie/dp/B0TEST5678','D']]){const r=await send({type:'add',url,name});assert(r.ok,r.error);}
await send({type:'performanceSettings',settings:{profile:'adaptive',rememberWindow:true}});
await send({type:'trackingSettings',retryFailed:true});
run("globalThis.visits=[];globalThis.release=null;visit=async l=>{visits.push({game:l.game,at:Date.now()});if(l.game==='A')await new Promise(r=>release=r);return {status:'ok',url:l.url,currency:l.currency,cents:1000,availability:'InStock'}}");
const work=run('checkAll(true)');for(let i=0;i<100&&!ctx.visits.some(x=>x.game==='C');i++)await flush();
assert(ctx.visits.some(x=>x.game==='C'),'fast worker should take the next retailer before slow worker finishes');assert(!ctx.visits.some(x=>x.game==='D'),'same retailer must not overlap');ctx.release();await work;
assert.equal(disk.progress.done,4);assert(ctx.visits.find(x=>x.game==='D').at-ctx.visits.find(x=>x.game==='A').at>=4000);assert(disk.retailerCooldowns['amazon.ie+uk'].gapUntil);
clock+=60000;run("visits=[];visit=async l=>{visits.push({game:l.game,at:Date.now()});return l.game==='A'?{status:'blocked',httpStatus:429,retryAfter:'3600',error:'Rate limit'}:{status:'ok',url:l.url,currency:l.currency,cents:1000,availability:'InStock'}}");
await run('checkAll(true)');assert(!ctx.visits.some(x=>x.game==='D'));assert(disk.retailerCooldowns['amazon.ie+uk'].until>=clock+3500000);assert.equal(Object.keys(disk.deferredPriceChecks).length,2);assert(alarms.has('shelf-deferred'));
run('pacingReady=false;pacingData={};deferredChecks={};visits=[]');await run('checkAll(false)');assert(!ctx.visits.some(x=>x.game==='A'||x.game==='D'),'restart still respects cooldown');
clock=disk.retailerCooldowns['amazon.ie+uk'].until+1000;run('visits=[]');await run('checkAll(false,null,null,false,false,false,true)');assert.equal(ctx.visits.filter(x=>x.game==='A'||x.game==='D').length,1);assert.equal(Object.keys(disk.deferredPriceChecks).length,0,'second restriction cancels deferred retailer retries');
run("scanTabs.set(91,'https://www.amazon.ie/dp/B0TEST1234');onScanHeaders({tabId:92,type:'main_frame',statusCode:429,responseHeaders:[]});onScanHeaders({tabId:91,type:'image',statusCode:429,responseHeaders:[]});");assert.equal(run('httpResults.size'),0);
run("onScanHeaders({tabId:91,type:'main_frame',statusCode:429,responseHeaders:[{name:'Retry-After',value:'60'}]})");assert.equal(run('httpResults.get(91).retryAfter'),'60');
disk.scanWindowBounds={left:-1920,top:50,width:1100,height:700};await run('createScanWindow()');assert.equal(created.at(-1).left,-1920);await run('saveScanBounds(7)');assert.equal(disk.scanWindowBounds.left,-1800);await run('closeScanWindow()');
failSaved=true;await run('createScanWindow()');assert.equal(created.at(-1).left,undefined,'invalid saved position falls back to normal window');await run('closeScanWindow()');
console.log('PASS continuous worker queue, same-retailer spacing, HTTP 429 deferral, persisted cooldown, bounded deferred retry, tracked-tab header isolation, negative monitor position persistence and fallback');
})().catch(e=>{console.error(e);process.exitCode=1;});
