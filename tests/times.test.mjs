// Other people see times only to the hour: when an item was started, when a comment was posted, and a price check's
// start. A clock window's start stays (it names the window). Made-up stores and items only.
import {test} from "node:test";
import assert from "node:assert/strict";
import {localDatabase} from "../scripts/local-database.mjs";
import {exampleWorker} from "./example-stores.mjs";
const {default: worker} = await exampleWorker();
import {deviceKey, ownerOf} from "./device.mjs";

const origin = "https://pricewitness.test";
const today = () => new Date().toISOString().slice(0, 10);
const hourStart = iso => new Date(Math.floor(Date.parse(iso) / 3600000) * 3600000).toISOString();
const onTheHour = /T\d\d:00:00\.000Z$/;
const ride = {provider:"Example Ride App", offer:"Example ride", variant:"Uptown to the airport", originZip:"28202", destinationZip:"28208", fulfillment:"On demand"};
const kettle = {action:"quote", merchant:"Example Marketplace", title:"Example kettle", category:"Retail", variant:"1.7 litre", currency:"USD"};

function setup(t) {
  const DB = localDatabase(":memory:");
  t.after(() => DB.close());
  async function call(path, {owner, token, body} = {}) {
    const headers = new Headers({"Content-Type":"application/json"});
    if (owner) headers.set("x-pw-device", deviceKey(owner));
    if (token) headers.set("Authorization", "Bearer " + token);
    const response = await worker.fetch(new Request(origin + path, {method:body ? "POST" : "GET", headers, body:body ? JSON.stringify(body) : undefined}), {DB});
    return {status:response.status, ...await response.json()};
  }
  const read = (params, owner) => call("/api/community?" + new URLSearchParams(params), {owner});
  const quote = (owner, key) => call("/api/community", {owner, body:{...kettle, key, quotes:[{cents:1999, context:"", seen:today()}]}});
  const connect = (owner, campaign) => call("/api/feeds", {owner, body:{action:"connect", spec:ride, context:"Standard account", ...(campaign ? {campaign} : {})}});
  const event = (token, eventId, minutesAgo, cents) => call("/api/price-events", {token, body:{eventId, cents, observedAt:new Date(Date.now() - minutesAgo * 60000).toISOString()}});
  return {DB, call, read, quote, connect, event};
}

test("other people see when an item was started and a comment posted only to the hour", async t => {
  const {DB, call, read, quote} = setup(t);
  const first = await quote("a", "a-1");
  assert.equal((await quote("b", "b-1")).status, 200);
  assert.equal((await call("/api/community", {owner:"a", body:{action:"comment", thread:first.thread, key:"c-1", body:"Same size here."}})).status, 200);
  // Times with minutes, seconds and milliseconds, so rounding can't be an accident.
  DB.prepare("UPDATE threads SET created='2026-12-18T10:23:45.678Z' WHERE id=?").bind(first.thread).run();
  DB.prepare("UPDATE comments SET created='2026-12-18T10:47:12.345Z' WHERE thread=?").bind(first.thread).run();
  const stored = DB.prepare("SELECT created FROM threads WHERE id=?").bind(first.thread).first().created;
  assert.equal(hourStart(stored), "2026-12-18T10:00:00.000Z");
  // The viewer is b: another shopper.
  const board = (await read({mode:"board"}, "b")).threads.find(row => row.id === first.thread);
  const item = (await read({mode:"item", id:first.thread}, "b")).item;
  const featured = (await read({mode:"featured"}, "b")).item;
  for (const shown of [board, item, featured]) assert.equal(shown.created, "2026-12-18T10:00:00.000Z");
  assert.equal(featured.id, first.thread);
  assert.equal(item.comments.length, 1);
  assert.equal(item.comments[0].created, "2026-12-18T10:00:00.000Z");
  assert.match(item.comments[0].created, onTheHour);
  // The comment's author sees their own, exactly.
  const own = (await read({mode:"item", id:first.thread}, "a")).item.comments[0];
  assert.deepEqual([own.own, own.created], [1, "2026-12-18T10:47:12.345Z"]);
  const page = (await read({mode:"comments", id:first.thread}, "b")).rows;
  assert.equal(page[0].created, "2026-12-18T10:00:00.000Z");
});

test("a price check's start is shown to the hour; a clock window keeps its start", async t => {
  const {DB, read, connect, event} = setup(t);
  const a = await connect("a", "clt-rides-1"), b = await connect("b", "clt-rides-1");
  assert.equal(a.status, 201);
  const first = await event(a.token, "e1", 40, 2400);
  assert.equal((await event(b.token, "e2", 5, 2750)).thread, first.thread);
  const stored = DB.prepare("SELECT period_start,period_minutes FROM threads WHERE id=?").bind(first.thread).first();
  assert.equal(stored.period_minutes, 0);
  const item = (await read({mode:"item", id:first.thread}, "viewer")).item;
  const {answer} = await read({mode:"answer", id:first.thread}, "viewer");
  for (const shown of [item.period_start, answer.period_start]) {
    assert.equal(shown, hourStart(stored.period_start));
    assert.match(shown, onTheHour);
  }
  // An everyday ride price lives in a clock window, and the window's start is shown as it is.
  const c = await connect("c");
  const everyday = await event(c.token, "x1", 3, 2600);
  const window = DB.prepare("SELECT period_start,period_minutes FROM threads WHERE id=?").bind(everyday.thread).first();
  assert.equal(window.period_minutes, 15);
  assert.equal((await read({mode:"item", id:everyday.thread}, "viewer")).item.period_start, window.period_start);
  assert.equal((await read({mode:"answer", id:everyday.thread}, "viewer")).answer.period_start, window.period_start);
});

test("a price check's minute spread shows only once 3 shoppers have added prices", async t => {
  const {read, connect, event} = setup(t);
  const a = await connect("a", "clt-rides-1"), b = await connect("b", "clt-rides-1"), c = await connect("c", "clt-rides-1");
  const first = await event(a.token, "e1", 40, 2400);
  await event(b.token, "e2", 5, 2750);
  const two = (await read({mode:"item", id:first.thread}, "viewer")).item;
  assert.equal(two.shoppers, 2);
  assert.equal(two.evidence.spreadMinutes, undefined);
  await event(c.token, "e3", 20, 2500);
  const three = (await read({mode:"item", id:first.thread}, "viewer")).item;
  assert.equal(three.shoppers, 3);
  assert.equal(three.evidence.spreadMinutes, 35);
});
