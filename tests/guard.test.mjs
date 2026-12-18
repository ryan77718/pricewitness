// Guards against misuse: daily limits per person, reporting comments, and details a shopper may leave blank.
import {test} from "node:test";
import assert from "node:assert/strict";
import {localDatabase} from "../scripts/local-database.mjs";
import {exampleWorker} from "./example-stores.mjs";
const {default: worker, PRICE_LIMIT_PER_DAY, COMMENT_LIMIT_PER_DAY, HIDE_AFTER_REPORTS} = await exampleWorker();
import {answerFor, answerWords} from "../public/answer.js";
import {deviceKey, ownerOf} from "./device.mjs";

const origin = "https://pricewitness.test";
const PRICE_LIMIT_TEXT = "You've added 100 prices in the last 24 hours, the most allowed. Please try again tomorrow.";
const COMMENT_LIMIT_TEXT = "You've posted 20 comments in the last 24 hours, the most allowed. Please try again tomorrow.";
const today = () => new Date().toISOString().slice(0,10);
const twoDaysAgo = () => new Date(Date.now()-2*86400000).toISOString();
const quote = (cents=1000) => ({cents, context:"", seen:today()});
// Made-up example item, not a real sighting.
const item = {action:"quote", merchant:"Example Marketplace", title:"Example kettle", category:"Retail", variant:"1.7 litre", currency:"USD"};
const food = {provider:"Example Pet Shop", offer:"Example dog food 30 lb", variant:"Example flavor", productCode:"", fulfillment:"Shipping", destinationZip:"28202"};

function setup(t) {
  const DB = localDatabase(":memory:");
  t.after(() => DB.close());
  async function call(path, {owner, token, body}={}) {
    const headers = new Headers({"Content-Type":"application/json", Origin:origin});
    if (owner) headers.set("x-pw-device", deviceKey(owner));
    if (token) headers.set("Authorization", "Bearer "+token);
    const req = new Request(origin+path, {method:body ? "POST" : "GET", headers, body:body ? JSON.stringify(body) : undefined});
    const response = await worker.fetch(req, {DB});
    return {status:response.status, ...await response.json()};
  }
  const community = (owner, body) => call("/api/community", {owner, body});
  const read = (params, owner) => call("/api/community?"+new URLSearchParams(params), {owner});
  // One fixed time for every manual price in a test, so all of them land in the same daily window.
  const observedAt = new Date(Date.now()-60000).toISOString();
  const publish = (owner, spec, eventId="p1") => call("/api/feeds", {owner, body:{action:"publish", spec, context:"", eventId, cents:4599, observedAt}});
  const add = (owner, key, n=1) => community(owner, {...item, key, quotes:Array.from({length:n}, (_, i) => quote(1000+i))});
  const count = (sql, ...args) => DB.prepare(sql).bind(...args).first().n;
  // A shopper past their first week: an app they connected 8 days ago and have since disconnected.
  const settle = owner => DB.prepare("INSERT OR IGNORE INTO price_feeds(id,owner,spec,context,token_hash,created) VALUES(?,?,'{}','',NULL,?)")
    .bind("settled-"+owner, ownerOf(owner), new Date(Date.now()-8*86400000).toISOString()).run();
  return {DB, call, community, read, publish, add, count, observedAt, settle};
}

test("each person can add at most 100 prices in 24 hours; retries are harmless and someone else is unaffected", async t => {
  assert.equal(PRICE_LIMIT_PER_DAY, 100);
  const {DB, add, count, settle} = setup(t);
  settle("a");
  for (let i=0; i<49; i++) assert.equal((await add("a", "pair-"+i, 2)).status, 200);
  assert.equal((await add("a", "single-0")).status, 200);
  // 99 so far: two more would pass the limit, one more reaches it.
  const over = await add("a", "pair-over", 2);
  assert.deepEqual([over.status, over.error], [429, PRICE_LIMIT_TEXT]);
  assert.equal((await add("a", "single-1")).status, 200);
  const refused = await add("a", "single-2");
  assert.deepEqual([refused.status, refused.error], [429, PRICE_LIMIT_TEXT]);
  assert.equal(count("SELECT COUNT(*) AS n FROM observations WHERE owner='"+ownerOf("a")+"'"), 100);
  // Sending the same prices again (a retry) is not refused and adds nothing.
  assert.equal((await add("a", "pair-0", 2)).status, 200);
  assert.equal((await add("a", "single-1")).status, 200);
  assert.equal(count("SELECT COUNT(*) AS n FROM observations WHERE owner='"+ownerOf("a")+"'"), 100);
  assert.equal((await add("b", "first")).status, 200);
  // Prices added more than 24 hours ago no longer count.
  DB.prepare("UPDATE observations SET received_at=? WHERE rowid IN (SELECT rowid FROM observations WHERE owner='"+ownerOf("a")+"' ORDER BY rowid LIMIT 2)").bind(twoDaysAgo()).run();
  assert.equal((await add("a", "later", 2)).status, 200);
  assert.equal((await add("a", "later-still")).status, 429);
});

test("prices from the price check count toward the limit; a connected app's prices do not", async t => {
  const {call, publish, add, count, observedAt, settle} = setup(t);
  settle("c");
  // A connected app (posting with its connection code) is not limited, and its prices do not use up the 100.
  const {token, status} = await call("/api/feeds", {owner:"c", body:{action:"connect", spec:{...food, offer:"Example bird seed"}, context:""}});
  assert.equal(status, 201);
  const fromApp = eventId => call("/api/price-events", {token, body:{eventId, cents:1299, observedAt}});
  assert.equal((await fromApp("feed-1")).status, 200);
  const first = await publish("c", food, "manual-1");
  assert.equal(first.status, 200);
  for (let i=0; i<49; i++) await add("c", "pair-"+i, 2);
  assert.equal((await add("c", "single")).status, 200);
  assert.equal(count("SELECT COUNT(*) AS n FROM observations WHERE owner='"+ownerOf("c")+"' AND channel IS NOT 'Connected app'"), 100);
  assert.equal((await add("c", "one-too-many")).status, 429);
  const refused = await publish("c", {...food, offer:"Example cat food"}, "manual-2");
  assert.deepEqual([refused.status, refused.error], [429, PRICE_LIMIT_TEXT]);
  // A retry, or a new price that replaces this person's own price in the same comparison, adds no row.
  assert.equal((await publish("c", food, "manual-1")).thread, first.thread);
  assert.equal((await publish("c", food, "manual-3")).thread, first.thread);
  assert.equal(count("SELECT COUNT(*) AS n FROM observations WHERE owner='"+ownerOf("c")+"'"), 101);
  // The connected app keeps working after the limit is reached.
  assert.equal((await fromApp("feed-2")).status, 200);
});

test("each person can post at most 20 comments in 24 hours", async t => {
  assert.equal(COMMENT_LIMIT_PER_DAY, 20);
  const {DB, community, count, settle} = setup(t);
  settle("b");
  const {thread} = await community("a", {...item, key:"price", quotes:[quote()]});
  const say = (owner, key, on=thread) => community(owner, {action:"comment", thread:on, key, body:"Same size here."});
  for (let i=0; i<20; i++) assert.equal((await say("b", "c-"+i)).status, 200);
  const refused = await say("b", "c-20");
  assert.deepEqual([refused.status, refused.error], [429, COMMENT_LIMIT_TEXT]);
  assert.equal((await say("b", "c-example", "example-headphones")).status, 429);
  // A retry of a comment already posted is harmless; other people can still comment.
  assert.equal((await say("b", "c-0")).status, 200);
  assert.equal((await say("a", "c-0")).status, 200);
  assert.equal(count("SELECT COUNT(*) AS n FROM comments WHERE owner='"+ownerOf("b")+"'"), 20);
  DB.prepare("UPDATE comments SET created=? WHERE rowid IN (SELECT rowid FROM comments WHERE owner='"+ownerOf("b")+"' ORDER BY rowid LIMIT 1)").bind(twoDaysAgo()).run();
  assert.equal((await say("b", "c-21")).status, 200);
  assert.equal((await say("b", "c-22")).status, 429);
});

test("a comment reported by 3 people is hidden from everyone but its author and leaves every count", async t => {
  assert.equal(HIDE_AFTER_REPORTS, 3);
  const {community, read, count} = setup(t);
  const {thread} = await community("a", {...item, key:"price", quotes:[quote()]});
  await community("a", {action:"comment", thread, key:"mine", body:"Mine"});
  await community("b", {action:"comment", thread, key:"other", body:"Other"});
  await community("a", {action:"comment", thread:"example-headphones", key:"sample", body:"On the example"});
  const view = async owner => (await read({mode:"item", id:thread}, owner)).item;
  const boardReplies = async (owner, id) => (await read({mode:"board"}, owner)).threads.find(row => row.id === id).replies;
  const before = await view("b");
  assert.equal(before.replies, 2);
  const target = before.comments.find(c => c.body === "Mine");
  assert.deepEqual([target.own, target.reported, target.hidden], [0, 0, 0]);
  const report = (owner, id=target.id) => community(owner, {action:"report-comment", id});

  const own = await report("a");
  assert.deepEqual([own.status, own.error], [400, "You can't report your own comment."]);
  const missing = await report("b", "0".repeat(64));
  assert.deepEqual([missing.status, missing.error], [404, "Comment could not be found."]);
  assert.equal((await report("")).status, 401);
  assert.equal((await report("b", "not a comment!")).status, 400);

  // Reporting twice still counts once: two people so far, so the comment stays.
  for (const who of ["b", "b", "c"]) assert.deepEqual(await report(who), {status:200});
  assert.equal(count("SELECT COUNT(*) AS n FROM comment_reports WHERE comment=?", target.id), 2);
  assert.equal((await view("d")).comments.length, 2);
  assert.equal((await view("b")).comments.find(c => c.id === target.id).reported, 1);
  assert.equal((await view("d")).comments.find(c => c.id === target.id).reported, 0);

  await report("d");
  for (const who of ["b", "d", ""]) {
    const seen = await view(who);
    assert.equal(seen.replies, 1, who);
    assert.deepEqual(seen.comments.map(c => c.body), ["Other"], who);
    assert.equal(await boardReplies(who, thread), 1, who);
  }
  assert.deepEqual((await read({mode:"comments", id:thread}, "c")).rows.map(c => c.body), ["Other"]);
  // The author still sees it, marked hidden.
  const author = await view("a");
  assert.deepEqual(author.comments.map(c => [c.body, c.hidden]).sort(), [["Mine", 1], ["Other", 0]]);
  assert.equal((await read({mode:"comments", id:thread}, "a")).rows.length, 2);

  // The same rule on an example comparison's count.
  const example = async owner => (await read({mode:"item", id:"example-headphones"}, owner)).item;
  const sample = (await example("b")).comments[0];
  assert.equal((await example("b")).replies, 1);
  for (const who of ["b", "c", "d"]) await report(who, sample.id);
  assert.deepEqual([(await example("b")).replies, (await example("b")).comments.length], [0, 0]);
  assert.equal((await example("a")).comments[0].hidden, 1);

  // Only the author's removal deletes the comment, and its reports go with it.
  await community("b", {action:"remove-comment", id:target.id});
  assert.equal(count("SELECT COUNT(*) AS n FROM comment_reports WHERE comment=?", target.id), 3);
  await community("a", {action:"remove-comment", id:target.id});
  assert.equal(count("SELECT COUNT(*) AS n FROM comment_reports WHERE comment=?", target.id), 0);
  assert.equal((await report("b")).status, 404);
});

test("everyday goods may leave out the details and barcode, and still group by the offer name", async t => {
  const {call, community, read, publish} = setup(t);
  const first = await publish("a", {...food, variant:"", productCode:""});
  assert.equal(first.status, 200);
  const {variant, productCode, ...bare} = food;
  assert.equal((await publish("b", {...bare, offer:"  example DOG food   30 lb"})).thread, first.thread);
  assert.equal((await publish("c", {...food, variant:"  ", productCode:"  "})).thread, first.thread);
  assert.notEqual((await publish("d", {...bare, offer:"Example cat food"})).thread, first.thread);
  const {item:stored} = await read({mode:"item", id:first.thread});
  assert.equal(stored.count, 3);
  assert.equal(stored.variant, "");
  assert.deepEqual([JSON.parse(stored.offer_spec).variant, JSON.parse(stored.offer_spec).productCode], ["", ""]);
  // A barcode, when given, still stands in for the offer name, and is still checked.
  const coded = await publish("e", {...bare, productCode:"0012345"});
  assert.equal((await publish("f", {...bare, offer:"Dog food, big bag", productCode:"0012345"})).thread, coded.thread);
  assert.notEqual(coded.thread, first.thread);
  assert.equal((await publish("g", {...bare, productCode:"1".repeat(49)})).status, 400);
  // Connecting an app accepts the same blanks; profiles without optional details still require them.
  assert.equal((await call("/api/feeds", {owner:"h", body:{action:"connect", spec:bare, context:""}})).status, 201);
  const ride = {provider:"Example Ride App", offer:"Example ride", variant:"", originZip:"28205", destinationZip:"28208", fulfillment:"On demand"};
  assert.equal((await publish("h", ride)).status, 400);

  // A new comparison typed on the website may leave out the item details.
  const {variant:_, ...noDetails} = item;
  const typed = await community("a", {...noDetails, key:"k1", quotes:[quote()]});
  assert.equal(typed.status, 200);
  assert.equal((await community("b", {...noDetails, title:" example KETTLE ", variant:" ", key:"k2", quotes:[quote(1100)]})).thread, typed.thread);
  assert.notEqual((await community("c", {...item, key:"k3", quotes:[quote()]})).thread, typed.thread);
  const shown = (await read({mode:"item", id:typed.thread})).item;
  assert.deepEqual([shown.variant, shown.count], ["", 2]);
  for (const missing of ["title", "merchant", "category", "currency"])
    assert.equal((await community("d", {...noDetails, [missing]:"", key:"k-"+missing, quotes:[quote()]})).status, 400, missing);
});
test("a price far from the others stays listed, but the gap and the headline leave it out", async t => {
  const {community, read} = setup(t);
  // Made-up example item and prices.
  const drill = {...item, title:"Example drill"};
  const post = (owner, cents) => community(owner, {...drill, key:"drill-"+owner, quotes:[quote(cents)]});
  const first = await post("a", 8999);
  await post("b", 9499);
  await post("c", 8799);
  const item3 = (await read({mode:"item", id:first.thread})).item;
  assert.deepEqual([item3.gapLow, item3.gapHigh, item3.farOff], [8799, 9499, 0]);
  // A fourth price under a third of the middle ($88.99) is set apart.
  await post("d", 900);
  const item4 = (await read({mode:"item", id:first.thread})).item;
  assert.deepEqual([item4.count, item4.low, item4.high], [4, 900, 9499]);
  assert.deepEqual([item4.gapLow, item4.gapHigh, item4.farOff, item4.percent], [8799, 9499, 1, 8]);
  assert.deepEqual(item4.plot.edges.map(e => e.cents), [8799, 9499]);
  assert.equal(item4.plot.farOff, 1);
  assert.equal(item4.quotes.length, 4);
  assert.ok(item4.quotes.some(q => q.cents === 900));
  // Far above the middle works the same way, in the list too (sorted by gap).
  await post("e", 30000);
  const {threads} = await read({mode:"board", sort:"gap", q:"drill"});
  const row = threads.find(x => x.id === first.thread);
  assert.deepEqual([row.count, row.gapLow, row.gapHigh, row.farOff, row.percent], [5, 8799, 9499, 2, 8]);
});

test("the private price check leaves out prices far from the others and says so", async t => {
  const {community, read} = setup(t);
  const format = c => "$" + (c/100).toFixed(2);
  // Made-up example items and prices.
  const post = (title, owner, cents) => community(owner, {...item, title, key:title.replace(" ", "-")+"-"+owner, quotes:[quote(cents)]});
  const first = await post("Example drill", "a", 8999);
  for (const [owner, cents] of [["b", 9499], ["c", 8799], ["d", 900]]) await post("Example drill", owner, cents);
  const {answer} = await read({mode:"answer", id:first.thread}, "viewer");
  assert.deepEqual([answer.people, answer.n, answer.farOff, answer.low, answer.high], [3, 3, 1, 8799, 9499]);
  // Without the $9 price, paying $120 is more than others saw.
  assert.equal(answerFor(answer, 12000).key, "more");
  const words = answerWords(answer, 9499, format);
  assert.equal(words.key, "same");
  assert.equal(words.detail, "You: $94.99. Others: $87.99–$94.99 (3 people, today). 1 price far from the others is left out.");
  // Two clusters far apart: too few prices close together for an answer, and everyone who checked is still counted.
  const lamp = await post("Example lamp", "a", 100);
  for (const [owner, cents] of [["b", 100], ["c", 1000], ["d", 1000]]) await post("Example lamp", owner, cents);
  const split = (await read({mode:"answer", id:lamp.thread}, "viewer")).answer;
  assert.deepEqual([split.people, split.farOff], [2, 2]);
  const gray = answerWords(split, 500, format);
  assert.equal(gray.color, "gray");
  assert.ok(gray.detail.startsWith("4 people added prices today. 2 of them saw $10.00; the other 2 saw prices far from that, left out. " +
    "An answer needs prices from at least 3 other people, close to each other."), gray.detail);
});
