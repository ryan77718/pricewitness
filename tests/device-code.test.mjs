// No account: a private code made on the shopper's device links what they add, and a brand-new device passes
// Cloudflare's person check (Turnstile) once on the hosted site. See shopperId and personCheck in worker/api.js.
import {test} from "node:test";
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import {localDatabase} from "../scripts/local-database.mjs";
import {exampleWorker} from "./example-stores.mjs";
const {default: worker, shopperId, checkTag, personCheckRequired} = await exampleWorker();
import {deviceKey, ownerOf} from "./device.mjs";

const origin = "https://pricewitness.test";
const today = () => new Date().toISOString().slice(0,10);
// A made-up example item and price, not a real sighting.
const quote = key => ({action:"quote", key, merchant:"Example Marketplace", title:"Example kettle", category:"Retail", variant:"1.7 litre", currency:"USD",
  quotes:[{cents:2999, seen:today()}]});
const hosted = {REQUIRE_BOT_CHECK:"yes", TURNSTILE_SITE_KEY:"site-key", TURNSTILE_SECRET:"secret-key"};

function setup(t, settings = {}) {
  const DB = localDatabase(":memory:");
  t.after(() => DB.close());
  async function call(path, {code, check, body}={}) {
    const headers = new Headers({"Content-Type":"application/json", Origin:origin});
    if (typeof code === "string" && !/^[\w-]{43}$/.test(code)) code = deviceKey(code);
    if (code) headers.set("X-PW-Device", code);
    if (check) headers.set("X-PW-Check", check);
    const response = await worker.fetch(new Request(origin+path, {method:body ? "POST" : "GET", headers, body:body ? JSON.stringify(body) : undefined}), {DB, ...settings});
    return {status:response.status, ...await response.json()};
  }
  return {DB, call};
}
// Stands in for Cloudflare's check service. The token "pass:<name>" is a check passed on this site by the test
// shopper of that name's device; "pass:<name>@<host>" was passed on another site. Anything else fails.
// It answers with the device tag and address, as Cloudflare does.
function fakeCheckService(t, answer) {
  const real = globalThis.fetch, asked = [];
  globalThis.fetch = async (url, init) => {
    const token = init.body.get("response");
    asked.push({url:String(url), secret:init.body.get("secret"), token});
    if (answer) return Response.json(answer);
    const [, name, hostname="pricewitness.test"] = token.match(/^pass:([^@]+)(?:@(.+))?$/) || [];
    return Response.json(name ? {success:true, cdata:await checkTag(deviceKey(name)), hostname} : {success:false});
  };
  t.after(() => {globalThis.fetch = real;});
  return asked;
}

test("a code that isn't 43 letters, digits, dashes or underscores counts as no code", async () => {
  for (const code of ["", "short", deviceKey("a")+"x", deviceKey("a").slice(0,42)+"!"])
    assert.equal(await shopperId(new Request(origin, {headers:code ? {"X-PW-Device":code} : {}})), "");
  assert.match(await shopperId(new Request(origin, {headers:{"X-PW-Device":deviceKey("a")}})), /^[0-9a-f]{64}$/);
});

test("without a code, reading works, adding is refused, and there are no connected apps", async t => {
  const {call} = setup(t);
  const board = await call("/api/community?mode=board");
  assert.equal(board.status, 200); assert.equal(board.signedIn, true);
  assert.equal((await call("/api/community", {body:quote("k1")})).status, 401);
  assert.deepEqual((await call("/api/feeds")).feeds, []);
  const ok = await call("/api/community", {code:deviceKey("a"), body:quote("k1")});
  assert.equal(ok.status, 200);
});

test("the code links a shopper's own prices, and the database holds only its fingerprint", async t => {
  const {DB, call} = setup(t);
  const {thread} = await call("/api/community", {code:deviceKey("a"), body:quote("k1")});
  const row = DB.prepare("SELECT owner FROM observations WHERE thread=?").bind(thread).first();
  assert.equal(row.owner, ownerOf("a"));
  assert.ok(!JSON.stringify(DB.prepare("SELECT * FROM observations").run().results).includes(deviceKey("a")));
  const mine = await call("/api/community?mode=board&view=mine", {code:deviceKey("a")});
  assert.ok(mine.threads.some(x => x.id === thread));
  const someoneElse = await call("/api/community?mode=board&view=mine", {code:deviceKey("b")});
  assert.ok(!someoneElse.threads.some(x => x.id === thread));
});

test("on the hosted site, a new device passes the person check once; reading never needs it", async t => {
  const asked = fakeCheckService(t);
  const {call} = setup(t, hosted);
  assert.equal((await call("/api/community?mode=board", {code:deviceKey("a")})).status, 200);
  const first = await call("/api/community", {code:deviceKey("a"), body:quote("k1")});
  assert.equal(first.status, 428); assert.equal(first.check, "turnstile"); assert.equal(first.siteKey, "site-key");
  assert.equal(asked.length, 0);
  assert.equal((await call("/api/community", {code:deviceKey("a"), check:"bad", body:quote("k1")})).status, 428);
  assert.equal((await call("/api/community", {code:deviceKey("a"), check:"pass:a", body:quote("k1")})).status, 200);
  assert.deepEqual(asked.map(a => [a.url, a.secret, a.token]), [
    ["https://challenges.cloudflare.com/turnstile/v0/siteverify", "secret-key", "bad"],
    ["https://challenges.cloudflare.com/turnstile/v0/siteverify", "secret-key", "pass:a"]]);
  // Known now from its own price, so no second check.
  assert.equal((await call("/api/community", {code:deviceKey("a"), body:quote("k2")})).status, 200);
  assert.equal(asked.length, 2);
  // Connecting an app from a new device needs the check too.
  const ride = {provider:"Example Ride App", offer:"Example ride", variant:"Example station to example terminal", originZip:"28205", destinationZip:"28208", fulfillment:"On demand"};
  assert.equal((await call("/api/feeds", {code:deviceKey("b"), body:{action:"connect", spec:ride, context:""}})).status, 428);
  assert.equal((await call("/api/feeds", {code:deviceKey("b"), check:"pass:b", body:{action:"connect", spec:ride, context:""}})).status, 201);
});

test("if the check service can't be reached, the new device is asked again rather than let through", async t => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => {throw new Error("offline");};
  t.after(() => {globalThis.fetch = real;});
  const {call} = setup(t, hosted);
  assert.equal((await call("/api/community", {code:deviceKey("a"), check:"pass:a", body:quote("k1")})).status, 428);
});

test("switched on but missing its keys, adding is paused instead of left unchecked", async t => {
  const {call} = setup(t, {REQUIRE_BOT_CHECK:"yes"});
  assert.equal((await call("/api/community", {code:deviceKey("a"), body:quote("k1")})).status, 503);
  assert.equal((await call("/api/community?mode=board", {code:deviceKey("a")})).status, 200);
});

test("a passed check counts only for the device it was passed on, and only on this site", async t => {
  fakeCheckService(t);
  const {call} = setup(t, hosted);
  // Passed by device a, but sent with device c's code: refused, so one check can't be spent on many codes.
  assert.equal((await call("/api/community", {code:"c", check:"pass:a", body:quote("k1")})).status, 428);
  // Passed by device c, but on another site.
  assert.equal((await call("/api/community", {code:"c", check:"pass:c@elsewhere.example", body:quote("k1")})).status, 428);
  assert.equal((await call("/api/community", {code:"c", check:"pass:c", body:quote("k1")})).status, 200);
  // The tag Cloudflare sees is a short fingerprint, never the code itself.
  const tag = await checkTag(deviceKey("c"));
  assert.match(tag, /^[0-9a-f]{32}$/);
  assert.ok(!tag.includes(deviceKey("c")) && tag !== ownerOf("c").slice(0,32));
});

test("with Cloudflare's published test keys, the check passes without the device tag (for trying it locally)", async t => {
  fakeCheckService(t, {success:true, hostname:"example.com", cdata:""});
  const {call} = setup(t, {...hosted, TURNSTILE_SITE_KEY:"1x00000000000000000000AA", TURNSTILE_SECRET:"1x0000000000000000000000000000000AA"});
  assert.equal((await call("/api/community", {code:"a", check:"any-token", body:quote("k1")})).status, 200);
  // A real secret never skips the tag.
  const strict = setup(t, hosted);
  assert.equal((await strict.call("/api/community", {code:"b", check:"any-token", body:quote("k1")})).status, 428);
});

test("a brand-new device meets the check before every kind of contribution, even a vote, report or tap", async t => {
  fakeCheckService(t);
  const {call} = setup(t, hosted);
  const {thread} = await call("/api/community", {code:"a", check:"pass:a", body:quote("k1")});
  const said = await call("/api/community", {code:"a", body:{action:"comment", thread, key:"c1", body:"Same size here."}});
  assert.equal(said.status, 200);
  const comment = (await call("/api/community?mode=item&id="+thread, {code:"a"})).item.comments[0].id;
  const tries = [
    ["/api/community", {action:"save", thread, enabled:true}],
    ["/api/community", {action:"like", thread, enabled:true}],
    ["/api/community", {action:"report-comment", id:comment}],
    ["/api/community", {action:"speak", thread, kind:"shared"}],
    ["/api/community", {action:"comment", thread, key:"c2", body:"Mine was the same."}],
    ["/api/feeds", {action:"publish", spec:{provider:"Example Pet Shop", offer:"Example dog food 30 lb", variant:"Example flavor", productCode:"",
      fulfillment:"Shipping", destinationZip:"28202"}, context:"", eventId:"tap-1", cents:4599, observedAt:new Date(Date.now()-60000).toISOString()}],
  ];
  for (const [path, body] of tries) {
    const held = await call(path, {code:"new", body});
    assert.deepEqual([held.status, held.check], [428, "turnstile"], body.action);
  }
  // After the check, the report goes through, and the device is known from then on.
  assert.equal((await call("/api/community", {code:"new", check:"pass:new", body:{action:"report-comment", id:comment}})).status, 200);
  assert.equal((await call("/api/community", {code:"new", body:{action:"save", thread, enabled:true}})).status, 200);
});

test("the check is on for the hosted site unless switched off by name, and off for the local preview unless asked for", () => {
  const hostedSite = {ASSETS:{fetch(){}}};
  assert.equal(personCheckRequired(hostedSite), true);
  assert.equal(personCheckRequired({...hostedSite, REQUIRE_BOT_CHECK:"yes"}), true);
  assert.equal(personCheckRequired({...hostedSite, REQUIRE_BOT_CHECK:"Yes "}), true);
  assert.equal(personCheckRequired({...hostedSite, REQUIRE_BOT_CHECK:"no"}), false);
  assert.equal(personCheckRequired({}), false);
  assert.equal(personCheckRequired({REQUIRE_BOT_CHECK:"yes"}), true);
});

test("the hosted site with its setting left out and no keys pauses adding rather than skipping the check", async t => {
  const {call} = setup(t, {ASSETS:{fetch(){}}});
  assert.equal((await call("/api/community", {code:"a", body:quote("k1")})).status, 503);
});

test("the build lays out the pages as plain files for Cloudflare, with the safety headers", async () => {
  const read = name => readFileSync(new URL("../dist/static/"+name, import.meta.url), "utf8");
  for (const name of ["index.html", "methods.html", "app.js", "device.js", "styles.css"]) assert.ok(read(name).length > 0, name);
  const headers = read("_headers");
  for (const line of ["X-Content-Type-Options: nosniff", "Referrer-Policy: same-origin", "Permissions-Policy: camera=(), microphone=(), geolocation=()",
    "X-Frame-Options: DENY", "Content-Security-Policy: frame-ancestors 'none'"])
    assert.ok(headers.includes(line), line);
  // The Worker's own copy of the pages (the local preview and tests) carries the same framing headers.
  const DB = localDatabase(":memory:");
  const home = await worker.fetch(new Request(origin+"/"), {DB});
  DB.close();
  assert.equal(home.headers.get("X-Frame-Options"), "DENY");
  assert.equal(home.headers.get("Content-Security-Policy"), "frame-ancestors 'none'");
  // The server's own database migrations are not served as pages.
  assert.throws(() => read("0000_community.sql"));
});
