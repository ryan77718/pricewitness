// Turns the words read from a screenshot or a shelf-tag photo into a store and labeled amounts.
// It runs on the shopper's device. The words themselves are never sent anywhere: a screenshot can show a name,
// an address or an order number. Only the store name (to find the item) and the amounts the shopper confirms
// leave this file. Shared with the tests: keep it free of browser-only APIs.
import {markets} from "./markets.js";

// "$36.50", "$ 36", "US$1,234.56", or a bare "4.99". Reading software often turns "$" into "S", so "S36.50" counts
// too, but only with cents: "Galaxy S24" is a phone, not a price.
const moneyPattern = /(?:US\s?\$|\$)\s?(\d{1,3}(?:,\d{3})+|\d{1,6})(?:[.,](\d{2}))?(?!\d)|(?<![A-Za-z\d])S(\d{1,6})[.,](\d{2})(?!\d)|(?<![\d.,$A-Za-z])(\d{1,6})\.(\d{2})(?![\d%])/g;
const kinds = [
  ["unit", /\/\s?(?:oz|fl\.? ?oz|lb|lbs|ct|ea|each|kg|g|l|ml|count|sq\.? ?ft)\b|\bper\s+(?:oz|lb|ct|count|unit|each|pound|ounce)\b|\bunit price\b/i],
  ["tip", /\btip\b|gratuity/i],
  ["discount", /\bsav(?:e|ed|ings?)\b|discount|promo|coupon|\boff\b|credit|reward|−|-\s?\$/i],
  ["subtotal", /sub\s?-?total|item(?:s)? total/i],
  ["total", /\btotal\b|you pay|amount due|order total|grand total|you'll pay|charged/i],
  ["tax", /\btax(?:es)?\b|\bvat\b/i],
  ["fee", /\bfees?\b|surcharge|small order|regulatory|bag charge|bottle deposit|\bcrv\b|service charge/i],
  ["was", /\bwas\b|\breg(?:ular)?\.?\b|list price|compare at|original(?:ly)?|\bmsrp\b|strike/i]
];
const labels = {price: "Price", total: "Total", subtotal: "Subtotal", fee: "Fee", tax: "Tax", tip: "Tip", was: "Was", discount: "Savings", unit: "Unit price"};
// Only these exact words are ever kept from a notice: never the rest of the line, which can hold a name or address.
const noticePattern = /this price was set by an algorithm using your personal data|set by an algorithm|personali[sz]ed pric(?:e|es|ing)\b|based on your personal data|using your personal data/i;
export function noticeWords(text) {
  return String(text ?? "").slice(0, 400000).replace(/\s+/g, " ").match(noticePattern)?.[0] || "";
}
// One-word store names that are also everyday words count only on a line of their own, or with their web address.
const plainWords = new Set(["United", "Delta", "Target", "Southwest", "Spectrum", "Verizon"]);

function centsOf(dollars, fraction) {
  const cents = Number(String(dollars).replaceAll(",", "")) * 100 + Number(fraction || 0);
  return Number.isSafeInteger(cents) && cents > 0 && cents <= 99999999 ? cents : null;
}
function storeIn(text) {
  const lower = text.toLowerCase();
  let best = null;
  for (const [name, {domain}] of Object.entries(markets)) {
    const escaped = name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const word = plainWords.has(name) ? new RegExp("(?:^|\\n)[ \\t]*" + escaped + "(?: airlines?| air lines)?[ \\t]*(?:\\n|$)", "i")
      : new RegExp("(?:^|[^a-z0-9])" + escaped + "(?![a-z0-9])", "i");
    const at = Math.min(...[lower.search(word), lower.indexOf(domain)].map(i => i < 0 ? Infinity : i));
    if (at < Infinity && (!best || at < best.at || (at === best.at && name.length > best.name.length))) best = {name, at};
  }
  return best?.name || "";
}

// Reads the store, every amount with what it seems to be, and a personalized-price notice.
export function readScreen(text) {
  const raw = String(text ?? "").slice(0, 20000);
  const amounts = [];
  for (const line of raw.split(/\r?\n/)) {
    // Each amount takes its label from the words just before it ("Reg $19.99 Sale $12.97"), or, when there are none,
    // from the words after it ("$36.50 total"), or else from the whole line.
    const matches = [...line.matchAll(moneyPattern)];
    const kindOf = text => kinds.find(([, pattern]) => pattern.test(text))?.[0];
    matches.forEach((match, i) => {
      const cents = match[1] !== undefined ? centsOf(match[1], match[2]) : match[3] !== undefined ? centsOf(match[3], match[4]) : centsOf(match[5], match[6]);
      if (cents === null) return;
      const before = line.slice(i ? matches[i - 1].index + matches[i - 1][0].length : 0, match.index);
      const after = line.slice(match.index + match[0].length, matches[i + 1]?.index ?? line.length);
      const kind = (/\S/.test(before) ? kindOf(before) : null) || kindOf(after) || (matches.length === 1 ? kindOf(line) : null) || "price";
      amounts.push({cents, kind, label: labels[kind]});
    });
  }
  const last = kind => amounts.filter(a => a.kind === kind).at(-1)?.cents ?? null;
  const fees = amounts.filter(a => a.kind === "fee");
  const prices = [...new Set(amounts.filter(a => a.kind === "price").map(a => a.cents))];
  const notice = noticeWords(raw);
  // The best guess at the price the shopper saw. They confirm or change it before anything happens.
  const guess = prices.length === 1 ? prices[0] : last("total") ?? (prices.length ? Math.max(...prices) : last("subtotal"));
  return {
    store: storeIn(raw), amounts, guess,
    totalCents: last("total"), feesCents: fees.length ? fees.reduce((sum, a) => sum + a.cents, 0) : null,
    listCents: last("was"), notice: notice ? "elsewhere" : "", noticeText: notice
  };
}

// The amounts a shopper can pick from: each different amount once, prices first, units and tips left out.
export function priceChoices(read) {
  const order = ["price", "total", "subtotal", "was", "fee", "tax", "discount"];
  const seen = new Map();
  for (const a of read.amounts) {
    if (!order.includes(a.kind)) continue;
    const prior = seen.get(a.cents);
    if (!prior || order.indexOf(a.kind) < order.indexOf(prior.kind)) seen.set(a.cents, a);
  }
  return [...seen.values()].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || b.cents - a.cents).slice(0, 8);
}

// Store barcodes in the US are 12 digits (UPC-A). A 13-digit code starting with 0 is the same number, and the short
// codes on small packages (UPC-E, 6 to 8 digits) stand for a 12-digit one, so every form is turned into that.
function checkDigit(eleven) {
  const sum = [...eleven].reduce((total, digit, i) => total + Number(digit) * (i % 2 ? 1 : 3), 0);
  return String((10 - sum % 10) % 10);
}
function expandUpcE(digits) {
  const system = digits.length === 6 ? "0" : digits[0], d = digits.length === 6 ? digits : digits.slice(1, 7);
  if (!["0", "1"].includes(system)) return "";
  const last = d[5];
  const body = "012".includes(last) ? d[0] + d[1] + last + "0000" + d[2] + d[3] + d[4]
    : last === "3" ? d[0] + d[1] + d[2] + "00000" + d[3] + d[4]
    : last === "4" ? d[0] + d[1] + d[2] + d[3] + "00000" + d[4]
    : d[0] + d[1] + d[2] + d[3] + d[4] + "0000" + last;
  const check = checkDigit(system + body);
  if (digits.length === 8 && digits[7] !== check) return "";
  return system + body + check;
}
export function productCode(raw) {
  const digits = String(raw ?? "").replace(/\D/g, "");
  if (digits.length === 13 && digits.startsWith("0")) return digits.slice(1);
  if (digits.length >= 6 && digits.length <= 8) {
    const full = expandUpcE(digits);
    if (full) return full;
  }
  return /^\d{8,14}$/.test(digits) ? digits : "";
}
