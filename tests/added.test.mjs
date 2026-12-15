// Say "Added" only when the site kept the price. The add routes and /api/price-events answer {thread, kept}, one word
// per price sent (keptState in worker/evidence.js), and the page shows what that word says (addOutcome and addedNote
// in public/check.js). Which price the site keeps is not changed; these tests read what it kept.
// Every store, item and price below is made up for the tests.
import {test} from "node:test";
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import {localDatabase} from "../scripts/local-database.mjs";
import {exampleWorker} from "./example-stores.mjs";
const {default: worker} = await exampleWorker();
import {deviceKey, ownerOf} from "./device.mjs";
import {addOutcome, addedNote, addWords} from "../public/check.js";
import {price} from "../public/data.js";

const origin = "https://pricewitness.test";
const today = () => new Date().toISOString().slice(0,10);
// Made-up stores from example-stores.mjs: the site's own list holds only real stores.
const food = {provider:"Example Pet Shop", offer:"Example dog food 30 lb", variant:"Example flavor", productCode:"", fulfillment:"Shipping", destinationZip:"28202"};
const ride = {provider:"Example Ride App", offer:"Example ride", variant:"Example station to example terminal", originZip:"28205", destinationZip:"28208", fulfillment:"On demand"};
const KEPT = ["yes", "copy", "other", "no"];
// The words as the plan writes them.
const W2 = "Your price was added to the site. You can remove it from My prices at any time.";
const W3 = "Your price was added to the site. It came with the same proof another shopper had already sent, so price checks leave it out. You can remove it from My prices at any time.";
const W4 = "You added $29.99. The price above is only on your device. To change what you added, remove it in My prices, then check again.";
const W8 = "Only one of your two prices was added.";
const W9 = "Not added. The site kept the price you added before. To add this one instead, remove that one in My prices, then add it again.";
const W10 = "Not added. Please try again.";
// The made-up pet shop compares prices by the UTC day. These times share one day, all in the past 24 hours, safe near midnight.
const dayStart = Math.floor(Date.now()/86400000)*86400000;
const middle = Date.now() - dayStart > 30*60000 ? Date.now() - 15*60000 : dayStart - 15*60000;
const at = minutes => new Date(middle + minutes*60000).toISOString();
// Every add reply in this file, with how many prices it sent, for the privacy test after the others.
const replies = [];

function setup(t) {
  const DB = localDatabase(":memory:");
  t.after(() => DB.close());
  async function call(path, {who, token, body}={}) {
    const headers = new Headers({"Content-Type":"application/json", Origin:origin});
    if (who) headers.set("X-PW-Device", deviceKey(who));
    if (token) headers.set("Authorization", "Bearer " + token);
    const response = await worker.fetch(new Request(origin+path, {method:body ? "POST" : "GET", headers, body:body ? JSON.stringify(body) : undefined}), {DB});
    return {status:response.status, body:await response.json()};
  }
  // An add that was answered: kept for the privacy test, and returned.
  async function added(path, options, sent) {
    const {status, body} = await call(path, options);
    assert.equal(status, 200, body.error);
    replies.push({body, sent});
    return body;
  }
  // A price from the list of stores, as the price check and the "Add a price from" form send it.
  const publish = (who, eventId, cents, observedAt, extra={}) =>
    added("/api/feeds", {who, body:{action:"publish", spec:food, context:"", eventId, cents, observedAt, ...extra}}, 1);
  // A typed price, or a pair, as the price check and the typed forms send it.
  const quote = (who, key, amounts, {title="Example kettle", evidence={}}={}) => added("/api/community", {who, body:{action:"quote", key,
    merchant:"Example Marketplace", title, category:"Retail", variant:"1.7 litre", currency:"USD",
    quotes:amounts.map(cents => ({cents, context:"", seen:today(), ...evidence}))}}, amounts.length);
  // The amounts the site holds from this shopper on the item.
  const stored = (who, thread) => DB.prepare("SELECT cents FROM observations WHERE owner=? AND thread=? ORDER BY cents")
    .bind(ownerOf(who), thread).run().results.map(row => row.cents);
  const remove = async (who, thread) => {
    const mine = (await call("/api/community?mode=item&id="+thread, {who})).body.item.quotes.filter(q => q.own);
    assert.ok(mine.length, "nothing to remove");
    for (const q of mine) assert.equal((await call("/api/community", {who, body:{action:"remove-quote", id:q.id}})).status, 200);
  };
  return {call, added, publish, quote, stored, remove};
}

test("a price from the list of stores: the reply says the site kept it, kept her earlier price, or holds nothing", async t => {
  const {publish, stored, remove} = setup(t);
  // L1: her first price on this item and day.
  const first = await publish("ann", "e1", 4599, at(0));
  const thread = first.thread;
  assert.deepEqual(first.kept, ["yes"]);
  assert.deepEqual(stored("ann", thread), [4599]);
  // L5: the same add sent again after a lost reply, nothing changed.
  assert.deepEqual((await publish("ann", "e1", 4599, at(0))).kept, ["yes"]);
  // L3: another price, seen earlier than hers. The site keeps hers.
  const earlier = await publish("ann", "e2", 4000, at(-5));
  assert.equal(earlier.thread, thread);
  assert.deepEqual(earlier.kept, ["other"]);
  assert.deepEqual(stored("ann", thread), [4599]);
  // L4: another price seen at the same time, as two adds from the form in the same minute.
  assert.deepEqual((await publish("ann", "e3", 4100, at(0))).kept, ["other"]);
  assert.deepEqual(stored("ann", thread), [4599]);
  // L2: a price seen later replaces hers.
  const later = await publish("ann", "e4", 4200, at(5));
  assert.equal(later.thread, thread);
  assert.deepEqual(later.kept, ["yes"]);
  assert.deepEqual(stored("ann", thread), [4200]);
  // L6: she removes it, then the same add is sent again (a lost reply, then a retry). Nothing is kept.
  await remove("ann", thread);
  assert.deepEqual((await publish("ann", "e4", 4200, at(5))).kept, ["no"]);
  assert.deepEqual(stored("ann", thread), []);
  // A new add, with a new key, is kept.
  assert.deepEqual((await publish("ann", "e5", 4300, at(6))).kept, ["yes"]);
  assert.deepEqual(stored("ann", thread), [4300]);
});

test("a connected app gets the same answer: an event seen earlier than the kept one is not kept, the kept one resent is", async t => {
  const {call, added, stored} = setup(t);
  const {status, body:{token}} = await call("/api/feeds", {who:"ann", body:{action:"connect", spec:ride, context:"No promotion"}});
  assert.equal(status, 201);
  // Points inside the previous complete 15-minute window (the made-up ride app's), safe at test start.
  const base = Math.floor(Date.now()/900000)*900000 - 900000;
  const event = (eventId, cents, minute) => ({eventId, cents, observedAt:new Date(base + minute*60000).toISOString()});
  const send = body => added("/api/price-events", {token, body}, 1);
  const kept = await send(event("p2", 1800, 4));
  assert.deepEqual(kept.kept, ["yes"]);
  assert.deepEqual((await send(event("p1", 2425, 2))).kept, ["other"]);
  assert.deepEqual(stored("ann", kept.thread), [1800]);
  assert.deepEqual((await send(event("p2", 1800, 4))).kept, ["yes"]);
});

test("a price with a proof another shopper sent first is kept and marked a copy; the first sender may reuse her own", async t => {
  const {call, publish} = setup(t);
  const proofHash = "c".repeat(64);
  assert.deepEqual((await publish("ann", "a1", 4599, at(0), {proofHash})).kept, ["yes"]);
  const bea = await publish("bea", "b1", 4599, at(0), {proofHash});
  assert.deepEqual(bea.kept, ["copy"]);
  // The item page marks Bea's price the same way, and not Ann's.
  const quotes = (await call("/api/community?mode=item&id="+bea.thread, {who:"bea"})).body.item.quotes;
  assert.equal(quotes.length, 2);
  assert.ok(quotes.find(q => q.own).proof_copied);
  assert.ok(!quotes.find(q => !q.own).proof_copied);
  // One receipt can show several prices: Ann reusing her own proof on a later price is not a copy.
  assert.deepEqual((await publish("ann", "a2", 4499, at(5), {proofHash})).kept, ["yes"]);
});

test("a typed price: the reply says, for each price sent, whether the site kept it", async t => {
  const {quote, stored, remove} = setup(t);
  // T1, then T2: the same add sent again after a lost reply.
  const one = await quote("ann", "k1", [2999]);
  assert.deepEqual(one.kept, ["yes"]);
  assert.deepEqual((await quote("ann", "k1", [2999])).kept, ["yes"]);
  // T3: the same add sent again with a changed price. The site keeps the first.
  assert.deepEqual((await quote("ann", "k1", [3100])).kept, ["other"]);
  // The same key, the same amount, another time: the site keeps the first, and the reply says so.
  assert.deepEqual((await quote("ann", "k1", [2999], {evidence:{observedAt:new Date(Date.now() - 60000).toISOString()}})).kept, ["other"]);
  assert.deepEqual(stored("ann", one.thread), [2999]);
  // T4: a pair. T9: the same pair sent again with the second price changed.
  assert.deepEqual((await quote("ann", "k2", [2999, 3000])).kept, ["yes", "yes"]);
  assert.deepEqual((await quote("ann", "k2", [2999, 3500])).kept, ["yes", "other"]);
  assert.deepEqual(stored("ann", one.thread), [2999, 2999, 3000]);
  // T5: a proof Bea sent first.
  const proofHash = "d".repeat(64);
  assert.deepEqual((await quote("bea", "b1", [1999], {title:"Example mug", evidence:{proofHash}})).kept, ["yes"]);
  assert.deepEqual((await quote("ann", "k3", [1999], {title:"Example mug", evidence:{proofHash}})).kept, ["copy"]);
  // T8: she removes her kettle prices; the first add sent again is kept as a fresh price.
  await remove("ann", one.thread);
  assert.deepEqual(stored("ann", one.thread), []);
  assert.deepEqual((await quote("ann", "k1", [2999])).kept, ["yes"]);
  assert.deepEqual(stored("ann", one.thread), [2999]);
});

test("every add reply above is exactly {thread, kept}, with one of four words for each price sent", () => {
  assert.ok(replies.length >= 20, "the tests above run first, in this file");
  const words = new Set();
  for (const {body, sent} of replies) {
    assert.deepEqual(Object.keys(body).sort(), ["kept", "thread"]);
    assert.equal(typeof body.thread, "string");
    assert.equal(body.kept.length, sent);
    for (const word of body.kept) {
      assert.ok(KEPT.includes(word), word);
      words.add(word);
    }
  }
  assert.deepEqual([...words].sort(), [...KEPT].sort());
});

test("addOutcome says added only for a price the reply says the site kept", () => {
  const cases = [
    [["yes"], 1, {added:true, first:0, copy:false, all:true}],
    [["copy"], 1, {added:true, first:0, copy:true, all:true}],
    [["other"], 1, {added:false, message:W9}],
    [["no"], 1, {added:false, message:W10}],
    [["yes", "yes"], 2, {added:true, first:0, copy:false, all:true}],
    [["yes", "other"], 2, {added:true, first:0, copy:false, all:false}],
    [["other", "yes"], 2, {added:true, first:1, copy:false, all:false}],
    [["other", "copy"], 2, {added:true, first:1, copy:true, all:false}],
    [["no", "other"], 2, {added:false, message:W9}],
    // A missing, short or unknown answer counts as nothing kept for that price.
    [undefined, 1, {added:false, message:W10}],
    [[], 1, {added:false, message:W10}],
    [["maybe"], 1, {added:false, message:W10}],
    [["yes"], 2, {added:true, first:0, copy:false, all:false}]
  ];
  for (const [kept, sent, want] of cases) {
    const got = addOutcome(kept, sent);
    assert.deepEqual(got, want, JSON.stringify(kept) + " of " + sent);
    if (got.added) assert.ok(["yes", "copy"].includes(kept[got.first]));
  }
});

test("the line under Added says what the site kept, and the old promise is gone from the page and the build", () => {
  assert.deepEqual(addWords, {kept:W2, copy:W3, oneOfTwo:W8, other:W9, none:W10});
  const format = cents => price(cents, "USD");
  assert.equal(addedNote({copy:false, addedCents:2999, cents:2999}, format), W2);
  assert.equal(addedNote({copy:true, addedCents:2999, cents:2999}, format), W3);
  assert.equal(addedNote({copy:false, addedCents:2999, cents:3500}, format), W4);
  assert.equal(addedNote({copy:true, addedCents:2999, cents:3500}, format), W4);
  const page = readFileSync(new URL("../public/check.js", import.meta.url), "utf8");
  const built = readFileSync(new URL("../dist/static/check.js", import.meta.url), "utf8");
  for (const file of [page, built]) assert.ok(!file.includes("helps the next person who checks"));
  for (const words of [W9, W10]) assert.ok(built.includes(words), words);
});

// There is no browser in the tests, so this reads each screen's code: it must read the reply before it says the price
// was added, and a "Not added" must show where errors show, get a new key and stop. Each step must be there, in order.
test("each screen that adds a price reads the reply first, and after Not added the next press is a new add", () => {
  const steps = {
    "check.js": ["if (response.status === 409) {c.addKey = null; throw Error(addWords.none);}", "kept.push(body.kept?.[0]);",
      "const outcome = addOutcome(kept, prices.length);",
      "if (!outcome.added) {\n        c.addKey = null;\n        button.disabled = false;\n        if (current === c && live(error)) error.insertAdjacentHTML(\"beforeend\",'<p class=\"error-text\">' + h(outcome.message)",
      "c.addedCents = prices[outcome.first].cents;", "c.copy = outcome.copy;", "c.added = true;", "toast(!outcome.all ? addWords.oneOfTwo"],
    "app.js": ["const outcome=addOutcome(result.kept,quotes.length);", "if(!outcome.added){formKey=crypto.randomUUID();error.textContent=outcome.message;return}",
      "toast(outcome.all?\"Your price was added.\":addWords.oneOfTwo)"],
    "feed-panel.js": ["const outcome=addOutcome(response.kept,1);", "if(!outcome.added){key=crypto.randomUUID();out.textContent=outcome.message;return;}",
      "await openResult(response.thread);", "if(posting&&e.status===409){key=crypto.randomUUID();out.textContent=addWords.none}"]
  };
  for (const [file, list] of Object.entries(steps)) {
    const code = readFileSync(new URL("../public/" + file, import.meta.url), "utf8").replaceAll("\r\n", "\n");
    let from = 0;
    for (const step of list) {
      const at = code.indexOf(step, from);
      assert.ok(at >= 0, file + ": " + step);
      from = at + step.length;
    }
  }
});
