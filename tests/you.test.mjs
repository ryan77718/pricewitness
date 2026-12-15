// The private You page and its thank-you stickers: the server read (readYou in worker/read.js), the words and
// markup (public/you.js) and the built files. Nothing is stored: every answer is worked out from the shopper's
// own prices each time. Every item, store and price below is made up for the tests.
import {test} from "node:test";
import {readFileSync, readdirSync} from "node:fs";
import assert from "node:assert/strict";
import {localDatabase} from "../scripts/local-database.mjs";
import {exampleWorker} from "./example-stores.mjs";
const {default: worker} = await exampleWorker();
import {stickers, words, didSentence, copySentence, youSection, youLoading, youFailed, youBlock} from "../public/you.js";
import {deviceKey, ownerOf} from "./device.mjs";

const origin = "https://pricewitness.test";
const today = () => new Date().toISOString().slice(0,10);
const NONE = {stickers:[], did:null};
const kettle = "Example kettle";
// Made-up stores from example-stores.mjs: the site's own list holds only real stores.
const food = {provider:"Example Pet Shop", offer:"Example dog food 30 lb", variant:"Example flavor", productCode:"", fulfillment:"Shipping", destinationZip:"28202"};
const ride = {provider:"Example Ride App", offer:"Example ride", variant:"Example station to example terminal", originZip:"28205", destinationZip:"28208", fulfillment:"On demand"};
// What a shopper reads: the markup with its tags taken out.
const plain = html => html.replace(/<[^>]+>/g, "").replace(/&(amp|lt|gt|quot|#39);/g, (_, name) => ({amp:"&", lt:"<", gt:">", quot:'"', "#39":"'"}[name]));
const count = (html, piece) => html.split(piece).length - 1;
const pause = () => new Promise(done => setTimeout(done, 10));
// The sentences as a shopper reads them, about the made-up kettle unless another item is named.
const firstThree = (item=kettle) => "You are one of the first 3 shoppers with a price on " + item + " right now. An item's totals for how people checked can show once it has that many.";
const copied = (item=kettle) => "Your most recently added price still on the site, on " + item + ", came with the same proof another shopper had already sent, so it doesn't count toward a sticker.";

function setup(t) {
  const DB = localDatabase(":memory:");
  t.after(() => DB.close());
  async function call(path, {code, headers:extra, body}={}) {
    const headers = new Headers({"Content-Type":"application/json", Origin:origin, ...extra});
    if (code) headers.set("X-PW-Device", /^[\w-]{43}$/.test(code) ? code : deviceKey(code));
    const response = await worker.fetch(new Request(origin+path, {method:body ? "POST" : "GET", headers, body:body ? JSON.stringify(body) : undefined}), {DB});
    const text = await response.text();
    return {status:response.status, cache:response.headers.get("cache-control"), text, ...JSON.parse(text)};
  }
  const you = async who => (await call("/api/community?mode=you", {code:who})).you;
  // A typed price. The same title lands on the same item.
  const add = async (who, key, {title=kettle, cents=2999, n=1, evidence={}, ...extra}={}) => {
    const reply = await call("/api/community", {code:who, body:{action:"quote", key, merchant:"Example Marketplace", title, category:"Retail",
      variant:"1.7 litre", currency:"USD", ...extra, quotes:Array.from({length:n}, (_, i) => ({cents:cents+i, context:"", seen:today(), ...evidence}))}});
    assert.equal(reply.status, 200, reply.error);
    return reply.thread;
  };
  // A price from the list of stores, as the one-tap check and connected apps send it.
  const publish = async (who, spec, eventId, {minutesAgo=0, ...extra}={}) => {
    const reply = await call("/api/feeds", {code:who, body:{action:"publish", spec, context:"", eventId, cents:4599,
      observedAt:new Date(Date.now()-minutesAgo*60000).toISOString(), ...extra}});
    assert.equal(reply.status, 200, reply.error);
    return reply.thread;
  };
  const remove = async (who, thread) => {
    const mine = (await call("/api/community?mode=item&id="+thread, {code:who})).item.quotes.filter(q => q.own);
    assert.ok(mine.length, "nothing to remove");
    for (const q of mine) assert.equal((await call("/api/community", {code:who, body:{action:"remove-quote", id:q.id}})).status, 200);
  };
  const tables = () => Object.fromEntries(DB.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").run().results
    .map(({name}) => [name, DB.prepare("SELECT COUNT(*) AS n FROM "+name).first().n]));
  return {DB, call, you, add, publish, remove, tables};
}

// ---- The server read: GET /api/community?mode=you

test("no code, a malformed code and a code that has added nothing get the empty answer, and nothing is written", async t => {
  const {call, you, add, tables} = setup(t);
  const thread = await add("ann", "a1");
  const before = tables();
  assert.ok(before.observations === 1 && before.threads === 1);
  const tries = [{}, {headers:{"X-PW-Device":"short"}}, {headers:{"X-PW-Device":deviceKey("ann")+"x"}}, {headers:{"X-PW-Device":""}},
    {headers:{"X-PW-Device":deviceKey("ann").slice(0,42)+"!"}}, {code:"never-added-anything"}];
  for (const options of tries) {
    const reply = await call("/api/community?mode=you", options);
    assert.equal(reply.status, 200);
    assert.deepEqual(reply.you, NONE);
    assert.equal(reply.text, '{"you":{"stickers":[],"did":null}}');
  }
  assert.deepEqual(tables(), before);
  // A device that only saved, voted, commented or tapped a speak-up button has no stickers either.
  for (const body of [{action:"save", thread, enabled:true}, {action:"like", thread, enabled:true}, {action:"speak", thread, kind:"shared"},
    {action:"comment", thread, key:"c1", body:"Same size here."}])
    assert.equal((await call("/api/community", {code:"bea", body})).status, 200);
  const afterWrites = tables();
  assert.deepEqual([afterWrites.comments, afterWrites.reactions], [1, 3]);
  assert.deepEqual(await you("bea"), NONE);
  // Reading Ann's own page writes nothing either.
  assert.deepEqual((await you("ann")).stickers, ["first-price"]);
  assert.deepEqual(tables(), afterWrites);
});

test("the answer is never stored by a browser or anything in between", async t => {
  const {call, add} = setup(t);
  await add("ann", "a1");
  for (const code of [undefined, "ann"]) assert.equal((await call("/api/community?mode=you", {code})).cache, "private, no-store");
});

test("the code is read only from the header: a code, fingerprint or item in the address is ignored", async t => {
  const {call, add} = setup(t);
  const thread = await add("ann", "a1");
  const address = "/api/community?mode=you&" + new URLSearchParams({device:deviceKey("ann"), owner:ownerOf("ann"), id:thread, code:deviceKey("ann"), "x-pw-device":deviceKey("ann")});
  assert.deepEqual((await call(address)).you, NONE);
  // Another device asking with the same address gets its own (empty) page, not Ann's.
  assert.deepEqual((await call(address, {code:"bea"})).you, NONE);
});

test("the first price gives the first sticker; the third shopper brings the second to all three; a fourth gets only the first", async t => {
  const {you, add} = setup(t);
  const thread = await add("ann", "a1");
  assert.deepEqual(await you("ann"), {stickers:["first-price"], did:{kind:"short", item:thread, title:kettle, needed:2}});
  assert.deepEqual(await you("bea"), NONE);

  assert.equal(await add("bea", "b1", {cents:3199}), thread);
  for (const who of ["ann", "bea"])
    assert.deepEqual(await you(who), {stickers:["first-price"], did:{kind:"short", item:thread, title:kettle, needed:1}}, who);

  await add("cal", "c1", {cents:2899});
  for (const who of ["ann", "bea", "cal"])
    assert.deepEqual(await you(who), {stickers:["first-price", "three-shoppers"], did:{kind:"reached", item:thread, title:kettle}}, who);

  await add("dee", "d1", {cents:3050});
  assert.deepEqual(await you("dee"), {stickers:["first-price"], did:{kind:"added", item:thread, title:kettle}});
  // The first three keep theirs.
  assert.deepEqual((await you("ann")).stickers, ["first-price", "three-shoppers"]);
  assert.deepEqual(await you("someone-else"), NONE);
});

test("two prices from one device on one item are one shopper", async t => {
  const {you, add} = setup(t);
  const thread = await add("ann", "a1", {n:2});
  await add("ann", "a2", {cents:3100});
  assert.deepEqual((await you("ann")).did, {kind:"short", item:thread, title:kettle, needed:2});
  await add("bea", "b1");
  await add("bea", "b2", {cents:3300});
  for (const who of ["ann", "bea"]) assert.deepEqual(await you(who), {stickers:["first-price"], did:{kind:"short", item:thread, title:kettle, needed:1}}, who);
});

test("a copy of another shopper's proof earns no sticker and is not a shopper toward three", async t => {
  const {call, you, add, remove} = setup(t);
  const proofHash = "a".repeat(64);
  const thread = await add("ann", "a1", {evidence:{proofHash}});
  // Bea sends Ann's fingerprint: her price is listed, marked a copy. It is her only price, so she has no sticker
  // and no newest price. She is not told she has no prices: she gets one line about that price.
  await add("bea", "b1", {evidence:{proofHash}});
  const copyOnly = {stickers:[], did:null, copy:{item:thread, title:kettle}};
  const reads = async () => {
    const answer = await you("bea");
    assert.deepEqual(answer, copyOnly);
    const seen = youSection(answer);
    assert.equal(plain(seen), words.introNone + copied() + words.note);
    for (const piece of ["you-sheet", "<img", "<figure", "mk-circle", words.empty, 'data-act="check"']) assert.ok(!seen.includes(piece), piece);
  };
  await reads();
  assert.deepEqual((await you("ann")).did, {kind:"short", item:thread, title:kettle, needed:2});
  // Ann, who sent the proof first, removes her price. Bea's price stays marked a copy, and her line is still
  // true: another shopper had already sent that proof.
  await remove("ann", thread);
  assert.deepEqual(await you("ann"), NONE);
  await reads();
  // Ann adds a price again. It is stored after Bea's copy.
  await add("ann", "a2");
  assert.deepEqual((await you("ann")).did, {kind:"short", item:thread, title:kettle, needed:2});
  await add("cal", "c1");
  // Three prices are listed, from two shoppers: the You page agrees with the item page.
  const item = (await call("/api/community?mode=item&id="+thread)).item;
  assert.deepEqual([item.count, item.shoppers], [3, 2]);
  assert.equal((await you("cal")).did.needed, 1);
  await add("dee", "d1");
  for (const who of ["ann", "cal", "dee"]) assert.deepEqual((await you(who)).stickers, ["first-price", "three-shoppers"], who);
  // Three other shoppers are on the item now. A copy is Bea's only price there, so the item gives her no sticker.
  await reads();
  // Bea's own later price counts from when it was stored: she is the fourth shopper.
  await add("bea", "b2", {cents:3050});
  assert.deepEqual(await you("bea"), {stickers:["first-price"], did:{kind:"added", item:thread, title:kettle}});
});

test("many prices on many items still give each sticker once, and the answer holds nothing but stickers, did and sometimes copy", async t => {
  const {you, add} = setup(t);
  const shapes = {};
  const keep = (answer, keys=["stickers", "did"]) => {
    assert.deepEqual(Object.keys(answer), keys);
    shapes[answer.did.kind] = Object.keys(answer.did);
    return answer;
  };
  // Two items reach three shoppers with Ann among the first three.
  for (const [i, title] of ["Example kettle", "Example toaster"].entries())
    for (const who of ["ann", "bea", "cal"]) await add(who, who+"-"+i, {title});
  keep(await you("ann"));
  await add("dee", "d1");
  keep(await you("dee"));
  for (let i=0; i<10; i++) await add("ann", "more-"+i, {title:"Example lamp "+i, n:i%2+1});
  const answer = keep(await you("ann"));
  assert.deepEqual(answer.stickers, ["first-price", "three-shoppers"]);
  assert.equal(answer.did.title, "Example lamp 9");
  // The price Ann added most recently is now a copy of a proof Bea sent first. Her newest price is still the lamp's,
  // and the copy is named apart, with only an item and a title.
  const proofHash = "d".repeat(64);
  await add("bea", "proof-1", {title:"Example mug", evidence:{proofHash}});
  await add("ann", "proof-2", {title:"Example mug", evidence:{proofHash}});
  const copy = keep(await you("ann"), ["stickers", "did", "copy"]);
  assert.deepEqual(copy.stickers, ["first-price", "three-shoppers"]);
  assert.equal(copy.did.title, "Example lamp 9");
  assert.equal(copy.copy.title, "Example mug");
  assert.deepEqual(Object.keys(copy.copy), ["item", "title"]);
  // If a count, a date or a price is ever added to this answer, it should be a decision, not an accident.
  assert.deepEqual(shapes, {reached:["kind","item","title"], added:["kind","item","title"], short:["kind","item","title","needed"]});
  for (const each of [answer, copy]) assert.ok(!/\d{4}-\d\d-\d\d|cents|count|owner|seen/.test(JSON.stringify(each)));
});

test("stickers follow the records: removing the only price empties the page, and adding again brings it back", async t => {
  const {you, add, remove} = setup(t);
  const thread = await add("ann", "a1");
  assert.deepEqual((await you("ann")).stickers, ["first-price"]);
  await remove("ann", thread);
  assert.deepEqual(await you("ann"), NONE);
  // The emptied page says nothing about "yet" or "haven't": Ann did add a price, and took it off.
  assert.equal(plain(youSection(await you("ann"))), "Thank-you stickers for what your prices do on the site will show up here. Only you can see them." +
    "No prices on the site are linked to this browser right now." + "Check a price");
  await add("ann", "a2");
  assert.deepEqual((await you("ann")).stickers, ["first-price"]);
});

test("the rule when someone else removes a price: the first three are the first three still there", async t => {
  const {you, add, remove} = setup(t);
  let thread;
  for (const who of ["ann", "bea", "cal", "dee"]) thread = await add(who, who+"-1");
  assert.deepEqual((await you("dee")).stickers, ["first-price"]);
  // Ann removes her price. Dee is now among the first three shoppers on an item that still has three, so the
  // second sticker shows for her. Stickers are worked out from today's records; none is remembered.
  await remove("ann", thread);
  assert.deepEqual(await you("ann"), NONE);
  const dee = await you("dee");
  assert.deepEqual(dee, {stickers:["first-price", "three-shoppers"], did:{kind:"reached", item:thread, title:kettle}});
  // Dee arrived fourth, so her words must not say her price brought the item to three. They say where she stands now.
  assert.equal(plain(youSection(dee)), words.introSome + "Your first price" + "One of an item's first 3 shoppers" + firstThree() + words.note);
  // Bea removes hers too: the item is back under three, so nobody keeps the second sticker.
  await remove("bea", thread);
  for (const who of ["cal", "dee"])
    assert.deepEqual(await you(who), {stickers:["first-price"], did:{kind:"short", item:thread, title:kettle, needed:1}}, who);
});

test("a price added from the list of stores counts the same as a typed one", async t => {
  const {you, publish} = setup(t);
  let thread;
  for (const who of ["ann", "bea", "cal"]) thread = await publish(who, food, who+"-tap", {minutesAgo:1});
  for (const who of ["ann", "bea", "cal"])
    assert.deepEqual(await you(who), {stickers:["first-price", "three-shoppers"], did:{kind:"reached", item:thread, title:food.offer}}, who);
  await publish("dee", food, "dee-tap", {minutesAgo:1});
  assert.deepEqual((await you("dee")).did.kind, "added");
});

test("an item is called short only while its clock window is running, or when it has none", async t => {
  const {you, publish, add} = setup(t);
  // Rides are compared in 15-minute clock windows. Keep clear of the end of the current one.
  const WINDOW = 15*60000, left = WINDOW - Date.now() % WINDOW;
  if (left < 5000) await new Promise(done => setTimeout(done, left + 50));
  // A window that closed hours ago is not called short. (A late price seen in it could still arrive.)
  const closed = await publish("ann", ride, "old-ride", {minutesAgo:120});
  assert.deepEqual(await you("ann"), {stickers:["first-price"], did:{kind:"added", item:closed, title:ride.offer}});
  // The window that is running now still can.
  const open = await publish("bea", ride, "ride-now");
  assert.notEqual(open, closed);
  assert.deepEqual((await you("bea")).did, {kind:"short", item:open, title:ride.offer, needed:2});
  // An organized price check has no clock window, so it stays open.
  const check = await publish("cal", ride, "check-ride", {minutesAgo:120, campaign:"example-check-1"});
  assert.deepEqual((await you("cal")).did, {kind:"short", item:check, title:ride.offer, needed:2});
  const typed = await add("dee", "d1", {campaign:"example-check-2"});
  assert.deepEqual((await you("dee")).did, {kind:"short", item:typed, title:kettle, needed:2});
});

// ---- Which price is the newest: the one the site received most recently that counts

test("a price from the list of stores that replaces the shopper's earlier one is their newest price", async t => {
  const {call, you, add, publish} = setup(t);
  // The two store-list prices must land in one clock window, a day long for this kind of item. Keep clear of its end.
  const WINDOW = 1440*60000, left = WINDOW - Date.now() % WINDOW;
  if (left < 5000) await new Promise(done => setTimeout(done, left + 50));
  // The three writes are a few milliseconds apart, so no two are received in the same millisecond.
  const first = await publish("ann", food, "tap-1");
  await pause();
  const typed = await add("ann", "a1");
  assert.equal((await you("ann")).did.item, typed);
  await pause();
  // The same item again, seen later, at a different price: the site replaces Ann's earlier price in place.
  assert.equal(await publish("ann", food, "tap-2", {cents:4799}), first);
  const mine = (await call("/api/community?mode=item&id="+first, {code:"ann"})).item.quotes.filter(q => q.own);
  assert.deepEqual(mine.map(q => q.cents), [4799]);
  // "See what your price did" opens a page about the price just added, not about the typed item.
  assert.deepEqual((await you("ann")).did, {kind:"short", item:first, title:food.offer, needed:2});
});

test("a counted price, then a newer copy on another item: the sticker stays, the sentence is about the counted price and a line names the copy", async t => {
  const {you, add} = setup(t);
  const proofHash = "e".repeat(64);
  const thread = await add("ann", "a1");
  const mug = await add("bea", "b1", {title:"Example mug", evidence:{proofHash}});
  assert.equal(await add("ann", "a2", {title:"Example mug", evidence:{proofHash}}), mug);
  const answer = await you("ann");
  assert.deepEqual(answer, {stickers:["first-price"], did:{kind:"short", item:thread, title:kettle, needed:2}, copy:{item:mug, title:"Example mug"}});
  const seen = youSection(answer);
  assert.deepEqual([count(seen, "you-sheet"), count(seen, "<figure"), count(seen, "mk-circle"), count(seen, "you-did")], [1, 1, 1, 1]);
  assert.equal(plain(seen), words.introSome + "Your first price" +
    "Example kettle needs 2 more shoppers before its totals for how people checked can show." + " " + copied("Example mug") + words.note);
  assert.ok(!seen.includes(words.empty) && !seen.includes('data-act="check"'));
});

test("two prices received at the same moment: the later-stored one is the one added most recently", async t => {
  const {DB, call, you, add} = setup(t);
  const proofHash = "f".repeat(64);
  await add("bea", "b1", {title:"Example mug", evidence:{proofHash}});
  // One request holding two prices is received once, so both get the same time. Stored order decides.
  const both = async (key, title, quotes) => {
    const reply = await call("/api/community", {code:"ann", body:{action:"quote", key, merchant:"Example Marketplace", title, category:"Retail",
      variant:"", currency:"USD", quotes:quotes.map(extra => ({cents:1299, context:"", seen:today(), ...extra}))}});
    assert.equal(reply.status, 200, reply.error);
    return reply.thread;
  };
  // A counted price, then a copy of Bea's proof: the copy was added most recently, so it is named too.
  const cup = await both("a1", "Example cup", [{}, {proofHash}]);
  assert.equal(DB.prepare("SELECT COUNT(DISTINCT received_at) AS n FROM observations WHERE owner=?").bind(ownerOf("ann")).first().n, 1);
  assert.deepEqual(await you("ann"), {stickers:["first-price"], did:{kind:"short", item:cup, title:"Example cup", needed:2}, copy:{item:cup, title:"Example cup"}});
  // The other way round on another item: a copy, then a counted price. Nothing names the copy.
  await pause();
  const jar = await both("a2", "Example jar", [{proofHash}, {}]);
  assert.deepEqual(await you("ann"), {stickers:["first-price"], did:{kind:"short", item:jar, title:"Example jar", needed:2}});
});

test("the newest price is the newest one that counts: a later copy never moves the sentence", async t => {
  const {you, add, remove} = setup(t);
  // Ann is the fourth shopper on the kettle, so her sentence is the thank-you one.
  let thread;
  for (const who of ["bea", "cal", "dee", "ann"]) thread = await add(who, who+"-1");
  assert.deepEqual(await you("ann"), {stickers:["first-price"], did:{kind:"added", item:thread, title:kettle}});
  // Eve sends a proof on the mug, then Ann sends the same proof there: the price Ann added most recently is a copy.
  const proofHash = "c".repeat(64);
  const mug = await add("eve", "e1", {title:"Example mug", evidence:{proofHash}});
  assert.equal(await add("ann", "a2", {title:"Example mug", evidence:{proofHash}}), mug);
  const answer = await you("ann");
  assert.deepEqual(answer, {stickers:["first-price"], did:{kind:"added", item:thread, title:kettle}, copy:{item:mug, title:"Example mug"}});
  const seen = youSection(answer);
  assert.equal(count(seen, "you-did"), 1);
  assert.equal(plain(seen), words.introSome + "Your first price" +
    "Your newest price that counts toward a sticker is on Example kettle. Thank you for adding it." + " " + copied("Example mug") + words.note);
  assert.ok(!plain(seen).includes("Your newest price is on"));
  // Ann removes the copy. Her newest price that counts is again the price she added most recently.
  await remove("ann", mug);
  const after = await you("ann");
  assert.deepEqual(after, {stickers:["first-price"], did:{kind:"added", item:thread, title:kettle}});
  assert.equal(plain(youSection(after)), words.introSome + "Your first price" + "Your newest price is on Example kettle. Thank you for adding it." + words.note);
});

test("after a later price is removed, the line about a copy is about the most recently added price still on the site", async t => {
  const {you, add, remove} = setup(t);
  const proofHash = "8".repeat(64);
  // Eve sends a proof on the mug, then Ann sends the same proof there: a copy, and Ann's only price.
  const mug = await add("eve", "e1", {title:"Example mug", evidence:{proofHash}});
  await add("ann", "a1", {title:"Example mug", evidence:{proofHash}});
  // Ann adds a price on the lamp, then removes it. Nothing is kept about a removed price, so the page cannot know
  // that the lamp was added after the mug. Its line must not call the mug price the one Ann added most recently.
  const lamp = await add("ann", "a2", {title:"Example lamp"});
  assert.deepEqual(await you("ann"), {stickers:["first-price"], did:{kind:"short", item:lamp, title:"Example lamp", needed:2}});
  await remove("ann", lamp);
  const answer = await you("ann");
  assert.deepEqual(answer, {stickers:[], did:null, copy:{item:mug, title:"Example mug"}});
  const seen = plain(youSection(answer));
  assert.equal(seen, words.introNone + copied("Example mug") + words.note);
  assert.ok(seen.includes("still on the site") && !seen.includes("you added most recently"));
});

test("a copy on the same item as the newest price: the sentence and the line both name it", async t => {
  const {you, add} = setup(t);
  const proofHash = "b".repeat(64);
  const thread = await add("ann", "a1");
  await add("bea", "b1", {evidence:{proofHash}});
  await add("cal", "c1");
  // Ann adds another price on the kettle with the proof Bea sent: a copy, added after her price that counts.
  await add("ann", "a2", {evidence:{proofHash}});
  const answer = await you("ann");
  assert.deepEqual(answer, {stickers:["first-price", "three-shoppers"], did:{kind:"reached", item:thread, title:kettle}, copy:{item:thread, title:kettle}});
  const seen = youSection(answer);
  assert.deepEqual([count(seen, "you-sheet"), count(seen, "<figure"), count(seen, "mk-circle"), count(seen, "you-did")], [1, 2, 1, 1]);
  assert.equal(plain(seen), words.introSome + "Your first price" + "One of an item's first 3 shoppers" + firstThree() + " " + copied() + words.note);
});

test("a price from the list of stores replaced by a copy: the copy is named, and the sentence is about the newest price that counts", async t => {
  const {you, add, publish} = setup(t);
  // The three store-list prices must land in one clock window, a day long for this kind of item. Keep clear of its end.
  const WINDOW = 1440*60000, left = WINDOW - Date.now() % WINDOW;
  if (left < 5000) await new Promise(done => setTimeout(done, left + 50));
  const proofHash = "9".repeat(64);
  // Each write is a few milliseconds after the one before, so each store-list price is seen later than the last.
  const store = await publish("ann", food, "tap-1");
  await pause();
  const typed = await add("ann", "a1");
  await pause();
  await add("bea", "b1", {title:"Example mug", evidence:{proofHash}});
  await pause();
  // The store-list item again, seen later, with the proof Bea sent: the site rewrites Ann's price there as a copy.
  assert.equal(await publish("ann", food, "tap-2", {proofHash}), store);
  assert.deepEqual(await you("ann"), {stickers:["first-price"], did:{kind:"short", item:typed, title:kettle, needed:2}, copy:{item:store, title:food.offer}});
  await pause();
  // A third time, seen later again, with no proof: the price counts again, and it is the newest.
  assert.equal(await publish("ann", food, "tap-3"), store);
  assert.deepEqual(await you("ann"), {stickers:["first-price"], did:{kind:"short", item:store, title:food.offer, needed:2}});
});

test("a price with no received time is older than any price that has one", async t => {
  const {DB, you, add} = setup(t);
  const thread = await add("ann", "a1");
  // A row put in by hand, as old rows were: stored later, with no received time.
  DB.prepare("INSERT INTO threads(id,title,merchant,category,variant,currency,created) VALUES(?,?,?,?,?,?,?)")
    .bind("by-hand", "Example item by hand", "Example Marketplace", "Retail", "", "USD", new Date().toISOString()).run();
  DB.prepare("INSERT INTO observations(id,thread,owner,alias,cents,context,seen) VALUES(?,?,?,?,?,?,?)")
    .bind("by-hand-ann", "by-hand", ownerOf("ann"), "Anonymous shopper", 1000, "", today()).run();
  assert.deepEqual(await you("ann"), {stickers:["first-price"], did:{kind:"short", item:thread, title:kettle, needed:2}});
});

test("one of the first three shoppers stays one of them, whichever of their prices came last", async t => {
  const {you, add} = setup(t);
  // Four shoppers, then the second adds another price: her newest price is the fifth on the item.
  let thread;
  for (const who of ["ann", "bea", "cal", "dee"]) thread = await add(who, who+"-1");
  await add("bea", "bea-2", {cents:3150});
  const bea = await you("bea");
  assert.deepEqual(bea, {stickers:["first-price", "three-shoppers"], did:{kind:"reached", item:thread, title:kettle}});
  assert.equal(plain(youSection(bea)), words.introSome + "Your first price" + "One of an item's first 3 shoppers" + firstThree() + words.note);
  assert.deepEqual((await you("dee")).did, {kind:"added", item:thread, title:kettle});
  // An earlier shopper has two prices: the third shopper's price is the fourth price on the item.
  const lamp = await add("ann", "lamp-ann", {title:"Example lamp", n:2});
  await add("bea", "lamp-bea", {title:"Example lamp"});
  await add("cal", "lamp-cal", {title:"Example lamp"});
  const cal = await you("cal");
  assert.deepEqual(cal, {stickers:["first-price", "three-shoppers"], did:{kind:"reached", item:lamp, title:"Example lamp"}});
  assert.ok(plain(youSection(cal)).includes(firstThree("Example lamp")));
});

test("only the 200 items a device added to most recently are looked at", async t => {
  const {DB, you} = setup(t);
  const insert = (thread, who) => {
    DB.prepare("INSERT OR IGNORE INTO threads(id,title,merchant,category,variant,currency,created) VALUES(?,?,?,?,?,?,?)")
      .bind(thread, "Example item "+thread, "Example Marketplace", "Retail", "", "USD", new Date().toISOString()).run();
    DB.prepare("INSERT INTO observations(id,thread,owner,alias,cents,context,seen) VALUES(?,?,?,?,?,?,?)")
      .bind(thread+"-"+who, thread, ownerOf(who), "Anonymous shopper", 1000, "", today()).run();
  };
  for (const who of ["ann", "bea", "cal"]) insert("first", who);
  for (let i=0; i<199; i++) insert("later-"+i, "ann");
  assert.deepEqual((await you("ann")).stickers, ["first-price", "three-shoppers"]);
  // One more item pushes the three-shopper item out of the newest 200.
  insert("later-199", "ann");
  assert.deepEqual((await you("ann")).stickers, ["first-price"]);
});

test("the 200 items are the ones a price was received on most recently, whatever order they were stored in", async t => {
  const stamp = i => new Date(Date.UTC(2026, 11, 1, 0, 0, i)).toISOString();
  const world = () => {
    const {DB, you} = setup(t);
    const insert = (thread, who, received) => {
      DB.prepare("INSERT OR IGNORE INTO threads(id,title,merchant,category,variant,currency,created) VALUES(?,?,?,?,?,?,?)")
        .bind(thread, "Example item "+thread, "Example Marketplace", "Retail", "", "USD", new Date().toISOString()).run();
      DB.prepare("INSERT INTO observations(id,thread,owner,alias,cents,context,seen,received_at) VALUES(?,?,?,?,?,?,?,?)")
        .bind(thread+"-"+who, thread, ownerOf(who), "Anonymous shopper", 1000, "", today(), received).run();
    };
    return {insert, you};
  };
  // Stored first, but Ann's price on it was received last (as a replaced price from the list of stores is): still looked at.
  const a = world();
  a.insert("first", "bea", stamp(0)); a.insert("first", "cal", stamp(1)); a.insert("first", "ann", stamp(900));
  for (let i=0; i<200; i++) a.insert("later-"+i, "ann", stamp(10+i));
  const first = await a.you("ann");
  assert.deepEqual(first.stickers, ["first-price", "three-shoppers"]);
  assert.equal(first.did.item, "first");
  // The other way round: stored last, received first. It is outside the 200.
  const b = world();
  for (let i=0; i<200; i++) b.insert("later-"+i, "ann", stamp(10+i));
  b.insert("last", "bea", stamp(0)); b.insert("last", "cal", stamp(1)); b.insert("last", "ann", stamp(2));
  const last = await b.you("ann");
  assert.deepEqual(last.stickers, ["first-price"]);
  assert.equal(last.did.item, "later-199");
});

test("nothing about stickers reaches anything another person can load, and the answer names no one", async t => {
  const {call, you, add} = setup(t);
  let thread;
  for (const who of ["ann", "bea", "cal"]) thread = await add(who, who+"-1");
  assert.deepEqual((await you("ann")).stickers, ["first-price", "three-shoppers"]);
  for (const viewer of [undefined, "ann", "dee"]) {
    for (const path of ["/api/community?mode=item&id="+thread, "/api/community?mode=board", "/api/community?mode=board&view=mine",
      "/api/community?mode=sightings&id="+thread, "/api/community?mode=comments&id="+thread, "/api/community?mode=featured",
      "/api/community?mode=answer&id="+thread, "/api/community", "/api/feeds", "/api/ledger", "/api/ledger?day="+today()]) {
      const reply = await call(path, {code:viewer});
      assert.equal(reply.status, 200, path);
      assert.ok(!/sticker|first-price|three-shoppers/i.test(reply.text), path);
      assert.ok(!/"(?:you|did|copy)"\s*:/.test(reply.text), path);
    }
  }
  const mine = await call("/api/community?mode=you", {code:"ann"});
  for (const secret of [deviceKey("ann"), ownerOf("ann"), ownerOf("bea"), ownerOf("cal"), '"owner"', '"alias"'])
    assert.ok(!mine.text.includes(secret), secret);
});

// ---- The words and markup: public/you.js

const did = (kind, extra={}) => ({kind, item:"abc123", title:kettle, ...extra});

test("each thing a newest price can do has its own sentence, with at most one circled number", () => {
  const reached = didSentence(did("reached"));
  assert.equal(plain(reached), "You are one of the first 3 shoppers with a price on Example kettle right now. An item's totals for how people checked can show once it has that many.");
  assert.equal(plain(reached), firstThree());
  assert.ok(reached.includes('<span class="mk-circle">3</span>'));
  const two = didSentence(did("short", {needed:2})), one = didSentence(did("short", {needed:1}));
  assert.equal(plain(two), "Example kettle needs 2 more shoppers before its totals for how people checked can show.");
  assert.equal(plain(one), "Example kettle needs 1 more shopper before its totals for how people checked can show.");
  assert.ok(two.includes('<span class="mk-circle">2</span>') && one.includes('<span class="mk-circle">1</span>'));
  for (const sentence of [reached, two, one]) assert.equal(count(sentence, "mk-circle"), 1);
  const added = didSentence(did("added"));
  assert.equal(plain(added), "Your newest price is on Example kettle. Thank you for adding it.");
  // Beside a line about a copy added after it, the thank-you sentence says which price it means. No circle.
  const addedBesideCopy = didSentence(did("added"), true);
  assert.equal(plain(addedBesideCopy), "Your newest price that counts toward a sticker is on Example kettle. Thank you for adding it.");
  assert.ok(!addedBesideCopy.includes("mk-circle"));
  // The other sentences name an item and say nothing about "newest", so they are the same either way.
  for (const each of [did("reached"), did("short", {needed:2}), did("short", {needed:1})]) assert.equal(didSentence(each, true), didSentence(each));
  // A copy of another shopper's proof has its own line and no circle: no number mattered.
  const copy = copySentence({item:"abc123", title:kettle});
  assert.equal(plain(copy), "Your most recently added price still on the site, on Example kettle, came with the same proof another shopper had already sent, so it doesn't count toward a sticker.");
  assert.equal(plain(copy), copied());
  assert.ok(!copy.includes("mk-circle"));
  for (const nothing of [null, undefined, {}, {item:"abc123"}, {item:"abc123", title:"  "}, {title:kettle}, {item:7, title:kettle}])
    assert.equal(copySentence(nothing), "");
  // No circle without a number that mattered: the plain sentence, an odd answer, or nothing at all. "copy" is no
  // longer a kind, so it gets the plain sentence too.
  for (const sentence of [added, didSentence(did("short", {needed:0})), didSentence(did("short", {needed:3})), didSentence(did("short", {needed:"2"})),
    didSentence(did("something-new")), didSentence(did("copy"))]) {
    assert.equal(plain(sentence), "Your newest price is on Example kettle. Thank you for adding it.");
    assert.ok(!sentence.includes("mk-circle"));
  }
  for (const nothing of [null, undefined, {}, {kind:"reached", item:"abc123"}, {kind:"reached", item:"abc123", title:"  "}, {kind:"reached", title:kettle}])
    assert.equal(didSentence(nothing), "");
  // The item's name opens the item.
  for (const sentence of [reached, addedBesideCopy, copy]) assert.ok(sentence.includes('<a href="/?item=abc123" data-act="detail" data-id="abc123">Example kettle</a>'));
});

test("an item name typed by a shopper is shown as text, never run as markup", () => {
  const nasty = '<img src=x onerror=alert(1)> & "quotes" \'here\'';
  const sentences = [...["reached", "short", "added"].map(kind => didSentence(did(kind, {title:nasty, needed:2}))),
    didSentence(did("added", {title:nasty}), true), copySentence({item:"abc123", title:nasty})];
  for (const sentence of sentences) {
    assert.ok(!/<img|onerror=alert\(1\)>|"quotes"/.test(sentence), sentence);
    assert.ok(sentence.includes("&lt;img src=x onerror=alert(1)&gt; &amp; &quot;quotes&quot; &#39;here&#39;"));
    assert.ok(plain(sentence).includes(nasty));
  }
  // An item id that isn't a plain id is never put in a link.
  for (const odd of [didSentence(did("added", {item:'x" onclick="alert(1)'})), copySentence({item:'x" onclick="alert(1)', title:kettle})])
    assert.ok(!odd.includes("<a") && !odd.includes("onclick"), odd);
  const section = youSection({stickers:['"><script>alert(1)</script>'], did:did("added", {title:"<script>alert(2)</script>"})});
  assert.ok(!section.includes("<script"));
});

test("no stickers means no sheet and no pictures: nothing that looks like an empty slot", () => {
  const empty = youSection(NONE);
  assert.ok(!empty.includes("you-sheet") && !empty.includes("<img") && !empty.includes("<figure") && !empty.includes("mk-circle"));
  assert.equal(plain(empty), words.introNone + words.empty + words.emptyButton);
  assert.ok(empty.includes('data-act="check"'));
  assert.ok(!empty.includes(words.note));
  // Odd answers are read the same way.
  for (const odd of [null, undefined, {}, {stickers:"first-price"}, {stickers:[], did:{}}, {stickers:["not-a-sticker"], did:null},
    {stickers:[], did:null, copy:null}, {stickers:[], did:null, copy:{}}, {stickers:[], did:null, copy:{item:"abc123", title:" "}}])
    assert.equal(youSection(odd), empty);
});

test("each sticker a shopper has is one upright picture with a label and a description; unknown ones are skipped", () => {
  const one = youSection({stickers:["first-price"], did:did("short", {needed:2})});
  assert.equal(count(one, "<figure"), 1);
  assert.equal(count(one, "you-sheet"), 1);
  assert.ok(one.includes('<img src="/sticker-first-price.png" alt="A smiling price tag with a check mark beside it" width="96" height="96"><figcaption>Your first price</figcaption>'));
  assert.equal(plain(one), words.introSome + "Your first price" + "Example kettle needs 2 more shoppers before its totals for how people checked can show." + words.note);
  assert.ok(!one.includes(words.empty) && !one.includes('data-act="check"'));

  const two = youSection({stickers:["three-shoppers", "first-price", "not-a-sticker", "first-price"], did:did("reached")});
  assert.equal(count(two, "<figure"), 2);
  assert.equal(count(two, "<img"), 2);
  // Always in the same order, each once.
  assert.ok(two.indexOf("sticker-first-price.png") < two.indexOf("sticker-three-shoppers.png"));
  assert.ok(two.includes('alt="Three smiling shopping bags side by side" width="96" height="96"><figcaption>One of an item&#39;s first 3 shoppers</figcaption>'));
  assert.equal(plain(two), words.introSome + "Your first price" + "One of an item's first 3 shoppers" + firstThree() + words.note);
  assert.ok(!two.includes("not-a-sticker"));
  for (const {src, label, alt} of Object.values(stickers)) assert.ok(src.startsWith("/sticker-") && label && alt);
  assert.deepEqual(Object.keys(stickers), ["first-price", "three-shoppers"]);
});

test("the page promises nothing it can't know: no counts, scores or locked slots in any of its words", () => {
  const everything = [youBlock(youLoading()), youFailed(), youSection(NONE), youSection({stickers:["first-price", "three-shoppers"], did:did("reached")}),
    youSection({stickers:[], did:null, copy:{item:"abc123", title:kettle}}),
    youSection({stickers:["first-price"], did:did("added"), copy:{item:"def456", title:"Example mug"}}),
    youSection({stickers:["first-price"], did:did("short", {needed:1})}),
    youSection({stickers:["first-price"], did:did("short", {needed:2})}), youSection({stickers:["first-price"], did:did("added")}),
    ...Object.values(words), ...Object.values(stickers).map(s => s.label + " " + s.alt)].join(" ");
  assert.ok(!/\b(points?|scores?|levels?|streaks?|badges?|rank|locked|unlock|earn(ed)?|win|prizes?|rewards?|\d+ of \d+)\b/i.test(plain(everything)), plain(everything));
  // Nor does any word say what a price once did, or that something has not happened "yet": the page is worked out
  // from today's records, which cannot know either.
  assert.ok(!/\b(helped|reach\w*|haven['’]t|yet|moments?)\b/i.test(plain(everything)), plain(everything));
  // Nor does any word say which price the shopper added last of all: a price added later and then removed is not
  // remembered, so the line about a copy speaks only of prices still on the site.
  assert.ok(!plain(everything).includes("you added most recently"), plain(everything));
  assert.equal(plain(youBlock(youLoading())), "Your stickers" + "Loading your stickers…");
  assert.ok(youBlock("").includes('id="you-stickers" tabindex="-1"'));
  assert.equal(plain(youFailed()), "Your stickers couldn't load. Try again");
  // "Try again" refills the sticker part; it does not open the whole You page again.
  assert.ok(youFailed().includes('data-act="you-retry"') && !youFailed().includes('data-act="profile"'));
});

// ---- The built files

test("the build ships exactly the four pictures, the underlined headline and the methods section", async t => {
  const built = new URL("../dist/static/", import.meta.url), names = readdirSync(built);
  const read = name => readFileSync(new URL(name, built));
  assert.deepEqual(names.filter(name => name.startsWith("sticker-")).sort(), ["sticker-first-price.png", "sticker-three-shoppers.png"]);
  assert.deepEqual(names.filter(name => name.startsWith("mark-")).sort(), ["mark-circle.png", "mark-underline.png"]);
  for (const name of ["sticker-first-price.png", "sticker-three-shoppers.png", "mark-underline.png", "mark-circle.png"])
    assert.equal(read(name).subarray(1, 4).toString(), "PNG", name);
  // Every picture the page can show is in the build.
  for (const {src} of Object.values(stickers)) assert.ok(names.includes(src.slice(1)), src);
  const home = read("index.html").toString();
  assert.ok(home.includes('<h1 id="door-title">Was I charged <span class="mk-under">fairly?</span></h1>'));
  assert.equal(count(home, "mk-under"), 1);
  assert.ok(home.includes('aria-label="You: your prices, stickers and name"'));
  const methods = read("methods.html").toString();
  assert.ok(methods.includes('<section id="you">') && methods.includes('<a href="#you">You and stickers</a>'));
  for (const {label} of Object.values(stickers)) assert.ok(methods.includes("<strong>" + label + ".</strong>"), label);
  // The methods section holds none of these earlier phrases: a sticker is not a moment, and no more are promised.
  const section = methods.slice(methods.indexOf('<section id="you">'), methods.indexOf("</section>", methods.indexOf('<section id="you">')));
  for (const gone of ["mark a moment", "exist today", "Helped an item reach", "while more shoppers can still add", "nothing from the You page appears",
    "one of four things", "If that newest price is marked a copy"])
    assert.ok(section.length > 500 && !section.includes(gone), gone);
  assert.ok(read("check.js").toString().includes("See what your price did"));
  const app = read("app.js").toString();
  assert.ok(app.includes('mode:"you"') && app.includes('case "you-retry"'));

  // The server hands out the same four pictures, and no other sticker.
  const {DB} = setup(t);
  const get = path => worker.fetch(new Request(origin+path), {DB});
  for (const name of ["sticker-first-price.png", "sticker-three-shoppers.png", "mark-underline.png", "mark-circle.png"]) {
    const response = await get("/"+name);
    assert.deepEqual([response.status, response.headers.get("content-type")], [200, "image/png"], name);
  }
  assert.equal((await get("/sticker-anything-else.png")).status, 404);
});
