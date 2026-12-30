/* This Source Code Form is subject to the Mozilla Public License, v. 2.0. */
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const ctx=vm.createContext({crypto:globalThis.crypto,URL,Intl,Date});vm.runInContext(fs.readFileSync(path.join(__dirname,'..','core.js'),'utf8'),ctx);
const S=ctx.Shelf,now=Date.now(),day=86400000;
assert.equal(S.retailerKey('https://www.amazon.ie/dp/A'),'amazon.ie+uk');assert.equal(S.retailerKey('https://www.amazon.co.uk/dp/A'),'amazon.ie+uk');assert.notEqual(S.retailerKey('https://amazon.ie.evil.com/p'),'amazon.ie+uk');
assert.equal(S.pacingPolicy('https://www.amazon.ie/dp/A','adaptive').gap,4000);assert.equal(S.pacingPolicy('https://www.amazon.ie/dp/A','conservative').gap,8000);assert.equal(S.pacingPolicy('https://www.very.ie/p','performance').limit,5);assert(S.pacingPolicy('https://www.smythstoys.com/ie/p','adaptive').exclusive);
assert.equal(S.retryAfterMs('90',now),90000);assert.equal(S.retryAfterMs(new Date(now+7200000).toUTCString(),now)>7199000,true);
assert.equal(S.cooldownAfter(null,{status:'blocked',httpStatus:429,retryAfter:'7200'},now).until,now+7200000);
const first=S.cooldownAfter(null,{status:'blocked'},now),second=S.cooldownAfter(first,{status:'blocked'},now);assert.equal(first.until,now+900000);assert.equal(second.until,now+1800000);assert.equal(S.cooldownAfter(second,{status:'ok'},now).strikes,0);
const b=S.windowBounds({left:-1920,top:50,width:1200,height:800,state:'normal'});assert.equal(b.left,-1920);assert.equal(S.windowBounds({left:-32000,top:0,width:0,height:800,state:'minimized'}),null);
const l={currency:'EUR',status:'ok',checkedAt:now-day,history:[{currency:'EUR',cents:1000,at:now-20*day}],url:'https://www.very.ie/item'};assert(S.stableListing(l,{},now));assert(!S.stableListing(l,{targetPrice:{cents:900}},now));assert(!S.stableListing({...l,checkedAt:now-3*day},{},now));
const store=S.customStore({name:'Static',host:'static.example.com',currency:'EUR'});S.configureStores([store],{});
const listing={url:'https://static.example.com/item',currency:'EUR',store:store.id,cents:1000};
const product={'@type':'Product',url:listing.url,offers:{'@type':'Offer',price:'12.99',priceCurrency:'EUR',availability:'https://schema.org/InStock'}};
const html=p=>'<script type="application/ld+json">'+JSON.stringify(p)+'</script>';
assert.equal(S.staticOffer(html(product),listing).cents,1299);assert.equal(S.staticOffer(html({...product,url:'https://static.example.com/other'}),listing),null);assert.equal(S.staticOffer(html({...product,offers:[product.offers,product.offers]}),listing),null);assert.equal(S.staticOffer(html({...product,offers:{...product.offers,priceCurrency:'GBP'}}),listing),null);assert.equal(S.staticOffer(html({...product,offers:{...product.offers,availability:'https://schema.org/OutOfStock'}}),listing).status,'unavailable');
const state=S.fresh();state.performance={profile:'adaptive',dynamic:true,lightweight:[store.id]};const restored=S.validateBackup(state);assert.equal(restored.performance.profile,'adaptive');assert.equal(restored.performance.dynamic,true);assert.equal(restored.performance.lightweight[0],store.id);
console.log('PASS retailer grouping, pacing profiles, Retry-After seconds/date, exponential cooldown, negative monitor coordinates, stability rules and exact static-offer guards');
