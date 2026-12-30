/* This Source Code Form is subject to the Mozilla Public License, v. 2.0. */
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const ctx=vm.createContext({crypto:globalThis.crypto,URL,Intl,Date});
vm.runInContext(fs.readFileSync(path.join(__dirname,'..','core.js'),'utf8'),ctx);
const S=ctx.Shelf, now=Date.now();
const l={currency:'EUR',cents:1000,history:[{currency:'EUR',cents:3000,at:now-30*86400000},{currency:'EUR',cents:1000,at:now-86400000},{currency:'GBP',cents:100,at:now-2*86400000}]};
const a=S.priceStats(l,now);assert.equal(a.low,1000);assert.equal(a.points,2);assert.equal(a.average,2933);assert.equal(a.percent,66);
assert.equal(S.priceAnomaly(l,{status:'ok',currency:'EUR',cents:100}),true);
assert.equal(S.priceAnomaly(l,{status:'ok',currency:'GBP',cents:100}),false);
assert.equal(S.advancedSettings({workers:99}).workers,1);
assert.equal(S.collectionSettings({owned:true,priority:2,tags:'Xbox',barcode:'1234567890123',purchase:{cents:1234,currency:'EUR',day:'2026-01-01'}}).purchase.cents,1234);
const state=S.fresh();state.hiddenStores=[];state.games=[
{id:'a',name:'A',listings:[{id:'la',url:'https://www.amazon.ie/dp/B0TEST1234',currency:'EUR',store:'amazonIE'}],collection:{owned:true}},
{id:'b',name:'B',listings:[{id:'lb',url:'https://www.amazon.ie/dp/B0TEST5678',currency:'EUR',store:'amazonIE'}],collection:{priority:1}},
{id:'c',name:'C',listings:[{id:'lc',url:'https://www.amazon.ie/dp/B0TEST9999',currency:'EUR',store:'amazonIE'}],collection:{priority:2,tags:'RPG'}}];
assert.equal(S.scanListings(state).map(x=>x.id).join(','),'lc,lb');
state.advanced={workers:3,resume:true,adaptiveTimeouts:true};state.budgets={Games:10000};
state.events=Array.from({length:501},(_,i)=>({id:String(i),url:state.games[0].listings[0].url,currency:'EUR',old:2000,price:1000,at:now-i,game:'A',store:'amazonIE'}));
const restored=S.validateBackup(state);
assert.equal(restored.games.length,3);assert.equal(restored.games[0].collection.owned,true);assert.equal(restored.games[2].collection.tags,'RPG');assert.equal(restored.advanced.workers,3);assert.equal(restored.budgets.Games,10000);assert.equal(restored.events.length,501);
assert.match(S.searchURL({id:'amazonIE',host:'amazon.ie'},'Xbox & game'),/^https:\/\/www\.amazon\.ie\/s\?k=Xbox%20%26%20game$/);
console.log('PASS price history statistics, currency separation, anomaly guard, priority and owned exclusion, collection and budget backup, increased event history, explicit discovery links');
const older=structuredClone(state);older.events=[{url:state.games[0].listings[0].url,currency:'EUR',old:2500,price:2000,at:now-86400000,game:'A',store:'amazonIE'}];older.games[0].listings[0].history=[{at:now-86400000,cents:2500,currency:'EUR'}];const before=state.games[0].listings[0].cents;let merged=S.mergeHistory(state,[older]);assert.equal(merged.events,1);assert.equal(merged.points,1);assert.equal(state.games[0].listings[0].cents,before);merged=S.mergeHistory(state,[older]);assert.equal(merged.events,0);assert.equal(merged.points,0);
state.advanced.priorityHours=2;assert.equal(S.scanListings(state,{priorityOnly:true}).map(x=>x.id).join(','),'lc');
state.games[2].listings[0].lastAttempt=now;assert.equal(S.scanListings(state,{priorityOnly:true}).length,0);
console.log('PASS backup history merge is idempotent and preserves current prices; priority due interval');
