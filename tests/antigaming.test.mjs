// Guards that keep extra accounts and invented proof from counting: lower limits in a shopper's first week,
// proof fingerprints copied from another shopper, and one place that reads who is adding (the device code).
import {test} from "node:test";
import assert from "node:assert/strict";
import {localDatabase} from "../scripts/local-database.mjs";
import {exampleWorker} from "./example-stores.mjs";
const {default: worker, shopperId, NEW_SHOPPER_DAYS, NEW_PRICE_LIMIT_PER_DAY, NEW_COMMENT_LIMIT_PER_DAY, NEW_FEED_LIMIT,
  PRICE_LIMIT_PER_DAY, FEED_LIMIT} = await exampleWorker();
import {evidenceBadges} from "../public/evidence-form.js";
import {copiedProofLabel, evidenceTierLabels} from "../public/evidence.js";
import {deviceKey, ownerOf} from "./device.mjs";

const origin = "https://pricewitness.test";
const today = () => new Date().toISOString().slice(0,10);
const daysAgo = n => new Date(Date.now()-n*86400000).toISOString();
// Made-up example items and prices, not real sightings.
const item = {action:"quote", merchant:"Example Marketplace", title:"Example kettle", category:"Retail", variant:"1.7 litre", currency:"USD"};
const food = {provider:"Example Pet Shop", offer:"Example dog food 30 lb", variant:"Example flavor", productCode:"", fulfillment:"Shipping", destinationZip:"28202"};
const proof = letter => letter.repeat(64);

function setup(t) {
  const DB = localDatabase(":memory:");
  t.after(() => DB.close());
  async function call(path, {owner, token, body}={}) {
    const headers = new Headers({"Content-Type":"application/json", Origin:origin});
    if (owner) headers.set("x-pw-device", deviceKey(owner));
    if (token) headers.set("Authorization", "Bearer "+token);
    const response = await worker.fetch(new Request(origin+path, {method:body ? "POST" : "GET", headers, body:body ? JSON.stringify(body) : undefined}), {DB});
    return {status:response.status, ...await response.json()};
  }
  const community = (owner, body) => call("/api/community", {owner, body});
  const read = (params, owner) => call("/api/community?"+new URLSearchParams(params), {owner});
  const add = (owner, key, {n=1, title=item.title, evidence={}}={}) =>
    community(owner, {...item, title, key, quotes:Array.from({length:n}, (_, i) => ({cents:1000+i, context:"", seen:today(), ...evidence}))});
  const observedAt = new Date(Date.now()-60000).toISOString();
  const publish = (owner, spec, eventId, extra={}) => call("/api/feeds", {owner, body:{action:"publish", spec, context:"", eventId, cents:4599, observedAt, ...extra}});
  const connect = (owner, offer) => call("/api/feeds", {owner, body:{action:"connect", spec:{...food, offer}, context:""}});
  const count = (sql, ...args) => DB.prepare(sql).bind(...args).first().n;
  return {DB, call, community, read, add, publish, connect, count, observedAt};
}

test("a shopper's first week has lower daily limits; prices still show, and the week ends by their own records", async t => {
  assert.deepEqual([NEW_SHOPPER_DAYS, NEW_PRICE_LIMIT_PER_DAY, NEW_COMMENT_LIMIT_PER_DAY, NEW_FEED_LIMIT], [7, 20, 5, 3]);
  const {DB, community, read, add, publish, count} = setup(t);
  const NEW_PRICE_TEXT = "You've added 20 prices in the last 24 hours, the most allowed in your first week. Please try again tomorrow.";
  // Ten pairs reach the first-week limit, and every one of those prices is listed right away.
  let first;
  for (let i=0; i<10; i++) {
    const reply = await add("new", "pair-"+i, {n:2, title:"Example kettle "+i});
    assert.equal(reply.status, 200);
    first ??= reply.thread;
  }
  assert.equal((await read({mode:"item", id:first}, "someone-else")).item.count, 2);
  for (const reply of [await add("new", "one-more"), await publish("new", food, "tap-1")])
    assert.deepEqual([reply.status, reply.error], [429, NEW_PRICE_TEXT]);
  // A retry of a price already added is never refused.
  assert.equal((await add("new", "pair-0", {n:2, title:"Example kettle 0"})).status, 200);
  assert.equal(count("SELECT COUNT(*) AS n FROM observations WHERE owner='"+ownerOf("new")+"'"), 20);
  // Someone else's older records don't end this shopper's first week; their own do.
  await add("old-timer", "old", {title:"Example toaster"});
  DB.prepare("UPDATE observations SET received_at=? WHERE owner='"+ownerOf("old-timer")+"'").bind(daysAgo(8)).run();
  assert.equal((await add("new", "still-new")).status, 429);
  DB.prepare("UPDATE observations SET received_at=? WHERE rowid=(SELECT MIN(rowid) FROM observations WHERE owner='"+ownerOf("new")+"')").bind(daysAgo(NEW_SHOPPER_DAYS+1)).run();
  // Settled: 19 prices in the last 24 hours, and the usual limit of 100 applies.
  assert.equal(PRICE_LIMIT_PER_DAY, 100);
  for (let i=0; i<40; i++) assert.equal((await add("new", "later-"+i, {n:2, title:"Example lamp "+i})).status, 200, "pair "+i);
  assert.equal((await add("new", "later-single")).status, 200);
  assert.equal((await add("new", "past-100")).status, 429);

  // Comments: 5 in the first week.
  const say = (owner, key) => community(owner, {action:"comment", thread:first, key, body:"Same size here."});
  for (let i=0; i<5; i++) assert.equal((await say("chatty", "c-"+i)).status, 200);
  const refused = await say("chatty", "c-5");
  assert.deepEqual([refused.status, refused.error],
    [429, "You've posted 5 comments in the last 24 hours, the most allowed in your first week. Please try again tomorrow."]);
  assert.equal((await say("chatty", "c-0")).status, 200);
  // The settled shopper from above can comment past 5.
  for (let i=0; i<6; i++) assert.equal((await say("new", "n-"+i)).status, 200);
});

test("a shopper's first week allows 3 connected apps at a time instead of 30", async t => {
  assert.equal(FEED_LIMIT, 30);
  const {DB, call, connect} = setup(t);
  const ids = [];
  for (let i=0; i<NEW_FEED_LIMIT; i++) {
    const reply = await connect("new", "Example food "+i);
    assert.equal(reply.status, 201);
    ids.push(reply.id);
  }
  const refused = await connect("new", "Example food 3");
  assert.deepEqual([refused.status, refused.error], [409, "In your first week you can connect up to 3 apps at a time. Disconnect one before connecting another."]);
  // Disconnecting one makes room.
  assert.equal((await call("/api/feeds", {owner:"new", body:{action:"disconnect", id:ids[0]}})).status, 200);
  assert.equal((await connect("new", "Example food 4")).status, 201);
  // After the first week (here, an app connected 8 days ago), the usual limit applies.
  DB.prepare("UPDATE price_feeds SET created=? WHERE id=?").bind(daysAgo(8), ids[0]).run();
  for (let i=5; i<8; i++) assert.equal((await connect("new", "Example food "+i)).status, 201);
});

test("a proof fingerprint another shopper already sent is a copy: listed at level 0, not another shopper, left out of the answer", async t => {
  const {DB, read, add, publish, call, observedAt} = setup(t);
  const tierOf = async (thread, owner, who=owner) => (await read({mode:"item", id:thread}, who)).item.quotes.find(q => q.own === 1);
  const first = await add("ann", "a1", {evidence:{proofHash:proof("a")}});
  assert.deepEqual([(await tierOf(first.thread, "ann")).tier, (await tierOf(first.thread, "ann")).proof_copied], [1, 0]);
  // Bea sends Ann's fingerprint for the same item: kept and listed, at level 0, marked a copy.
  const copy = await add("bea", "b1", {evidence:{proofHash:proof("a")}});
  assert.equal(copy.status, 200);
  assert.equal(copy.thread, first.thread);
  const copied = await tierOf(first.thread, "bea");
  assert.deepEqual([copied.tier, copied.proof_copied], [0, 1]);
  // Another viewer sees the copy marked too, with honest words on both prices.
  const seen = (await read({mode:"item", id:first.thread}, "viewer")).item;
  assert.deepEqual(seen.quotes.map(q => q.proof_copied).sort(), [0, 1]);
  const badges = seen.quotes.map(q => evidenceBadges(q, c => "$"+(c/100).toFixed(2))).join(" ");
  const escaped = text => text.replace(/'/g, "&#39;");
  assert.ok(badges.includes(escaped(copiedProofLabel)) && badges.includes(evidenceTierLabels[1]), badges);
  assert.match(evidenceTierLabels[1], /not checked/);
  // Both prices count as prices, but only Ann counts as a shopper.
  assert.deepEqual([seen.count, seen.shoppers], [2, 1]);
  // Ann sent it first, so she may reuse it (one receipt can show several prices), even after Bea's copy; Bea can't.
  const own = await add("ann", "a2", {title:"Example toaster", evidence:{proofHash:proof("a")}});
  assert.equal((await tierOf(own.thread, "ann")).tier, 1);
  const again = await add("bea", "b2", {title:"Example toaster", evidence:{proofHash:proof("a")}});
  assert.equal((await tierOf(again.thread, "bea")).tier, 0);
  // A new fingerprint from a third shopper counts as usual.
  await add("cal", "c1", {evidence:{proofHash:proof("c")}});
  await add("dee", "d1");
  const after = (await read({mode:"item", id:first.thread}, "viewer")).item;
  assert.deepEqual([after.count, after.shoppers], [4, 3]);
  // The private price check leaves the copy out: three other people, not four.
  const {answer} = await read({mode:"answer", id:first.thread}, "viewer");
  assert.deepEqual([answer.n, answer.people], [3, 3]);
  // The record fingerprint carries the level the site gave, so the public daily list holds level 0 for the copy.
  const row = DB.prepare("SELECT tier,proof_hash FROM observations WHERE owner='"+ownerOf("bea")+"'").first();
  assert.deepEqual([row.tier, row.proof_hash], [0, proof("a")]);

  // The same check on one-tap prices and connected apps.
  const tapped = await publish("eve", food, "tap-1", {proofHash:proof("a")});
  assert.equal(tapped.status, 200);
  assert.equal((await tierOf(tapped.thread, "eve")).tier, 0);
  const app = await call("/api/feeds", {owner:"ann", body:{action:"connect", spec:{...food, offer:"Example cat food"}, context:""}});
  const fromApp = await call("/api/price-events", {token:app.token, body:{eventId:"e1", cents:1299, observedAt, proofHash:proof("a")}});
  assert.equal((await tierOf(fromApp.thread, "ann")).tier, 2);
  const other = await call("/api/feeds", {owner:"fay", body:{action:"connect", spec:{...food, offer:"Example cat food"}, context:""}});
  await call("/api/price-events", {token:other.token, body:{eventId:"e1", cents:1299, observedAt, proofHash:proof("a")}});
  const local = (await read({mode:"item", id:fromApp.thread}, "viewer")).item;
  assert.deepEqual(local.quotes.map(q => [q.tier, q.proof_copied]).sort(), [[0, 1], [2, 0]]);
  assert.equal(local.shoppers, 1);
});

// With no accounts, a shopper is a device: three brand-new device codes are three shoppers.
test("brand-new shoppers count toward the 3-shopper rules right away", async t => {
  const {read, add} = setup(t);
  const setup3 = {conditions:{signedIn:"yes"}};
  const first = await add("new-1", "n1", {evidence:setup3});
  await add("new-2", "n2", {evidence:setup3});
  await add("new-3", "n3", {evidence:setup3});
  const shown = (await read({mode:"item", id:first.thread}, "viewer")).item;
  assert.equal(shown.shoppers, 3);
  assert.deepEqual(shown.evidence.setups, {signedIn:{yes:3}});
  assert.equal((await read({mode:"answer", id:first.thread}, "viewer")).answer.people, 3);
});

test("who is adding is read in one place: the device's private code, kept only as a fingerprint", async () => {
  const request = headers => new Request(origin, {headers});
  assert.equal(await shopperId(request({"x-pw-device":deviceKey("shopper-1")})), ownerOf("shopper-1"));
  assert.equal(await shopperId(request({})), "");
  // The old hosting header is ignored, so no one can claim to be someone else by sending it.
  assert.equal(await shopperId(request({"oai-authenticated-user-id":"shopper-1"})), "");
});

// A price or comment removed within a day still counts toward its sender's daily limit (removalNotes in worker/api.js).
test("removing and re-adding doesn't reset the daily price limit", async t => {
  const {DB, community, add, count} = setup(t);
  const NEW_PRICE_TEXT = "You've added 20 prices in the last 24 hours, the most allowed in your first week. Please try again tomorrow.";
  const removeNewest = async () => {
    const row = DB.prepare("SELECT id FROM observations WHERE owner='"+ownerOf("new")+"'").first();
    assert.equal((await community("new", {action:"remove-quote", id:row.id})).status, 200);
  };
  for (let i=0; i<20; i++) {
    assert.equal((await add("new", "k-"+i)).status, 200, "add "+i);
    await removeNewest();
  }
  assert.equal(count("SELECT COUNT(*) AS n FROM observations WHERE owner='"+ownerOf("new")+"'"), 0);
  assert.equal(count("SELECT COUNT(*) AS n FROM removed_recently WHERE kind='price'"), 20);
  const refused = await add("new", "k-20");
  assert.deepEqual([refused.status, refused.error], [429, NEW_PRICE_TEXT]);
  // A retry of the 20th add (same key, same price) is not refused, and is not counted twice once it is back.
  assert.equal((await add("new", "k-19")).status, 200);
  assert.equal((await add("new", "k-19")).status, 200);
  assert.equal((await add("new", "k-20")).status, 429);
  // Someone who removes nothing is not affected.
  assert.equal((await add("other", "o-1")).status, 200);
});

test("removing and re-adding doesn't reset the daily comment limit", async t => {
  const {DB, community, add} = setup(t);
  const first = await add("host", "h-1");
  const say = key => community("new", {action:"comment", thread:first.thread, key, body:"Same size here."});
  for (let i=0; i<5; i++) {
    assert.equal((await say("c-"+i)).status, 200, "comment "+i);
    const row = DB.prepare("SELECT id FROM comments WHERE owner='"+ownerOf("new")+"'").first();
    assert.equal((await community("new", {action:"remove-comment", id:row.id})).status, 200);
  }
  const refused = await say("c-5");
  assert.deepEqual([refused.status, refused.error],
    [429, "You've posted 5 comments in the last 24 hours, the most allowed in your first week. Please try again tomorrow."]);
  // A retry of the 5th comment's key is not refused.
  assert.equal((await say("c-4")).status, 200);
});

test("removal notes: none for prices over a day old or from a connected app, and old notes are cleared", async t => {
  const {DB, call, community, add, connect, count, observedAt} = setup(t);
  const notes = () => count("SELECT COUNT(*) AS n FROM removed_recently");
  // A price added more than a day ago leaves no note when it is removed.
  await add("ann", "a-old");
  DB.prepare("UPDATE observations SET received_at=? WHERE owner='"+ownerOf("ann")+"'").bind(daysAgo(2)).run();
  const old = DB.prepare("SELECT id FROM observations WHERE owner='"+ownerOf("ann")+"'").first();
  assert.equal((await community("ann", {action:"remove-quote", id:old.id})).status, 200);
  assert.equal(notes(), 0);
  // A connected app's price is not limited, so removing it leaves no note either.
  const app = await connect("bea", "Example cat food");
  assert.equal(app.status, 201);
  assert.equal((await call("/api/price-events", {token:app.token, body:{eventId:"e1", cents:1299, observedAt}})).status, 200);
  const fromApp = DB.prepare("SELECT id FROM observations WHERE owner='"+ownerOf("bea")+"' AND channel='Connected app'").first();
  assert.equal((await community("bea", {action:"remove-quote", id:fromApp.id})).status, 200);
  assert.equal(notes(), 0);
  // A note a day and more old is cleared by the next add.
  DB.prepare("INSERT INTO removed_recently(owner,kind,ref,at) VALUES(?,?,?,?)").bind(ownerOf("cal"), "price", "stale", daysAgo(2)).run();
  assert.equal(notes(), 1);
  assert.equal((await add("cal", "c-1")).status, 200);
  assert.equal(notes(), 0);
});
