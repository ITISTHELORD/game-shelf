/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. */
const test=require('node:test');
const assert=require('node:assert/strict');
require('../core.js');
const url='https://www.smythstoys.com/ie/en-ie/synthetic/p/253645';
const listing=()=>({id:'s',url,store:'smyths',currency:'EUR',cents:6499,status:'ok',checkedAt:1,history:[{at:1,cents:6499,currency:'EUR'}],shippingCents:300,shippingCurrency:'EUR'});
test('only two confirmed negatives mean sold out',()=>{
  const states=['in','out','unknown'];
  for(const delivery of states)for(const collection of states){
    const expected=[delivery,collection].includes('in')?'in':delivery==='out'&&collection==='out'?'out':'unknown';
    assert.equal(Shelf.fulfillmentState({delivery,collection}),expected);
    assert.ok(Shelf.fulfillmentLabel({delivery,collection}));
  }
});
test('sale, sold out, and delivery restock retain prices and only compare eligible delivery totals',()=>{
  const l=listing(),s=Shelf.fresh();
  s.hiddenStores=[];s.compareDelivered=true;
  const change=(delivery,collection,at)=>{
    const r={status:delivery==='out'&&collection==='out'?'unavailable':'ok',url,cents:4499,currency:'EUR',fulfillment:{delivery,collection}};
    r.availability=r.status==='ok'?'InStock':'OutOfStock';
    Shelf.record(l,r,at);Shelf.rememberDelivered(l,s,at);return Shelf.stockChange(l,r,at);
  };
  change('out','in',1000);
  assert.equal(l.stockState,'in');assert.equal(l.cents,4499);assert.equal(Shelf.deliveryEstimate(l,s),null);
  assert.deepEqual(Shelf.lowest([l],s,1000),[]);
  assert.equal(l.deliveredHistory,undefined);
  change('out','out',2000);
  assert.equal(l.stockState,'out');assert.equal(l.cents,4499);assert.equal(l.checkedAt,1000);
  assert.equal(l.outOfStockSince,2000);
  assert.equal(change('in','out',3000),true);
  assert.equal(l.stockState,'in');assert.equal(l.outOfStockSince,undefined);
  assert.deepEqual(l.history.map(p=>p.cents),[6499,4499]);
  assert.equal(Shelf.deliveryEstimate(l,s).total,4799);
  assert.deepEqual(Shelf.lowest([l],s,3000),['s']);
});
test('imports keep only validated availability for a Smyths product',()=>{
  const s=Shelf.fresh(),l=listing();
  s.hiddenStores=[];s.games=[{name:'Example',listings:[l]}];
  const read=()=>Shelf.validateBackup(s).games[0].listings[0].fulfillment;
  l.fulfillment={delivery:'out',collection:'in',shop:'untrusted extra'};
  assert.deepEqual(read(),{delivery:'out',collection:'in'});
  l.fulfillment.delivery='bad';assert.equal(read(),undefined);
  l.fulfillment.delivery='out';l.url='https://www.very.ie/game/123.prd';assert.equal(read(),undefined);
});
test('identity uses retailer, numeric reference, locale and product options',()=>{
  assert.equal(Shelf.sameListingURL(url,url.replace('synthetic','renamed')),true);
  for(const changed of [url.replace('253645','253646'),url.replace('/ie/en-ie/','/uk/en-gb/'),url+'?variant=other',url.replace('smythstoys.com','smythstoys.com.example')]){
    assert.equal(Shelf.sameListingURL(url,changed),false);
  }
});
