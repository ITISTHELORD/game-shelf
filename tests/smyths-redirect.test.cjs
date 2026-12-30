/* This Source Code Form is subject to the Mozilla Public License, v. 2.0. */
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {test}=require('node:test');
const host='https://www.smythstoys.com/ie/en-ie/';
const saved=host+'old-edition/p/123456',other=host+'other/p/999999',renamed=host+'new-slug/p/123456';
const deals=host+'gaming-and-tech/gaming-offers/xbox-games-deals/c/xbox-games-deals';
const both={delivery:'in',collection:'in'},collect={delivery:'out',collection:'in'};
const price=(url,fulfillment=both,cents=2499)=>({url,status:'ok',currency:'EUR',cents,availability:'InStock',fulfillment});

async function harness(){
  let now=Date.now(),handler,serial=0;
  const tabs=new Map(),event={addListener(){}},disk={},notices=[],labels=[],visits=[],reads=[],titles=[];
  class Clock extends Date{constructor(...a){super(...(a.length?a:[now]));}static now(){return now;}}
  const fixture={destination:url=>url,answer:url=>price(url),now:()=>now};
  const browser={
    permissions:{contains:async()=>true},
    runtime:{getManifest:()=>({version:'1.0.30'}),getURL:path=>'moz-extension://test/'+path,onMessage:{addListener:fn=>{handler=fn;}}},
    alarms:{clear:async()=>true,create(){},onAlarm:event},
    notifications:{onClicked:event,create:async(id,n)=>notices.push(n)},
    storage:{local:{get:async k=>({[k]:structuredClone(disk[k])}),set:async o=>{
      Object.assign(disk,structuredClone(o));if(o.progress)labels.push(o.progress.label);
    }}},
    windows:{create:async()=>({id:9,tabs:[]}),remove:async()=>{},onRemoved:event,
      update:async(id,options)=>titles.push({id,title:options.titlePreface})},
    tabs:{
      create:async({url})=>{visits.push(url);const tab={id:++serial,url:fixture.destination(url),status:'complete'};tabs.set(tab.id,tab);return tab;},
      get:async id=>tabs.get(id),remove:async id=>tabs.delete(id),query:async()=>[...tabs.values()],
      executeScript:async(id,args)=>{
        if(!args.code?.startsWith('GameShelfReader.read'))return [];
        const {url}=tabs.get(id),stock=args.code.startsWith('GameShelfReader.readStock');
        reads.push({url,stock});return [fixture.answer(url,stock)];
      }
    }
  };
  const ctx=vm.createContext({browser,crypto:globalThis.crypto,URL,Intl,Date:Clock,AbortController,
    fetch:async()=>{throw Error('offline');},clearTimeout(){},setTimeout(fn,ms){if(ms<=1000)queueMicrotask(()=>{now+=ms;fn();});}});
  const run=script=>vm.runInContext(script,ctx);
  for(const name of ['core','background'])run(fs.readFileSync(__dirname+'/../'+name+'.js','utf8'));
  await new Promise(resolve=>setImmediate(resolve));
  const send=message=>handler(message,{url:browser.runtime.getURL('dashboard.html')});
  await send({type:'restoreStore',id:'smyths'});
  run("state.fxMode='manual';state.retryFailed=true;state.stockAlerts=true;state.outOfStockAlerts=true;");
  const add=async(url=saved,name='Test game')=>{
    const result=await send({type:'add',url,name,stockWatch:true,reading:price(url,both,3999)});
    assert.equal(result.ok,true,result.error);
  };
  await add();
  const listing=()=>disk.shelf.games[0].listings[0];
  const check=(stock=false)=>run('checkAll(false,null,state.games[0].listings[0].id,false,'+stock+')');
  return Object.assign(fixture,{send,run,add,check,listing,labels,reads,visits,notices,tabs,disk,titles});
}
test('a Smyths category cannot be added or treated as an offer, and the next game runs',async()=>{
  const h=await harness();
  assert.match((await h.send({type:'add',url:deals,name:'Incorrect'})).error,/product/i);
  await h.add(other,'Next game');
  h.destination=url=>url===saved?deals:url;
  const before=structuredClone(h.listing()),start=h.now();
  await h.run('checkAll(true)');
  assert.deepEqual(h.visits,[saved,other]);
  assert.ok(h.reads.every(r=>r.url===other),'no retailer scripts needed on the category');
  assert.equal(h.disk.progress.checked,1);assert.equal(h.disk.progress.failed,1);
  assert.equal(h.disk.shelf.games[1].listings[0].cents,2499);
  assert.ok(h.now()-start<20000,'no extended verification wait on a redirected link');
  assert.ok(h.labels.some(l=>l.includes('Test game')&&l.includes('123456')));
  assert.ok(h.titles.every(t=>t.id===9));assert.match(h.titles[0].title,/Test game.*123456/);
  assert.equal(h.titles[1].title,'Game Shelf scan · ');assert.equal(h.titles.at(-1).title,'Game Shelf scan · ');
  assert.equal(h.tabs.size,0);
  const l=h.listing();
  assert.equal(l.errorReason,'not-found');assert.match(l.error,/Test game.*123456.*xbox games deals/i);
  for(const key of ['url','checkedAt','history','cents','stockState','fulfillment'])assert.deepEqual(l[key],before[key]);
});
test('stock-only and late redirects cannot change the prior stock or price',async()=>{
  const h=await harness(),before=structuredClone(h.listing());
  h.destination=()=>other;await h.check(true);
  assert.equal(h.listing().stockCheck.status,'error');assert.match(h.listing().stockCheck.message,/123456.*999999/);
  assert.equal(h.reads.length,0);
  h.destination=url=>url;h.answer=()=>price(deals,collect,75);await h.check();
  assert.equal(h.listing().errorReason,'not-found');
  for(const key of ['url','checkedAt','history','cents','stockState','fulfillment'])assert.deepEqual(h.listing()[key],before[key]);
  assert.equal(h.disk.shelf.events.length,0);
});
test('a legacy category saved as a listing needs correction without opening any scan tabs',async()=>{
  const h=await harness();h.run('state.games[0].listings[0].url='+JSON.stringify(deals));
  await h.run('checkAll(true)');
  assert.equal(h.visits.length,0);assert.equal(h.listing().errorReason,'not-found');
  assert.match(h.listing().error,/Test game.*category/);assert.equal(h.listing().cents,3999);
});
test('a popup save with a changed slug updates the existing listing, preserving its history',async()=>{
  const h=await harness(),id=h.listing().id;
  const result=await h.send({type:'add',url:renamed,name:'Alternate title',reading:price(renamed,collect)});
  assert.equal(result.updated,true);assert.equal(h.disk.shelf.games.length,1);assert.equal(h.listing().id,id);
  assert.deepEqual(h.listing().history.map(p=>p.cents),[3999,2499]);assert.deepEqual(h.listing().fulfillment,collect);
  h.destination=()=>host.replace('/ie/en-ie/','/uk/en-gb/')+'other/p/123456';await h.check();
  assert.equal(h.listing().errorReason,'not-found');assert.match(h.listing().error,/different region/);
  assert.equal(h.listing().cents,2499);
});
test('collection-only offers can meet item targets but cannot trigger a delivered target',async()=>{
  const h=await harness();
  h.run("state.games[0].targetPrice={currency:'EUR',cents:3500,delivered:true};Object.assign(state.games[0].listings[0],{shippingCents:100,shippingCurrency:'EUR'})");
  h.answer=url=>price(url,collect);await h.check();
  assert.ok(h.notices.every(n=>!/target price reached|estimated delivered/i.test(n.title+n.message)));
  h.run("state.games[0].targetPrice.delivered=false");await h.check();
  const target=h.notices.find(n=>/Target price reached/.test(n.title));
  assert.match(target.message,/Click & Collect only/);
});
test('same product with a new slug can refresh, keeping collection-only labels on price and stock alerts',async()=>{
  const h=await harness();h.destination=()=>renamed;
  h.answer=url=>price(url,collect);await h.check();
  assert.equal(h.listing().status,'ok');assert.equal(h.listing().cents,2499);
  assert.equal(h.listing().url,saved);assert.equal(h.listing().stockState,'in');
  assert.deepEqual(h.listing().fulfillment,collect);
  assert.ok(h.notices.some(n=>/Price dropped/.test(n.title)&&/Click & Collect only/i.test(n.message)));
  const history=structuredClone(h.listing().history);
  h.answer=url=>({url,status:'out',fulfillment:{delivery:'out',collection:'out'}});await h.check(true);
  assert.equal(h.listing().stockState,'out');
  h.answer=url=>({url,status:'unknown',fulfillment:{delivery:'out',collection:'unknown'}});await h.check(true);
  assert.equal(h.listing().stockState,'out');assert.equal(h.listing().fulfillment.collection,'unknown');
  h.answer=url=>({url,status:'in',fulfillment:collect});await h.check(true);
  assert.equal(h.listing().stockState,'in');assert.deepEqual(h.listing().fulfillment,collect);
  assert.ok(h.notices.some(n=>/Back in stock/.test(n.title)&&/Click & Collect only/i.test(n.message)));
  assert.deepEqual(h.listing().history,history);
});
test('a partial fulfillment observation cannot be overwritten by a generic in-stock fallback',async()=>{
  const h=await harness();
  h.answer=(url,stock)=>stock?{status:'in',url}:{...price(url,{delivery:'out',collection:'unknown'}),availability:'Unknown'};
  await h.check();
  assert.equal(h.listing().availability,'Unknown');assert.equal(h.listing().fulfillment.collection,'unknown');
  assert.ok(!h.reads.some(r=>r.stock));
});
test('channel changes restart stabilization even when the visible price and overall stock are unchanged',async()=>{
  const h=await harness();
  for(const stock of [false,true]){
    let start;
    h.answer=url=>{
      start??=h.now();
      const f=h.now()-start<8500?both:collect;
      return stock?{url,status:'in',fulfillment:f}:price(url,f);
    };
    await h.check(stock);
    assert.ok(h.now()-start>=11500);assert.deepEqual(h.listing().fulfillment,collect);
  }
});
