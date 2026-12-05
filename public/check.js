// "Check a price": find the item, see if the price is fair, double-check, and optionally add the price.
// The shopper's price stays in this browser. It is sent only if they tap "Add my price".
import {price} from "./data.js";
import {windowLabel} from "./markets.js";
import {shopperStates} from "./evidence.js";
import {icon} from "./icons.js";
import {answerWords,sureness,ordinaryReasons,recheckKinds,pairWords,readMoney,readWhat,searchPlan,thingFor,usualRange,whenPhrase,MIN_PEOPLE} from "./answer.js";

const STATE_KEY = "pricewitness-state";          // The shopper's state, remembered on this device only.
const PENDING_KEY = "pricewitness-pending-check"; // A check waiting for sign-in, kept for this tab only.
function remembered(key){try{return localStorage.getItem(key)||""}catch{return ""}}
function remember(key,value){try{value?localStorage.setItem(key,value):localStorage.removeItem(key)}catch{}}
function guessDevice() {
  const agent = navigator.userAgent || "";
  if (/iPad|Tablet/i.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1)) return "tablet";
  return /Mobi|Android|iPhone/i.test(agent) ? "phone" : "computer";
}
const localInput = date => new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);
const localDay = date => localInput(date).slice(0,10);
function seenWords(date) {
  const time = date.toLocaleTimeString(undefined,{hour:"numeric",minute:"2-digit"});
  if (localDay(date) === localDay(new Date())) return "today at " + time;
  return date.toLocaleDateString(undefined,{month:"short",day:"numeric"}) + " at " + time;
}
function moneySymbol(currency) {
  try { return new Intl.NumberFormat("en-US",{style:"currency",currency,currencyDisplay:"narrowSymbol"}).formatToParts(0).find(p=>p.type==="currency").value; }
  catch { return "$"; }
}
const deviceWords = {phone:"on a phone", tablet:"on a tablet", computer:"on a computer"};
const surfaceWords = {app:"in the app", website:"on the website"};
const verdictIcons = {more:"up-right", less:"down-right", same:"check", few:"dots"};

export function createCheck({dialog,show,h,request,requireAccess,openDetail,startNew,afterAdd,toast}) {
  let generation = 0, current = null, lastFind = null;
  const live = element => dialog.open && !!element && dialog.contains(element);
  const formatter = currency => cents => price(cents,currency);
  const pressed = value => 'aria-pressed="' + !!value + '"';

  // Step 1: what did you buy?
  async function find(text = "", extras = {}) {
    const stamp = ++generation;
    current = null;
    // Text shared from another app can hold order numbers, names or addresses. It is read only for the
    // store, a link and a price, and only those are shown and searched. Words the shopper types are searched.
    const shared = extras.source === "share" && !extras.refined;
    const what = readWhat(text, {shared});
    if (extras.provider && !what.provider) Object.assign(what,{provider:extras.provider,site:extras.provider});
    if (extras.cents != null && what.cents == null) what.cents = extras.cents;
    const source = extras.source || (what.link ? "link" : "typed");
    lastFind = {text, extras};
    show("Check a price", `<p class="side-sub">Find the same thing other people checked, then see how your price compares. Your price stays on your device.</p>
      <form class="find-form" id="find-form" role="search">
        <label class="field" for="find-what">What did you buy?</label>
        <div class="find-row"><input id="find-what" name="what" value="${h(shared ? [what.provider, what.name || what.code].filter(Boolean).join(" ") : text || what.provider)}" maxlength="2000" autocomplete="off" placeholder="Paste a link, or type the store and item">
        <button type="submit" class="primary">Find it</button></div>
        <small class="form-note">For example: “Uber to the airport”, “Harris Teeter eggs”, or a link to a product page.</small>
      </form>
      <div id="find-read"></div><div id="find-results" aria-live="polite"></div>`,"check");
    const form = dialog.querySelector("#find-form");
    form.onsubmit = event => {
      event.preventDefault();
      const value = form.elements.what.value.trim();
      // A shared price carries over while the shopper only refines the search words.
      find(value, value ? {...extras, cents: what.cents, refined: true} : {});
    };
    if (!text && !what.provider) {form.elements.what.focus(); return;}
    if (!searchPlan(what).length) {
      dialog.querySelector("#find-read").innerHTML = '<p class="read-facts">We couldn\'t tell the store or item from what you shared. Type the store and item above.</p>';
      form.elements.what.focus();
      return;
    }
    const facts = [];
    if (what.site) facts.push("Store: " + what.site);
    if (what.code) facts.push("Item number: " + what.code);
    if (what.name) facts.push("Item: " + what.name);
    if (what.cents != null) facts.push("Price: " + price(what.cents,"USD"));
    dialog.querySelector("#find-read").innerHTML = facts.length ? '<p class="read-facts"><span>We read:</span> ' + facts.map(f=>"<b>"+h(f)+"</b>").join("") + "</p>" :
      what.link ? '<p class="read-facts">We couldn\'t read the store from this link. Try typing the store and item instead.</p>' : "";
    await search(what, stamp, source);
  }

  // Rides, delivery and other local offers come in clock windows. The answer compares with every recent
  // window of the same offer, so the list shows each offer once, at its newest window.
  function sameOffer(t) {
    try {
      const spec = JSON.parse(t.offer_spec);
      return JSON.stringify(Object.entries(spec).filter(([key]) => key !== "offer" || !spec.productCode)
        .map(([,value]) => String(value).trim().replace(/\s+/g," ").toLowerCase()));
    } catch {return t.id}
  }
  function latestWindows(threads) {
    const seen = new Map();
    for (const t of threads) {
      const key = t.period_start && !t.campaign && t.offer_spec ? sameOffer(t) : t.id;
      if (!seen.has(key) || seen.get(key).period_start < t.period_start) seen.set(key, t);
    }
    return [...seen.values()];
  }
  async function search(what, stamp, source) {
    const out = dialog.querySelector("#find-results");
    out.innerHTML = '<p class="muted" role="status">Looking…</p>';
    let found = [], used = "";
    try {
      for (const q of searchPlan(what)) {
        const data = await request({mode:"board",view:"feed",category:"All",q,sort:"newest",offset:0});
        if (stamp !== generation || !live(out)) return;
        if (data.threads.length) {found = latestWindows(data.threads); used = q; break;}
      }
    } catch (error) {
      if (stamp === generation && live(out)) out.innerHTML = '<p class="error-text">' + h(error.message) + "</p>";
      return;
    }
    const pick = t => `<li><button type="button" class="match" data-check="pick" data-id="${h(t.id)}">
      <span class="match-name">${h(t.title)}</span><span class="match-meta">${h(t.merchant)} · ${h(t.variant)}${t.market ? " · " + h(t.market) : ""}</span>
      <small>${t.period_start && !t.campaign ? "Latest prices: " + h(windowLabel(t.period_start,t.period_minutes)) : t.count.toLocaleString() + " " + (t.count === 1 ? "price" : "prices")}${t.campaign ? " · Price check " + h(t.campaign) : ""}${t.examples ? " · Example, not real prices" : ""}</small>
      ${icon("arrow-right",16)}</button></li>`;
    const none = `<div class="match-none"><p><strong>${found.length ? "Not here?" : "We couldn't find this yet."}</strong> Start a new comparison with your price. It will be the first one, shown without your name.</p>
      <button type="button" class="small-btn" data-check="new">${icon("plus",14)}Start a new comparison</button></div>`;
    out.innerHTML = (found.length ? `<h3>Which one matches what you saw?</h3><p class="form-note">Showing results for “${h(used)}”. Pick the one with the same details.</p>
      <ul class="match-list">${found.map(pick).join("")}</ul>` : '<p class="muted">' + (what.link ? "No one has added this item yet." : "Try fewer words, like the store and the item.") + "</p>") + none;
    out.dataset.source = source;
    out.dataset.cents = what.cents ?? "";
    lastFind.what = what;
  }

  // Step 2: the answer.
  async function answer(id, options = {}) {
    const stamp = ++generation;
    show("Was I charged fairly?",'<p role="status" class="muted">Getting what other people saw…</p>',"answer");
    const waiting = dialog.querySelector(".modal-body > p");
    let stats;
    try {({answer:stats} = await request({mode:"answer",id}));}
    catch (error) {
      if (stamp === generation && live(waiting)) show("Check unavailable",'<p>' + h(error.message) + '</p><button type="button" class="small-btn" data-check="find">Look up something else</button>',"answer");
      return;
    }
    if (stamp !== generation || !live(waiting)) return;
    current = {stats, cents:options.cents ?? null, seenAt:options.seenAt ? new Date(options.seenAt) : new Date(),
      source:options.source || "", taps:{}, device:guessDevice(), surface:options.source === "share" ? "app" : options.source === "link" ? "website" : "",
      state:remembered(STATE_KEY), addKey:null, added:false, addedCents:null, recheck:null};
    const url = new URL(location.href);
    url.search = ""; url.hash = ""; url.searchParams.set("item",id); url.searchParams.set("check","1");
    history.replaceState(null,"",url);
    renderCheck();
  }

  function renderCheck() {
    const {stats} = current;
    show("Was I charged fairly?",`<div class="check-item">
        <div><strong>${h(stats.title)}</strong><span>${h(stats.merchant)} · ${h(stats.variant)}</span>${stats.market ? "<span>" + h(stats.market) + "</span>" : ""}
        ${stats.examples ? '<span class="example-chip">Example, not real prices</span>' : ""}</div>
        <div class="check-item-links"><button type="button" class="text-btn" data-check="details">See all prices</button><button type="button" class="text-btn" data-check="find">Not the same thing?</button></div>
      </div>
      <form id="check-form" class="check-form" novalidate>
        <label for="check-cents">The price you saw</label>
        <div class="money-field"><span aria-hidden="true">${h(moneySymbol(stats.currency))}</span><input id="check-cents" name="cents" inputmode="decimal" autocomplete="off" maxlength="16" placeholder="0.00"
          value="${current.cents != null ? (current.cents/100).toFixed(2) : ""}" aria-describedby="check-private"><button type="submit" class="primary">Check</button></div>
        <small id="check-private">${icon("shield",13)} Only you can see this. It stays on your device.</small>
        <p class="error-text" role="alert"></p>
      </form><div id="check-answer"></div>`,"answer");
    const form = dialog.querySelector("#check-form");
    form.onsubmit = event => {
      event.preventDefault();
      const cents = readMoney(form.elements.cents.value), error = form.querySelector(".error-text");
      if (cents === null) {error.textContent = "Type the price as a number, like 36 or 36.50."; form.elements.cents.focus(); return;}
      error.textContent = "";
      if (cents !== current.cents) Object.assign(current,{cents,recheck:null,seenAt:current.cents == null ? current.seenAt : new Date()});
      renderAnswer();
      dialog.querySelector(".verdict")?.focus({preventScroll:false});
    };
    if (current.cents == null) form.elements.cents.focus();
    renderAnswer();
  }

  function othersSummary(stats, format) {
    if (stats.people >= MIN_PEOPLE && stats.n) {
      const range = usualRange(stats);
      return `<p class="answer-summary">${range.most ? "Most people" : "People"} saw <strong>${h(range.low === range.high ? format(range.low) : format(range.low) + "–" + format(range.high))}</strong> (${stats.examples ? stats.n + " example prices" : stats.people.toLocaleString() + " people"}${whenPhrase(stats) ? ", " + h(whenPhrase(stats)) : ""}). Type your price above to compare.</p>`;
    }
    const when = whenPhrase(stats);
    return `<p class="answer-summary">${stats.people ? "Only " + (stats.people === 1 ? "1 other person" : stats.people + " other people") + " checked this" + (when ? " " + h(when) : "") + "." : "No one else has checked this " + h(when || "yet") + "."}
      Type your price above anyway: you can add it to help the next person.</p>`;
  }

  function renderAnswer() {
    const out = dialog.querySelector("#check-answer");
    if (!current || !live(out)) return;
    const {stats,cents} = current, format = formatter(stats.currency), thing = thingFor(stats.category);
    if (cents == null) {out.innerHTML = othersSummary(stats,format); return;}
    const words = answerWords(stats,cents,format), sure = sureness(stats), gray = words.color === "gray";
    const checks = stats.examples ? "" : `<section class="answer-part"><h3>${gray ? "Get an answer sooner" : "Double-check in a minute"}</h3>
      <p class="part-sub">${gray ? "Ask someone to check the same " + thing + " right now. You can also check it again yourself with one thing changed." :
        "Check the same " + thing + " again with one thing changed. Two prices a minute apart are strong proof."}</p>
      <div class="detail-tools">
        <button type="button" class="${gray ? "primary" : "small-btn"}" data-check="friend">${icon("link",14)}Ask a friend to check now</button>
        <button type="button" class="small-btn" data-check="recheck" data-kind="signed-out" ${pressed(current.recheck === "signed-out")}>Check again signed out</button>
        ${current.surface !== "website" ? `<button type="button" class="small-btn" data-check="recheck" data-kind="app-to-web" ${pressed(current.recheck === "app-to-web")}>Check on the website</button>` : ""}
        ${current.surface !== "app" ? `<button type="button" class="small-btn" data-check="recheck" data-kind="web-to-app" ${pressed(current.recheck === "web-to-app")}>Check in the app</button>` : ""}
      </div><div id="recheck">${current.recheck ? recheckBox(current.recheck) : ""}</div></section>`;
    out.innerHTML = `<section class="verdict verdict-${words.color}" tabindex="-1" aria-live="polite">
        <span class="verdict-chip">${icon(verdictIcons[words.key],14)}${h(words.label)}</span>
        <h3>${h(words.headline)}</h3><p>${h(words.detail)}</p>
        ${stats.examples ? '<p class="verdict-note">These are example prices, not real reports.</p>' : ""}
      </section>
      ${sure ? `<section class="answer-part"><h3>How sure is this?</h3><p class="sure-line"><span class="sure-meter" data-level="${sure.level}" aria-hidden="true"><i></i><i></i><i></i></span><strong>${h(sure.label)}.</strong> ${h(sure.why)}</p></section>` : ""}
      ${gray ? "" : `<details class="answer-part reasons" ${words.color === "orange" ? "open" : ""}><summary>Could there be an ordinary reason?</summary>
        <p class="part-sub">Prices can differ for everyday reasons. Check that these were the same for you and for others:</p>
        <ul class="reason-list">${ordinaryReasons(stats.category).map(reason => "<li>" + h(reason) + "</li>").join("")}</ul></details>`}
      ${checks}${addPanel()}
      <p class="answer-foot">This shows what people saw. It can't tell why prices differ. <a href="/methods#answer">How this answer is worked out</a></p>`;
  }

  // Double-check: the same thing again with one thing changed.
  function recheckBox(kind) {
    const k = recheckKinds[kind], thing = thingFor(current.stats.category), format = formatter(current.stats.currency);
    const steps = {
      "signed-out": ["Open a private window. On a computer, press Ctrl+Shift+N (on a Mac, Cmd+Shift+N). On a phone, open a private tab in your browser.", "Find the same " + thing + ". Don't sign in."],
      "app-to-web": ["Open the company's website in your browser.", "Find the same " + thing + " with the same details."],
      "web-to-app": ["Open the company's app.", "Find the same " + thing + " with the same details."]
    }[kind];
    return `<div class="recheck-box"><h4>${h(k.title)}</h4>
      <p class="form-note">Your first price, ${h(format(current.cents))}, counts as “${h(k.first.toLowerCase())}”.</p>
      <ol>${steps.map(step => "<li>" + h(step) + "</li>").join("")}<li>Type the price you see now.</li></ol>
      <form id="recheck-form" class="money-field" novalidate><span aria-hidden="true">${h(moneySymbol(current.stats.currency))}</span>
        <input name="cents" inputmode="decimal" autocomplete="off" maxlength="16" placeholder="0.00" aria-label="Price you see now"><button type="submit" class="primary">Compare</button></form>
      <p class="error-text" role="alert"></p><div id="pair-result" role="status"></div></div>`;
  }
  function comparePair(form) {
    const cents = readMoney(form.elements.cents.value), box = form.closest(".recheck-box");
    const error = box.querySelector(".error-text"), out = box.querySelector("#pair-result");
    if (cents === null) {error.textContent = "Type the price as a number, like 36 or 36.50."; return;}
    error.textContent = "";
    const kind = current.recheck, format = formatter(current.stats.currency);
    current.pair = {kind, cents, at:new Date()};
    const minutes = Math.max(1, Math.round((current.pair.at - current.seenAt) / 60000));
    const keepsOne = !!current.stats.offer_spec;
    out.innerHTML = `<p class="pair-words"><strong>${h(pairWords(kind,current.cents,cents,format))}</strong> About ${minutes} minute${minutes === 1 ? "" : "s"} apart.</p>` +
      (keepsOne ? '<p class="form-note">This comparison keeps one price per person in each time window, so the pair isn\'t added. Take a screenshot of both prices to keep a record.</p>' :
        `<button type="button" class="primary" data-check="add-pair">${icon("plus",14)}Add both prices anonymously</button><p class="form-note">Saved with what changed (${h(recheckKinds[kind].first.toLowerCase())} / ${h(recheckKinds[kind].second.toLowerCase())}), so pairs can be counted.</p>`);
  }

  // One tap adds the price. It fills in the time and device; the shopper can change them.
  function tap(name,label) {
    const value = current.taps[name];
    return `<div class="tap-group" role="group" aria-label="${h(label)}"><span>${h(label)}</span>
      <button type="button" data-check="tap" data-name="${name}" data-value="yes" ${pressed(value === "yes")}>Yes</button>
      <button type="button" data-check="tap" data-name="${name}" data-value="no" ${pressed(value === "no")}>No</button></div>`;
  }
  function facts() {
    return [ "seen " + seenWords(current.seenAt), deviceWords[current.device], surfaceWords[current.surface], current.state && "in " + current.state ]
      .filter(Boolean).map(h).join(" · ");
  }
  function option(value,text,selected){return '<option value="' + h(value) + '" ' + (value === selected ? "selected" : "") + ">" + h(text) + "</option>"}
  function addPanel() {
    const {stats} = current;
    if (stats.examples) return `<section class="answer-part"><p class="note-box">This is example data, so prices can't be added here. <button type="button" class="text-btn" data-check="find">Look up the real thing</button> to check a real price.</p></section>`;
    if (current.added) return `<section class="answer-part add-part is-added" role="status"><h3>${icon("check",16)} Added. Thank you.</h3>
      <p class="part-sub">${current.addedCents !== current.cents ? "You added " + h(formatter(stats.currency)(current.addedCents)) + ". The price above is only on your device. To change what you added, remove it in My prices, then check again." :
        "Your price now helps the next person who checks. You can remove it from My prices at any time."}</p></section>`;
    return `<section class="answer-part add-part"><h3>Help the next person <small>(optional)</small></h3>
      <p class="part-sub">Add your price to this comparison. Your name isn't shown.</p>
      <div class="taps">${tap("signedIn","Signed in?")}${tap("member","Member or rewards account?")}</div>
      <p class="add-facts">We'll also add: <span id="add-facts">${facts()}</span> <button type="button" class="text-btn" data-check="more" aria-expanded="false" aria-controls="add-more">Change</button></p>
      <div id="add-more" class="add-more" hidden><div class="form-row">
        <label class="field">When you saw it<input type="datetime-local" name="seenAt" value="${localInput(current.seenAt)}" max="${localInput(new Date())}"></label>
        <label class="field">Phone or computer?<select name="device">${option("","Not sure",current.device)}${option("phone","Phone",current.device)}${option("tablet","Tablet",current.device)}${option("computer","Computer",current.device)}</select></label>
      </div><div class="form-row">
        <label class="field">App or website?<select name="surface">${option("","Not sure",current.surface)}${option("app","Company app",current.surface)}${option("website","Website",current.surface)}</select></label>
        <label class="field">Your state<select name="state">${option("","Prefer not to say",current.state)}${shopperStates.map(s => option(s,s,current.state)).join("")}</select>
          <small>Remembered on this device. Others only see totals.</small></label>
      </div></div>
      <p class="error-text" role="alert" id="add-error"></p>
      <button type="button" class="primary add-btn" data-check="add">${icon("plus",14)}Add my price anonymously</button></section>`;
  }
  function conditionsFor(extra = {}) {
    const conditions = {};
    for (const name of ["signedIn","member"]) if (current.taps[name]) conditions[name] = current.taps[name];
    if (current.device) conditions.device = current.device;
    if (current.surface) conditions.surface = current.surface;
    return {...conditions, ...extra};
  }
  async function add(button,pair) {
    const c = current, {stats} = c;
    // Keep the check in this tab so it comes back after signing in.
    try {sessionStorage.setItem(PENDING_KEY,JSON.stringify({id:stats.id,cents:c.cents,seenAt:c.seenAt.toISOString(),source:c.source}))} catch {}
    if (!requireAccess()) return;
    try {sessionStorage.removeItem(PENDING_KEY)} catch {}
    const error = dialog.querySelector(pair ? "#pair-result" : "#add-error");
    button.disabled = true;
    const prices = [];
    if (!pair || !c.added) prices.push({cents:c.cents, at:c.seenAt, conditions:conditionsFor(pair ? recheckKinds[pair.kind].conditions[0] : {})});
    if (pair) prices.push({cents:pair.cents, at:pair.at, conditions:conditionsFor(recheckKinds[pair.kind].conditions[1])});
    // One key per add, kept for retries, so a retry never adds twice and a later add is never mistaken for a retry.
    c.addKey ??= crypto.randomUUID();
    try {
      if (stats.offer_spec) {
        for (const [i,p] of prices.entries()) {
          const response = await fetch("/api/feeds",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"publish",
            spec:JSON.parse(stats.offer_spec),context:"",campaign:stats.campaign,eventId:c.addKey + "-" + i,cents:p.cents,observedAt:p.at.toISOString(),
            conditions:p.conditions,shopperState:c.state})});
          const body = await response.json().catch(() => ({}));
          if (!response.ok) throw Error(body.error || "Couldn't add your price. Try again.");
        }
      } else {
        // Always anonymous, as the screen says, whatever name is saved for posts.
        await request(null,{action:"quote",key:c.addKey,thread:stats.id,alias:"",
          quotes:prices.map(p => ({cents:p.cents,context:"",seen:localDay(p.at),observedAt:p.at.toISOString(),conditions:p.conditions,shopperState:c.state}))});
      }
      remember(STATE_KEY,c.state);
      c.addKey = null;
      if (!c.added) c.addedCents = prices[0].cents;
      c.added = true;
      if (current === c) renderAnswer();
      afterAdd();
      toast(prices.length > 1 ? "Both prices added. Thank you." : "Your price was added. Thank you.");
    } catch (e) {
      button.disabled = false;
      if (current === c && live(error)) error.insertAdjacentHTML("beforeend",'<p class="error-text">' + h(e.message) + "</p>");
      else toast(e.message);
    }
  }

  async function askFriend(button) {
    const url = new URL("/",location.origin);
    url.searchParams.set("item",current.stats.id);
    url.searchParams.set("check","1");
    const text = "What price do you see for this right now? Check it on PriceWitness. It takes about 10 seconds.";
    if (navigator.share) {
      try {await navigator.share({title:"Can you check a price for me?",text,url:url.href}); return;}
      catch (error) {if (error.name === "AbortError") return;}
    }
    try {
      await navigator.clipboard.writeText(text + " " + url.href);
      button.textContent = "Link copied. Paste it in a text to a friend.";
    } catch {
      if (!button.nextElementSibling?.matches("input")) button.insertAdjacentHTML("afterend",'<input class="share-link" readonly aria-label="Link to send a friend" value="' + h(url.href) + '">');
      button.nextElementSibling.select();
    }
  }

  function phoneHelp() {
    const example = new URL("/",location.origin).href + "#check=";
    show("Share prices from your phone",`<p class="side-sub">Share a price straight from a store's app or website to PriceWitness. What you share stays on your phone until you choose to add it.</p>
      <h3>Android</h3><ol class="privacy-list"><li>Open this site in Chrome. Tap the ⋮ menu, then <strong>Install app</strong> (or <strong>Add to Home screen</strong>).</li>
      <li>In any app, tap <strong>Share</strong>, then <strong>PriceWitness</strong>.</li></ol>
      <h3>iPhone: make a Share shortcut once</h3><p class="side-sub">It takes about 2 minutes, in Apple's free Shortcuts app.</p>
      <ol class="privacy-list"><li>Open <strong>Shortcuts</strong> and tap <strong>+</strong> to make a new shortcut. Name it <strong>Check with PriceWitness</strong>.</li>
      <li>Open the shortcut's details (the ⓘ button) and turn on <strong>Show in Share Sheet</strong>. Set it to receive <strong>URLs</strong> and <strong>Text</strong>.</li>
      <li>Add the action <strong>URL Encode</strong>. It should encode the <strong>Shortcut Input</strong>.</li>
      <li>Add the action <strong>Text</strong>. Type this address, then tap <strong>URL Encoded Text</strong> to put it at the end:<input class="share-link" readonly value="${h(example)}" aria-label="Address for the Text action"></li>
      <li>Add the action <strong>Open URLs</strong>. Tap <strong>Done</strong>.</li></ol>
      <p class="side-sub">Now, in any app, tap <strong>Share</strong>, then <strong>Check with PriceWitness</strong>.</p>
      <h3>Computer</h3><p class="side-sub">Copy the product page's address, or the price, and paste it into the “What did you buy?” box.</p>
      <div class="form-actions"><button type="button" class="primary" data-check="find">Check a price</button></div>`,"phone-help");
  }

  dialog.addEventListener("click",async event => {
    const b = event.target.closest("[data-check]");
    if (!b || !dialog.contains(b)) return;
    const act = b.dataset.check;
    if (act === "find") return find(lastFind?.text || "",lastFind?.extras || {});
    if (act === "pick") {
      const out = dialog.querySelector("#find-results");
      return answer(b.dataset.id,{cents:out.dataset.cents === "" ? null : Number(out.dataset.cents),source:out.dataset.source});
    }
    if (act === "new") return startNew(lastFind?.what || readWhat(""));
    if (!current) return;
    if (act === "details") return openDetail(current.stats.id);
    if (act === "friend") return askFriend(b);
    if (act === "recheck") {
      current.recheck = current.recheck === b.dataset.kind ? null : b.dataset.kind;
      current.pair = null;
      for (const other of dialog.querySelectorAll('[data-check="recheck"]')) other.setAttribute("aria-pressed",String(other.dataset.kind === current.recheck));
      const holder = dialog.querySelector("#recheck");
      holder.innerHTML = current.recheck ? recheckBox(current.recheck) : "";
      holder.querySelector("input")?.focus();
      return;
    }
    if (act === "tap") {
      const {name,value} = b.dataset;
      current.taps[name] = current.taps[name] === value ? "" : value;
      for (const peer of b.parentElement.querySelectorAll("button")) peer.setAttribute("aria-pressed",String(current.taps[name] === peer.dataset.value));
      return;
    }
    if (act === "more") {
      const more = dialog.querySelector("#add-more");
      more.hidden = !more.hidden;
      b.setAttribute("aria-expanded",String(!more.hidden));
      b.textContent = more.hidden ? "Change" : "Done";
      return;
    }
    if (act === "add") return add(b,null);
    if (act === "add-pair" && current.pair) return add(b,current.pair);
  });
  dialog.addEventListener("submit",event => {
    if (event.target.id !== "recheck-form") return;
    event.preventDefault();
    comparePair(event.target);
  });
  dialog.addEventListener("change",event => {
    if (!current || !event.target.closest("#add-more")) return;
    const {name,value} = event.target;
    if (name === "seenAt") {
      const date = new Date(value);
      if (Number.isFinite(date.getTime()) && date <= new Date()) current.seenAt = date;
    } else if (["device","surface","state"].includes(name)) current[name] = value;
    const line = dialog.querySelector("#add-facts");
    if (line) line.innerHTML = facts();
  });

  // After signing in, the check the shopper started comes back with their price.
  function resumePending(id) {
    try {
      const saved = JSON.parse(sessionStorage.getItem(PENDING_KEY) || "null");
      sessionStorage.removeItem(PENDING_KEY);
      return saved && saved.id === id ? saved : null;
    } catch {return null}
  }
  return {find,answer,phoneHelp,resumePending};
}
