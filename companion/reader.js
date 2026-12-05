// "Check this price": reads the price facts a store already publishes on its own page.
// Nothing here runs until the shopper clicks the helper's button and then "Check this price".
// collectPageInputs is injected into that one tab once; it only gathers plain inputs (structured data,
// meta tags, microdata and the visible text). The parsing below runs in the helper itself and is made of
// plain functions with plain inputs, so the tests call them without a browser.
// Never pass on the page address, its path or its query: they can hold personal tokens.
import {providerDirectory} from "./providers.js";

export const DEFAULT_SITE = "http://127.0.0.1:4387";
const MAX_CENTS = 99999999999;
const LIMITS = {name: 120, code: 48, brand: 80, seller: 80, store: 80, noticeText: 300};

// Injected with chrome.scripting.executeScript({func}). Keep it self-contained: no outside names.
export function collectPageInputs() {
  const clean = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  const jsonLd = [];
  for (const script of document.querySelectorAll('script[type="application/ld+json" i]')) {
    if (jsonLd.length >= 40) break;
    const text = script.textContent || "";
    if (text.length <= 2000000) jsonLd.push(text);
  }
  const meta = [];
  for (const tag of document.querySelectorAll("meta[property],meta[name]")) {
    if (meta.length >= 300) break;
    const name = tag.getAttribute("property") || tag.getAttribute("name"), content = tag.getAttribute("content");
    if (name && content != null) meta.push([clean(name, 100), clean(content, 500)]);
  }
  const microdata = [];
  for (const node of document.querySelectorAll("[itemprop]")) {
    if (microdata.length >= 500) break;
    const tag = String(node.tagName || "").toUpperCase();
    let value = node.getAttribute("content");
    // A link's address is used only for properties that are addresses; a name is always the visible words.
    const linkProp = /^(?:url|image|sameAs|availability|itemCondition)$/i.test(node.getAttribute("itemprop") || "");
    if (value == null) value = tag === "META" ? "" : (tag === "LINK" || tag === "A") && linkProp ? node.getAttribute("href") :
      tag === "LINK" ? "" : node.hasAttribute("itemscope") ? "" : node.textContent;
    // The item a property belongs to is the nearest itemscope above it.
    const scope = node.parentElement?.closest("[itemscope]");
    microdata.push({prop: clean(node.getAttribute("itemprop"), 100), value: clean(value, 300), type: clean(scope?.getAttribute("itemtype"), 300)});
  }
  return {jsonLd, meta, microdata, text: String(document.body?.innerText || "").slice(0, 400000),
    host: location.hostname, path: location.pathname};
}

// ---- small helpers ----

function decodeEntities(text) {
  const named = {amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " "};
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos|nbsp);/gi, (all, code) => {
    if (code[0] !== "#") return named[code.toLowerCase()];
    const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return n > 31 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : all;
  });
}
function clean(value, max = 200) {
  if (typeof value !== "string" && typeof value !== "number") return "";
  return decodeEntities(String(value)).replace(/\s+/g, " ").trim().slice(0, max).trim();
}
const first = value => Array.isArray(value) ? value[0] : value;
// A schema.org value can be text, a number, {"@value": …} or a thing with a name (brand, seller).
function text(value, max) {
  value = first(value);
  if (value && typeof value === "object") value = value["@value"] ?? first(value.name);
  return clean(value, max);
}
const shortType = value => typeof value === "string" ? value.replace(/^.*[/#:]/, "") : "";
function types(node) {
  const kind = node["@type"];
  return (Array.isArray(kind) ? kind : [kind]).map(shortType).filter(Boolean);
}
const PRODUCT = new Set(["Product", "IndividualProduct", "ProductModel", "SomeProducts", "ProductGroup", "Vehicle", "Car", "Motorcycle"]);
const OFFER = new Set(["Offer", "AggregateOffer"]);

// "24.99", 24.99, "$1,299.00", "1.299,00" and "19,99" all become a plain decimal string like "1299.00".
// Ranges and text with more than one number are ambiguous and give null.
export function parseAmount(value) {
  value = first(value);
  if (value && typeof value === "object") value = value["@value"];
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0 || value >= 1e11) return null;
    value = String(value);
    return /^\d+(\.\d+)?$/.test(value) ? value : null;
  }
  if (typeof value !== "string" || value.length > 60) return null;
  const numbers = value.match(/\d[\d.,]*\d|\d/g);
  if (!numbers || numbers.length !== 1) return null;
  if (/-\s*\D{0,4}\d/.test(value)) return null;
  let amount = numbers[0];
  const dot = amount.lastIndexOf("."), comma = amount.lastIndexOf(",");
  if (dot >= 0 && comma >= 0) {
    const decimal = dot > comma ? "." : ",", group = decimal === "." ? "," : ".";
    const [whole, fraction] = [amount.slice(0, Math.max(dot, comma)), amount.slice(Math.max(dot, comma) + 1)];
    if (!new RegExp("^\\d{1,3}(\\" + group + "\\d{3})*$").test(whole) || !/^\d+$/.test(fraction)) return null;
    amount = whole.split(group).join("") + "." + fraction;
  } else if (comma >= 0) {
    if (/^\d{1,3}(,\d{3})+$/.test(amount)) amount = amount.replaceAll(",", "");
    else if (/^\d+,\d{1,2}$/.test(amount)) amount = amount.replace(",", ".");
    else return null;
  } else if (dot >= 0 && /^\d{1,3}(\.\d{3}){2,}$/.test(amount)) amount = amount.replaceAll(".", "");
  if (!/^\d+(\.\d+)?$/.test(amount)) return null;
  amount = amount.replace(/^0+(?=\d)/, "");
  return Number(amount) < 1e11 ? amount : null;
}
// Whole cents, only for US dollars. Other currencies keep no cents.
export function toCents(amount, currency) {
  if (currency !== "USD" || typeof amount !== "string" || !/^\d+(\.\d+)?$/.test(amount)) return undefined;
  const [whole, fraction = ""] = amount.split(".");
  let cents = Number(whole) * 100 + Number((fraction + "00").slice(0, 2));
  if (fraction.length > 2 && Number(fraction[2]) >= 5) cents += 1;
  return Number.isSafeInteger(cents) && cents <= MAX_CENTS ? cents : undefined;
}
function currencyCode(value) {
  const code = text(value, 10).toUpperCase().replace(/^US\$$/, "USD");
  return /^[A-Z]{3}$/.test(code) ? code : "";
}
const positive = amount => !!amount && Number(amount) > 0;

// GTIN (UPC, EAN): digits with a valid check digit. 13 and 14 digit forms with leading zeros are
// shortened to the 12 digit UPC so the same item gets the same code.
function gtinCode(value) {
  let digits = text(value, 80);
  const link = /\/01\/(\d{8,14})(?:[/?#]|$)/.exec(digits);
  if (link) digits = link[1];
  digits = digits.replace(/[\s-]/g, "");
  if (!/^\d+$/.test(digits)) return "";
  if (digits.length === 7) digits = "0" + digits;
  else if (digits.length > 8 && digits.length < 12) digits = digits.padStart(12, "0");
  if (!/^(\d{8}|\d{12,14})$/.test(digits)) return "";
  let sum = 0;
  for (let i = digits.length - 2, weight = 3; i >= 0; i--, weight = 4 - weight) sum += Number(digits[i]) * weight;
  if ((10 - sum % 10) % 10 !== Number(digits.at(-1))) return "";
  while (digits.length > 12 && digits[0] === "0") digits = digits.slice(1);
  return digits;
}
function codeText(value) {
  const code = text(value, 60);
  return /^[A-Za-z0-9][A-Za-z0-9._/ #-]{0,47}$/.test(code) ? code : "";
}

// ---- JSON-LD ----

function parseJson(source) {
  if (typeof source !== "string") return null;
  const body = source.trim().replace(/^<!--|-->$/g, "").replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, "").trim();
  if (!body || body.length > 2000000) return null;
  for (const attempt of [body, body.replace(/[\u0000-\u001f]+/g, " "), body.replace(/[\u0000-\u001f]+/g, " ").replace(/,\s*([}\]])/g, "$1")]) {
    try { return JSON.parse(attempt); } catch {}
  }
  return null;
}
// Lists of other products (search results, "related items", variants) are not the item on the page.
const SKIP_KEYS = new Set(["itemListElement", "isRelatedTo", "isSimilarTo", "isAccessoryOrSparePartFor", "isConsumableFor",
  "hasVariant", "isVariantOf", "review", "reviews", "offers", "itemOffered"]);
function collect(root, products, offers) {
  let seen = 0;
  (function walk(node, depth) {
    if (!node || typeof node !== "object" || depth > 12 || ++seen > 5000) return;
    if (Array.isArray(node)) { for (const item of node) walk(item, depth + 1); return; }
    const kinds = types(node);
    if (kinds.some(kind => PRODUCT.has(kind))) { products.push(node); return; }
    if (kinds.some(kind => OFFER.has(kind))) {
      const item = first(node.itemOffered);
      if (item && typeof item === "object" && types(item).some(kind => PRODUCT.has(kind))) products.push({...item, offers: node});
      else offers.push(node);
      return;
    }
    for (const [key, value] of Object.entries(node)) if (!SKIP_KEYS.has(key)) walk(value, depth + 1);
  })(root, 0);
}
function priceType(spec) {
  return shortType(text(spec.priceType, 120));
}
function readOneOffer(offer, depth) {
  if (!offer || typeof offer !== "object" || Array.isArray(offer)) return null;
  const aggregate = types(offer).includes("AggregateOffer");
  let amount = aggregate ? parseAmount(offer.lowPrice) ?? parseAmount(offer.price) : parseAmount(offer.price);
  let currency = currencyCode(offer.priceCurrency), listAmount = null, listCurrency = "";
  if (!positive(amount) && aggregate && offer.offers && depth < 2) {
    const inner = readOffers(offer.offers, depth + 1);
    return inner && !inner.ambiguous ? {...inner, currency: inner.currency || currency} : null;
  }
  const specs = offer.priceSpecification;
  for (const spec of Array.isArray(specs) ? specs.slice(0, 20) : specs ? [specs] : []) {
    if (!spec || typeof spec !== "object") continue;
    const kind = priceType(spec), value = parseAmount(spec.price);
    if (!positive(value)) continue;
    if (kind === "StrikethroughPrice" || kind === "ListPrice") {
      if (listAmount === null) { listAmount = value; listCurrency = currencyCode(spec.priceCurrency); }
    } else if (!positive(amount) && (!kind || kind === "SalePrice")) {
      amount = value; currency = currency || currencyCode(spec.priceCurrency);
    }
  }
  if (!positive(amount)) return null;
  return {amount, currency, listAmount, listCurrency: listCurrency || currency, seller: text(offer.seller, LIMITS.seller)};
}
// One offer, an AggregateOffer or a list. A list with different prices (sizes, colours, sellers) is
// ambiguous: the shopper is asked to click the price they see instead.
function readOffers(raw, depth = 0) {
  const found = (Array.isArray(raw) ? raw.slice(0, 100) : [raw]).map(offer => readOneOffer(offer, depth)).filter(Boolean);
  if (!found.length) return null;
  if (new Set(found.map(offer => offer.amount + " " + offer.currency)).size > 1) return {ambiguous: true};
  return found[0];
}
function readProduct(node) {
  const gtin = [node.gtin, node.gtin14, node.gtin13, node.gtin12, node.gtin8].map(gtinCode).find(Boolean) || "";
  const offer = node.offers ? readOffers(node.offers) : null;
  return {name: text(node.name, LIMITS.name), gtin, sku: codeText(node.sku), mpn: codeText(node.mpn), brand: text(node.brand, LIMITS.brand),
    ...(offer && !offer.ambiguous ? offer : {})};
}
// The same item listed twice (some pages repeat their data) is still one item.
function onlyOne(items) {
  const keys = new Set(items.map(item => item.gtin || item.sku || item.name || item.amount));
  return keys.size === 1 ? items[0] : null;
}
export function parseJsonLd(scripts) {
  const products = [], offers = [];
  for (const script of Array.isArray(scripts) ? scripts.slice(0, 50) : []) {
    const data = parseJson(script);
    if (data && typeof data === "object") collect(data, products, offers);
  }
  const read = products.slice(0, 50).map(readProduct), priced = read.filter(item => item.amount);
  const product = priced.length ? onlyOne(priced) : onlyOne(read);
  const result = {...(product || {})};
  if (!result.amount && !priced.length) {
    const standalone = offers.slice(0, 50).map(offer => readOffers(offer)).filter(offer => offer && !offer.ambiguous);
    if (standalone.length && new Set(standalone.map(offer => offer.amount + " " + offer.currency)).size === 1) Object.assign(result, standalone[0]);
  }
  return result;
}

// ---- microdata and meta tags ----

export function parseMicrodata(items) {
  const out = {}, prices = new Set(), lowPrices = new Set(), currencies = new Set();
  for (const item of Array.isArray(items) ? items.slice(0, 1000) : []) {
    if (!item || typeof item !== "object") continue;
    const scopes = String(item.type ?? "").split(/\s+/).map(shortType);
    const inProduct = scopes.some(kind => PRODUCT.has(kind)), inBrand = scopes.includes("Brand");
    const value = clean(item.value, 300);
    if (!value) continue;
    for (const prop of String(item.prop ?? "").split(/\s+/)) {
      if (prop === "price" || prop === "lowPrice") {
        const amount = parseAmount(value);
        if (positive(amount)) (prop === "price" ? prices : lowPrices).add(amount);
      } else if (prop === "priceCurrency") { const code = currencyCode(value); if (code) currencies.add(code); }
      else if (prop === "name" && inProduct && !out.name) out.name = value.slice(0, LIMITS.name).trim();
      else if (prop === "name" && inBrand && !out.brand) out.brand = value.slice(0, LIMITS.brand).trim();
      else if (prop === "brand" && !out.brand) out.brand = value.slice(0, LIMITS.brand).trim();
      else if (/^gtin(8|12|13|14)?$/.test(prop) && !out.gtin) out.gtin = gtinCode(value);
      else if ((prop === "sku" || prop === "mpn") && !out[prop]) out[prop] = codeText(value);
    }
  }
  // More than one price (a list of items, or a was-price marked up as a price) is ambiguous.
  const amounts = prices.size ? prices : lowPrices;
  if (amounts.size === 1) out.amount = [...amounts][0];
  if (currencies.size === 1) out.currency = [...currencies][0];
  return out;
}
export function parseMeta(pairs) {
  const tags = (Array.isArray(pairs) ? pairs.slice(0, 500) : []).filter(pair => Array.isArray(pair));
  const get = name => {
    for (const [key, value] of tags) if (String(key).toLowerCase() === name) { const found = clean(value, 300); if (found) return found; }
    return "";
  };
  const out = {}, sale = parseAmount(get("product:sale_price:amount"));
  const regular = parseAmount(get("product:price:amount") || get("og:price:amount"));
  if (positive(sale)) {
    out.amount = sale;
    out.currency = currencyCode(get("product:sale_price:currency") || get("product:price:currency") || get("og:price:currency"));
    if (positive(regular)) { out.listAmount = regular; out.listCurrency = currencyCode(get("product:price:currency") || get("og:price:currency")) || out.currency; }
  } else if (positive(regular)) {
    out.amount = regular;
    out.currency = currencyCode(get("product:price:currency") || get("og:price:currency"));
  } else out.currency = currencyCode(get("product:price:currency") || get("og:price:currency"));
  // A page title is used as the item's name only on a product page, never on a cart, order or account page.
  const productPage = /product/i.test(get("og:type")) || positive(sale) || positive(regular) || !!get("product:retailer_item_id");
  out.name = productPage ? get("og:title").slice(0, LIMITS.name).trim() : "";
  out.sku = codeText(get("product:retailer_item_id"));
  out.brand = get("product:brand").slice(0, LIMITS.brand).trim();
  return out;
}

// ---- what the visible page says ----

// New York requires "THIS PRICE WAS SET BY AN ALGORITHM USING YOUR PERSONAL DATA". Not finding any of
// these words proves nothing, so a missing notice is never reported.
const NOTICE_WORDS = [/this price was set by an algorithm using your personal data/i, /set by an algorithm/i,
  /personali[sz]ed pric(?:e|es|ing)\b/i];
export function findNotice(visible) {
  const source = typeof visible === "string" ? visible.slice(0, 400000) : "";
  for (const words of NOTICE_WORDS) {
    const match = words.exec(source);
    if (!match) continue;
    // Only the notice's own words are kept: the rest of the sentence can hold a name or address.
    return {notice: "elsewhere", noticeText: match[0].replace(/\s+/g, " ").trim()};
  }
  return {};
}

// Cart and checkout pages: only when one of the address's folders is a cart, bag, checkout or booking step.
const CART_FOLDER = /^(?:cart|basket|bag|trolley|[a-z]*checkout|check-out|buy|book|booking|bookings|reservation|reservations|reserve|purchase|payment|order-?review|review-?order)(?:\.[a-z]{2,5})?$/i;
export function looksLikeCart(path) {
  return typeof path === "string" && path.split("/").some(folder => CART_FOLDER.test(folder));
}
const AFTER_LABEL = String.raw`(?:\s*\((?![^)]*(?:night|each|per|/))[^)]{0,40}\))?`;
const TOTAL_LABEL = new RegExp(String.raw`^(?:(?:order|estimated|grand|trip|booking|reservation|your)\s+)?total(?:\s+(?:due(?:\s+(?:today|now))?|price|cost|charges?|amount|to pay))?` + AFTER_LABEL + "$", "i");
const FEE_LABELS = [
  ["service", new RegExp(String.raw`^(?:estimated\s+)?service\s+(?:fees?|charges?)` + AFTER_LABEL + "$", "i")],
  ["delivery", new RegExp(String.raw`^(?:estimated\s+)?delivery\s+(?:fees?|charges?)` + AFTER_LABEL + "$", "i")],
  ["booking", new RegExp(String.raw`^booking\s+fees?` + AFTER_LABEL + "$", "i")],
  ["resort", new RegExp(String.raw`^resort\s+fees?` + AFTER_LABEL + "$", "i")]
];
// "Label $12.34" on one line, or a label line followed by a line with only the amount.
function amountLine(line) {
  const match = /^(.*?)[\s:]*(?:US\s?)?\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?(?:\s?USD)?$/i.exec(line);
  if (!match || /[-−]$/.test(match[1])) return null;
  return {label: match[1].trim().replace(/:$/, "").trim(), cents: Number(match[2].replaceAll(",", "")) * 100 + Number(match[3] || 0)};
}
export function readCartTotals(visible) {
  const lines = (typeof visible === "string" ? visible.slice(0, 400000) : "").split(/\n+/)
    .map(line => line.replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 20000);
  const totals = new Set(), fees = new Map();
  for (let i = 0; i < lines.length; i++) {
    let found = amountLine(lines[i]);
    if (!found) {
      const next = amountLine(lines[i + 1] || "");
      if (!next || next.label) continue;
      found = {label: lines[i].replace(/:$/, "").trim(), cents: next.cents};
    }
    if (!found.label) continue;
    if (TOTAL_LABEL.test(found.label)) totals.add(found.cents);
    for (const [kind, label] of FEE_LABELS) if (label.test(found.label)) {
      if (!fees.has(kind)) fees.set(kind, new Set());
      fees.get(kind).add(found.cents);
    }
  }
  const out = {};
  // Two different totals, or one kind of fee with two amounts, is ambiguous: leave it out.
  if (totals.size === 1 && [...totals][0] <= MAX_CENTS) out.total = [...totals][0];
  if (fees.size && [...fees.values()].every(amounts => amounts.size === 1)) {
    const sum = [...fees.values()].reduce((all, amounts) => all + [...amounts][0], 0);
    if (sum <= MAX_CENTS) out.fees = sum;
  }
  return out;
}

// ---- putting it together ----

// Everything the page itself says, most exact source first: JSON-LD, then microdata, then meta tags.
export function readFacts(inputs) {
  const {jsonLd = [], meta = [], microdata = [], text: visible = "", cartPage = false} = inputs && typeof inputs === "object" ? inputs : {};
  const ld = parseJsonLd(jsonLd), micro = parseMicrodata(microdata), tags = parseMeta(meta);
  const sources = [ld, micro, tags], facts = {};
  const pick = key => sources.map(source => source[key]).find(Boolean);
  for (const key of ["name", "gtin", "sku", "mpn", "brand"]) if (pick(key)) facts[key] = pick(key);
  const code = facts.gtin || facts.sku || facts.mpn;
  if (code) facts.code = code;
  const priced = sources.find(source => positive(source.amount));
  if (priced) {
    facts.amount = priced.amount;
    facts.currency = priced.currency || pick("currency") || "";
    if (priced.seller) facts.seller = priced.seller;
    if (positive(priced.listAmount) && (priced.listCurrency || facts.currency) === facts.currency && Number(priced.listAmount) > Number(priced.amount)) facts.listAmount = priced.listAmount;
  } else if (pick("currency")) facts.currency = pick("currency");
  if (!facts.currency) delete facts.currency;
  const cents = toCents(facts.amount, facts.currency), list = toCents(facts.listAmount, facts.currency);
  if (cents > 0) facts.cents = cents;
  if (list > 0 && cents > 0) facts.list = list;
  Object.assign(facts, findNotice(visible));
  // Cart amounts are read in dollars only.
  if (cartPage && (!facts.currency || facts.currency === "USD")) Object.assign(facts, readCartTotals(visible));
  return facts;
}
// A price the helper can use as is: whole cents in US dollars, or an amount in another named currency.
export function hasPrice(facts) {
  return facts?.cents > 0 || (!!facts?.currency && facts.currency !== "USD" && positive(facts.amount));
}
// The store's name when it is one PriceWitness knows, otherwise the bare host name. Never the address.
export function storeFor(host) {
  const name = String(host ?? "").toLowerCase().replace(/\.$/, "");
  if (!/^[a-z0-9.-]{1,253}$/.test(name)) return "";
  const known = Object.keys(providerDirectory).find(provider => {
    const domain = providerDirectory[provider][1];
    return name === domain || name.endsWith("." + domain);
  });
  return (known || name.replace(/^www\./, "")).slice(0, LIMITS.store);
}
// The "PriceWitness address" setting: http or https only, kept as just the origin.
export function siteOrigin(value) {
  let url;
  try { url = new URL(String(value ?? "").trim()); } catch { return null; }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || !url.hostname) return null;
  return url.origin;
}
export const READ_FIELDS = ["store", "name", "code", "gtin", "sku", "mpn", "brand", "seller", "currency", "amount", "cents",
  "listAmount", "list", "fees", "total", "notice", "noticeText"];
// The capture kept in this browser. Its fingerprint (proof) is the only part that leaves with the price.
export function captureRecord(facts, {source, readAt}) {
  const read = {version: "pw-read-v1", source, readAt};
  for (const key of READ_FIELDS) {
    const value = facts?.[key];
    if (value !== undefined && value !== null && value !== "") read[key] = value;
  }
  return read;
}
export const PROOF_RECIPE = "SHA-256 (hex) of the canonical JSON of read: keys sorted, no spaces";
export function canonicalJSON(value) {
  if (Array.isArray(value)) return "[" + value.map(canonicalJSON).join(",") + "]";
  if (value && typeof value === "object") return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonicalJSON(value[key])).join(",") + "}";
  return JSON.stringify(value);
}
// The PriceWitness page to open. Everything goes after the #, which the browser never sends to a server.
export const LINK_FIELDS = ["read", "from", "store", "code", "name", "cents", "list", "fees", "total", "currency", "notice", "noticeText", "proof"];
export function helperLink(site, read, proof) {
  const usd = read.currency === "USD";
  const params = new URLSearchParams({read: "1", from: "helper"});
  const fields = {store: read.store, code: read.code, name: read.name, cents: usd ? read.cents : undefined, list: usd ? read.list : undefined,
    fees: usd ? read.fees : undefined, total: usd ? read.total : undefined, currency: read.currency,
    notice: read.notice, noticeText: read.notice ? read.noticeText : undefined, proof};
  for (const [key, value] of Object.entries(fields)) if (value !== undefined && value !== null && value !== "") params.set(key, String(value));
  return (siteOrigin(site) || DEFAULT_SITE) + "/#" + params;
}
