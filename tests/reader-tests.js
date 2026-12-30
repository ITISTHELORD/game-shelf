/*
This Source Code Form is subject to the terms of the Mozilla Public
License, v. 2.0. If a copy of the MPL was not distributed with this
file, You can obtain one at https://mozilla.org/MPL/2.0/.
*/
(async()=>{
  const output=document.querySelector('#results');output.textContent='';let pass=0,fail=0;
  const amazon='https://www.amazon.ie/dp/B0TEST1234',very='https://www.very.ie/game/123.prd',cex='https://ie.webuy.com/product-detail?id=123';
  const schema=p=>`<script type="application/ld+json">${JSON.stringify(p)}</script>`;
  const smyths='https://www.smythstoys.com/ie/en-ie/synthetic/p/253645';
  function panel(delivery,collection,offer='OutOfStock'){
    const option=(value,title,status)=>status==null?'':'<label style="display:block"><div>'+title+'</div><div>'+status+'</div><div>'+(value==='HOME_DELIVERY'?'Expected in stock: To be confirmed 2027':'Select store for stock information')+'</div><input name="shippingType" type="radio" value="'+value+'"></label>';
    return '<header>FREE DELIVERY · FREE CLICK &amp; COLLECT</header><main><h1>Example</h1><section><div><div class="ios-price"><div>€</div><div>44</div><div>.99</div></div><del class="ios-price">€64.99</del></div><div aria-label="Delivery Options">'+
      option('HOME_DELIVERY','Delivery',delivery)+option('CLICK_AND_COLLECT','Click &amp; Collect',collection)+
      '<div hidden>'+option('HOME_DELIVERY','Delivery','In Stock')+'</div></div><button disabled>Add to Basket</button></section><a class="ios-price">€9.99</a></main>'+
      schema({'@type':'Product',url:smyths,offers:{'@type':'Offer',price:'64.99',priceCurrency:'EUR',availability:'https://schema.org/'+offer}});
  }
  const product={"@type":"Product",name:'Example game',offers:{"@type":"Offer",price:'39.99',priceCurrency:'EUR',availability:'https://schema.org/InStock'}};
  const cases=[
    ['Amazon ignores list price and recommendations',amazon,'<h1 id="productTitle">Game</h1><div id="corePriceDisplay_desktop_feature_div"><div class="a-price a-text-price"><span class="a-offscreen">€69.99</span></div><div class="a-price"><span class="a-offscreen">€39.99</span></div></div><div class="a-price"><span class="a-offscreen">€9.99</span></div>',{status:'ok',cents:3999}],
    ['Amazon wrong currency fails',amazon,'<div id="corePrice_feature_div"><div class="a-price"><span class="a-offscreen">£39.99</span></div></div>',{status:'error'}],
    ['Amazon verification blocks price reading',amazon,'<h1>Verify you are human</h1><div id="corePrice_feature_div"><div class="a-price"><span class="a-offscreen">€19.99</span></div></div>',{status:'blocked'}],
    ['Amazon out of stock is not zero',amazon,'<div id="availability">Currently unavailable.</div>',{status:'unavailable'}],
    ['Amazon selected variant must match URL',amazon,'<input id="ASIN" value="B0OTHER123"><div id="corePrice_feature_div"><div class="a-price"><span class="a-offscreen">€19.99</span></div></div>',{status:'error'}],
    ['Very reads single product offer',very,schema(product),{status:'ok',cents:3999}],
    ['Smyths reads Irish product offer','https://www.smythstoys.com/ie/en-ie/game/p/123',schema(product),{status:'ok',cents:3999}],
    ['Smyths sale available for collection',smyths,panel('Out of stock','In Stock'),{status:'ok',cents:4499,availability:'InStock'},'', 'out/in'],
    ['Smyths delivery only',smyths,panel('In stock','Out of stock'),{status:'ok',cents:4499,availability:'InStock'},'', 'in/out'],
    ['Smyths both available',smyths,panel('In Stock','In Stock'),{status:'ok',cents:4499,availability:'InStock'},'', 'in/in'],
    ['Smyths both unavailable',smyths,panel('Out of stock','Out of stock','InStock'),{status:'unavailable',availability:'OutOfStock'},'', 'out/out'],
    ['Smyths partial availability remains unconfirmed',smyths,panel('Out of stock',null,'InStock'),{status:'ok',availability:'Unknown'},'', 'out/unknown'],
    ['Smyths no claim from expected dates or store prompts',smyths,panel('Expected in stock soon','Select store'),{status:'ok',availability:'Unknown'},'', 'unknown/unknown'],
    ['Smyths category never provides product prices','https://www.smythstoys.com/ie/en-ie/deals/c/xbox-games-deals',panel('In stock','In Stock'),{status:'error',terminal:true}],
    ['CeX retail label ignores cash and voucher',cex,'<h1>Game</h1><p>We sell for €30.00</p><p>We buy for cash €12.00</p><p>We buy for voucher €18.00</p>',{status:'ok',cents:3000}],
    ['CeX trade-in only never becomes retail price',cex,'<h1>Game</h1><p>We buy for cash €12.00</p><p>We buy for voucher €18.00</p>',{status:'error'}],
    ['Ambiguous offers rejected',very,schema({...product,offers:[product.offers,{...product.offers,price:'19.99'}]}),{status:'error'}],
    ['Aggregate low-price ranges rejected',very,schema({...product,offers:{'@type':'AggregateOffer',lowPrice:'10',highPrice:'30',priceCurrency:'EUR'}}),{status:'error'}],
    ['Recommended ItemList ignored',very,schema({'@type':'ItemList',itemListElement:[product]}),{status:'error'}],
    ['Unavailable structured offer retained as unavailable',very,schema({...product,offers:{...product.offers,availability:'https://schema.org/OutOfStock'}}),{status:'unavailable'}],
    ['Manually picked single price',cex,'<div id="retail">€24.99</div><div>Cash €9.00</div>',{status:'ok',cents:2499},'#retail'],
    ['Picked container with two prices rejected',cex,'<div id="retail">Was €39.99 now €24.99</div>',{status:'error'},'#retail'],
    ['Disappeared selector rejected',cex,'<div>€24.99</div>',{status:'error'},'#retail']
  ];
  for(const [name,url,html,expected,selector,channels] of cases){
    const frame=document.createElement('iframe');document.body.append(frame);
    await new Promise(resolve=>{frame.onload=resolve;frame.srcdoc=`<!doctype html><html><body>${html}<script src="../core.js"></script><script src="../reader.js"></script></body></html>`;});
    try{const result=frame.contentWindow.GameShelfReader.read(selector||'',url);if(Object.entries(expected).some(([k,v])=>result[k]!==v))throw Error(JSON.stringify(result));output.textContent+='PASS '+name+'\n';pass++;}catch(e){output.textContent+='FAIL '+name+': '+e.message+'\n';fail++;}
    if(channels)try{
      const reader=frame.contentWindow.GameShelfReader;
      const result=reader.read('',url,null,[],{combineStock:true}),stock=reader.readStock(url,true);
      const states=r=>r.fulfillment.delivery+'/'+r.fulfillment.collection;
      const combined=channels.split('/').includes('in')?'in':channels==='out/out'?'out':'unknown';
      if(states(result)!==channels||states(stock)!==channels||stock.status!==combined||result.availability!==expected.availability||result.stockObservation.status!==combined)throw Error(JSON.stringify({result,stock}));
      pass++;output.textContent+='PASS '+name+' combined and stock-only checks\n';
    }catch(e){fail++;output.textContent+='FAIL '+name+' stock-only '+e.message+'\n';}
    frame.remove();
  }
  output.textContent+=`\n${pass} passed; ${fail} failed.`;
})();
