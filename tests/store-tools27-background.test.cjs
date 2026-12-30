/* This Source Code Form is subject to the Mozilla Public License, v. 2.0. */
const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
const event=()=>({addListener(){}});let disk={},handler;const alarms=new Map();
const pages={1:{id:1,url:'https://example.com/products/a'},2:{id:2,url:'https://example.com/products/b'},3:{id:3,url:'https://wrong.example/products/a'}};
let value=1299,baseline=true,deny=false;
const browser={permissions:{contains:async()=>!deny},storage:{local:{get:async k=>({[k]:structuredClone(disk[k])}),set:async o=>Object.assign(disk,structuredClone(o))}},runtime:{getURL:p=>'moz-extension://test/'+p,getManifest:()=>({version:'1.0.27'}),onMessage:{addListener:f=>handler=f}},alarms:{clear:async k=>alarms.delete(k),create:(k,o)=>alarms.set(k,o),onAlarm:event()},notifications:{onClicked:event(),create:async()=>{}},windows:{onRemoved:event()},tabs:{get:async id=>pages[id],query:async()=>[],executeScript:async(id,args)=>{if(args.file||args.code.startsWith('Shelf.configure'))return [];const reading={status:'ok',url:pages[id].url,currency:'EUR',cents:value,identity:{sku:'A'}};if(args.code.startsWith('GameShelfReader.inspectRule'))return [{candidate:reading,baseline:baseline?{...reading,cents:1299}:null}];if(args.code.startsWith('GameShelfReader.read'))return [reading];return [];}}};
const ctx=vm.createContext({browser,URL,Intl,Date,crypto:globalThis.crypto,AbortController,fetch:async()=>{throw Error('offline')},clearTimeout:()=>{},setTimeout:fn=>{queueMicrotask(fn);return 1},setImmediate});
for(const f of ['core','background'])vm.runInContext(fs.readFileSync(__dirname+'/../'+f+'.js','utf8'),ctx);
const send=m=>handler(m,{url:'moz-extension://test/dashboard.html'}),flush=()=>new Promise(r=>setImmediate(r));
(async()=>{
await vm.runInContext('ready',ctx);for(let i=0;i<8;i++)await flush();
assert.equal(disk.shelf.performance.profile,'adaptive');
let result=await send({type:'addStore',store:{host:'example.com',name:'Example',currency:'EUR'}});assert(result.ok,result.error);
const id=disk.shelf.customStores[0].id,rule={type:'css',locator:'.price',currency:'EUR'};
await send({type:'add',url:pages[1].url,name:'Game'});const orig=structuredClone(disk.shelf.games);
const approve=()=>send({type:'approveStoreRule',storeId:id,rule}),test=(tabId,expectedCents)=>send({type:'testStoreRule',storeId:id,rule,tabId,expectedCents});
assert.match((await approve()).error,/two different/);assert.match((await test(3)).error,/exact store|supported listing/);
deny=true;assert.match((await test(1)).error,/access/);deny=false;
value=999;assert.equal((await test(1)).accepted,false);value=1299;assert.equal((await test(1)).tests,1);assert.equal((await test(1)).tests,1);assert.match((await approve()).error,/two different/);
baseline=false;assert.equal((await test(2)).accepted,false);assert.equal((await test(2,1299)).tests,2);assert((await approve()).ok);assert.equal(disk.shelf.storeTools[id].rules[0].enabled,true);
assert.deepEqual(disk.shelf.games,orig,'read-only tester did not change tracked prices');const key=ctx.Shelf.ruleKey(rule);
assert((await send({type:'toggleStoreRule',storeId:id,key,enabled:false})).ok);assert.equal(disk.shelf.storeTools[id].rules[0].enabled,false);assert((await send({type:'toggleStoreRule',storeId:id,key,enabled:true})).ok);
assert.match((await send({type:'storeToolSettings',storeId:id,search:'https://evil.example/?q={query}',delivery:{}})).error,/HTTPS/);
assert((await send({type:'storeToolSettings',storeId:id,search:'https://example.com/search?q={query}',country:'IE',delivery:{country:'IE',currency:'EUR',flat:400}})).ok);
const g=disk.shelf.games[0];assert((await send({type:'collectionSettings',id:g.id,settings:{scanHours:24}})).ok);assert(alarms.has('shelf-priority'));
assert((await send({type:'productImageSettings',enabled:true})).ok);assert(disk.shelf.showProductImages);
const imported=ctx.Shelf.validateBackup(disk.shelf);assert.equal(imported.storeTools[id].rules[0].enabled,false);assert.equal(imported.showProductImages,false);
console.log('PASS explicit approval, two different product pages, mismatched price rejection, permission and store scope, preview immutability, rollback, scoped search, scheduling alarm and untrusted backup safety');
})().catch(e=>{console.error(e);process.exitCode=1;});
