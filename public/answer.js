// The private price check: "Was I charged fairly?"
// It compares the shopper's price with what other people saw for the same thing. It runs on the shopper's
// device, so their own price is never sent. Shared with the tests: keep this file free of browser-only APIs.
// public/methods.html#answer explains every rule in this file in plain words. Keep the two in step.
import {markets} from "./markets.js";
import {sharedDraft} from "./share-draft.js";

export const MIN_PEOPLE = 3;     // Fewer other people than this gives a gray "not enough yet" answer.
export const MOST_FROM = 10;     // From this many people, "most people" means the middle 80% of their prices.
export const SAME_SHARE = 0.02;  // Up to 2% above the usual range still counts as about the same.

const things = {Rides:"ride", Flights:"flight", Hotels:"stay", Delivery:"order", Broadband:"plan", Subscriptions:"plan"};
export const thingFor = category => things[category] || "item";
const who = n => n === 1 ? "1 person" : n.toLocaleString("en-US") + " people";
const plural = (n, word) => n + " " + word + (n === 1 ? "" : "s");
const span = (low, high, format) => low === high ? format(low) : format(low) + "–" + format(high);
// Prices far from the middle are left out of the answer (the server drops them: farFromMiddle in data.js). The words say so.
export const farOffWords = n => n ? plural(n, "price") + " far from the others " + (n === 1 ? "is" : "are") + " left out" : "";

// The prices most people saw. With fewer than 10 prices, every price counts.
export function usualRange(stats) {
  if (stats.n >= MOST_FROM) return {low: stats.p10, high: stats.p90, most: true};
  return {low: stats.low, high: stats.high, most: false};
}

export function answerFor(stats, cents) {
  if (stats.people < MIN_PEOPLE || !stats.n) return {color: "gray", key: "few", range: null};
  const range = usualRange(stats);
  const allowance = Math.max(1, Math.round(range.high * SAME_SHARE));
  if (cents > range.high + allowance) return {color: "orange", key: "more", range, more: [cents - range.high, cents - range.low]};
  if (cents < range.low) return {color: "green", key: "less", range};
  return {color: "green", key: "same", range};
}

// When the other people checked, in words: "in the last 2 hours", "today", "in the last 6 days".
export function whenPhrase(stats, now = Date.now()) {
  const scope = stats.scope || {};
  if (scope.kind === "example") return "";
  if (scope.kind === "check") return "in price check " + scope.code;
  if (!stats.n) {
    if (scope.kind === "window") return scope.minutes <= 180 ? "in the last 2 hours" : "in the last 7 days";
    if (scope.kind === "recent") return "in the last " + scope.days + " days";
    return "yet";
  }
  if (stats.timed) {
    const hours = (now - Date.parse(stats.earliest)) / 3600000;
    if (hours <= 3) return "in the last " + plural(Math.max(1, Math.ceil(hours)), "hour");
    const days = Math.ceil(hours / 24);
    return days <= 1 ? "in the last day" : "in the last " + days + " days";
  }
  const today = new Date(now - new Date(now).getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const days = Math.round((Date.parse(today) - Date.parse(stats.earliest)) / 86400000);
  return days <= 0 ? "today" : "in the last " + (days + 1) + " days";
}

// The answer in plain words. It says what people saw, never why a company charged it.
export function answerWords(stats, cents, format, now = Date.now()) {
  const answer = answerFor(stats, cents), thing = thingFor(stats.category), when = whenPhrase(stats, now);
  const farOff = stats.farOff || 0;
  if (answer.color === "gray") {
    const others = stats.people, saw = (stats.low === stats.high ? format(stats.low) : format(stats.low) + " to " + format(stats.high));
    // With prices left out, everyone who added a price is still counted, and the answer says how many prices are close together.
    const seen = !others ? "No one else has added a price for this " + (when || "yet") + "." :
      farOff ? who(others + farOff) + " added prices" + (when ? " " + when : "") + ". " + (others === 1 ? "1 of them" : others + " of them") +
        " saw " + saw + "; " + (farOff === 1 ? "the other saw a price" : "the other " + farOff + " saw prices") + " far from that, left out." :
      "Only " + (others === 1 ? "1 other person added a price" : others + " other people added prices") + (when ? " " + when : "") + ". " +
      "They saw " + saw + ".";
    // The shopper's own prices on the page never count toward the answer (the read leaves them out); it says how many there are.
    const own = stats.mine >= 1 ? (stats.mine === 1 ? " Your price isn't counted: the check compares yours with other people's." :
      " Your " + stats.mine + " prices aren't counted: the check compares yours with other people's.") : "";
    return {...answer, label: "Not enough yet", headline: "Not enough prices yet to compare.",
      detail: seen + own + " An answer needs prices from at least " + MIN_PEOPLE + " other people" + (farOff ? ", close to each other" : "") +
        ". Ask a friend to check the same " + thing + " and add their price."};
  }
  const {range} = answer;
  const count = stats.scope?.kind === "example" ? stats.n + " example prices" : who(stats.people);
  const others = (range.most ? "Most others: " : "Others: ") + span(range.low, range.high, format) + " (" + count + (when ? ", " + when : "") + ").";
  // Said last, so "That's ... more" still follows the prices it is about.
  const leftOut = farOff ? " " + farOffWords(farOff) + "." : "";
  const mine = "You: " + format(cents) + ". ";
  if (answer.key === "more") {
    const [from, to] = answer.more;
    return {...answer, label: "More than most", headline: "Others saw lower prices for the same " + thing + ".",
      detail: mine + others + " That's " + span(from, to, format) + " more." + leftOut};
  }
  if (answer.key === "less") return {...answer, label: "Lower than most", headline: "Your price is lower than " + (range.most ? "most others saw." : "others saw."), detail: mine + others + leftOut};
  return {...answer, label: "About the same", headline: "Your price is about what others saw.", detail: mine + others + leftOut};
}

// How sure is this? Points for how many people and how close in time they checked. Screenshot and page fingerprints
// add nothing: the site never sees what they were made from, so a made-up one would count the same as a real one.
export function sureness(stats) {
  if (stats.people < MIN_PEOPLE || !stats.n) return null;
  const people = stats.people >= 10 ? 2 : stats.people >= 5 ? 1 : 0;
  let timing, when;
  if (stats.spanHours != null) {
    // Clock hours only: the same detail anyone can already see for each price.
    timing = stats.spanHours <= 1 ? 2 : stats.spanHours <= 23 ? 1 : 0;
    when = stats.spanHours === 0 ? "all in the same hour" : stats.spanHours <= 23 ? "all within " + (stats.spanHours + 1) + " hours"
      : "spread over " + plural(Math.ceil((stats.spanHours + 1) / 24), "day");
  } else {
    timing = stats.spanDays <= 1 ? 1 : 0;
    when = stats.spanDays <= 1 ? "all on the same day" : "spread over " + plural(stats.spanDays, "day");
  }
  const score = people + timing;
  const level = score >= 4 ? "strong" : score >= 2 ? "some" : "weak";
  const count = stats.scope?.kind === "example" ? stats.n + " example prices" : who(stats.people);
  return {level, label: {strong: "Strong", some: "Some", weak: "Weak"}[level], score, why: count + ", " + when + "."};
}

// Ordinary reasons a price can differ, for each kind of purchase.
const reasons = {
  Retail: ["A member, coupon or sale price", "A different seller, size or color", "Shipping or delivery instead of pickup", "A sale that started or ended that day"],
  Groceries: ["A member or loyalty-card price", "A different store location", "Delivery or pickup fees, or a different size", "A sale that started or ended that day"],
  Tech: ["A different model, storage size or color", "A different seller, or new vs. open-box", "A member, coupon or trade-in price", "A sale that started or ended that day"],
  Rides: ["A different pickup spot or drop-off", "A different ride type (for example, Standard vs. Comfort)", "Busy times: prices can jump for everyone within minutes", "A coupon, pass or membership"],
  Delivery: ["Different items, sizes or add-ons in the cart", "Delivery vs. pickup", "Service, delivery or small-order fees", "A membership or delivery pass"],
  Flights: ["A different fare type (for example, basic vs. regular economy)", "Bag or seat fees included or not", "A different day or flight time", "Seats selling out: fares can change within minutes"],
  Hotels: ["A different room type or cancellation rule", "Taxes and resort fees included or not", "A member rate", "Different dates or number of guests"],
  Broadband: ["A promotional price that ended", "A different speed or plan", "Equipment or rental fees", "Autopay or paperless discounts"],
  Subscriptions: ["An introductory or returning-member offer", "Monthly vs. yearly billing", "Paying through an app store vs. the website", "A different plan (individual, family, student)"],
  Other: ["A member, coupon or sale price", "A different version, size or seller", "Fees or taxes included or not", "A different day or time"]
};
export const ordinaryReasons = category => reasons[category] || reasons.Other;

// Double-checks: the same thing, a minute later, with one thing changed.
export const recheckKinds = {
  "signed-out": {title: "Check again signed out", first: "Signed in", second: "Signed out", conditions: [{signedIn: "yes"}, {signedIn: "no"}]},
  "app-to-web": {title: "Check on the website", first: "In the app", second: "On the website", conditions: [{surface: "app"}, {surface: "website"}]},
  "web-to-app": {title: "Check in the app", first: "On the website", second: "In the app", conditions: [{surface: "website"}, {surface: "app"}]}
};
export function pairWords(kind, first, second, format) {
  const {first: a, second: b} = recheckKinds[kind];
  const both = a + ": " + format(first) + ". " + b + ": " + format(second) + ". ";
  if (first === second) return both + "The same price both ways.";
  return both + b + " was " + format(Math.abs(second - first)) + (second < first ? " lower." : " higher.");
}

// Reads a typed or pasted amount such as "$36", "36.5" or "1,234.56". Returns cents, or null.
export function readMoney(raw) {
  const value = String(raw ?? "").trim().replace(/^(?:US)?\$\s*/i, "");
  if (!/^(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{0,2})?|\.\d{1,2})$/.test(value)) return null;
  const [whole, fraction = ""] = value.replaceAll(",", "").split(".");
  const cents = Number(whole || 0) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(cents) && cents <= 99999999999 ? cents : null;
}

// Item numbers that stores put in their own links. Read from the link itself: the store's site is never visited.
const linkCodes = [
  ["amazon.com", /\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?=[/?#]|$)/i],
  ["walmart.com", /\/ip\/(?:[^/?#]+\/)?(\d{5,13})(?=[/?#]|$)/],
  ["target.com", /\/A-(\d{6,10})(?=[/?#]|$)/],
  ["bestbuy.com", /[?&]skuId=(\d{5,9})|\/(\d{7})\.p(?=[/?#]|$)/],
  ["homedepot.com", /\/p\/(?:[^/?#]+\/)?(\d{9})(?=[/?#]|$)/],
  ["lowes.com", /\/pd\/[^/?#]+\/(\d{6,12})(?=[/?#]|$)/],
  ["costco.com", /\.product\.(\d{6,12})\.html/],
  ["samsclub.com", /\/p\/[^/?#]+\/(prod\d+|\d{6,})(?=[/?#]|$)/],
  ["chewy.com", /\/dp\/(\d{4,10})(?=[/?#]|$)/],
  ["kroger.com", /\/p\/[^/?#]+\/(\d{13})(?=[/?#]|$)/],
  ["newegg.com", /\/p\/([A-Z0-9-]{8,20})(?=[/?#]|$)|[?&]Item=([A-Z0-9-]{8,20})/i],
  ["bhphotovideo.com", /\/product\/(\d{4,9}-REG)(?=[/?#]|$)/i],
  ["instacart.com", /\/products\/(\d{4,12})(?=[/?#-]|$)/]
];
const codeParams = ["skuId", "sku", "itemId", "productId", "pid", "upc"];
const onDomain = (host, domain) => host === domain || host.endsWith("." + domain);

export function readLink(raw) {
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (!/^https?:$/.test(url.protocol)) return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const provider = Object.keys(markets).find(name => onDomain(host, markets[name].domain)) || "";
  let code = "";
  const rule = linkCodes.find(([domain]) => onDomain(host, domain));
  const match = rule && (url.pathname + url.search).match(rule[1]);
  if (match) code = match.slice(1).find(Boolean) || "";
  if (!code) for (const name of codeParams) {
    const value = url.searchParams.get(name);
    if (value && /^[A-Za-z0-9-]{4,20}$/.test(value)) { code = value; break; }
  }
  // Product names in links look like "Sony-WH-1000XM5-Headphones".
  let name = "";
  for (const part of url.pathname.split("/")) {
    let text;
    try { text = decodeURIComponent(part); } catch { continue; }
    text = text.replace(/\.(?:html?|p)$/i, "");
    if ((text.match(/[-_]/g) || []).length < 2 || !/[a-z]{3}/i.test(text)) continue;
    const words = text.split(/[-_+]+/).filter(word => word && word.toLowerCase() !== code.toLowerCase());
    if (words.join(" ").length > name.length) name = words.slice(0, 8).join(" ");
  }
  return {provider, site: provider || host, code, name};
}

const stopWords = new Set("i a an the for to at on in of my me and was is it this that from with paid pay price cost bought got just".split(" "));
// Anything that looks like money: "$36", "US$ 36", "USD 36", "36.50", "36 dollars", "€36", "£36", "36 euros".
const moneyPattern = /(?:(?:US)?\$|\bUSD\s*|[€£])\s*\d[\d,]*(?:\.\d{1,2})?|(?<![\w.,])\d[\d,]*(?:\.\d{1,2})?(?:\s*(?:USD|dollars?|bucks|euros?)\b|\s*[€£])|(?<![\w.,])\d[\d,]*\.\d{2}(?![\w.])/gi;
const otherMoney = /[€£]|euro|\b(?:CAD|AUD|NZD|SGD|HKD|MXN|EUR|GBP)\b/i;
// Reads what a shopper pasted, typed or shared: a store, an item number, item words and a price.
// Amounts are always taken out of the search words, so a price never goes out in a search.
// Shared text can hold order numbers, names or addresses, so it gives no search words at all:
// only the store, and the item number and name read from a link.
export function readWhat(text, {shared = false} = {}) {
  const raw = String(text ?? "").slice(0, 4000);
  const url = raw.match(/https?:\/\/[^\s<>"']+/i)?.[0] || "";
  const link = url ? readLink(url) : null;
  const provider = link?.provider || sharedDraft(new URLSearchParams({text: raw})).get("provider") || "";
  const amounts = new Set();
  let foreign = otherMoney.test(raw.replace(/https?:\/\/[^\s<>"']+/gi, " "));
  const rest = raw.replace(/https?:\/\/[^\s<>"']+/gi, " ").replace(moneyPattern, match => {
    if (otherMoney.test(match)) foreign = true;
    else {
      const cents = readMoney(match.replace(/\b(?:USD|dollars?|bucks)\b/gi, "").replace(/\s+/g, ""));
      if (cents !== null) amounts.add(cents);
    }
    return " ";
  });
  const cents = amounts.size === 1 && !foreign ? [...amounts][0] : null;
  const words = shared ? "" : rest.replace(/\s+/g, " ").trim();
  return {provider, site: link?.site || provider, code: link?.code || "", name: link?.name || "", cents, words, link: !!url};
}

// Sizes and counts ("64", "oz", "12-pack") narrow a search but say nothing alone, so they are never searched on their own.
const sizeWords = new Set("oz fl lb lbs pound pounds ct count pk pack ml liter liters litre gram grams kg gal gallon gallons qt quart pint inch inches each".split(" "));
const sizeWord = word => /^\d/.test(word) || sizeWords.has(word);
// Searches to try, most exact first. The first one that finds something wins. At most 8.
export function searchPlan(what) {
  const plan = [];
  const add = q => {
    q = q.trim().replace(/\s+/g, " ").slice(0, 120);
    if (q && !plan.some(seen => seen.toLowerCase() === q.toLowerCase())) plan.push(q);
  };
  if (what.code) add(what.code);
  if (what.name) add(what.name.split(" ").slice(0, 4).join(" "));
  const kept = (what.words || "").toLowerCase().split(/[\s,.;:!?]+/).filter(word => word.length > 1 && !stopWords.has(word));
  const core = kept.filter(word => !sizeWord(word));
  if (what.words) {
    add(what.words);
    add(kept.join(" "));
    add(core.join(" "));
    // The store usually comes first ("Example Grocer oat milk"). When it isn't a store the site knows, also try
    // without the first one or two words, so the item is found even when the store was typed another way.
    if (!what.provider) for (const skip of [1, 2]) if (core.length - skip >= 1 && kept.length - skip >= 2) {
      add(kept.slice(skip).join(" "));
      add(core.slice(skip).join(" "));
    }
  }
  // Then the store on its own, then single item words (longest first) that aren't part of the store name.
  if (what.provider) add(what.provider);
  const storeWords = new Set((what.provider || "").toLowerCase().split(/\s+/));
  for (const word of core.filter(word => !storeWords.has(word)).sort((a, b) => b.length - a.length).slice(0, 3)) add(word);
  return plan.slice(0, 8);
}
// Items holding more of the shopper's words come first; ties keep the server's order (newest first).
export function rankMatches(threads, what) {
  const words = [...new Set((what.words || "").toLowerCase().split(/[\s,.;:!?]+/).filter(w => w.length > 1 && !stopWords.has(w)))];
  if (!words.length) return threads;
  const score = t => {const text = [t.title, t.merchant, t.variant, t.market].join(" ").toLowerCase(); return words.filter(w => text.includes(w)).length;};
  return threads.map((t, i) => [t, score(t), i]).sort((a, b) => b[1] - a[1] || a[2] - b[2]).map(([t]) => t);
}
