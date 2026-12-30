/* This Source Code Form is subject to the Mozilla Public License, v. 2.0. */
const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
const event=()=>({addListener(){}});let disk={},handler;
const browser={permissions:{contains:async()=>true},storage:{local:{get:async k=>({[k]:structuredClone(disk[k])}),set:async o=>Object.assign(disk,structuredClone(o))}},runtime:{getURL:p=>'moz-extension://test/'+p,onMessage:{addListener:f=>handler=f}},alarms:{clear:async()=>{},create(){},onAlarm:event()},notifications:{onClicked:event(),create:async()=>{}},windows:{onRemoved:event()},tabs:{query:async()=>[]}};
const ctx=vm.createContext({browser,URL,Intl,Date,crypto:globalThis.crypto,AbortController,fetch:async()=>{throw Error('offline')},clearTimeout:()=>{},setTimeout:fn=>{queueMicrotask(fn);return 1},setImmediate});
for(const f of ['core','background'])vm.runInContext(fs.readFileSync(__dirname+'/../'+f+'.js','utf8'),ctx);
const send=m=>handler(m,{url:'moz-extension://test/dashboard.html'}),flush=()=>new Promise(r=>setImmediate(r));
(async()=>{
for(let i=0;i<8;i++)await flush();
await send({type:'addStore',store:{host:'amazon.ie',name:'Amazon IE',currency:'EUR'}});
await send({type:'addStore',store:{host:'very.ie',name:'Very',currency:'EUR'}});
await send({type:'addStore',store:{host:'smythstoys.com',name:'Smyths',currency:'EUR'}});
for(const [url,name] of [['https://www.amazon.ie/dp/B0TEST1234','A'],['https://www.amazon.ie/dp/B0TEST5678','B'],['https://www.very.ie/test/1','C'],['https://www.smythstoys.com/ie/en-ie/test/p/123','D']]){const r=await send({type:'add',url,name});assert(r.ok,r.error);}
await send({type:'advancedSettings',settings:{workers:3,resume:true,adaptiveTimeouts:true}});
vm.runInContext("globalThis.peak=0;globalThis.active=new Set();globalThis.exclusiveOverlap=false;visit=async l=>{const h=new URL(l.url).hostname;if(active.has(h))throw Error('Same host overlap');active.add(h);peak=Math.max(peak,active.size);if(h.includes('smyths')&&active.size>1)exclusiveOverlap=true;await new Promise(r=>setImmediate(r));active.delete(h);return {status:'ok',url:l.url,currency:l.currency,cents:1000,availability:'InStock'}}",ctx);
await vm.runInContext('checkAll(true)',ctx);
assert.equal(ctx.peak,2);assert.equal(ctx.exclusiveOverlap,false);assert.equal(disk.progress.done,4);assert.equal(disk.progress.checked,4);assert.equal(disk.shelf.scanCheckpoint,undefined);assert.equal(disk.shelf.scanStats.full.checked,4);
const g=disk.shelf.games[0];await send({type:'collectionSettings',id:g.id,settings:{owned:true}});await vm.runInContext('checkAll(true)',ctx);assert.equal(disk.progress.total,3);
console.log('PASS distinct-store concurrent scan, same-host exclusion, exclusive verification store, checkpoints and owned item exclusion');
})().catch(e=>{console.error(e);process.exitCode=1;});
