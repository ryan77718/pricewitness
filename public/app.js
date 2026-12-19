import {categories,currencies,price,dayLabel,farFromMiddle} from "./data.js";
import {catIcon,hydrateIcons,icon} from "./icons.js";
import {createFeedPanel,APPS_SHOWN} from "./feed-panel.js";
import {markets,windowLabel} from "./markets.js";
import {mountPricePlot} from "./price-plot.js";
import {evidenceFields,readEvidence,evidenceBadges,evidenceSummary} from "./evidence-form.js";
import {testCode} from "./evidence.js";
import {createCheck,speakUpLine,addOutcome,addWords} from "./check.js";
import {noticeWords} from "./read-text.js";
import {send,read} from "./device.js";
import {youBlock,youLoading,youSection,youFailed} from "./you.js";

const $ = selector => document.querySelector(selector);
const dialog = $("#dialog");
const h = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const button = (act, label, className="", extra="") => `<button type="button" data-act="${act}" class="${className}" ${extra}>${label}</button>`;
const attr = id => 'data-id="'+h(id)+'"';
const state = {view:"feed", category:"All", query:"",sort:"newest", threads:[], total:0,next:null, ready:false,signed:false};
const photos = {
  "example-headphones":"/headphones.jpg", "example-flight":"/thumb-flight.jpg", "example-flight2":"/thumb-flight.jpg",
  "example-ride":"/thumb-ride.jpg", "example-ride2":"/thumb-ride.jpg", "example-hotel":"/thumb-hotel.jpg", "example-coffee":"/thumb-coffee.jpg"
};
let activeItem=null, featureItem=null, activeSection="sightings", mode="",formKey="";
let boardRequest=0,detailRequest=0,featureRequest=0,searchTimer,toastTimer;
const localToday=()=>{const d=new Date();return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10)};
const compareUrl=id=>{const u=new URL("/",location.origin);u.searchParams.set("item",id);return u};
const findThread=id=>[activeItem,featureItem,...state.threads].find(t=>t?.id===id);
function currentTest(){try{return sessionStorage.getItem("pricewitness-test")||""}catch{return ""}}
const periodLabel=t=>t.campaign?"Price check "+t.campaign:windowLabel(t.period_start,t.period_minutes);
function toast(message) {
  $("#toast").textContent=message;
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>$("#toast").textContent="",3300);
}
async function request(params, body) {
  const url="/api/community"+(params?"?"+new URLSearchParams(params):"");
  const res=body?await send(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}):await read(url,{cache:"no-store"});
  const data=await res.json().catch(()=>({}));
  if(!res.ok)throw Error(data.error || "Couldn’t reach the price index. Try again.");
  return data;
}
const feedPanel=createFeedPanel({dialog,show,field,button,h,requireAccess,openResult:async id=>{
  await Promise.all([refresh(),refreshFeature()]);await openDetail(id);toast("Your price was added.");
}});
const check=createCheck({dialog,show,h,request,requireAccess,toast,
  openDetail:id=>openDetail(id),
  openYou:()=>profile(),
  // "Add a price" from the home page: the item picked takes the shopper's price (the same form as "Add a price" on an item).
  addTo:t=>share(t,true),
  afterAdd:()=>Promise.all([refresh(),refreshFeature()]).catch(()=>{}),
  // Nothing matched: start a new comparison with what the shopper typed, pasted or shared.
  startNew:what=>{
    const amount=what.cents!=null?(what.cents/100).toFixed(2):"";
    // Keep what they typed as the item, minus the store's name, so they don't type it twice.
    // Rides, travel and plans ask for something else there, so only stores get it.
    const typed=what.link?"":String(what.words||"").trim();
    const site=String(what.site||"").trim();
    const at=site?typed.toLowerCase().indexOf(site.toLowerCase()):-1;
    const rest=(at<0?typed:typed.slice(0,at)+" "+typed.slice(at+site.length)).replace(/\s+/g," ").replace(/^(?:\s|at\b|from\b|[-,:])+|(?:\s|\bat|\bfrom|[-,:])+$/gi,"").trim();
    const item=(what.name||rest).slice(0,120);
    if(what.provider&&Object.hasOwn(markets,what.provider)){
      // A guess at how they got it, which they can change: a pasted link usually means it was shipped,
      // a barcode photo that they were in the store.
      const modes=markets[what.provider].modes;
      const fulfillment=what.source==="link"&&modes.includes("Shipping")?"Shipping":what.source==="barcode"&&modes.includes("In store")?"In store":undefined;
      return feedPanel.compose({provider:what.provider,amount,productCode:what.code||undefined,offer:(markets[what.provider].location==="store"?item:what.name)||undefined,fulfillment},"publish");
    }
    return share({merchant:site,title:item,variant:what.code?"Item number "+what.code:"",category:"Retail",currency:"USD"},false,{amount});
  }});
function localDetails(t) {
  if(!t.period_start)return "";
  const spec=JSON.parse(t.offer_spec);
  const product=spec.productCode ? '<span>UPC or SKU '+h(spec.productCode)+'</span>' : '';
  return '<div class="market-facts"><strong>'+h(t.market)+'</strong>'+product+'<span>'+h(markets[spec.provider].basis)+' · '+h(periodLabel(t))+'</span></div>';
}
function thumb(t) {
  const src=photos[t.id];
  return `<span class="thumb ${h(t.category.toLowerCase())}" aria-hidden="true">${src?`<img src="${src}" alt="" loading="lazy" width="51" height="51">`:icon(catIcon[t.category],22)}</span>`;
}
function mark(t,full=false) {
  const label=t.saved?"Remove from saved":"Save";
  return button("save",icon("bookmark",16)+(full?(t.saved?"Saved":"Save"):""),(full?"small-btn ":"mark ")+(t.saved?"on":""),attr(t.id)+` aria-label="${label}" aria-pressed="${!!t.saved}"`);
}
// "Leaves out 1 price far from the others": said wherever the gap is shown, since the gap doesn't count those prices.
const farOffNote=n=>n?"Leaves out "+n+" price"+(n===1?"":"s")+" far from the others":"";
function row(t) {
  // The range and the gap use the prices in the gap (gapLow to gapHigh): prices far from the others are left out.
  const low=t.gapLow??t.low, high=t.gapHigh??t.high;
  const range = (t.count===1 || low===high ? h(price(low,t.currency)) :
    h(price(low,t.currency))+'<span class="range-dash"> – </span>'+h(price(high,t.currency)))+
    (t.farOff?`<small class="range-note" title="${h(farOffNote(t.farOff))}">${t.farOff} far-off price${t.farOff===1?"":"s"} left out</small>`:"");
  const gap=t.count<2?'<span class="reporter-note">Just one</span>':
    `<span class="gap-badge ${high===low?"flat":""}">${high>low?icon("up-right",12):""}${t.percent===null?h(price(high-low,t.currency)):t.percent+"%"}</span>`;
  return `<tr><td>${button("detail",thumb(t)+`<span class="item-info"><span class="item-name">${h(t.title)}</span><span class="item-meta">${h(t.merchant)}${t.market?" · "+h(t.market):""}<span class="mobile-count">· ${t.count.toLocaleString()} ${t.count===1?"price":"prices"}</span>${t.examples?"<em>Example</em>":""}</span>${t.period_start||t.campaign?'<small class="item-period">'+h(t.period_start?periodLabel(t):"Price check "+t.campaign)+'</small>':""}</span>`,"item-link",attr(t.id))}</td>
    <td class="range-data">${range}${t.currency==="USD"?"":` <small class="currency">${h(t.currency)}</small>`}</td>
    <td class="stat-n">${t.count.toLocaleString()}</td><td>${gap}</td><td class="save-cell">${mark(t)}</td></tr>`;
}
function renderShell() {
  const titles={feed:["Look up prices","See what people paid for the same thing."],saved:["Saved","Things you’re keeping an eye on."],mine:["My prices","Prices and comments you’ve added."]};
  $("#page-intro").hidden=state.view==="feed";
  $("#door").hidden=state.view!=="feed";
  // On the home page the big "Check a price" box is right there, so the header's Check button steps aside.
  document.body.classList.toggle("home",state.view==="feed");
  if(typeof check!=="undefined")showFollowUp();
  $("#page-title").textContent=titles[state.view][0];
  $("#page-sub").textContent=titles[state.view][1];
  document.querySelectorAll(".nav").forEach(b=>{b.classList.toggle("active",(b.dataset.act==="find"?"feed":b.dataset.act)===state.view);if((b.dataset.act==="find"?"feed":b.dataset.act)===state.view)b.setAttribute("aria-current","page");else b.removeAttribute("aria-current")});
  $("#filters").innerHTML=["All",...categories].map(c=>button("category",(c==="All"?"":icon(catIcon[c],13))+h(c),"filter "+(c===state.category?"selected":""),`data-cat="${h(c)}" aria-pressed="${c===state.category}"`)).join("");
}
function renderBoard() {
  $("#result-count").textContent=state.total.toLocaleString();
  $("#index-title").textContent=state.query?"Search results":state.view==="saved"?"Saved":state.view==="mine"?"Your prices":"Prices people saw";
  if(state.threads.length) {
    $("#cards").innerHTML=`<table class="index-table"><caption class="sr">Items, the prices people saw, how many prices, and the gap between the lowest and highest price</caption><thead><tr><th scope="col">Item and store</th><th scope="col">Prices seen</th><th scope="col">Prices</th><th scope="col">Gap</th><th scope="col"><span class="sr">Save</span></th></tr></thead><tbody>${state.threads.map(row).join("")}</tbody></table>`;
  } else {
    const msg=state.query||state.category!=="All"?"Try other words or another category.":state.view==="saved"?"Tap the bookmark on any item to keep an eye on its prices.":state.view==="mine"?"Check a price, then add it to help the next person.":"Be the first to add a price.";
    $("#cards").innerHTML=`<section class="empty"><h3>${state.view==="saved"&&!state.query&&state.category==="All"?"Nothing saved yet":"Nothing here yet"}</h3><p>${msg}</p>${button(state.view==="mine"?"check":"feed",state.view==="mine"?"Check a price":"See all prices","small-btn")}</section>`;
  }
  $("#more-posts").innerHTML=state.next!==null?button("load-more","Show more "+icon("down",13),"load-more"):"";
}
const featurePhotos = {
  "example-headphones":"/headphones.jpg", "example-flight":"/feature-flight.jpg",
  "example-ride":"/feature-ride.jpg", "example-hotel":"/feature-hotel.jpg"
};
const featureSubjects = {
  "example-headphones":"Same headphones.", "example-flight":"Same flight.",
  "example-ride":"Same ride.", "example-hotel":"Same room."
};
let featureChoices = [];
let selectedFeature = "";
function renderFeature(t) {
  const src = featurePhotos[t.id];
  const index = featureChoices.findIndex(choice => choice.id === t.id);
  // The headline and the two price tags use the gap, which leaves out prices far from the others; the chart shows them all.
  const low = t.gapLow ?? t.low, high = t.gapHigh ?? t.high;
  const difference = low === high ? "Same price." : price(high - low, t.currency) + " apart.";
  const tags = t.plot.edges.map((edge,i) => {
    const label = t.plot.edges.length === 1 ? "Price seen" : i === 0 ? "Lowest price" : "Highest price";
    return button("edge", `<span>${label}</span><strong>${h(price(edge.cents,t.currency))}</strong><small>${h(edge.context)}</small>`,
      "price-ticket " + (i === 0 ? "low-ticket" : "high-ticket"), `data-edge="${i}" aria-label="${h(label + ", " + price(edge.cents,t.currency) + ". See these prices.")}"`);
  }).join("");
  const pager = featureChoices.length > 1 ? `<div class="feature-pager">
    ${button("turn-feature",icon("down",17),"previous-feature",'data-step="-1" aria-label="Previous example"')}
    <span aria-label="Item ${index+1} of ${featureChoices.length}">${index+1} / ${featureChoices.length}</span>
    ${button("turn-feature",icon("down",17),"next-feature",'data-step="1" aria-label="Next example"')}</div>` : "";
  const holder = $("#featured");
  holder.setAttribute("aria-label",(t.examples?"Example: same":"Same")+" thing, different prices");
  holder.innerHTML = `<article class="spotlight">
    <figure class="feature-figure">
      <div class="feature-art ${src ? "" : "type-only"}">
        ${src ? `<img class="feature-photo" alt="" src="${src}" fetchpriority="high" width="627" height="627">` :
          `<span class="feature-category">${icon(catIcon[t.category],38)}${h(t.category)}</span>`}
        ${tags}
      </div>
      <figcaption><span>Same thing, different prices</span>${pager}</figcaption>
    </figure>
    <header class="feature-story"><div class="feature-byline"><span>${h(t.merchant)}</span>${t.examples ? '<span class="sample-label">Example, not real prices</span>' : ''}</div>
      <h2>${h(featureSubjects[t.id] || t.title)} <em>${h(difference)}</em></h2>
      ${t.farOff ? `<p class="far-note">${h(farOffNote(t.farOff))}.</p>` : ""}
      <p class="feature-offer">${h(featureSubjects[t.id] ? t.title : t.category)}<span aria-hidden="true"> · </span>${h(t.currency)}</p>
      <p class="feature-terms">${h(t.variant)}</p>${localDetails(t)}
    </header>
    <div class="feature-lab" id="focus-plot"></div>
    <div class="feature-source">${button("detail","See all " + t.count.toLocaleString() + " prices","source-link",attr(t.id))}</div>
  </article>`;
  mountPricePlot($("#focus-plot"),t.plot,band=>openBand(t,band),cents=>check.answer(t.id,{cents}));
}
async function refreshFeature(focusStep) {
  const stamp = ++featureRequest;
  const holder = $("#featured");
  holder.hidden = state.view !== "feed";
  if (holder.hidden) return;
  holder.setAttribute("aria-busy","true");
  try {
    const params = {mode:"featured"};
    if (selectedFeature) params.id = selectedFeature;
    const {item,choices} = await request(params);
    if (stamp !== featureRequest) return;
    const same = featureItem?.id === item.id && JSON.stringify(featureItem.plot) === JSON.stringify(item.plot)
      && JSON.stringify(featureChoices) === JSON.stringify(choices);
    featureItem = item;
    featureChoices = choices;
    if (selectedFeature) selectedFeature = item.id;
    if (!same) renderFeature(item);
    if (focusStep) holder.querySelector('[data-step="'+focusStep+'"]')?.focus({preventScroll:true});
  } catch (error) {
    if (stamp !== featureRequest) return;
    selectedFeature = featureItem?.id || "";
    if (featureItem) toast("Couldn't load the next example. Try again.");
    else holder.innerHTML = '<div class="feature-loading" role="status"><h2>Same thing, different prices</h2><p>This example couldn’t load. '+button("retry-feature","Try again","text-btn")+'</p></div>';
  } finally {
    if (stamp === featureRequest) holder.removeAttribute("aria-busy");
  }
}
function turnFeature(step) {
  const index = featureChoices.findIndex(choice=>choice.id===(selectedFeature || featureItem.id));
  selectedFeature = featureChoices[(index + step + featureChoices.length) % featureChoices.length].id;
  return refreshFeature(step);
}
async function refresh(append=false) {
  const n=++boardRequest;
  $("#index").setAttribute("aria-busy","true");
  try{
    const offset=append?state.next:0;
    const data=await request({mode:"board",view:state.view,category:state.category,q:state.query,sort:state.sort,offset:offset||0});
    if(n!==boardRequest)return;
    state.threads=append?[...new Map([...state.threads,...data.threads].map(t=>[t.id,t])).values()]:data.threads;
    Object.assign(state,{next:data.next,total:data.total,signed:data.signedIn,ready:true});
    $("#load-status").innerHTML="";renderBoard();
  }catch(e){
    if(n!==boardRequest)return;
    if(append && $("#more-posts button"))$("#more-posts button").disabled=false;
    $("#load-status").innerHTML='<p class="message">'+h(e.message)+" "+button("retry","Retry")+'</p>';
  }finally{if(n===boardRequest)$("#index").removeAttribute("aria-busy")}
}
function setView(view) {
  clearTimeout(searchTimer);
  Object.assign(state,{view,category:"All",query:""});
  $("#search-term").value="";
  renderShell();
  if(dialog.open)dialog.close();
  return Promise.all([refresh(),refreshFeature()]);
}
function show(title,content,kind="info") {
  mode=kind;
  ++detailRequest;
  dialog.innerHTML=`<div class="modal-head"><h2 id="dialog-title" tabindex="-1">${h(title)}</h2>${button("close",icon("close",16),"icon-btn",'aria-label="Close dialog"')}</div><div class="modal-body">${content}</div>`;
  if(!dialog.open)dialog.showModal();
  dialog.scrollTop=0;
  $("#dialog-title").focus({preventScroll:true});
}
function close(){dialog.close()}
dialog.addEventListener("close",()=>{
  ++detailRequest;mode="";activeItem=null;
  const url=new URL(location.href);
  url.searchParams.delete("item");url.searchParams.delete("view");url.searchParams.delete("check");history.replaceState(null,"",url);
});
dialog.addEventListener("click",e=>{
  if(e.target!==dialog)return;
  const r=dialog.getBoundingClientRect();
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close();
});
// A price more than 3 times the middle price, or less than a third of it, may be a typo or a different item.
// It stays listed with a label, and the gap leaves it out (farFromMiddle in data.js; methods page, "Keeping the data honest").
const farFromOthers=(x,t)=>farFromMiddle(x.cents,t.median??t.plot?.median,t.count);
function sightingRow(x,t,removal="") {
  // Other shoppers' times arrive rounded to the hour.
  const when=!x.observed_at?dayLabel(x.seen):x.rounded?new Date(x.observed_at).toLocaleString(undefined,{month:"short",day:"numeric",year:"numeric",hour:"numeric"})+" hour":new Date(x.observed_at).toLocaleString();
  const odd=farFromOthers(x,t)?'<span class="odd-chip">Far from the other prices: not counted in the gap</span>':"";
  return `<div class="sighting-row"><strong>${h(price(x.cents,t.currency))}</strong><div>${odd}${h(x.context)}<small>${h(x.alias)} · ${h(when)} ${x.channel?" · "+h(x.channel):""} ${removal}</small>${evidenceBadges(x,cents=>price(cents,t.currency))}</div></div>`;
}
function openBand(t,band) {
  const low=price(band.lo,t.currency),high=price(band.hi,t.currency);
  const range=band.lo===band.hi ? low : low+" – "+high;
  show("Prices in this range",`<div class="band-summary"><strong>${h(range)}</strong>
    <span>${h(t.title)} · ${h(t.merchant)} · ${h(t.currency)}</span>
    <small>${band.n == null ? (t.examples ? "Example prices" : "Prices people saw") : band.n.toLocaleString()+(t.examples?" example":"")+" "+(band.n===1?"price":"prices")}</small></div>
    <div id="band-rows"></div><div id="band-status" role="status"></div>
    <div class="band-actions"><button id="band-more" type="button" class="small-btn" hidden>Show more prices</button>
    ${button("detail","See all prices "+icon("arrow-right",14),"small-btn",attr(t.id))}</div>`,"band");
  const generation=detailRequest;
  const status=$("#band-status"),more=$("#band-more"),rows=$("#band-rows");
  let offset=0;
  async function loadPage() {
    more.disabled=true;
    status.textContent="Loading prices…";
    try {
      const data=await request({mode:"sightings",id:t.id,min:band.lo,max:band.hi,offset});
      if (generation!==detailRequest) return;
      rows.insertAdjacentHTML("beforeend",data.rows.map(x=>sightingRow(x,t)).join(""));
      offset+=data.rows.length;
      status.textContent=offset?"":"These prices are no longer available.";
      more.hidden=!data.more;
      more.textContent="Show more prices";
    } catch(error) {
      if (generation!==detailRequest) return;
      status.textContent=error.message;
      more.hidden=false;
      more.textContent="Try again";
    } finally {more.disabled=false}
  }
  more.addEventListener("click",loadPage);
  loadPage();
}
function recordList(t) {
  const comments=activeSection==="comments";
  const list=comments?t.comments:t.quotes;
  const entries=list.map(x=>{
    const removal=x.own?button(comments?"remove-comment":"remove-quote","Remove","text-btn",attr(x.id)):"";
    const by=h(x.alias)+" · "+h(dayLabel(comments?x.created:x.seen));
    // Each device can report someone else's comment once. After reports from 3 devices it is hidden from everyone but its author.
    const report=comments&&!x.own&&!t.examples?(x.reported?'<span class="reported-note">Reported</span>':button("report-comment","Report","text-btn",attr(x.id))):"";
    const hidden=comments&&x.hidden?'<p class="form-note">Only you can see this comment now: several people reported it.</p>':"";
    return comments?`<div class="comment-row"><div>${h(x.body)}</div><small>${by} ${removal}${report}</small>${hidden}</div>`:
      sightingRow(x,t,removal);
  }).join("");
  return entries+(!list.length?'<p class="muted">No comments yet.</p>':"")+
    ((comments?t.moreComments:t.moreQuotes)?button("more-records","Show more "+(comments?"comments":"prices"),"small-btn detail-more"):"")+
    (comments?'<form id="comment-form"><label class="field">Your comment<textarea name="body" required maxlength="750" placeholder="What should people check before comparing? (size, fees, dates…)"></textarea></label><div class="form-actions"><span class="error-text" role="alert"></span><button type="submit" class="small-btn">Post comment</button></div></form>':"");
}
function renderRecords() {
  const t=activeItem;if(!t||!$("#record-tabs"))return;
  $("#record-tabs").innerHTML=["sightings","comments"].map(s=>button("section",(s==="comments"?"Comments ("+t.replies:"Prices ("+t.count.toLocaleString())+")","",`data-section="${s}" aria-pressed="${s===activeSection}"`)).join("");
  $("#records").innerHTML=recordList(t);
}
function renderDetail(t,section) {
  activeItem=t;activeSection=section;formKey=crypto.randomUUID();
  const sample=t.examples?'<span class="example-chip">Example, not real prices</span>':"";
  const note=t.examples?"These prices are made up to show how PriceWitness works. To check a real price, look up the real thing.":"These are prices people saw. Before comparing, check that the dates, fees and rules match.";
  const shoppers=t.shoppers!=null&&!t.examples?` · ${t.count.toLocaleString()} price${t.count===1?"":"s"} from ${t.shoppers.toLocaleString()} ${t.shoppers===1?"person":"people"}`:"";
  const test=t.campaign&&!t.period_start?`<div class="market-facts"><strong>Price check ${h(t.campaign)}</strong><span>Prices from one organized test, kept apart from everyday prices.</span></div>`:"";
  show(t.title,`<div class="detail-meta"><span class="pill">${h(t.category)}</span> · ${h(t.merchant)} · ${h(t.currency)}${shoppers} ${sample}</div><p>${h(t.variant)}</p>${localDetails(t)}${test}${evidenceSummary(t.evidence)}${speakUpLine(t.speakup)?'<p class="note-box">'+h(speakUpLine(t.speakup))+'</p>':""}
    <div class="detail-plot" id="detail-plot"></div>
    <div class="detail-tools">${button("check-item",icon("check",14)+"Check my price","primary",attr(t.id))}${t.examples?"":button("add-quote",icon("plus",14)+"Add a price","small-btn",attr(t.id))}${APPS_SHOWN&&t.offer_spec?button("connect-offer","Connect an app","small-btn",attr(t.id)):""}${mark(t,true)}${button("like",icon("thumb",14)+"Helpful"+(t.votes?" "+t.votes:""),"small-btn",attr(t.id)+' aria-pressed="'+!!t.liked+'"')}${button("copy-link",icon("link",14)+"Copy link","small-btn",attr(t.id))}</div>
    <p class="note-box">${h(t.period_start?"Each person’s newest price in this "+(t.campaign?"price check":"time window")+" counts once. Check that the route or store, fees and account match before comparing.":note)}</p><div id="record-tabs" class="detail-tabs"></div><div id="records"></div>`,"detail");
  mountPricePlot($("#detail-plot"),t.plot,band=>openBand(t,band),cents=>check.answer(t.id,{cents}));
  history.replaceState(null,"",compareUrl(t.id));renderRecords();
}
async function openDetail(id,section="sightings") {
  const known=findThread(id);
  show(known?.title||"Prices",'<p role="status">Loading prices…</p>',"loading");
  const n=detailRequest;
  try {
    const {item,signedIn}=await request({mode:"item",id});
    if(n!==detailRequest||!dialog.open)return;
    state.signed=signedIn;state.ready=true;renderDetail(item,section);
  } catch(e){if(n===detailRequest)show("This item couldn’t load",'<p>'+h(e.message)+'</p>'+button("detail","Try again","small-btn",attr(id)))}
}
async function moreRecords(b) {
  b.disabled=true;
  const t=activeItem,section=activeSection,key=section==="comments"?"comments":"quotes";
  const data=await request({mode:section,id:t.id,offset:t[key].length});
  if(activeItem!==t||activeSection!==section||mode!=="detail")return;
  t[key].push(...data.rows);t[section==="comments"?"moreComments":"moreQuotes"]=data.more;
  renderRecords();
}
// The You page. It opens at once; the private "Your stickers" part (public/you.js) is filled in when the server
// answers. A late answer is dropped if the dialog has moved on, and filling it in never moves keyboard focus.
async function profile() {
  show("You",youBlock(youLoading())+'<h3>Your prices and saved items</h3><div class="detail-tools">'+button("mine","My prices","small-btn")+button("saved","Saved","small-btn")+'</div>'+
    '<h3>Your name on posts</h3><p>Pick the name shown next to your comments. Leave it blank to stay anonymous. Prices you add from a price check are always anonymous.</p><form id="profile-form">'+field("Name to show (saved on this device)","alias",{max:32,required:false,value:savedAlias(),placeholder:"Anonymous shopper"})+'<div class="form-actions"><button type="submit" class="primary">Save</button></div></form>'+
    (APPS_SHOWN?'<h3>For organizers and regular reporters</h3><p>Connect an app or the browser helper to add prices as you shop.</p><div class="detail-tools">'+button("feeds","Connect an app","small-btn")+'</div>':""),"you");
  await fillYou();
}
// Reads the stickers and fills the "Your stickers" part, and nothing else in the dialog.
async function fillYou() {
  const stamp=detailRequest,block=$("#you-stickers");
  let content;
  try {
    const {you}=await request({mode:"you"});
    if(!you)throw Error("No answer");
    content=youSection(you);
  } catch {content=youFailed()}
  if(stamp!==detailRequest||!dialog.open||mode!=="you"||!block.isConnected)return;
  block.innerHTML=content;
}
// "Try again", shown when the stickers couldn't load. It refills only that part: the dialog is not redrawn, so a
// name being typed stays and nothing scrolls. The button it replaces had focus, so focus moves to the part itself.
async function retryYou() {
  const block=$("#you-stickers");
  if(mode!=="you"||!block)return;
  const inside=block.contains(document.activeElement);
  block.innerHTML=youLoading();
  if(inside)block.focus({preventScroll:true});
  await fillYou();
}
function field(label,name,opts={}){const {type="text",value="",placeholder="",max=100,required=true,extra=""}=opts;return '<label class="field">'+h(label)+'<input type="'+type+'" name="'+name+'" '+(required?"required ":"")+'maxlength="'+max+'" value="'+h(value)+'" placeholder="'+h(placeholder)+'" '+extra+'></label>'}
function select(label,name,arr,selected){return '<label class="field">'+h(label)+'<select name="'+name+'">'+arr.map(c=>'<option '+(c===selected?"selected":"")+'>'+h(c)+'</option>').join("")+'</select></label>'}
// The price and the day are all a form needs. Everything else is optional and folds under "Add details".
function quoteMain(n,amount=""){return '<div class="form-row">'+field("Price you saw","amount"+n,{type:"number",value:amount,placeholder:"0.00",extra:'min="0" max="999999999.99" step="0.01" inputmode="decimal"'})+field("Day you saw it","seen"+n,{type:"date",value:localToday(),extra:'max="'+localToday()+'"'})+'</div>'}
function quoteMore(n,flat=true){return field("Time you saw it","time"+n,{type:"time",required:false})+field("Anything that changed the price?","context"+n,{max:180,required:false,placeholder:"e.g. used a coupon, member price, includes delivery"})+evidenceFields(String(n),{flat})}
function quoteFields(n,label,amount=""){return '<fieldset><legend>'+h(label)+'</legend><div class="field-set">'+quoteMain(n,amount)+quoteMore(n,false)+'</div></fieldset>'}
const addDetails=content=>'<details class="add-details"><summary>Add details <span class="form-note">(optional: they make your price more useful)</span></summary><div class="field-set">'+content+'</div></details>';
function requireAccess(){
 if(!state.ready){toast("The feed is connecting. Try again in a moment.");return false}
 // No account needed: the first price, save or comment makes a private code on this device (device.js).
 return true;
}
function savedAlias(){try{return localStorage.getItem("pricewitness-alias")||""}catch{return ""}}
function share(t=null,append=false,prefill={}){
 if(append && t?.offer_spec)return feedPanel.compose({...JSON.parse(t.offer_spec),campaign:t.campaign||""},"publish",true);
 if(!requireAccess())return;
 formKey=crypto.randomUUID();
 // Three things up front: the store, what was bought and the price (the day is filled in). The rest is optional.
 const base=append?'<div class="note-box"><strong>'+h(t.title)+'</strong><div class="form-note">'+h(t.merchant)+(t.variant?' · '+h(t.variant):'')+' · '+h(t.currency)+'</div></div>':'<div class="form-row">'+field("Store or company","merchant",{max:60,value:t?.merchant||"",placeholder:"e.g. Walmart"})+field("What did you buy? Include the size","title",{value:t?.title||"",placeholder:"e.g. Tide Pods, 42 count"})+'</div>';
 const more=(append?"":'<div class="form-row">'+select("Kind of purchase","category",categories,t?.category||"Retail")+select("Currency","currency",currencies,t?.currency||"USD")+'</div>'+field("Anything else that makes it the same thing?","variant",{max:180,required:false,value:t?.variant||"",placeholder:"Color or seller, or flight number, date and fare type"}))+
   quoteMore(1)+
   (append?"":field("Price check code","campaign",{required:false,max:40,value:currentTest(),placeholder:"Only if you joined an organized price check",extra:'pattern="[A-Za-z0-9][A-Za-z0-9\\-]{1,39}" autocomplete="off"'}))+
   field("Name to show","alias",{required:false,max:32,value:savedAlias(),placeholder:"Anonymous shopper"})+
   '<div id="second-quote">'+button("second-quote",icon("plus",14)+" Add a second price","text-btn")+'</div>';
 show(append?"Add a price":"Start a new comparison",'<p class="side-sub">'+(append?"":"The store, what you bought and the price are enough. ")+'Leave out names, addresses and order numbers.</p><form id="quote-form" '+(append?'data-thread="'+h(t.id)+'"':"")+'>'+base+quoteMain(1,prefill.amount||"")+addDetails(more)+'<span class="form-note">Your price will be shown to everyone. Your name is shown only if you type one.</span><div class="error-text" role="alert"></div><div class="form-actions">'+button("close","Cancel","small-btn")+'<button class="primary" type="submit">Add price '+icon("arrow-right",15)+'</button></div></form>'+(!append?'<p class="form-note list-way">Shopped at a big chain or app? '+button("feeds","Pick it from the list of stores","text-btn")+' to compare with people nearby.</p>':""),"share");
}
const information={
 about:["Who we are",'<p><strong>We’re shoppers who want to know whether the price we were shown is the price other people got.</strong> So we built a place for shoppers to compare notes.</p><p>PriceWitness is a small, independent project. It answers one everyday question: was I charged about what other people were, for the same thing? It sticks to what shoppers saw and doesn’t guess why any one company set a price.</p><h3>How it’s paid for</h3><p>PriceWitness has no ads, affiliate links, coupon commissions or paid placement. It takes no money from the companies whose prices it shows, and it doesn’t ask for your store passwords.</p><h3>Open for anyone to check</h3><p>The code is open source, so anyone can see exactly how it works: <a href="https://github.com/ryan77718/pricewitness" target="_blank" rel="noopener">PriceWitness on GitHub</a>. The <a href="/methods">methods page</a> explains how prices are matched, what each answer means and what the data can’t show.</p><h3>Contact</h3><p>Questions, press and partners: <a href="mailto:price_witness@outlook.com">price_witness@outlook.com</a>. To report a security or privacy problem privately, see <a href="https://github.com/ryan77718/pricewitness/security/policy" target="_blank" rel="noopener">how to report it</a>.</p>'],
 how:["How PriceWitness works",'<ol class="privacy-list"><li><strong>Find it.</strong> Paste a link or type the store and item. Pick the one that matches what you saw.</li><li><strong>Check your price.</strong> Type the price you saw. PriceWitness shows whether other people saw about the same, more or less. Your price stays on your device.</li><li><strong>Double-check and help.</strong> Check again signed out, or ask a friend to check. If you want, add your price so the next person gets a better answer.</li></ol><p>Prices change for many reasons: sales, coupons, fees, stock and timing. A difference shows what people saw. It can’t prove why.</p><p>Items marked “Example” use made-up prices to show how it works.</p><p><a href="/methods">Read the full methods</a>: how prices are matched, how answers are worked out, what each field means and what the data can’t show.</p>'],
 privacy:["Privacy",'<p><strong>Checking a price is private.</strong> The price you type to check stays on your device. It is sent only if you tap “Add my price.”</p><h3>What other people see</h3><p>Prices you add, the day and hour you saw them, the item details, comments, and the name you choose. With no name, you show as Anonymous shopper. The browser helper sends only a price you pick. Your store passwords stay with the store.</p><h3>What stays private</h3><p>Other people see the hour you saw a price, not the minute. For rides, delivery, hotels and flights, each item also shows its 15- or 30-minute window. Your setup answers (signed in, member, phone or computer, app or website, where you were) and your state are never shown one price at a time. They appear only as totals once at least three people add prices for the same item. Screenshots and page captures never leave your device: only a digital fingerprint is sent. The app does not record your internet (IP) address with your prices. The state you pick when adding a price is remembered only on your device.</p><h3>What the app stores</h3><p>There’s no PriceWitness account or password. The first time you add a price, save an item, comment, vote or report a comment, your browser makes a private code and keeps it on this device; the site stores only a fingerprint of it. The code links what you do to this device, so you can see your prices, comments and saved items, remove your prices and comments, and see your private You page. If you clear this site’s data or switch devices, you start fresh: what you added stays, but it no longer shows as yours. A name to show can be saved on this device.</p><h3>Signing in</h3><p>While PriceWitness is open only to invited people, Cloudflare’s sign-in asks for your email address and sends you a one-time code. Cloudflare sees your email address and keeps a record of each sign-in (your email address, the time and your internet address), which the site’s owner can see. PriceWitness uses your email address only to recognize the site’s owner, and never stores it with your prices, comments or anything else.</p><h3>Who runs the servers</h3><p>The site is hosted by Cloudflare. Like any host, Cloudflare sees visitors’ internet addresses; PriceWitness does not store them with your prices. The first time a new device adds something, Cloudflare’s person check (Turnstile) runs once to keep out automated programs. It loads only then, and Cloudflare sees only a short fingerprint of your device’s code, never the code. Cloudflare also keeps the site’s error notes for 7 days; they hold no email or internet addresses and no device codes.</p><h3>What you can remove</h3><p>You can remove your own prices and comments from this device at any time, and undo a save or a vote. Reports of a comment, taps of “I asked”, “I filed” and “I shared”, and your answer about getting money back can’t be taken back. A price or comment you remove within a day of adding it still counts toward your daily limit until that day is over. Disconnecting an app stops new prices and deletes the store, item and ZIP codes it saved; prices already added stay until you remove them. A removed price’s fingerprint stays in the public daily list; the fingerprint alone reveals nothing about you or the price. To ask for anything else to be removed, email <a href="mailto:price_witness@outlook.com">price_witness@outlook.com</a>.</p><p>This site has no ads, tracking pixels or outside analytics. <a href="/methods#privacy">More in the methods</a> · <a href="/rules">House rules</a></p>'],
 guidelines:["Rules for adding prices",'<ul class="privacy-list"><li>Add prices you really saw. Include the day, store, fees, any member price and the exact item or trip.</li><li>Compare like with like. Start a new comparison for a different size, seller, currency or fare type.</li><li>Say what you saw, not why. Don’t claim a price was based on who you are unless you can show it.</li><li>Protect privacy. Leave out names, home addresses, account numbers and order numbers.</li><li>Keep comments about the item and the price, and be kind.</li></ul><p><a href="/rules">The full house rules</a>: who runs the site, removals and reusing the data.</p>']
};


async function reactTo(b,t,action) {
  if(!requireAccess())return;
  b.disabled=true;
  const enabled=action==="save"?!t.saved:!t.liked;
  await request(null,{action,thread:t.id,enabled});
  const records=new Set([activeItem,featureItem,...state.threads].filter(x=>x?.id===t.id));
  for(const item of records){
    if(action==="save")item.saved=enabled;
    else {item.liked=enabled;item.votes+=enabled?1:-1}
  }
  if(mode==="detail"&&activeItem?.id===t.id){
    if(action==="save")b.outerHTML=mark(activeItem,true);
    else {b.disabled=false;b.setAttribute("aria-pressed",String(enabled));b.innerHTML=icon("thumb",14)+"Helpful"+(t.votes?" "+t.votes:"")}
  }
  if(state.view==="saved")await refresh();else renderBoard();
  if(!dialog.open)toast(action==="save"?(enabled?"Saved.":"Removed from saved."):(enabled?"Marked helpful.":"Vote removed."));
}
document.addEventListener("click",async e=>{
  const b=e.target.closest("[data-act]");if(!b)return;
  // A link (the item's name on the You page) opens in place; with Ctrl, Shift or Alt held the browser follows it.
  if(b.tagName==="A"){if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;e.preventDefault()}
  const action=b.dataset.act,id=b.dataset.id,t=findThread(id);
  try{
    switch(action){
      case "close": return close();
      case "find":{
        if(state.view!=="feed" || state.category!=="All")await setView("feed");
        $("#index").scrollIntoView({block:"start"});
        $("#search-term").focus({preventScroll:true});
        return;
      }
      case "feed":case "saved":case "mine":return await setView(action);
      case "check":{
        if(state.view==="feed" && !$("#door").hidden && !dialog.open){
          $("#door").scrollIntoView({block:"start"});$("#door-input").focus({preventScroll:true});return;
        }
        return check.find("");
      }
      case "add-price":return check.find($("#door-input").value.trim(),{intent:"add"});
      case "check-item":return await check.answer(id);
      case "phone-share":return check.phoneHelp();
      case "pick-image":return check.pickImage(b.dataset.kind);
      case "followup":{
        const counted=await check.answerFollowUp(b.dataset.id,b.dataset.kind);
        toast(b.dataset.kind==="skip"?"We won't ask about that again.":b.dataset.kind==="waiting"?"Thanks. We'll ask again in a few weeks.":counted?"Thank you. Your answer helps the next person.":"Your answer couldn’t be saved. Please try again later.");
        showFollowUp();
        $("#door-input").focus({preventScroll:true});
        return;
      }
      case "about":case "how":case "privacy":case "guidelines":return show(...information[action]);
      case "report-comment":{
        if(!requireAccess())return;
        const tid=activeItem.id;
        return show("Report this comment?",'<p>Report it if it’s spam, rude, off topic, or shares someone’s private details. A comment reported from 3 different devices is hidden from everyone but the person who wrote it.</p><div class="form-actions">'+button("detail","Keep it","small-btn",attr(tid))+button("confirm-report","Report","primary",attr(id)+' data-thread="'+h(tid)+'"')+'</div>');
      }
      case "confirm-report":{
        b.disabled=true;await request(null,{action:"report-comment",id});
        await openDetail(b.dataset.thread,"comments");toast("Thanks. The comment was reported.");return;
      }
      case "profile":return await profile();
      case "you-retry":return await retryYou();
      case "feeds":return feedPanel.open();
      case "connect-offer":return feedPanel.compose(JSON.parse(t.offer_spec),"connect",true);
      case "category":{
        state.category=b.dataset.cat;
        for (const filter of $("#filters").children) {
          filter.classList.toggle("selected",filter===b);
          filter.setAttribute("aria-pressed",String(filter===b));
        }
        return await refresh();
      }
      case "retry":return await refresh();
      case "turn-feature":return await turnFeature(Number(b.dataset.step));
      case "edge":{
        const edge=featureItem.plot.edges[Number(b.dataset.edge)];
        return openBand(featureItem,{lo:edge.cents,hi:edge.cents});
      }
      case "retry-feature":return await refreshFeature();
      case "load-more":b.disabled=true;return await refresh(true);
      case "detail":return await openDetail(id);
      case "section":activeSection=b.dataset.section;renderRecords();return;
      case "more-records":return await moreRecords(b);
      case "share":case "start-real":case "add-quote":return share(t,action==="add-quote");
      case "save":case "like":return await reactTo(b,t,action);
      case "second-quote":$("#second-quote").innerHTML=quoteFields(2,"Second price")+button("remove-second","Remove second price","text-btn");return;
      case "remove-second":$("#second-quote").innerHTML=button("second-quote",icon("plus",14)+" Add a second price","text-btn");return;
      case "copy-link":{
        const url=compareUrl(id).href;
        try{await navigator.clipboard.writeText(url);b.textContent="Link copied"}catch{show("Comparison link",'<label class="field">Copy this address<input readonly value="'+h(url)+'"></label>');dialog.querySelector("input").select()}
        return;
      }
      case "remove-quote":case "remove-comment":{
        const tid=activeItem.id;
        return show("Remove your "+(action==="remove-quote"?"price":"comment")+"?",'<p>It will be taken off this item’s list.</p><div class="form-actions">'+button("detail","Keep it","small-btn",attr(tid))+button("confirm-remove","Remove","primary",attr(id)+' data-op="'+action+'" data-thread="'+h(tid)+'"')+'</div>');
      }
      case "confirm-remove":{
        b.disabled=true;await request(null,{action:b.dataset.op,id});await Promise.all([refresh(),refreshFeature()]);
        if(b.dataset.op==="remove-quote"&&activeItem?.count===1){close();return}
        await openDetail(b.dataset.thread,b.dataset.op==="remove-comment"?"comments":"sightings");return;
      }
    }
  }catch(err){b.disabled=false;if(dialog.open){let out=dialog.querySelector(".action-error");if(!out){out=document.createElement("p");out.className="error-text action-error";out.setAttribute("role","alert");dialog.querySelector(".modal-body").prepend(out)}out.textContent=err.message}else toast(err.message)}
});
$("#search-term").addEventListener("input",e=>{
  clearTimeout(searchTimer);state.query=e.target.value.trim();++boardRequest;
  searchTimer=setTimeout(()=>refresh(),160);
});
$("#search-form").addEventListener("submit",e=>{e.preventDefault();clearTimeout(searchTimer);refresh()});
$("#door-form").addEventListener("submit",e=>{
  e.preventDefault();
  const text=$("#door-input").value.trim();
  if(!text){$("#door-input").focus();toast("Paste a link, or type the store and item.");return}
  check.find(text);
});
$("#sort").addEventListener("change",e=>{state.sort=e.target.value;refresh()});
document.addEventListener("keydown",e=>{
  if(e.key==="/"&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&!dialog.open&&!["INPUT","TEXTAREA","SELECT"].includes(e.target.tagName)){e.preventDefault();$("#search-term").focus()}
});
document.addEventListener("submit",async e=>{
  const form=e.target;
  if(!["profile-form","quote-form","comment-form"].includes(form.id))return;
  e.preventDefault();
  const values=Object.fromEntries(new FormData(form));
  if(form.id==="profile-form"){
    try{localStorage.setItem("pricewitness-alias",values.alias.trim());close();toast("Saved.")}catch{toast("Your browser couldn’t save that.")}return;
  }
  if(!requireAccess())return;
  const submit=form.querySelector("button[type=submit]");if(submit.disabled)return;
  submit.disabled=true;const label=submit.innerHTML;submit.textContent=form.id==="comment-form"?"Posting…":"Adding…";const error=form.querySelector(".error-text");error.textContent="";
  try{
    if(form.id==="quote-form"){
      const quote=async n=>({cents:Math.round(Number(values["amount"+n])*100),context:values["context"+n],seen:values["seen"+n],
        observedAt:values["time"+n]?new Date(values["seen"+n]+"T"+values["time"+n]).toISOString():"",...await readEvidence(form,String(n))});
      const quotes=values.amount2===undefined?[await quote(1)]:[await quote(1),await quote(2)];
      const result=await request(null,{action:"quote",key:formKey,thread:form.dataset.thread||null,title:values.title,merchant:values.merchant,category:values.category,variant:values.variant,currency:values.currency,alias:values.alias,campaign:values.campaign||"",quotes});
      // Nothing kept: say so, with a new key, so pressing again is a new add, never a replay of this one.
      const outcome=addOutcome(result.kept,quotes.length);
      if(!outcome.added){formKey=crypto.randomUUID();error.textContent=outcome.message;return}
      await Promise.all([refresh(),refreshFeature()]);await openDetail(result.thread);toast(outcome.all?"Your price was added.":addWords.oneOfTwo);
    } else {
      const id=activeItem.id;
      await request(null,{action:"comment",key:formKey,thread:id,body:values.body,alias:savedAlias()});
      await refresh();await openDetail(id,"comments");
    }
  } catch(err){error.textContent=err.message||"Couldn’t save. Try again."}finally{submit.disabled=false;submit.innerHTML=label}
});
let feedRevision,checkingFeed=false;
async function checkLocalUpdates() {
  if(checkingFeed || document.hidden)return;
  if(dialog.open && (mode!=="detail"||!activeItem?.period_start||activeSection!=="sightings"))return;
  if(!dialog.open && (state.threads.length>10 || $("#index").getAttribute("aria-busy")==="true"))return;
  const focused=document.activeElement;
  if(focused?.closest("form,#detail-plot,#focus-plot,#cards,#records,#record-tabs"))return;
  checkingFeed=true;
  try {
    const response=await fetch("/api/local-updates");
    if(!response.ok)return;
    const {revision}=await response.json();
    if(revision===(dialog.open?activeItem?.liveRevision:feedRevision))return;
    if(dialog.open) {
      const before=activeItem,stamp=detailRequest;
      if(mode!=="detail"||!before?.period_start||activeSection!=="sightings"||before.quotes.length>12)return;
      const {item}=await request({mode:"item",id:before.id});
      if(stamp!==detailRequest||before!==activeItem||activeSection!=="sightings"||document.activeElement!==focused)return;
      if(JSON.stringify(before.plot)!==JSON.stringify(item.plot)||JSON.stringify(before.quotes)!==JSON.stringify(item.quotes)){
        activeItem=item;mountPricePlot($("#detail-plot"),item.plot,band=>openBand(item,band),cents=>check.answer(item.id,{cents}));renderRecords();
      }
      // The board is refreshed after the dialog closes, including when a new time window opened.
    } else if(feedRevision!==undefined || revision>0) {
      await Promise.all([refresh(),refreshFeature()]);
    }
    if(!dialog.open)feedRevision=revision;
    else activeItem.liveRevision=revision;
  } catch { /* Keep the displayed prices when the update check is offline. */ }
  finally{checkingFeed=false}
}
hydrateIcons();
// "Connect an app" shows only while the panel allows it (APPS_SHOWN in feed-panel.js); the page's own button starts hidden.
if(APPS_SHOWN)for(const el of document.querySelectorAll("[data-apps]"))el.hidden=false;
renderShell();
await Promise.all([refresh(),refreshFeature()]);
const startUrl=new URL(location.href);
const requested=startUrl.searchParams.get("item");
const joined=testCode(startUrl.searchParams.get("test"));
if(joined){
  try{sessionStorage.setItem("pricewitness-test",joined)}catch{}
  state.query=joined;$("#search-term").value=joined;await refresh();
  toast("Price check "+joined+": prices you add are grouped for this test.");
}
// Shared text arrives after the # in the address, which browsers never send to the server. It is cleared right away.
// A phone can also hand a new share to a page that is already open, so changes to the # are watched too.
// The browser helper opens /#read=1&from=helper&store=…&code=…&name=…&cents=… with what it read on a store's page.
// Only those fields are used, each checked; anything else after the # is ignored.
function helperRead(shared) {
  const amount=key=>{const v=shared.get(key);return v&&/^\d{1,11}$/.test(v)?Number(v):null};
  const text=(key,max)=>(shared.get(key)||"").replace(/\s+/g," ").trim().slice(0,max);
  const store=text("store",80),provider=Object.hasOwn(markets,store)?store:"";
  const evidence={};
  for(const [key,field] of [["list","listCents"],["fees","feesCents"],["total","totalCents"]])if(amount(key)!==null)evidence[field]=amount(key);
  // Only the notice's own words are kept, never the rest of a sentence.
  if(["near-price","behind-link","elsewhere"].includes(shared.get("notice"))&&noticeWords(text("noticeText",300)))
    Object.assign(evidence,{notice:shared.get("notice"),noticeText:noticeWords(text("noticeText",300))});
  if(/^[a-f0-9]{64}$/.test(shared.get("proof")||""))evidence.proofHash=shared.get("proof");
  const usd=!shared.get("currency")||shared.get("currency")==="USD";
  // An item name that looks like a web address, an email address or an order number is dropped, not searched.
  const name=text("name",120),code=text("code",48);
  const safeName=/https?:|www\.|@|\d{7,}|\border\b|\baccount\b/i.test(name)?"":name;
  return {source:"helper",read:{provider,site:provider||store,code:/^[A-Za-z0-9-]{3,48}$/.test(code)?code:"",name:safeName,cents:usd?amount("cents"):null},
    evidence,seenAt:new Date().toISOString()};
}
async function openShared() {
  const shared=new URLSearchParams(location.hash.slice(1));
  if(!shared.has("check") && shared.get("share")!=="1" && shared.get("read")!=="1")return false;
  history.replaceState(null,"",location.pathname+location.search);
  if(shared.get("read")==="1"){await check.find("",helperRead(shared));return true}
  const provider=shared.get("provider"),cents=shared.get("cents");
  await check.find(shared.get("check")||"",{source:"share",provider:provider&&Object.hasOwn(markets,provider)?provider:"",
    cents:cents!==null&&/^\d{1,11}$/.test(cents)?Number(cents):null});
  return true;
}
addEventListener("hashchange",()=>{openShared().catch(e=>toast(e.message))});
if(await openShared()) {
  // The shared price is open in the check.
} else if(requested && startUrl.searchParams.get("check")==="1") {
  const pending=check.resumePending(requested);
  await check.answer(requested,pending?{cents:pending.cents,seenAt:pending.seenAt,source:pending.source,evidence:pending.evidence}:{});
} else if(requested)await openDetail(requested);
else if(startUrl.searchParams.get("view")==="feeds")await feedPanel.open();
else if(startUrl.searchParams.get("view")==="you")await profile();
// The share helper is a classic script (scripts/build.mjs), so fetching it carries the sign-in cookie.
if("serviceWorker" in navigator)navigator.serviceWorker.register("/share-worker.js").catch(()=>{});
// A few weeks after someone speaks up, the home page asks (on this device only) whether they got money back.
function showFollowUp(){
  const due=check.dueFollowUp(),box=$("#follow-up");
  if(!due||state.view!=="feed"){box.hidden=true;box.innerHTML="";return}
  box.hidden=false;
  box.innerHTML='<p><strong>'+h("A few weeks ago you spoke up about "+due.title+".")+'</strong> Did you get money back?</p><div class="detail-tools">'+
    [["refund","Yes, money back"],["credit","A credit"],["none","No"],["waiting","Still waiting"],["skip","Don’t ask again"]]
      .map(([kind,label])=>button("followup",h(label),"small-btn",'data-id="'+h(due.id)+'" data-kind="'+kind+'"')).join("")+'</div>';
}
showFollowUp();
checkLocalUpdates();
setInterval(checkLocalUpdates,15000);
let hiddenAt = Date.now();
document.addEventListener("visibilitychange",()=>{
  if(document.hidden) hiddenAt=Date.now();
  else if(!dialog.open && Date.now()-hiddenAt>60000){refresh();refreshFeature()}
});
