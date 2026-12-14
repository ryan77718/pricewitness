// The private You page and its thank-you stickers: the server read (readYou in worker/read.js), the words and
// markup (public/you.js) and the built files. Nothing is stored: every answer is worked out from the shopper's
// own prices each time. Every item, store and price below is made up for the tests.
import {test} from "node:test";
import {readFileSync, readdirSync} from "node:fs";
import assert from "node:assert/strict";
import {localDatabase} from "../scripts/local-database.mjs";
import worker from "../dist/server/index.js";
import {stickers, words, didSentence, youSection, youLoading, youFailed, youBlock} from "../public/you.js";
import {deviceKey, ownerOf} from "./device.mjs";

const origin = "https://pricewitness.test";
const today = () => new Date().toISOString().slice(0,10);
const NONE = {stickers:[], did:null};
const kettle = "Example kettle";
// The supported-store list has no made-up store, so connected prices use its names with made-up offers and prices.
const food = {provider:"Chewy", offer:"Example dog food 30 lb", variant:"Example flavor", productCode:"", fulfillment:"Shipping", destinationZip:"28202"};
const ride = {provider:"Uber", offer:"Example ride", variant:"Example station to example terminal", originZip:"28205", destinationZip:"28208", fulfillment:"On demand"};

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
  const {call, you, add} = setup(t);
  const proofHash = "a".repeat(64);
  const thread = await add("ann", "a1", {evidence:{proofHash}});
  // Bea sends Ann's fingerprint: her price is listed, marked a copy. It is her only price, so she has no sticker.
  await add("bea", "b1", {evidence:{proofHash}});
  assert.deepEqual(await you("bea"), NONE);
  assert.deepEqual((await you("ann")).did, {kind:"short", item:thread, title:kettle, needed:2});
  await add("cal", "c1");
  // Three prices are listed, from two shoppers: the You page agrees with the item page.
  const item = (await call("/api/community?mode=item&id="+thread)).item;
  assert.deepEqual([item.count, item.shoppers], [3, 2]);
  assert.equal((await you("cal")).did.needed, 1);
  await add("dee", "d1");
  for (const who of ["ann", "cal", "dee"]) assert.deepEqual((await you(who)).stickers, ["first-price", "three-shoppers"], who);
  assert.deepEqual(await you("bea"), NONE);
  // Bea's own later price counts from when it was stored: she is the fourth shopper.
  await add("bea", "b2", {cents:3050});
  assert.deepEqual(await you("bea"), {stickers:["first-price"], did:{kind:"added", item:thread, title:kettle}});
});

test("many prices on many items still give each sticker once, and the answer holds nothing but stickers and did", async t => {
  const {you, add} = setup(t);
  const shapes = {};
  const keep = answer => {
    assert.deepEqual(Object.keys(answer), ["stickers", "did"]);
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
  // If a count, a date or a price is ever added to this answer, it should be a decision, not an accident.
  assert.deepEqual(shapes, {reached:["kind","item","title"], added:["kind","item","title"], short:["kind","item","title","needed"]});
  assert.ok(!/\d{4}-\d\d-\d\d|cents|count|owner|seen/.test(JSON.stringify(answer)));
});

test("stickers follow the records: removing the only price empties the page, and adding again brings it back", async t => {
  const {you, add, remove} = setup(t);
  const thread = await add("ann", "a1");
  assert.deepEqual((await you("ann")).stickers, ["first-price"]);
  await remove("ann", thread);
  assert.deepEqual(await you("ann"), NONE);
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
  assert.deepEqual(await you("dee"), {stickers:["first-price", "three-shoppers"], did:{kind:"reached", item:thread, title:kettle}});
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

test("an item that can't take new shoppers any more is never called short", async t => {
  const {you, publish, add} = setup(t);
  // Rides are compared in 15-minute clock windows. Keep clear of the end of the current one.
  const WINDOW = 15*60000, left = WINDOW - Date.now() % WINDOW;
  if (left < 5000) await new Promise(done => setTimeout(done, left + 50));
  // A window that closed hours ago will never get a third shopper.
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
      assert.ok(!/"(?:you|did)"\s*:/.test(reply.text), path);
    }
  }
  const mine = await call("/api/community?mode=you", {code:"ann"});
  for (const secret of [deviceKey("ann"), ownerOf("ann"), ownerOf("bea"), ownerOf("cal"), '"owner"', '"alias"'])
    assert.ok(!mine.text.includes(secret), secret);
});

// ---- The words and markup: public/you.js

const plain = html => html.replace(/<[^>]+>/g, "").replace(/&(amp|lt|gt|quot|#39);/g, (_, name) => ({amp:"&", lt:"<", gt:">", quot:'"', "#39":"'"}[name]));
const count = (html, piece) => html.split(piece).length - 1;
const did = (kind, extra={}) => ({kind, item:"abc123", title:kettle, ...extra});

test("each thing a newest price can do has its own sentence, with at most one circled number", () => {
  const reached = didSentence(did("reached"));
  assert.equal(plain(reached), "Your price helped Example kettle reach 3 shoppers, so its totals can now show.");
  assert.ok(reached.includes('<span class="mk-circle">3</span>'));
  const two = didSentence(did("short", {needed:2})), one = didSentence(did("short", {needed:1}));
  assert.equal(plain(two), "Example kettle needs 2 more shoppers before its totals can show.");
  assert.equal(plain(one), "Example kettle needs 1 more shopper before its totals can show.");
  assert.ok(two.includes('<span class="mk-circle">2</span>') && one.includes('<span class="mk-circle">1</span>'));
  for (const sentence of [reached, two, one]) assert.equal(count(sentence, "mk-circle"), 1);
  const added = didSentence(did("added"));
  assert.equal(plain(added), "Your newest price is on Example kettle. Thank you for adding it.");
  // No circle without a number that mattered: the plain sentence, an odd answer, or nothing at all.
  for (const sentence of [added, didSentence(did("short", {needed:0})), didSentence(did("short", {needed:3})), didSentence(did("short", {needed:"2"})), didSentence(did("something-new"))]) {
    assert.equal(plain(sentence), "Your newest price is on Example kettle. Thank you for adding it.");
    assert.ok(!sentence.includes("mk-circle"));
  }
  for (const nothing of [null, undefined, {}, {kind:"reached", item:"abc123"}, {kind:"reached", item:"abc123", title:"  "}, {kind:"reached", title:kettle}])
    assert.equal(didSentence(nothing), "");
  // The item's name opens the item.
  assert.ok(reached.includes('<a href="/?item=abc123" data-act="detail" data-id="abc123">Example kettle</a>'));
});

test("an item name typed by a shopper is shown as text, never run as markup", () => {
  const nasty = '<img src=x onerror=alert(1)> & "quotes" \'here\'';
  for (const kind of ["reached", "short", "added"]) {
    const sentence = didSentence(did(kind, {title:nasty, needed:2}));
    assert.ok(!/<img|onerror=alert\(1\)>|"quotes"/.test(sentence), sentence);
    assert.ok(sentence.includes("&lt;img src=x onerror=alert(1)&gt; &amp; &quot;quotes&quot; &#39;here&#39;"));
    assert.ok(plain(sentence).includes(nasty));
  }
  // An item id that isn't a plain id is never put in a link.
  const odd = didSentence(did("added", {item:'x" onclick="alert(1)'}));
  assert.ok(!odd.includes("<a") && !odd.includes("onclick"));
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
  for (const odd of [null, undefined, {}, {stickers:"first-price"}, {stickers:[], did:{}}, {stickers:["not-a-sticker"], did:null}])
    assert.equal(youSection(odd), empty);
});

test("each sticker a shopper has is one upright picture with a label and a description; unknown ones are skipped", () => {
  const one = youSection({stickers:["first-price"], did:did("short", {needed:2})});
  assert.equal(count(one, "<figure"), 1);
  assert.equal(count(one, "you-sheet"), 1);
  assert.ok(one.includes('<img src="/sticker-first-price.png" alt="A smiling price tag with a check mark beside it" width="96" height="96"><figcaption>Your first price</figcaption>'));
  assert.equal(plain(one), words.introSome + "Your first price" + "Example kettle needs 2 more shoppers before its totals can show." + words.note);
  assert.ok(!one.includes(words.empty) && !one.includes('data-act="check"'));

  const two = youSection({stickers:["three-shoppers", "first-price", "not-a-sticker", "first-price"], did:did("reached")});
  assert.equal(count(two, "<figure"), 2);
  assert.equal(count(two, "<img"), 2);
  // Always in the same order, each once.
  assert.ok(two.indexOf("sticker-first-price.png") < two.indexOf("sticker-three-shoppers.png"));
  assert.ok(two.includes('alt="Three smiling shopping bags side by side" width="96" height="96"><figcaption>Helped an item reach 3 shoppers</figcaption>'));
  assert.ok(!two.includes("not-a-sticker"));
  for (const {src, label, alt} of Object.values(stickers)) assert.ok(src.startsWith("/sticker-") && label && alt);
  assert.deepEqual(Object.keys(stickers), ["first-price", "three-shoppers"]);
});

test("the page promises nothing it can't know: no counts, scores or locked slots in any of its words", () => {
  const everything = [youBlock(youLoading()), youFailed(), youSection(NONE), youSection({stickers:["first-price", "three-shoppers"], did:did("reached")}),
    ...Object.values(words), ...Object.values(stickers).map(s => s.label + " " + s.alt)].join(" ");
  assert.ok(!/\b(points?|scores?|levels?|streaks?|badges?|rank|locked|unlock|earn(ed)?|win|prizes?|rewards?|\d+ of \d+)\b/i.test(plain(everything)), plain(everything));
  assert.equal(plain(youBlock(youLoading())), "Your stickers" + "Loading your stickers…");
  assert.ok(youBlock("").includes('id="you-stickers"'));
  assert.equal(plain(youFailed()), "Your stickers couldn't load. Try again");
  assert.ok(youFailed().includes('data-act="profile"'));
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
  assert.ok(read("check.js").toString().includes("See what your price did"));
  assert.ok(read("app.js").toString().includes('mode:"you"'));

  // The server hands out the same four pictures, and no other sticker.
  const {DB} = setup(t);
  const get = path => worker.fetch(new Request(origin+path), {DB});
  for (const name of ["sticker-first-price.png", "sticker-three-shoppers.png", "mark-underline.png", "mark-circle.png"]) {
    const response = await get("/"+name);
    assert.deepEqual([response.status, response.headers.get("content-type")], [200, "image/png"], name);
  }
  assert.equal((await get("/sticker-anything-else.png")).status, 404);
});
