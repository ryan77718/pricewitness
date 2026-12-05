import {markets,marketLabel,usesOrigin,usesDestination,needsBranch} from "./markets.js";
import {evidenceFields,readEvidence} from "./evidence-form.js";

function currentTest(){try{return sessionStorage.getItem("pricewitness-test")||""}catch{return ""}}

export function createFeedPanel({dialog,show,field,button,h,requireAccess,openResult}) {
  let generation=0;
  async function api(data) {
    const response=await fetch("/api/feeds",data ? {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)} : {cache:"no-store"});
    const body=await response.json();
    if (!response.ok) throw Error(body.error||"Could not reach the feed.");
    return body;
  }
  const errorBox='<p class="error-text" role="alert"></p>';
  const back=()=>button("feeds","All stores and apps","small-btn");
  function visible(form){return dialog.open && dialog.contains(form);}
  function formFields(spec) {
    const policy=markets[spec.provider], ride=policy.category==="Rides";
    const zip=(label,name)=>field(label,name,{value:spec[name],max:5,placeholder:"28205",extra:'pattern="[0-9]{5}" inputmode="numeric" autocomplete="off"'});
    return `<div class="field-set market-areas">
      ${usesOrigin(spec)?zip(ride?"Pickup ZIP":policy.location==="service"?"Service ZIP":"Store or restaurant ZIP","originZip"):""}
      ${usesDestination(spec)?zip(ride?"Drop-off ZIP":"Destination ZIP","destinationZip"):""}
      ${needsBranch(spec)?field(policy.category==="Delivery"?"Restaurant and branch":"Retailer and store name or number","branch",{value:spec.branch,max:80,placeholder:policy.category==="Delivery"?"e.g. Chipotle, South End":"e.g. Harris Teeter, The Plaza"}):""}
    </div>`;
  }
  function extraFields(policy,spec) {
    return (policy.extras||[]).map(item=>{
      if(item.choices)return '<label class="field">'+h(item.label)+'<select name="'+item.name+'">'+item.choices.map(v=>'<option '+(spec[item.name]===v?"selected":"")+'>'+h(v)+'</option>').join("")+'</select></label>';
      const type=item.type==="date"?"date":item.type==="integer"?"number":"text";
      const extra=item.type==="integer"?'min="1" max="'+item.max+'" step="1"':item.type==="airport"?'pattern="[A-Za-z]{3}" autocapitalize="characters"':"";
      return field(item.label,item.name,{value:spec[item.name]??(item.type==="country"?"US":""),type,extra,max:item.type==="airport"?3:item.type==="country"?2:item.max||100});
    }).join("");
  }
  function compose(raw={},intent="connect",locked=false) {
    if(!requireAccess())return;
    const spec={...raw},policy=markets[spec.provider];
    spec.fulfillment=spec.fulfillment||policy.modes[0];
    const posting=intent==="publish";
    const localNow=new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,16);
    const selectMode='<label class="field">Offer type<select name="fulfillment">'+policy.modes.map(m=>`<option ${spec.fulfillment===m?"selected":""}>${h(m)}</option>`).join("")+'</select></label>';
    const fixed=locked?`<div class="note-box"><strong>${h(spec.offer)}</strong><div>${h(spec.variant)}</div><div>${h(marketLabel(spec))}</div>${spec.productCode?"<div>Item ID "+h(spec.productCode)+"</div>":""}</div>`:
      field(policy.offer,"offer",{value:spec.offer})+
      field(policy.variant,"variant",{value:spec.variant,max:180})+extraFields(policy,spec)+
      selectMode+'<div id="feed-area">'+formFields(spec)+'</div>';
    show((posting?"Add a price from ":"Connect ")+spec.provider,
      `<p class="side-sub">${posting?"Add the price you saw so people nearby can compare.":"Choose the item and area this connection can add prices for."} Use details anyone could see. Leave out your home address and account numbers.</p>
       <form id="market-form">${fixed}
       ${field("Anything that changed the price? (optional)","context",{value:raw.context,max:180,required:false,placeholder:"e.g. used a coupon, member price"})}
       <div class="note-box"><strong>${h(policy.basis)} · USD</strong><div>Prices are compared ${policy.minutes===1440?"by day (UTC)":"in "+policy.minutes+"-minute windows"}. Others can see the item, area, time and what you type above.</div></div>
       ${posting?'<div class="form-row">'+field("Price you saw (USD)","amount",{type:"number",value:raw.amount||"",extra:'min="0" max="999999999.99" step="0.01"'})+field("When you saw it","observed",{type:"datetime-local",value:localNow})+'</div>'+evidenceFields():""}
       ${locked?(raw.campaign?'<div class="note-box"><strong>Price check '+h(raw.campaign)+'</strong><div>Your price joins this organized test.</div></div>':''):field("Price check code (optional)","campaign",{required:false,max:40,value:raw.campaign||currentTest(),placeholder:"Only if you joined an organized price check",extra:'pattern="[A-Za-z0-9][A-Za-z0-9\\-]{1,39}" autocomplete="off"'})}
       ${errorBox}<div class="form-actions">${back()}<button type="submit" class="primary">${posting?"Add price":"Connect"}</button></div></form>`,"market");
    const form=dialog.querySelector("form"),key=crypto.randomUUID();
    if(!locked) form.elements.fulfillment.onchange=()=>{
      Object.assign(spec,Object.fromEntries(new FormData(form)));
      form.querySelector("#feed-area").innerHTML=formFields(spec);
    };
    form.onsubmit=async event=>{
      event.preventDefault();
      const submit=form.querySelector("[type=submit]"),out=form.querySelector(".error-text");
      if(submit.disabled)return;
      submit.disabled=true;out.textContent="";
      try {
        const values=Object.fromEntries(new FormData(form));
        const data={action:intent,spec:locked?spec:{...values,provider:spec.provider},context:values.context,campaign:locked?raw.campaign||"":values.campaign||""};
        if(posting) Object.assign(data,{eventId:key,cents:Math.round(Number(values.amount)*100),observedAt:new Date(values.observed).toISOString()},await readEvidence(form));
        const response=await api(data);
        if(!visible(form))return;
        if(posting) await openResult(response.thread);
        else connectionReady(response.token,spec.provider);
      } catch(e){out.textContent=e.message} finally{submit.disabled=false}
    };
  }
  function connectionReady(token,provider) {
    const endpoint=new URL("/api/price-events",location.origin).href;
    const code=endpoint+"#"+token;
    show("Pair your "+provider+" feed",`<p>Paste this private connection code into the browser companion. Anyone with the code can publish prices to this offer.</p>
      <label class="field">Connection code (shown once)<input type="password" readonly id="pair-code" autocomplete="off"></label>
      <div class="detail-tools"><button type="button" class="primary" id="copy-pair">Copy connection code</button></div>
      <h3>From your browser</h3><ol class="privacy-list">
      <li><a href="/price-companion.zip" download>Download the browser companion</a> and unzip it.</li>
      <li>Open Extensions in Chrome or Edge, turn on Developer mode, choose <strong>Load unpacked</strong> and select the unzipped folder containing manifest.json.</li>
      <li>Click the helper, open <strong>Share price changes with a feed</strong>, paste the code and pair. On the matching ${h(provider)} offer, pick the price you see and confirm it. Changes to that price are shared for up to 15 minutes.</li></ol>
      <details><summary>Connect your own app or shortcut</summary><p>Send a JSON POST to <code>${h(endpoint)}</code>. Use the part after the # as the bearer token. Retry an event with the same ID, amount and observation time.</p>
      <pre>Authorization: Bearer YOUR_TOKEN
Content-Type: application/json

${h(JSON.stringify({eventId:"quote-001",observedAt:new Date().toISOString(),cents:1825},null,2))}</pre></details>
      <div class="form-actions">${back()}</div>`,"pair");
    const input=dialog.querySelector("#pair-code");input.value=code;
    dialog.querySelector("#copy-pair").onclick=async e=>{
      try{await navigator.clipboard.writeText(code);e.target.textContent="Copied"}
      catch{input.type="text";input.focus();input.select();e.target.textContent="Select and copy the code"}
    };
  }
  async function open(provider,shared=null) {
    if(!requireAccess())return;
    const stamp=++generation;
    const sectors=[...new Set(Object.values(markets).map(policy=>policy.category))];
    const sectorNames={Groceries:"Groceries & consumer staples",Tech:"Tech & electronics",Subscriptions:"Software & subscriptions",Flights:"Airlines",Retail:"General retail"};
    const sectorName=key=>sectorNames[key]||key;
    const selectedSector=provider?markets[provider].category:"Groceries";
    show("Stores and apps",`<p class="side-sub">Pick the store or app where you saw the price. You can add one price, or connect an app to add prices as you shop.</p>
       <div class="form-row"><label class="field">Kind of store<select id="feed-sector"><option value="">All kinds</option>${sectors.map(key=>'<option value="'+h(key)+'" '+(key===selectedSector?"selected":"")+'>'+h(sectorName(key))+'</option>').join("")}</select></label>
       <label class="field">Find a store or app<input type="search" id="feed-search" placeholder="Search stores and apps"></label></div>
       <div class="provider-grid" id="directory-results"></div>
       <div id="provider-choice"></div><h3>Your connected apps</h3><div id="feed-list" role="status">Loading…</div><details><summary>Share from a phone or computer</summary><p>On Android, install PriceWitness from Chrome’s menu. Then, in any app, tap Share, then PriceWitness. On iPhone, use “Share from your phone” on the home page to make a Share shortcut. Some apps share only a link.</p><p><a href="/price-companion.zip" download>Download the Chrome / Edge helper</a> to add a price you pick on a store’s website.</p></details>`,"feeds");
    const list=dialog.querySelector("#feed-list");
    function choose(name) {
      if(shared)return compose({provider:name,amount:shared.amount},"publish");
      dialog.querySelectorAll("[data-provider]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.provider===name)));
      dialog.querySelector("#provider-choice").innerHTML=`<div class="note-box"><strong>${h(markets[name].basis)}</strong><p>Add the price you saw on ${h(markets[name].domain)}, or connect an app to add prices as you shop.</p>
        <div class="detail-tools"><button class="primary" id="one-price">Add one price</button><button class="small-btn" id="new-connection">Connect an app</button></div></div>`;
      dialog.querySelector("#new-connection").onclick=()=>compose({provider:name});
      dialog.querySelector("#one-price").onclick=()=>compose({provider:name},"publish");
    }
    const sector=dialog.querySelector("#feed-sector"),search=dialog.querySelector("#feed-search"),grid=dialog.querySelector("#directory-results");
    function filter(){
      const query=search.value.trim().toLowerCase();
      const names=Object.keys(markets).filter(name=>{
        const category=markets[name].category;
        return (!sector.value || category===sector.value) && (name+" "+sectorName(category)).toLowerCase().includes(query);
      });
      grid.innerHTML=names.map(name=>button("choose-provider","<strong>"+h(name)+"</strong><small>"+h(sectorName(markets[name].category))+"</small>","provider-tile",'data-provider="'+h(name)+'" aria-pressed="false"')).join("")||"<p>No matching stores or apps.</p>";
      dialog.querySelector("#provider-choice").replaceChildren();
    }
    sector.onchange=()=>{search.value="";filter()};
    search.oninput=()=>{sector.value="";filter()};
    grid.onclick=e=>{const tile=e.target.closest("[data-provider]");if(tile)choose(tile.dataset.provider)};
    filter();
    if(provider)choose(provider);
    if(shared)dialog.querySelector(".side-sub").textContent="Pick the store or app that showed the price.";
    try{
      const {feeds}=await api();
      if(stamp!==generation||!visible(list))return;
      list.innerHTML=feeds.length?feeds.map(f=>`<div class="linked-feed"><div><strong>${h(f.spec.provider)} · ${h(f.spec.offer)}</strong><div>${h(marketLabel(f.spec))}${f.campaign?" · Price check "+h(f.campaign):""}</div><small>${f.last_received?"Last price received "+h(new Date(f.last_received).toLocaleString()):"Waiting for first price"}</small></div>${button("disconnect-feed","Disconnect","text-btn",'data-feed="'+h(f.id)+'"')}</div>`).join(""):"<p>No connected apps yet.</p>";
      list.querySelectorAll("[data-feed]").forEach(b=>b.onclick=async()=>{
        b.disabled=true;
        try{await api({action:"disconnect",id:b.dataset.feed});if(visible(list))await open(provider);}
        catch(e){b.disabled=false;list.append(document.createTextNode(e.message))}
      });
    }catch(e){if(visible(list))list.textContent=e.message;}
  }
  return {open,compose};
}
