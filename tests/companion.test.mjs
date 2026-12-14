import {test} from "node:test";
import assert from "node:assert/strict";
import {runInNewContext} from "node:vm";
import {readFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {localDatabase} from "../scripts/local-database.mjs";
import {exampleWorker, addExampleStores} from "./example-stores.mjs";
const {default: worker} = await exampleWorker();
addExampleStores();
import {readFacts,findNotice,readCartTotals,looksLikeCart,parseAmount,toCents,hasPrice,storeFor,siteOrigin,captureRecord,helperLink,LINK_FIELDS} from "../companion/reader.js";
import {deviceKey, ownerOf} from "./device.mjs";

function storage() {
  const state={};
  return {
    setAccessLevel:async()=>{},get:async()=>({...state}),
    set:async value=>Object.assign(state,value),remove:async key=>{delete state[key]}
  };
}
function listener() {
  let callback;
  return {addListener:fn=>{callback=fn},removeListener:()=>{callback=null},emit:(...args)=>callback?.(...args)};
}
class Element {
  constructor(){this.style={};this.children=[];this.isConnected=true}
  append(...nodes){this.children.push(...nodes)}
  remove(){this.isConnected=false}
  attachShadow(){this.root=new Element();return this.root}
  checkVisibility(){return true}
}

test("paired companion requires price confirmation and sends only changing visible prices to its scoped feed",async t=>{
  const DB=localDatabase(":memory:");t.after(()=>DB.close());
  const endpoint="https://price.test/api/price-events", providerURL="https://www.superstore.example/p/example";
  const req=new Request("https://price.test/api/feeds",{method:"POST",headers:{"content-type":"application/json","x-pw-device":deviceKey("tester")},body:JSON.stringify({
    action:"connect",context:"No membership",spec:{offer:"Tea",variant:"20 bags",provider:"Example Superstore",originZip:"28205",branch:"Store 183",fulfillment:"Pickup"}
  })});
  const {token}=await (await worker.fetch(req,{DB})).json();
  const transmissions=[];
  t.mock.method(globalThis,"fetch",async(url,options)=>{
    assert.equal(url,endpoint);
    if(options.body)transmissions.push(JSON.parse(options.body));
    return worker.fetch(new Request(url,options),{DB});
  });

  const messages=listener(), pageMessages=listener(),popup={url:"chrome-extension://test/popup.html"};
  const page={url:providerURL,frameId:0,tab:{id:42}},events=new Map();
  const document={hidden:false,documentElement:new Element(),createElement:()=>new Element(),
    addEventListener:(name,fn)=>events.set(name,fn),removeEventListener:name=>events.delete(name)};
  const send=(input,sender)=>new Promise(resolve=>messages.emit(input,sender,resolve));
  let tick,completion,activeUrl=providerURL;
  globalThis.chrome={
    storage:{session:storage(),local:storage()},runtime:{getURL:file=>"chrome-extension://test/"+file,onMessage:messages},
    tabs:{get:async()=>({id:42,url:activeUrl}),onUpdated:listener(),onRemoved:listener(),sendMessage:async(id,m)=>pageMessages.emit(m)},
    scripting:{executeScript:async({func,args})=>{
      runInNewContext("("+func.toString()+")(...args)",{args,document,HTMLElement:Element,crypto,TextEncoder,location:{href:activeUrl},
        setInterval:fn=>{tick=fn;return 1},clearInterval:()=>{},setTimeout:()=>{},
        chrome:{runtime:{onMessage:pageMessages,sendMessage:m=>(completion=send(m,page))}}});
    }}
  };
  t.after(()=>{delete globalThis.chrome});
  await import("../companion/background.js");
  assert.deepEqual(await send({action:"pair",endpoint,token},popup),{});
  const paired=await send({action:"state"},popup);assert.equal(paired.choices.length,1);
  assert.ok(!JSON.stringify(paired).includes(token));
  activeUrl="https://www.cornershop.example/some-offer";
  assert.ok((await send({action:"pick",tabId:42},popup)).error);
  activeUrl=providerURL;
  assert.deepEqual(await send({action:"pick",tabId:42},popup),{});
  const node=new Element();node.innerText="$12.40";
  events.get("click")({isTrusted:true,target:node,composedPath:()=>[node],preventDefault(){},stopImmediatePropagation(){}});
  assert.equal(transmissions.length,0);
  const controls=document.documentElement.children[0].root.children[0].children;
  const confirm=controls.find(e=>e.textContent==="Start sharing");assert.ok(!confirm.hidden);
  confirm.onclick({isTrusted:true});
  // The page fingerprint is computed before the first price leaves the tab.
  while(!completion)await new Promise(resolve=>setImmediate(resolve));
  const {thread}=await completion;
  assert.ok(thread);
  await tick();
  assert.equal(transmissions.length,1);
  node.innerText="$13.05";document.hidden=true;
  await tick();assert.equal(transmissions.length,1);
  document.hidden=false;await tick();
  assert.deepEqual(transmissions.map(x=>x.cents),[1240,1305]);
  assert.deepEqual(Object.keys(transmissions[1]).sort(),["cents","conditions","eventId","notice","observedAt","proofHash"]);
  // Only a fingerprint of the page text is sent; the text itself stays in the companion's local storage.
  assert.match(transmissions[1].proofHash,/^[a-f0-9]{64}$/);
  assert.ok(!transmissions.some(x=>JSON.stringify(x).includes("$13.05")));
  const {captures}=await send({action:"captures"},popup);
  assert.equal(captures.length,2);assert.equal(captures[0].cents,1305);assert.equal(captures[0].text,"$13.05");
  const {createHash}=await import("node:crypto");
  assert.equal(createHash("sha256").update(JSON.stringify(["pw-page-v1",captures[0].url,captures[0].observedAt,captures[0].cents,captures[0].text])).digest("hex"),captures[0].proofHash);
  assert.equal((await send({action:"state"},popup)).captures,2);
  const item=await (await worker.fetch(new Request("https://price.test/api/community?mode=item&id="+thread),{DB})).json();
  assert.equal(item.item.count,1);assert.equal(item.item.high,1305);
  node.isConnected=false;await tick();await completion;
  assert.equal((await send({action:"state"},popup)).watch,null);
});
// ---- "Check this price": reading what a store already publishes, only after a click ----
// Examples use made-up stores and products ("Example Shop") and never a real store beside an invented price.
const ld=value=>JSON.stringify(value);
const bottle={"@context":"https://schema.org","@type":"Product",name:"Example Steel Water Bottle, 20 oz",gtin13:"0012345678905",sku:"EX-100",mpn:"EXB-20",
  brand:{"@type":"Brand",name:"Example Brand"},
  offers:{"@type":"Offer",price:"24.99",priceCurrency:"USD",seller:{"@type":"Organization",name:"Example Marketplace"},
    priceSpecification:[{"@type":"UnitPriceSpecification",priceType:"https://schema.org/StrikethroughPrice",price:29.99,priceCurrency:"USD"}]}};

test("reader takes the product, price, was-price and GTIN from a JSON-LD Product with an Offer",()=>{
  assert.deepEqual(readFacts({jsonLd:[ld(bottle)]}),{name:"Example Steel Water Bottle, 20 oz",gtin:"012345678905",sku:"EX-100",mpn:"EXB-20",
    brand:"Example Brand",code:"012345678905",amount:"24.99",currency:"USD",seller:"Example Marketplace",listAmount:"29.99",cents:2499,list:2999});
  // ListPrice counts as a was-price too; a "was" price that is not higher is not a crossed-out price.
  const listed=offer=>readFacts({jsonLd:[ld({...bottle,offers:{...bottle.offers,priceSpecification:offer}})]}).list;
  assert.equal(listed({priceType:"ListPrice",price:"27.50"}),2750);
  assert.equal(listed({priceType:"https://schema.org/StrikethroughPrice",price:"24.99"}),undefined);
  // GTIN forms: 14 digits, a GS1 link, a bad check digit (falls back to the SKU), a number that lost its leading zero.
  const code=fields=>readFacts({jsonLd:[ld({"@type":"Product",name:"Example",sku:"EX-100",offers:{price:"1.00",priceCurrency:"USD"},...fields})]}).code;
  assert.equal(code({gtin14:"00012345678905"}),"012345678905");
  assert.equal(code({gtin:"https://id.gs1.org/01/00012345678905"}),"012345678905");
  assert.equal(code({gtin13:"0012345678906"}),"EX-100");
  assert.equal(code({gtin12:12345678905}),"012345678905");
  assert.equal(code({gtin8:"96385074"}),"96385074");
});

test("reader finds the product inside @graph and arrays, and reads AggregateOffer lowPrice",()=>{
  const graph={"@context":"https://schema.org","@graph":[{"@type":"WebPage",name:"Example page"},
    {"@type":"BreadcrumbList",itemListElement:[{"@type":"ListItem",position:1,item:{"@type":"Product",name:"Example other item",offers:{price:"1.00",priceCurrency:"USD"}}}]},
    {"@type":["Product"],name:"Example Desk Fan",sku:"FAN-1",offers:{"@type":"Offer",price:39,priceCurrency:"USD"}}]};
  assert.deepEqual(readFacts({jsonLd:[ld(graph)]}),{name:"Example Desk Fan",sku:"FAN-1",code:"FAN-1",amount:"39",currency:"USD",cents:3900});
  assert.equal(readFacts({jsonLd:[ld([{"@type":"Organization",name:"Example Shop"},{"@type":"WebPage",mainEntity:bottle}])]}).cents,2499);
  const room={"@type":"Product",name:"Example Hotel Room",offers:{"@type":"AggregateOffer",lowPrice:"118.00",highPrice:"240.00",priceCurrency:"USD",offerCount:4}};
  assert.equal(readFacts({jsonLd:[ld(room)]}).cents,11800);
  // A list of offers: one price is used, different prices (sizes, sellers) are ambiguous and left to the shopper.
  const offers=prices=>readFacts({jsonLd:[ld({"@type":"Product",name:"Example Shirt",offers:prices.map(price=>({"@type":"Offer",price,priceCurrency:"USD"}))})]});
  assert.equal(offers(["15.00","15.00"]).cents,1500);
  assert.equal(offers(["15.00","18.00"]).cents,undefined);
  assert.equal(hasPrice(offers(["15.00","18.00"])),false);
  // Two different products on one page (a search page) is ambiguous too.
  assert.equal(readFacts({jsonLd:[ld(bottle),ld({"@type":"Product",name:"Example Mug",offers:{price:"9.00",priceCurrency:"USD"}})]}).cents,undefined);
});

test("reader falls back to microdata and then to meta tags",()=>{
  const microdata=[{prop:"name",value:"Example Desk Lamp",type:"https://schema.org/Product"},{prop:"gtin12",value:"012345678905",type:"https://schema.org/Product"},
    {prop:"price",value:"$34.50",type:"https://schema.org/Offer"},{prop:"priceCurrency",value:"USD",type:"https://schema.org/Offer"},
    {prop:"name",value:"Example Marketplace",type:"https://schema.org/Organization"}];
  assert.deepEqual(readFacts({microdata}),{name:"Example Desk Lamp",gtin:"012345678905",code:"012345678905",amount:"34.50",currency:"USD",cents:3450});
  const meta=[["og:title","Example Lamp | Example Shop"],["product:price:amount","12.00"],["product:price:currency","USD"]];
  assert.deepEqual(readFacts({meta}),{name:"Example Lamp | Example Shop",amount:"12.00",currency:"USD",cents:1200});
  assert.deepEqual(readFacts({meta:[["og:price:amount","15.00"],["product:sale_price:amount","12.00"],["og:price:currency","USD"]]}),
    {amount:"12.00",currency:"USD",listAmount:"15.00",cents:1200,list:1500});
  // Structured data wins over meta tags; two different microdata prices are ambiguous, so meta is used.
  assert.equal(readFacts({jsonLd:[ld(bottle)],meta}).cents,2499);
  assert.equal(readFacts({microdata:[...microdata,{prop:"price",value:"40.00",type:"https://schema.org/Offer"}],meta}).cents,1200);
});

test("reader reports a personalized-price notice only when the page shows one",()=>{
  const notice="THIS PRICE WAS SET BY AN ALGORITHM USING YOUR PERSONAL DATA";
  assert.deepEqual(findNotice("Free returns.\n"+notice+".\nAdd to cart"),{notice:"elsewhere",noticeText:notice});
  // Only the notice's own words are kept, never the rest of the sentence, which can hold a name or address.
  assert.deepEqual(findNotice("Deliver to Jordan Smith, 12 Elm St. Members see a personalized price based on past orders. Learn more"),
    {notice:"elsewhere",noticeText:"personalized price"});
  assert.equal(findNotice("Note: your fare was set by an algorithm").noticeText,"set by an algorithm");
  const long=findNotice("word ".repeat(200)+"this price was set by an algorithm"+" word".repeat(200)).noticeText;
  assert.equal(long,"set by an algorithm");
  // No notice wording: nothing is reported, because a missing notice proves nothing.
  assert.deepEqual(findNotice("Lowest price guaranteed. Free shipping."),{});
  const facts=readFacts({jsonLd:[ld(bottle)],text:"Lowest price guaranteed."});
  assert.ok(!("notice" in facts) && !("noticeText" in facts));
  assert.equal(readFacts({jsonLd:[ld(bottle)],text:notice}).notice,"elsewhere");
});

test("reader keeps other currencies without cents and never throws on junk",()=>{
  const kettle={"@type":"Product",name:"Example Kettle",offers:{"@type":"Offer",price:"1.299,00",priceCurrency:"EUR",priceSpecification:{priceType:"StrikethroughPrice",price:"1.499,00"}}};
  const facts=readFacts({jsonLd:[ld(kettle)],text:"Total $46.98",cartPage:true});
  assert.deepEqual(facts,{name:"Example Kettle",amount:"1299.00",currency:"EUR",listAmount:"1499.00"});
  assert.ok(hasPrice(facts));
  const link=new URLSearchParams(new URL(helperLink("http://127.0.0.1:4387",captureRecord({...facts,store:"example-shop.test"},{source:"page",readAt:"2026-12-04T12:00:00.000Z"}),"b".repeat(64))).hash.slice(1));
  assert.equal(link.get("currency"),"EUR");
  for(const key of ["cents","list","fees","total"])assert.equal(link.has(key),false);
  assert.equal(toCents("12.99","EUR"),undefined);assert.equal(toCents("12.99","USD"),1299);assert.equal(toCents("0.995","USD"),100);
  for(const [raw,amount] of [["1,299.00","1299.00"],["1.299,00","1299.00"],["19,99","19.99"],["US$ 7.50","7.50"],[24.99,"24.99"],["10 - 20",null],["-5",null],["free",null],[{},null]])
    assert.equal(parseAmount(raw),amount,String(raw));
  const junk=["{not json","","null","42","[1,2",'"text"','{"@type":"Product","offers":{"price":{}}}',
    '{"@type":"Product","name":{"a":1},"offers":[null,5,"x",{"price":"free"}],"gtin13":[],"brand":[null]}',
    "[".repeat(5000)+"]".repeat(5000),'{"@graph":"oops","@type":5}',null,7,{},["x"]];
  assert.doesNotThrow(()=>readFacts({jsonLd:junk,meta:[null,5,"x",["og:title"],[{},{}]],microdata:[null,"x",{prop:5,value:{}}],text:42,cartPage:true}));
  assert.deepEqual(readFacts({jsonLd:junk}),{});
  for(const bad of [undefined,null,"x",{jsonLd:"x",meta:{},microdata:7}])assert.deepEqual(readFacts(bad),{});
  // Pages that wrap their data in a comment or break a line inside a string are still read.
  assert.equal(readFacts({jsonLd:['<!-- {"@type":"Product","name":"Example Wrapped","offers":{"price":"5.00","priceCurrency":"USD"}} -->']}).cents,500);
  assert.equal(readFacts({jsonLd:['{"@type":"Product","name":"Example\nLine","offers":{"price":"2.50","priceCurrency":"USD"}}']}).name,"Example Line");
});

test("reader takes a total and fees only on cart or checkout pages, and skips anything ambiguous",()=>{
  for(const path of ["/cart","/checkout/payment","/gp/buy/spc/handlers/display.html","/gp/cart/view.html","/HotelCheckout","/booking/review"])assert.ok(looksLikeCart(path),path);
  for(const path of ["/p/bag-of-chips/123","/ip/Example-Item/123","/books/example","/",""])assert.ok(!looksLikeCart(path),path);
  const receipt="Subtotal $40.00\nService fee: $3.99\nDelivery fee\n$2.99\nResort fee (per night) $30.00\nTotal $46.98\nTotal savings $5.00";
  assert.deepEqual(readFacts({text:receipt,cartPage:true}),{total:4698,fees:698});
  assert.deepEqual(readFacts({text:receipt,cartPage:false}),{});
  assert.deepEqual(readCartTotals("Total $46.98\nOrder total $50.00"),{});
  assert.deepEqual(readCartTotals("Service fee $3.99\nService fee $4.99\nTotal (USD) $10.00"),{total:1000});
  assert.deepEqual(readCartTotals("Booking fee $12.00\nTotal due today: $1,212.00"),{total:121200,fees:1200});
});

test("helper link holds only the listed fields after the #, never the page address",()=>{
  for(const [value,origin] of [["https://pricewitness.example/any/path?x=1#y","https://pricewitness.example"],["http://127.0.0.1:4387","http://127.0.0.1:4387"],
    ["javascript:alert(1)",null],["ftp://example.test",null],["https://user:pw@pricewitness.example",null],["",null],["not a site",null]])assert.equal(siteOrigin(value),origin,value);
  assert.equal(storeFor("www.target.com"),"Target");assert.equal(storeFor("grocery.walmart.com"),"Walmart");
  assert.equal(storeFor("notwalmart.com"),"notwalmart.com");assert.equal(storeFor("WWW.Example-Shop.test"),"example-shop.test");assert.equal(storeFor("[::1]"),"");
  const facts={...readFacts({jsonLd:[ld(bottle)],text:"THIS PRICE WAS SET BY AN ALGORITHM USING YOUR PERSONAL DATA.\nService fee $1.00\nTotal $26.00",cartPage:true}),store:"example-shop.test"};
  const read=captureRecord(facts,{source:"page",readAt:"2026-12-04T12:00:00.000Z"});
  const url=new URL(helperLink("https://pricewitness.example/ignored?x=1",read,"c".repeat(64)));
  assert.equal(url.origin+url.pathname+url.search,"https://pricewitness.example/");
  const fields=new URLSearchParams(url.hash.slice(1));
  assert.deepEqual([...fields.keys()],["read","from","store","code","name","cents","list","fees","total","currency","notice","noticeText","proof"]);
  assert.deepEqual([...fields.keys()],LINK_FIELDS);
  assert.deepEqual(Object.fromEntries(fields),{read:"1",from:"helper",store:"example-shop.test",code:"012345678905",name:"Example Steel Water Bottle, 20 oz",
    cents:"2499",list:"2999",fees:"100",total:"2600",currency:"USD",notice:"elsewhere",noticeText:"THIS PRICE WAS SET BY AN ALGORITHM USING YOUR PERSONAL DATA",proof:"c".repeat(64)});
  // Fields that were not found are left out.
  assert.deepEqual([...new URLSearchParams(new URL(helperLink("",captureRecord({cents:500,currency:"USD"},{source:"picked",readAt:"x"}),"d".repeat(64))).hash.slice(1)).keys()],
    ["read","from","cents","currency","proof"]);
});

test("the helper asks for no automatic page access in its manifest",async()=>{
  const manifest=JSON.parse(await readFile(new URL("../companion/manifest.json",import.meta.url),"utf8"));
  assert.equal(manifest.version,"1.2.0");
  assert.ok(manifest.description.length<=132);
  assert.ok(!("content_scripts" in manifest) && !("host_permissions" in manifest));
  assert.deepEqual(manifest.permissions,["activeTab","scripting","storage"]);
  assert.deepEqual(manifest.optional_host_permissions,["https://*/*","http://127.0.0.1/*","http://localhost/*"]);
});

test("the popup reads nothing until Check this price is clicked",async()=>{
  const source=await readFile(new URL("../companion/popup.js",import.meta.url),"utf8");
  const elements={},sent=[];let injected=0,closed=false;
  const document={activeElement:null,createElement:()=>({click(){}}),
    getElementById:id=>elements[id]??={id,hidden:false,disabled:false,open:false,value:"",textContent:"",replaceChildren(){},focus(){}}};
  const chrome={runtime:{sendMessage:async m=>{sent.push(m);return m.action==="state"?{choices:[],captures:0,site:"http://127.0.0.1:4387"}:{opened:true}}},
    tabs:{query:async()=>[{id:7}]},scripting:{executeScript:async()=>{injected++;return []}}};
  runInNewContext(source,{document,chrome,window:{close:()=>{closed=true}},Option:class{},URL,Blob,setTimeout});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(sent.map(m=>m.action),["state"]);
  assert.equal(injected,0);assert.equal(elements.site.value,"http://127.0.0.1:4387");
  await elements.check.onclick();
  assert.deepEqual({...sent.at(-1)},{action:"read",tabId:7});
  assert.ok(closed);
});

// A fake page for collectPageInputs: just the DOM calls it makes.
function fakePage({jsonLd=[],meta=[],microdata=[],text="",href}) {
  const url=new URL(href);
  const attrs=map=>({getAttribute:name=>map[name]??null,hasAttribute:name=>name in map});
  const document={body:{innerText:text},querySelectorAll(selector){
    if(selector.startsWith("script"))return jsonLd.map(textContent=>({textContent}));
    if(selector.startsWith("meta"))return meta.map(([property,content])=>attrs({property,content}));
    if(selector==="[itemprop]")return microdata.map(({prop,value,type})=>({tagName:"SPAN",textContent:value,...attrs({itemprop:prop}),
      parentElement:{closest:()=>type?attrs({itemscope:"",itemtype:type}):null}}));
    return [];
  }};
  return {document,location:{href,hostname:url.hostname,pathname:url.pathname}};
}

test("Check this price reads the tab only after the click, keeps the copy and opens PriceWitness with its fingerprint",async t=>{
  const messages=listener(),pageMessages=listener(),popup={url:"chrome-extension://test/popup.html"};
  const send=(input,sender)=>new Promise(resolve=>messages.emit(input,sender,resolve));
  const injected=[],opened=[],events=new Map();
  // The page address holds a made-up personal token: it must never reach the opened link or the kept copy.
  let page={href:"https://www.example-shop.test/p/example-bottle/token-SECRET123?session=SECRET456",jsonLd:[ld(bottle)],
    text:"Free returns.\nTHIS PRICE WAS SET BY AN ALGORITHM USING YOUR PERSONAL DATA."};
  const document={hidden:false,documentElement:new Element(),createElement:()=>new Element(),
    addEventListener:(name,fn)=>events.set(name,fn),removeEventListener:name=>events.delete(name)};
  let completion;
  globalThis.chrome={
    storage:{session:storage(),local:storage()},runtime:{getURL:file=>"chrome-extension://test/"+file,onMessage:messages},
    tabs:{get:async id=>({id,url:page.href}),create:async({url})=>{opened.push(url);return {id:99}},onUpdated:listener(),onRemoved:listener(),
      sendMessage:async(id,m)=>pageMessages.emit(m)},
    scripting:{executeScript:async({target,func,args=[]})=>{
      injected.push({tabId:target.tabId,name:func.name,args});
      if(func.name==="collectPageInputs")return [{result:structuredClone(JSON.parse(JSON.stringify(runInNewContext("("+func+")()",fakePage(page)))))}];
      runInNewContext("("+func+")(...args)",{args,document,HTMLElement:Element,location:{href:page.href},setInterval:()=>1,clearInterval:()=>{},setTimeout:()=>{},
        chrome:{runtime:{onMessage:pageMessages,sendMessage:m=>(completion=send(m,{url:page.href,frameId:0,tab:{id:target.tabId}}))}}});
      return [{}];
    }}
  };
  t.after(()=>{delete globalThis.chrome});
  await import("../companion/background.js?check-this-price");
  // Opening the helper and its settings reads no page.
  assert.equal((await send({action:"state"},popup)).site,"http://127.0.0.1:4387");
  assert.ok((await send({action:"set-site",site:"javascript:alert(1)"},popup)).error);
  assert.deepEqual(await send({action:"set-site",site:"https://pricewitness.example/any/path?x=1"},popup),{site:"https://pricewitness.example"});
  assert.equal(injected.length,0);

  // The click: one read of the page, then PriceWitness opens in a new tab.
  assert.deepEqual(await send({action:"read",tabId:5},popup),{opened:true});
  assert.deepEqual(injected.map(x=>[x.tabId,x.name]),[[5,"collectPageInputs"]]);
  assert.equal(opened.length,1);
  const url=new URL(opened[0]);
  assert.equal(url.origin+url.pathname+url.search,"https://pricewitness.example/");
  const fields=new URLSearchParams(url.hash.slice(1));
  for(const key of fields.keys())assert.ok(LINK_FIELDS.includes(key),key);
  assert.deepEqual(Object.fromEntries(fields),{read:"1",from:"helper",store:"example-shop.test",code:"012345678905",name:"Example Steel Water Bottle, 20 oz",
    cents:"2499",list:"2999",currency:"USD",notice:"elsewhere",noticeText:"THIS PRICE WAS SET BY AN ALGORITHM USING YOUR PERSONAL DATA",proof:fields.get("proof")});
  for(const secret of ["SECRET","token","session","/p/","example-bottle"])assert.ok(!opened[0].includes(secret),secret);
  // The copy stays in this browser; its fingerprint is the proof in the link.
  const {captures}=await send({action:"captures"},popup);
  assert.equal(captures.length,1);assert.equal(captures[0].kind,"price-check");
  const read=captures[0].read;
  assert.equal(read.source,"page");assert.equal(read.store,"example-shop.test");assert.equal(read.cents,2499);
  const canonical=JSON.stringify(Object.fromEntries(Object.entries(read).sort(([a],[b])=>a<b?-1:1)));
  assert.equal(createHash("sha256").update(canonical).digest("hex"),fields.get("proof"));
  assert.equal(captures[0].proofHash,fields.get("proof"));
  assert.ok(!JSON.stringify(captures).includes("SECRET") && !JSON.stringify(captures).includes("/p/"));

  // No published price: the shopper is asked to click the price they see.
  page={href:"https://shop.example.test/cart?id=SECRET789",meta:[["og:title","Example Cart"]],text:"Service fee $2.00\nTotal $14.40"};
  assert.deepEqual(await send({action:"read",tabId:5},popup),{picking:true});
  assert.deepEqual(injected.map(x=>x.name),["collectPageInputs","collectPageInputs","pickPriceOnce"]);
  assert.equal(injected[2].args[2],"We couldn't find the price on this page. Click the price you see.");
  assert.equal(opened.length,1);
  // Another tab, or a wrong check id, cannot finish the check.
  assert.ok((await send({action:"read-picked",readId:injected[2].args[0],cents:100},{frameId:0,tab:{id:6}})).error);
  assert.ok((await send({action:"read-picked",readId:"guess",cents:100},{frameId:0,tab:{id:5}})).error);
  const node=new Element();node.innerText="$12.40";
  events.get("click")({isTrusted:true,target:node,composedPath:()=>[node],preventDefault(){},stopImmediatePropagation(){}});
  const controls=document.documentElement.children.at(-1).root.children[0].children;
  const use=controls.find(e=>e.textContent==="Use this price");assert.ok(!use.hidden);
  assert.equal(opened.length,1);
  await use.onclick({isTrusted:true});
  assert.deepEqual(await completion,{});
  assert.equal(opened.length,2);
  const picked=new URLSearchParams(new URL(opened[1]).hash.slice(1));
  // A cart page's title is not an item name, so none is passed on.
  assert.deepEqual([...picked.keys()],["read","from","store","cents","fees","total","currency","proof"]);
  assert.equal(picked.get("cents"),"1240");assert.equal(picked.get("store"),"shop.example.test");
  assert.equal(picked.get("fees"),"200");assert.equal(picked.get("total"),"1440");
  assert.ok(!opened[1].includes("SECRET"));
  assert.equal((await send({action:"captures"},popup)).captures[0].read.source,"picked");
  assert.equal((await send({action:"state"},popup)).captures,2);
});
