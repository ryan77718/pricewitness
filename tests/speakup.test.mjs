import {test} from "node:test";
import assert from "node:assert/strict";
import worker from "../dist/server/index.js";
import {localDatabase} from "../scripts/local-database.mjs";
import {deviceKey, ownerOf} from "./device.mjs";

function fixture(t) {
  const DB = localDatabase(":memory:");
  t.after(() => DB.close());
  return async function call(owner, body, params = {}) {
    const headers = {"content-type":"application/json", origin:"https://pricewitness.test"};
    if (owner) headers["x-pw-device"] = deviceKey(owner);
    const req = new Request("https://pricewitness.test/api/community?" + new URLSearchParams(params), {headers, method:body ? "POST" : "GET", body:body ? JSON.stringify(body) : undefined});
    const response = await worker.fetch(req, {DB});
    return {status:response.status, ...await response.json()};
  };
}
const today = () => new Date().toISOString().slice(0, 10);
const quote = (key, cents) => ({action:"quote", key, title:"Dozen eggs", merchant:"Test Grocer", category:"Groceries",
  variant:"Large, grade A, 12 count", currency:"USD", quotes:[{cents, context:"", seen:today()}]});

test("speaking up is counted once per person, shown only as totals once 3 people have added prices", async t => {
  const call = fixture(t);
  const {thread} = await call("a", quote("a1", 399));
  await call("b", quote("b1", 419));
  const speak = (owner, kind) => call(owner, {action:"speak", thread, kind});
  assert.equal((await speak("a", "filed")).status, 200);
  await speak("a", "filed");
  await speak("b", "filed");
  await speak("b", "shared");
  // Two people so far: no totals yet.
  assert.equal((await call("", null, {mode:"item", id:thread})).item.speakup, null);
  await call("c", quote("c1", 549));
  // Totals under 3 stay hidden: 2 complaints or 1 share could point to one person.
  assert.deepEqual((await call("", null, {mode:"item", id:thread})).item.speakup, {people:3, asked:0, filed:0, shared:0, refund:0, credit:0, none:0, waiting:0});
  await speak("c", "filed");
  const {item} = await call("", null, {mode:"item", id:thread});
  assert.deepEqual(item.speakup, {people:3, asked:0, filed:3, shared:0, refund:0, credit:0, none:0, waiting:0});
  assert.ok(!JSON.stringify(item).match(/"owner"|"who"/));
  // The answer screen gets the same totals.
  assert.equal((await call("c", null, {mode:"answer", id:thread})).answer.speakup.filed, 3);
});

test("what happened: each person has one answer, and a newer one replaces it", async t => {
  const call = fixture(t);
  const {thread} = await call("a", quote("a1", 399));
  for (const owner of ["b", "c"]) await call(owner, quote(owner, 449));
  const outcome = (owner, kind) => call(owner, {action:"outcome", thread, kind});
  await outcome("a", "waiting");
  await outcome("b", "waiting");
  await outcome("c", "waiting");
  assert.equal((await call("", null, {mode:"item", id:thread})).item.speakup.waiting, 3);
  // A newer answer replaces the older one, so "still waiting" drops below 3 and is hidden again.
  await outcome("a", "refund");
  const {item} = await call("", null, {mode:"item", id:thread});
  assert.deepEqual([item.speakup.refund, item.speakup.waiting], [0, 0]);
});

test("speaking up needs a device code, a real comparison and a known kind", async t => {
  const call = fixture(t);
  const {thread} = await call("a", quote("a1", 399));
  assert.equal((await call("", {action:"speak", thread, kind:"filed"})).status, 401);
  assert.equal((await call("a", {action:"speak", thread, kind:"tweeted"})).status, 400);
  assert.equal((await call("a", {action:"outcome", thread, kind:"jackpot"})).status, 400);
  assert.equal((await call("a", {action:"speak", thread:"example-ride", kind:"filed"})).status, 400);
  assert.equal((await call("a", {action:"speak", thread:"missing-thread", kind:"filed"})).status, 404);
  assert.equal((await call("a", {action:"speak", kind:"filed"})).status, 400);
});
