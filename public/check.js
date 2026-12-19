// "Check a price": find the item, see if the price is fair, double-check, and optionally add the price.
// The shopper's price stays in this browser. It is sent only if they tap "Add my price".
import {price} from "./data.js";
import {windowLabel} from "./markets.js";
import {shopperStates} from "./evidence.js";
import {icon} from "./icons.js";
import {answerFor,answerWords,sureness,ordinaryReasons,recheckKinds,pairWords,readMoney,readWhat,searchPlan,rankMatches,thingFor,usualRange,whenPhrase,farOffWords,MIN_PEOPLE} from "./answer.js";
import {problemFor,moneyBack,onTheRecord,rightsFor,captions,cardLines} from "./speak.js";
import {drawCard,cardBlob,shareCard} from "./share-card.js";
import {readScreen,priceChoices,productCode,noticeWords} from "./read-text.js";
import {send,hasCode} from "./device.js";

const STATE_KEY = "pricewitness-state";          // The shopper's state, remembered on this device only.
const FOLLOW_KEY = "pricewitness-follow-ups";     // Comparisons the shopper spoke up about, to ask later what happened. This device only.
const PENDING_KEY = "pricewitness-pending-check"; // A check to reopen if the page reloads, kept for this tab only.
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
const sourceSurface = {share:"app", link:"website", helper:"website"};
const verdictIcons = {more:"up-right", less:"down-right", same:"check", few:"dots"};

// The speak-up totals in one plain sentence, or "" when there's nothing to say yet.
export function speakUpLine(s) {
  if (!s) return "";
  const people = n => n === 1 ? "1 person" : n + " people";
  const did = [s.filed && people(s.filed) + " filed a complaint", s.asked && people(s.asked) + " asked for money back", s.shared && people(s.shared) + " shared it"].filter(Boolean);
  const got = [s.refund && people(s.refund) + " got money back", s.credit && people(s.credit) + " got a credit", s.none && people(s.none) + " got nothing back",
    s.waiting && people(s.waiting) + (s.waiting === 1 ? " is" : " are") + " still waiting"].filter(Boolean);
  if (!did.length && !got.length) return "";
  return (did.length ? "So far, " + did.join(", ") + "." : "") + (got.length ? (did.length ? " " : "") + "What happened: " + got.join(", ") + "." : "");
}

// What the screen says after an add. The server's reply holds "kept", one word per price sent, in the order sent
// (keptState in worker/evidence.js): "yes" or "copy" when the site holds that price, "other" when it holds a price
// this shopper added there before, "no" when it holds nothing there.
export const addWords = {
  kept: "Your price was added to the site. You can remove it from My prices at any time.",
  copy: "Your price was added to the site. It came with the same proof another shopper had already sent, so price checks leave it out. You can remove it from My prices at any time.",
  oneOfTwo: "Only one of your two prices was added.",
  other: "Not added. The site kept the price you added before. To add this one instead, remove that one in My prices, then add it again.",
  none: "Not added. Please try again."
};
// Never "added" unless the reply says so: a missing, short or unknown "kept" counts as "no" for that price.
// Added: first is the first kept price (an index into the prices sent), copy whether it is marked a copy, all whether
// every price sent was kept. Not added: the message to show where errors show.
export function addOutcome(kept, sent) {
  const states = Array.from({length:sent}, (_, i) => Array.isArray(kept) && ["yes","copy","other","no"].includes(kept[i]) ? kept[i] : "no");
  const held = state => state === "yes" || state === "copy";
  const first = states.findIndex(held);
  if (first < 0) return {added:false, message:states.includes("other") ? addWords.other : addWords.none};
  return {added:true, first, copy:states[first] === "copy", all:states.every(held)};
}
// The line under "Added. Thank you.": the price the site kept when the shopper has since typed another one,
// otherwise whether the kept price is marked a copy.
export function addedNote({copy, addedCents, cents}, format) {
  if (addedCents !== cents) return "You added " + format(addedCents) + ". The price above is only on your device. To change what you added, remove it in My prices, then check again.";
  return copy ? addWords.copy : addWords.kept;
}

export function createCheck({dialog,show,h,request,requireAccess,openDetail,openYou,startNew,addTo,afterAdd,toast}) {
  let generation = 0, current = null, lastFind = null;
  const live = element => dialog.open && !!element && dialog.contains(element);
  const formatter = currency => cents => price(cents,currency);
  const pressed = value => 'aria-pressed="' + !!value + '"';

  // Step 1: what did you buy?
  // extras.read holds what a reader already found (browser helper, screenshot, barcode). extras.choices are the amounts
  // read from a picture, for the shopper to pick from. extras.evidence (fees, total, was-price, notice, proof fingerprint)
  // is added with the price only if the shopper adds it.
  async function find(text = "", extras = {}) {
    const stamp = ++generation;
    current = null;
    // Text shared from another app can hold order numbers, names or addresses. It is read only for the
    // store, a link and a price, and only those are shown and searched. Words the shopper types are searched.
    const shared = extras.source === "share" && !extras.refined;
    const prefilled = extras.read && !extras.refined;
    const what = prefilled ? {provider:"", site:"", code:"", name:"", cents:null, words:"", link:false, ...extras.read} : readWhat(text, {shared});
    if (extras.provider && !what.provider) Object.assign(what,{provider:extras.provider,site:extras.site||extras.provider});
    if (extras.cents != null && what.cents == null) what.cents = extras.cents;
    const source = extras.source || (what.link ? "link" : "typed");
    // Opened from the home page's "Add a price": the same search, but picking an item opens the add form, not the check.
    const adding = extras.intent === "add";
    lastFind = {text, extras, what, cents: what.cents};
    const shown = prefilled || shared ? [what.site, what.name || what.code].filter(Boolean).join(" ") : text || what.provider;
    show(adding ? "Add a price" : "Check a price", `<p class="side-sub">${adding ? "Find the item first, so your price joins other people's. If it isn't here yet, you can start it." :
      "Find the same thing other people checked, then see how your price compares. Your price stays on your device."}</p>
      <form class="find-form" id="find-form" role="search">
        <label class="field" for="find-what">What did you buy?</label>
        <div class="find-row"><input id="find-what" name="what" value="${h(shown)}" maxlength="2000" autocomplete="off" placeholder="Paste a link, or type the store and item">
        <button type="submit" class="primary">Find it</button></div>
        <small class="form-note">For example: “Uber to the airport”, “Harris Teeter eggs”, or a link to a product page.</small>
      </form>
      <div class="read-ways"><span>Or let PriceWitness read it:</span>
        <button type="button" class="small-btn" data-check="pick-image" data-kind="screenshot">${icon("layers",14)}Use a screenshot</button>
        <button type="button" class="small-btn" data-check="pick-image" data-kind="barcode">${icon("grid",14)}Scan a barcode</button></div>
      <div id="find-read"></div><div id="find-results" aria-live="polite"></div>`,"check");
    const form = dialog.querySelector("#find-form");
    form.onsubmit = event => {
      event.preventDefault();
      const value = form.elements.what.value.trim();
      // What was read or shared carries over while the shopper only changes the search words.
      find(value, value ? {...extras, read:undefined, provider:what.provider, site:what.site, cents:lastFind.cents, refined:true} : (adding ? {intent:"add"} : {}));
    };
    dialog.querySelector("#find-read").innerHTML = readout(what, extras);
    if (!text && !prefilled && !what.provider) {
      // A phone share that brought no store we know (or was lost at the sign-in) says so, as the iPhone path does.
      if (shared) dialog.querySelector("#find-read").insertAdjacentHTML("beforeend", '<p class="read-facts">' + "We couldn't tell the store or item from what you shared. Type the store and item above." + "</p>");
      form.elements.what.focus(); return;
    }
    if (!searchPlan(what).length) {
      dialog.querySelector("#find-read").insertAdjacentHTML("beforeend", '<p class="read-facts">' + (prefilled ?
        "We couldn't tell the store or item from this. Type the store and item above." :
        "We couldn't tell the store or item from what you shared. Type the store and item above.") + "</p>");
      form.elements.what.focus();
      return;
    }
    await search(what, stamp, source);
  }

  // What was read, shown before anything else happens. Amounts from a picture are offered as choices.
  function readout(what, extras) {
    const facts = [], money = cents => price(cents,"USD"), e = extras.evidence || {};
    if (what.site) facts.push("Store: " + what.site);
    if (what.code) facts.push("Item number: " + what.code);
    if (what.name) facts.push("Item: " + what.name);
    const choices = extras.choices || [];
    if (what.cents != null && choices.length < 2) facts.push("Price: " + money(what.cents));
    if (e.listCents != null) facts.push("Was: " + money(e.listCents));
    if (e.feesCents != null) facts.push("Fees: " + money(e.feesCents));
    if (e.totalCents != null) facts.push("Total: " + money(e.totalCents));
    let html = facts.length ? '<p class="read-facts"><span>We read:</span> ' + facts.map(f => "<b>" + h(f) + "</b>").join("") + "</p>" :
      what.link ? '<p class="read-facts">We couldn\'t read the store from this link. Try typing the store and item instead.</p>' : "";
    if (choices.length > 1) html += `<fieldset class="price-choices"><legend>Which is the price you saw?</legend>${choices.map((c, i) =>
      `<label><input type="radio" name="read-price" value="${c.cents}" ${c.cents === what.cents ? "checked" : ""}><span>${h(money(c.cents))}</span><small>${h(c.label)}</small></label>`).join("")}</fieldset>`;
    if (e.noticeText) html += '<p class="read-note">The page said: <q>' + h(e.noticeText) + "</q></p>";
    if (["screenshot","barcode"].includes(extras.source)) html += '<p class="read-note">' + icon("shield",13) + " Your picture stays on this device. If you add your price, only a fingerprint of the picture goes with it, as proof.</p>";
    if (extras.source === "barcode" && !what.code) html += '<p class="read-note">We couldn\'t find a barcode in this photo. Try again closer, or type the number under the barcode.</p>';
    return html;
  }

  // A screenshot or a barcode photo, read on this device.
  function pickImage(kind) {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    if (kind === "barcode") input.capture = "environment";
    input.onchange = () => {if (input.files[0]) fromImage(input.files[0], kind);};
    input.click();
  }
  async function fromImage(file, kind) {
    const stamp = ++generation;
    current = null;
    show(kind === "barcode" ? "Scan a barcode" : "Read a screenshot", `<p class="read-status" role="status"><span class="spinner" aria-hidden="true"></span><span id="read-status">Reading on your device. Nothing is uploaded.</span></p>`, "check");
    const status = dialog.querySelector("#read-status");
    const say = text => {if (stamp === generation && live(status)) status.textContent = text;};
    try {
      const reader = await import("./reader.js");
      const [proofHash, code, text] = await Promise.all([
        reader.fingerprint(file),
        kind === "barcode" ? reader.readBarcode(file).catch(() => "") : "",
        reader.readText(file, say).catch(error => {if (kind === "barcode") return ""; throw error;})
      ]);
      if (stamp !== generation || !live(status)) return;
      const read = readScreen(text);
      const evidence = {proofHash};
      for (const key of ["listCents","feesCents","totalCents"]) if (read[key] != null) evidence[key] = read[key];
      if (read.notice) Object.assign(evidence, {notice:read.notice, noticeText:read.noticeText});
      // A screenshot's file time is when it was taken.
      const taken = file.lastModified, seenAt = taken && taken <= Date.now() && Date.now() - taken < 7 * 86400000 ? new Date(taken) : new Date();
      return find("", {source:kind, read:{provider:read.store, site:read.store, code:productCode(code), cents:read.guess},
        choices:priceChoices(read), evidence, readAmounts:read.amounts.map(a => a.cents), seenAt:seenAt.toISOString()});
    } catch (error) {
      if (stamp === generation && live(status)) show("We couldn't read that picture", '<p>' + h(error.message || "Try another picture.") + '</p><div class="detail-tools"><button type="button" class="primary" data-check="find">Type it instead</button></div>', "check");
    }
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
    const plan = searchPlan(what), adding = lastFind?.extras?.intent === "add";
    try {
      for (const q of plan) {
        const data = await request({mode:"board",view:"feed",category:"All",q,sort:"newest",offset:0});
        if (stamp !== generation || !live(out)) return;
        // Adding: examples can't take prices, so they aren't offered.
        const usable = latestWindows(data.threads).filter(t => !adding || !t.examples);
        if (usable.length) {found = rankMatches(usable, what); used = q; break;}
      }
    } catch (error) {
      if (stamp === generation && live(out)) out.innerHTML = '<p class="error-text">' + h(error.message) + "</p>";
      return;
    }
    const pick = t => `<li><button type="button" class="match" data-check="pick" data-id="${h(t.id)}">
      <span class="match-name">${h(t.title)}</span><span class="match-meta">${h(t.merchant)} · ${h(t.variant)}${t.market ? " · " + h(t.market) : ""}</span>
      <small>${t.period_start && !t.campaign ? "Latest prices: " + h(windowLabel(t.period_start,t.period_minutes)) : t.count.toLocaleString() + " " + (t.count === 1 ? "price" : "prices")}${t.campaign ? " · Price check " + h(t.campaign) : ""}${t.examples ? " · Example, not real prices" : ""}</small>
      ${icon("arrow-right",16)}</button></li>`;
    const none = `<div class="match-none"><p><strong>${found.length ? "Not here?" : "We couldn't find this yet."}</strong> Start a new comparison with your price. Yours will be the first price there.</p>
      <button type="button" class="small-btn" data-check="new">${icon("plus",14)}Start a new comparison</button></div>`;
    out.innerHTML = (found.length ? `<h3>Which one matches what you saw?</h3><p class="form-note">${used !== plan[0] ? "No item had all your words. " : ""}Showing results for “${h(used)}”. Pick the one with the same details.</p>
      <ul class="match-list">${found.map(pick).join("")}</ul>` : '<p class="muted">' + (what.link ? "No one has added this item yet." : "Try fewer words, like the store and the item.") + "</p>") + none;
    out.dataset.source = source;
    out.dataset.cents = what.cents ?? "";
    lastFind.what = what;
    lastFind.found = found;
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
    current = {stats, act:null, captionAt:0, did:{}, cents:options.cents ?? null, seenAt:options.seenAt ? new Date(options.seenAt) : new Date(),
      source:options.source || "", taps:{}, device:guessDevice(), surface:sourceSurface[options.source] || "", evidence:options.evidence || {},
      // What was read goes with the price only while the price is one the reader saw. From a picture read here it is
      // included unless the shopper unticks it; from a link (the browser helper) only if they tick it.
      readAmounts:options.readAmounts || [], includeRead:options.source !== "helper",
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
      return `<p class="answer-summary">${range.most ? "Most people" : "People"} saw <strong>${h(range.low === range.high ? format(range.low) : format(range.low) + "–" + format(range.high))}</strong> (${stats.examples ? stats.n + " example prices" : stats.people.toLocaleString() + " people"}${whenPhrase(stats) ? ", " + h(whenPhrase(stats)) : ""}).${stats.farOff ? " " + h(farOffWords(stats.farOff)) + "." : ""} Type your price above to compare.</p>`;
    }
    const when = whenPhrase(stats);
    // Prices far from the others are left out, so "only 2 other people" would undercount who checked.
    if (stats.farOff) return `<p class="answer-summary">${(stats.people + stats.farOff).toLocaleString()} people added prices${when ? " " + h(when) : ""}, but their prices are too far apart to compare yet.
      Type your price above anyway: you can add it to help the next person.</p>`;
    return `<p class="answer-summary">${stats.people ? "Only " + (stats.people === 1 ? "1 other person added a price" : stats.people + " other people added prices") + (when ? " " + h(when) : "") + "." : "No one else has added a price for this " + h(when || "yet") + "."}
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
        ${stats.examples ? '<p class="verdict-note">These are example prices, not real reports.' + (words.key !== "more" && !gray ?
          ' <button type="button" class="text-btn" data-check="example-more">See what you can do if you paid more</button>' : "") + "</p>" : ""}
      </section>
      ${sure ? `<section class="answer-part"><h3>How sure is this?</h3><p class="sure-line"><span class="sure-meter" data-level="${sure.level}" aria-hidden="true"><i></i><i></i><i></i></span><strong>${h(sure.label)}.</strong> ${h(sure.why)}</p></section>` : ""}
      ${gray ? "" : `<details class="answer-part reasons" ${words.color === "orange" ? "open" : ""}><summary>Could there be an ordinary reason?</summary>
        <p class="part-sub">Prices can differ for everyday reasons. Check that these were the same for you and for others:</p>
        <ul class="reason-list">${ordinaryReasons(stats.category).map(reason => "<li>" + h(reason) + "</li>").join("")}</ul></details>`}
      ${checks}${rightsPart()}${words.key === "more" ? whatNow() : ""}${addPanel()}
      <p class="answer-foot">This shows what people saw. It can't tell why prices differ. <a href="/methods#answer">How this answer is worked out</a></p>`;
    drawPreview();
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
  // What a reader found, if it still matches the price and the shopper keeps it ticked.
  function readMatches() {
    return Object.keys(current.evidence).length > 0 && current.readAmounts.includes(current.cents);
  }
  function readEvidence() {
    return readMatches() && current.includeRead ? current.evidence : {};
  }
  function readWords() {
    const e = current.evidence, money = formatter(current.stats.currency);
    return [e.listCents != null && "was " + money(e.listCents), e.feesCents != null && "fees " + money(e.feesCents),
      e.totalCents != null && "total " + money(e.totalCents), e.notice && "the personalized-price notice",
      e.proofHash && "a fingerprint of " + (current.source === "helper" ? "the page" : "your picture") + " (it stays with you)"].filter(Boolean).join(" · ");
  }
  function option(value,text,selected){return '<option value="' + h(value) + '" ' + (value === selected ? "selected" : "") + ">" + h(text) + "</option>"}
  function addPanel() {
    const {stats} = current;
    if (stats.examples) return `<section class="answer-part"><p class="note-box">This is example data, so prices can't be added here. <button type="button" class="text-btn" data-check="find">Look up the real thing</button> to check a real price.</p></section>`;
    if (current.added) return `<section class="answer-part add-part is-added" role="status"><h3>${icon("check",16)} Added. Thank you.</h3>
      <p class="part-sub">${h(addedNote(current, formatter(stats.currency)))}</p>
      <button type="button" class="text-btn" data-check="you">See what your price did</button></section>`;
    return `<section class="answer-part add-part"><h3>Help the next person <small>(optional)</small></h3>
      <p class="part-sub">Add your price to this comparison. Your name isn't shown.</p>
      <div class="taps">${tap("signedIn","Signed in?")}${tap("member","Member or rewards account?")}</div>
      <p class="add-facts">We'll also add: <span id="add-facts">${facts()}</span> <button type="button" class="text-btn" data-check="more" aria-expanded="false" aria-controls="add-more">Change</button></p>
      ${readMatches() ? `<label class="add-read"><input type="checkbox" name="include-read" ${current.includeRead ? "checked" : ""}>
        <span>Also add what ${current.source === "helper" ? "the browser helper read on the page" : "was read from your picture"}: ${h(readWords())}</span></label>` : ""}
      ${stats.offer_spec && Date.now() - current.seenAt > 23.5 * 3600000 ? `<p class="note-box">This kind of comparison only takes prices from the last 24 hours, so a price seen ${h(seenWords(current.seenAt))} can't be added here.</p>` : ""}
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
    // Keep the check in this tab so it comes back if the page reloads before the price is added.
    try {sessionStorage.setItem(PENDING_KEY,JSON.stringify({id:stats.id,cents:c.cents,seenAt:c.seenAt.toISOString(),source:c.source,evidence:c.evidence}))} catch {}
    if (!requireAccess()) return;
    try {sessionStorage.removeItem(PENDING_KEY)} catch {}
    const error = dialog.querySelector(pair ? "#pair-result" : "#add-error");
    button.disabled = true;
    const label = button.innerHTML;
    button.textContent = "Adding…";
    const prices = [];
    // What was read (fees, total, was-price, notice, proof) belongs to the first price only.
    if (!pair || !c.added) prices.push({cents:c.cents, at:c.seenAt, conditions:conditionsFor(pair ? recheckKinds[pair.kind].conditions[0] : {}), evidence:readEvidence()});
    if (pair) prices.push({cents:pair.cents, at:pair.at, conditions:conditionsFor(recheckKinds[pair.kind].conditions[1])});
    // One key per add, kept for retries, so a retry never adds twice and a later add is never mistaken for a retry.
    c.addKey ??= crypto.randomUUID();
    try {
      // What the site holds in each price's place, from its reply (addOutcome).
      let kept = [];
      if (stats.offer_spec) {
        for (const [i,p] of prices.entries()) {
          const response = await send("/api/feeds",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"publish",
            spec:JSON.parse(stats.offer_spec),context:"",campaign:stats.campaign,eventId:c.addKey + "-" + i,cents:p.cents,observedAt:p.at.toISOString(),
            conditions:p.conditions,shopperState:c.state,...(p.evidence || {})})});
          const body = await response.json().catch(() => ({}));
          // This key already holds another add of theirs (a lost reply, then a change): not added, and the next press is a new add.
          if (response.status === 409) {c.addKey = null; throw Error(addWords.none);}
          if (!response.ok) throw Error(body.error || "Couldn't add your price. Try again.");
          kept.push(body.kept?.[0]);
        }
      } else {
        // Always anonymous, as the screen says, whatever name is saved for posts.
        ({kept} = await request(null,{action:"quote",key:c.addKey,thread:stats.id,alias:"",
          quotes:prices.map(p => ({cents:p.cents,context:"",seen:localDay(p.at),observedAt:p.at.toISOString(),conditions:p.conditions,shopperState:c.state,...(p.evidence || {})}))}));
      }
      const outcome = addOutcome(kept, prices.length);
      // Nothing kept: no "Added", and a new key, so pressing again is a new add, never a replay of this one.
      if (!outcome.added) {
        c.addKey = null;
        button.disabled = false;
        if (current === c && live(error)) error.insertAdjacentHTML("beforeend",'<p class="error-text">' + h(outcome.message) + "</p>");
        else toast(outcome.message);
        button.innerHTML = label;
        return;
      }
      remember(STATE_KEY,c.state);
      c.addKey = null;
      if (!c.added) {
        c.addedCents = prices[outcome.first].cents;
        c.copy = outcome.copy;
      }
      c.added = true;
      if (current === c) renderAnswer();
      afterAdd();
      toast(!outcome.all ? addWords.oneOfTwo : prices.length > 1 ? "Both prices added. Thank you." : "Your price was added. Thank you.");
    } catch (e) {
      button.disabled = false;
      button.innerHTML = label;
      if (current === c && live(error)) error.insertAdjacentHTML("beforeend",'<p class="error-text">' + h(e.message) + "</p>");
      else toast(e.message);
    }
  }

  // ---- What can I do? Get money back, put it on the record, or speak up. The shopper does each one themselves:
  // nothing is sent to a company, an office or a social site from here.
  function money(cents) {return formatter(current.stats.currency)(cents)}
  function friendLink() {
    const url = new URL("/",location.origin);
    url.searchParams.set("item",current.stats.id);
    url.searchParams.set("check","1");
    return url.href;
  }
  function speakFacts() {
    const {stats, cents} = current, answer = answerFor(stats, cents), range = answer.range;
    const span = ([a, b]) => a === b ? money(a) : money(a) + "–" + money(b);
    return {most:!!range?.most, store:stats.merchant, item:stats.title, details:[stats.variant, stats.market].filter(Boolean).join(" · "), thing:thingFor(stats.category),
      price:money(cents), others:range ? span([range.low, range.high]) : "", people:stats.people === 1 ? "1 person" : stats.people + " people",
      when:whenPhrase(stats), date:current.seenAt.toLocaleDateString("en-US",{month:"short",day:"numeric"}),
      more:answer.more ? span(answer.more) : "", link:friendLink(), notice:current.evidence?.noticeText || ""};
  }
  function problem() {return problemFor(current.stats.category, {inStore: current.source === "barcode"})}
  function rightsPart() {
    const rights = rightsFor(current.state);
    const pick = `<label class="field rights-state">Your state<select name="rights-state">${'<option value="">Pick your state</option>' + shopperStates.map(s => option(s, s, current.state)).join("")}</select></label>`;
    return `<section class="answer-part rights"><h3>Your rights where you are</h3>
      <p class="part-sub">${h(rights.line)}${rights.office?.url ? ` <a href="${h(rights.office.url)}" target="_blank" rel="noopener">${h(rights.office.name)}</a>.` : ""}
      <a href="${h(rights.source.url)}" target="_blank" rel="noopener">Source: ${h(rights.source.label)}</a>, checked ${h(new Date(rights.checked + "T12:00:00Z").toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"}))}.</p>
      ${pick}</section>`;
  }
  function whatNow() {
    const tab = (kind, label) => `<button type="button" class="${current.act === kind ? "primary" : "small-btn"}" data-check="act" data-kind="${kind}" ${pressed(current.act === kind)}>${label}</button>`;
    return `<section class="answer-part what-now"><h3>What can I do?</h3>
      ${current.stats.examples ? '<p class="note-box">This is an example. It shows what you can do when you paid more than most people. Nothing here is counted or sent anywhere.</p>' : ""}
      ${speakUpLine(current.stats.speakup) ? '<p class="part-sub">' + h(speakUpLine(current.stats.speakup)) + "</p>" : ""}
      <div class="detail-tools">${tab("money","Get my money back")}${tab("record","Put it on the record")}${tab("speak","Speak up")}</div>
      <div id="act-panel">${current.act ? actPanel(current.act) : ""}</div></section>`;
  }
  const copyBox = (id, text, label, rows = 5) => `<textarea id="${id}" class="copy-text" rows="${rows}" aria-label="${h(label)}">${h(text)}</textarea>
    <button type="button" class="small-btn" data-check="copy" data-target="${id}">${icon("link",14)}${h(label)}</button>`;
  function didButton(kind, label) {
    if (current.stats.examples) return "";
    const did = current.did[kind];
    if (did) return `<p class="did-note" role="status" tabindex="-1">${icon("check",14)} Thank you.${{
      counted:" It's counted. Totals show once 3 people have done the same.",
      sending:"",
      "no-code":" Taps like this are counted once this device has added a price.",
      failed:" It couldn't be counted just now."}[did]}</p>`;
    return `<button type="button" class="small-btn" data-check="did" data-kind="${kind}">${h(label)}</button>`;
  }
  function actPanel(kind) {
    const facts = speakFacts();
    if (kind === "money") {
      const m = moneyBack(problem(), facts);
      return `<div class="act-box"><h4>${h(m.title)}</h4><ol>${m.steps.map(s => "<li>" + h(s) + "</li>").join("")}</ol>
        <p class="form-note">A message you can send the company. Change it as you like:</p>${copyBox("money-script", m.script, "Copy message", 4)}
        ${m.links.length ? '<ul class="act-links">' + m.links.map(l => `<li><a href="${h(l.url)}" target="_blank" rel="noopener">${h(l.label)}</a></li>`).join("") + "</ul>" : ""}
        <div class="act-did">${didButton("asked","I asked for money back")}</div></div>`;
    }
    if (kind === "record") {
      const r = onTheRecord(problem(), current.state, facts);
      return `<div class="act-box"><h4>Put it on the record</h4><p class="part-sub">${h(r.note)}</p>
        <ul class="office-list">${r.offices.map(o => `<li><strong>${h(o.name)}</strong>${o.url ? ` <a href="${h(o.url)}" target="_blank" rel="noopener">Open the form</a>` : ""}${o.phone ? " · " + h(o.phone) : ""}<small>${h(o.answers || "")}</small></li>`).join("")}</ul>
        <p class="form-note">Your complaint, ready to paste into the form. You file it yourself; nothing is sent from here.</p>${copyBox("record-text", r.text, "Copy my complaint", 7)}
        <p class="form-note">Attach: ${h(r.attach.join(", "))}.</p>
        <div class="act-did">${didButton("filed","I filed it")}</div></div>`;
    }
    const list = captions(facts), caption = list[current.captionAt % list.length];
    return `<div class="act-box"><h4>Speak up</h4><p class="part-sub">Share the numbers, not guesses about why. The picture has no screenshot, order number or exact time in it.</p>
      <canvas id="card-preview" class="card-preview" aria-label="Preview of the picture you can share"></canvas>
      <label class="field" for="speak-caption">Words to post with it</label>${current.stats.examples
        ? `<textarea id="speak-caption" class="copy-text" rows="4" readonly>${h(caption)}</textarea>`
        : copyBox("speak-caption", caption, "Copy words", 4)}
      <button type="button" class="text-btn" data-check="caption-next">Try other words</button>
      ${current.stats.examples ? '<p class="note-box">Sharing is turned off for examples, so made-up prices never end up online.</p>' :
      `<div class="detail-tools share-tools"><button type="button" class="primary" data-check="share-card">Share the picture</button>
        <button type="button" class="small-btn" data-check="card-download" data-size="wide">Download (wide)</button>
        <button type="button" class="small-btn" data-check="card-download" data-size="tall">Download (tall)</button></div>`}
      <p class="form-note">Tag the company's support account if you like. Please don't name or blame workers or drivers: they don't set prices.</p>
      <div class="act-did">${didButton("shared","I shared it")}</div>
      <p class="part-sub next-step">Then take one more step: <button type="button" class="text-btn" data-check="act" data-kind="record">put it on the record</button> or <button type="button" class="text-btn" data-check="act" data-kind="money">ask for your money back</button>.</p></div>`;
  }
  function card() {
    const {stats, cents} = current, range = answerFor(stats, cents).range;
    return {...cardLines(speakFacts()), low:range?.low, high:range?.high, mine:cents};
  }
  function drawPreview() {
    const canvas = dialog.querySelector("#card-preview");
    if (canvas) drawCard(canvas, card(), "wide");
  }
  function renderAct() {
    const holder = dialog.querySelector("#act-panel");
    if (!holder) return;
    // Redrawing the panel would drop keyboard focus, so it goes back to the same control (or its "Thank you" note).
    const focused = holder.contains(document.activeElement) ? document.activeElement.dataset : null;
    holder.innerHTML = current.act ? actPanel(current.act) : "";
    if (focused) {
      const again = holder.querySelector(`[data-check="${focused.check}"]${focused.kind ? `[data-kind="${focused.kind}"]` : ""}`);
      (again || (focused.check === "did" && holder.querySelector(".did-note")) || holder.querySelector("h4"))?.focus?.();
    }
    for (const b of dialog.querySelectorAll('[data-check="act"]')) if (b.closest(".detail-tools")) {
      b.className = b.dataset.kind === current.act ? "primary" : "small-btn";
      b.setAttribute("aria-pressed", String(b.dataset.kind === current.act));
    }
    drawPreview();
  }
  async function recordDid(kind) {
    const c = current;
    // Counted in the totals: only that this device did it, never what they wrote or where. A device that hasn't
    // added anything has no code yet, and a tap alone never makes one or brings up the person check.
    if (!hasCode()) c.did[kind] = "no-code";
    else {
      c.did[kind] = "sending";
      if (current === c) renderAct();
      const response = await send("/api/community", {check:false, method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({action:"speak",thread:c.stats.id,kind})}).catch(() => null);
      c.did[kind] = response?.ok ? "counted" : "failed";
      // The follow-up question is kept only when the tap was counted, since its answer is counted the same way.
      if (response?.ok) rememberFollowUp(c.stats);
    }
    if (current === c) renderAct();
  }
  async function copyText(button) {
    const box = dialog.querySelector("#" + button.dataset.target);
    if (!box) return;
    try {await navigator.clipboard.writeText(box.value); button.textContent = "Copied";}
    catch {box.focus(); box.select(); button.textContent = "Select the text and copy it";}
  }
  async function downloadCard(size) {
    const blob = await cardBlob(card(), size), url = URL.createObjectURL(blob), link = document.createElement("a");
    link.href = url; link.download = "pricewitness-" + size + ".png"; document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  // One state for the whole screen: the rights line, the offices and the state added with the price stay in step.
  function setState(value) {
    current.state = value;
    remember(STATE_KEY, value);
    const part = dialog.querySelector(".rights");
    if (part) part.outerHTML = rightsPart();
    const select = dialog.querySelector('#add-more [name="state"]');
    if (select) select.value = value;
    const line = dialog.querySelector("#add-facts");
    if (line) line.innerHTML = facts();
    if (current.act === "record") renderAct();
  }

  // A few weeks later the site asks, on this device only, what happened.
  function followUps() {try {return JSON.parse(localStorage.getItem(FOLLOW_KEY) || "[]")} catch {return []}}
  function saveFollowUps(list) {try {localStorage.setItem(FOLLOW_KEY, JSON.stringify(list.slice(-20)))} catch {}}
  function rememberFollowUp(stats) {
    const list = followUps();
    if (!list.some(f => f.id === stats.id)) list.push({id:stats.id, title:stats.title.slice(0,80), next:Date.now() + 14 * 86400000, asked:0});
    saveFollowUps(list);
  }
  // Asked 2 weeks after speaking up, and once more 4 weeks after that for anyone still waiting.
  function dueFollowUp(now = Date.now()) {
    return followUps().find(f => f.asked < 2 && now >= (f.next ?? (f.at ?? 0) + 14 * 86400000)) || null;
  }
  // Returns true when the answer was counted.
  async function answerFollowUp(id, kind) {
    const list = followUps(), item = list.find(f => f.id === id);
    if (!item) return false;
    if (kind === "waiting" && item.asked === 0) Object.assign(item, {asked:1, next:Date.now() + 28 * 86400000});
    else item.asked = 2;
    saveFollowUps(list.filter(f => f.asked < 2));
    if (kind === "skip") return false;
    try {await request(null,{action:"outcome",thread:id,kind}); return true;} catch {return false}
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
    show("Share prices from your phone",`<p class="side-sub">Share a price straight from a store's app or website to PriceWitness. What you share is read on your phone, and nothing is added until you choose to add it.</p>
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
      // From "Add a price": the item picked takes the shopper's price, with no check first.
      if (lastFind?.extras?.intent === "add") {const t = lastFind.found?.find(x => x.id === b.dataset.id); if (t) return addTo(t);}
      const out = dialog.querySelector("#find-results");
      const extras = lastFind?.extras || {};
      return answer(b.dataset.id,{cents:lastFind?.cents ?? null,source:out.dataset.source,seenAt:extras.seenAt,evidence:extras.evidence,
        readAmounts:extras.readAmounts || (extras.read?.cents != null ? [extras.read.cents] : [])});
    }
    if (act === "new") {
      const what = lastFind?.what || readWhat("");
      return startNew({...what, cents:lastFind?.cents ?? null, source:lastFind?.extras?.source || (what.link ? "link" : "typed")});
    }
    if (act === "pick-image") return pickImage(b.dataset.kind);
    if (!current) return;
    if (act === "details") return openDetail(current.stats.id);
    // The one quiet link in the thank-you message: it opens the private You page.
    if (act === "you") return openYou();
    if (act === "example-more" && current.stats.examples) {
      // A made-up price a little above what most people saw, to show the "What can I do?" steps.
      Object.assign(current, {cents:Math.ceil(usualRange(current.stats).high * 1.15 / 100) * 100, recheck:null, act:"money"});
      renderCheck();
      dialog.querySelector(".what-now")?.scrollIntoView({block:"start"});
      return;
    }
    if (act === "friend") return askFriend(b);
    if (act === "act") {current.act = current.act === b.dataset.kind && b.closest(".detail-tools") ? null : b.dataset.kind; renderAct(); dialog.querySelector("#act-panel")?.scrollIntoView({block:"nearest"}); return;}
    if (act === "copy") return copyText(b);
    if (act === "did") return recordDid(b.dataset.kind);
    if (act === "caption-next") {current.captionAt++; renderAct(); return;}
    if (act === "card-download") return downloadCard(b.dataset.size);
    if (act === "share-card") {
      const result = await shareCard({card:card(), caption:dialog.querySelector("#speak-caption")?.value || "", title:"Check your price"}).catch(() => "download");
      if (result === "shared") return recordDid("shared");
      if (result === "download") b.textContent = "Sharing pictures isn't available here. Download it instead.";
      return;
    }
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
    if (event.target.name === "read-price" && lastFind) {lastFind.cents = Number(event.target.value); return;}
    if (event.target.name === "include-read" && current) {current.includeRead = event.target.checked; return;}
    if (event.target.name === "rights-state" && current) {
      setState(event.target.value);
      dialog.querySelector('[name="rights-state"]')?.focus();
      return;
    }
    if (!current || !event.target.closest("#add-more")) return;
    const {name,value} = event.target;
    if (name === "seenAt") {
      const date = new Date(value);
      if (Number.isFinite(date.getTime()) && date <= new Date()) current.seenAt = date;
    } else if (name === "state") {setState(value); return;}
    else if (["device","surface"].includes(name)) current[name] = value;
    const line = dialog.querySelector("#add-facts");
    if (line) line.innerHTML = facts();
  });

  // After a reload, the check the shopper started comes back with their price.
  function resumePending(id) {
    try {
      const saved = JSON.parse(sessionStorage.getItem(PENDING_KEY) || "null");
      sessionStorage.removeItem(PENDING_KEY);
      return saved && saved.id === id ? saved : null;
    } catch {return null}
  }
  return {find,answer,phoneHelp,resumePending,pickImage,dueFollowUp,answerFollowUp};
}
