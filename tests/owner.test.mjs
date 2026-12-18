// The owner tools (worker/owner.js): only the owner's signed Cloudflare Access sign-in opens them.
// Made-up items only. The "owner" here is a made-up address on a reserved test domain.
import {test} from "node:test";
import assert from "node:assert/strict";
import {existsSync} from "node:fs";
import {localDatabase} from "../scripts/local-database.mjs";
import worker from "../dist/server/index.js";
import {deviceKey, ownerOf} from "./device.mjs";

const site = "https://pricewitness.test";
const settings = {OWNER_EMAILS:"owner@example.test", ACCESS_TEAM:"test-team.cloudflareaccess.com", ACCESS_AUD:"test-aud"};
const NOT_OWNER = "This page is only for the site's owner.";
const today = () => new Date().toISOString().slice(0, 10);
const algorithm = {name:"RSASSA-PKCS1-v1_5", modulusLength:2048, publicExponent:new Uint8Array([1, 0, 1]), hash:"SHA-256"};
const pair = await crypto.subtle.generateKey(algorithm, true, ["sign", "verify"]);
const stranger = await crypto.subtle.generateKey(algorithm, true, ["sign", "verify"]);
const jwk = {...await crypto.subtle.exportKey("jwk", pair.publicKey), kid:"k1"};
const b64 = value => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
const now = () => Math.floor(Date.now() / 1000);
const good = () => ({aud:["test-aud"], email:"Owner@Example.Test", iss:"https://test-team.cloudflareaccess.com", exp:now() + 600, nbf:now() - 10});
// A token as Cloudflare Access makes it: a signed header and body.
async function token(claims, {key = pair.privateKey, kid = "k1", alg = "RS256"} = {}) {
  const head = b64({alg, kid, typ:"JWT"}), body = b64(claims);
  const signature = alg === "none" ? "" : Buffer.from(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(head + "." + body))).toString("base64url");
  return head + "." + body + "." + signature;
}

function setup(t) {
  const DB = localDatabase(":memory:");
  t.after(() => DB.close());
  const real = globalThis.fetch;
  globalThis.fetch = async url => String(url) === "https://test-team.cloudflareaccess.com/cdn-cgi/access/certs" ? Response.json({keys:[jwk]}) : real(url);
  t.after(() => {globalThis.fetch = real;});
  async function call(path, {shopper, body, tok, cookie, from = site, env = {...settings}, url = site} = {}) {
    const headers = new Headers({"Content-Type":"application/json", Origin:from});
    if (shopper) headers.set("x-pw-device", deviceKey(shopper));
    if (tok) headers.set("Cf-Access-Jwt-Assertion", tok);
    if (cookie) headers.set("Cookie", "theme=dark; CF_Authorization=" + cookie);
    const response = await worker.fetch(new Request(url + path, {method:body ? "POST" : "GET", headers, body:body ? JSON.stringify(body) : undefined}), {DB, ...env});
    return {status:response.status, ...await response.json()};
  }
  const community = (shopper, body) => call("/api/community", {shopper, body});
  const read = (params, shopper) => call("/api/community?" + new URLSearchParams(params), {shopper});
  const owner = (body, tok, options = {}) => call("/api/owner", {body, tok, ...options});
  const lists = (tok, options = {}) => call("/api/owner", {tok, ...options});
  const count = (sql, ...args) => DB.prepare(sql).bind(...args).first().n;
  const item = {action:"quote", merchant:"Example Marketplace", title:"Example kettle", category:"Retail", variant:"1.7 litre", currency:"USD"};
  const add = (shopper, key, extra = {}) => community(shopper, {...item, key, quotes:[{cents:1000, context:"", seen:today()}], ...extra});
  const say = (shopper, thread, key, body = "Same size here.") => community(shopper, {action:"comment", thread, key, body});
  return {DB, call, community, read, owner, lists, count, add, say};
}

test("the owner tools answer only the owner's signed sign-in", async t => {
  const {DB, owner, lists, add, count} = setup(t);
  const first = await add("a", "a-1");
  assert.equal(first.status, 200);
  const priceId = DB.prepare("SELECT id FROM observations").first().id;
  const bad = {
    "no token": undefined,
    "an invitee's email": await token({...good(), email:"invitee@example.test"}),
    "a wrong aud": await token({...good(), aud:["another-application"]}),
    "a wrong iss": await token({...good(), iss:"https://another-team.cloudflareaccess.com"}),
    "an expired token": await token({...good(), exp:now() - 10}),
    "another key with the same kid": await token(good(), {key:stranger.privateKey}),
    "alg none": await token(good(), {alg:"none"}),
    "an unknown kid": await token(good(), {kid:"zz"})
  };
  const refuse = async (label, tok, env) => {
    const options = env ? {env} : {};
    const seen = await lists(tok, options), sent = await owner({action:"remove-price", id:priceId}, tok, options);
    assert.deepEqual([label, seen.status, seen.error], [label, 403, NOT_OWNER]);
    assert.deepEqual([label, sent.status, sent.error], [label, 403, NOT_OWNER]);
    assert.equal(count("SELECT COUNT(*) AS n FROM observations"), 1, label);
  };
  for (const [label, tok] of Object.entries(bad)) await refuse(label, tok);
  const valid = await token(good());
  for (const name of ["OWNER_EMAILS", "ACCESS_TEAM", "ACCESS_AUD"]) await refuse(name + " empty", valid, {...settings, [name]:""});
  // The right sign-in works, in the header and in the CF_Authorization cookie (the email's case doesn't matter).
  assert.equal((await lists(valid)).status, 200);
  assert.equal((await lists(undefined, {cookie:valid})).status, 200);
  assert.equal((await owner({action:"remove-price", id:priceId}, undefined, {cookie:valid})).status, 200);
  assert.equal(count("SELECT COUNT(*) AS n FROM observations"), 0);
});

test("the owner lists prices, comments and items with times to the hour and no device codes", async t => {
  const {owner, lists, add, say} = setup(t);
  const first = await add("a", "a-1");
  assert.equal((await say("a", first.thread, "c-1")).status, 200);
  const valid = await token(good());
  const reply = await lists(valid);
  assert.equal(reply.status, 200);
  assert.deepEqual([reply.prices.length, reply.comments.length, reply.items.length], [1, 1, 1]);
  const [price] = reply.prices, [comment] = reply.comments, [thing] = reply.items;
  for (const hour of [price.hour, comment.hour, thing.hour]) assert.match(hour, /:00:00\.000Z$/);
  assert.deepEqual([price.title, price.merchant, price.cents, price.alias], ["Example kettle", "Example Marketplace", 1000, "Anonymous shopper"]);
  assert.deepEqual([comment.title, comment.body, comment.reports, comment.hidden], ["Example kettle", "Same size here.", 0, false]);
  assert.deepEqual([thing.prices, thing.comments], [1, 1]);
  const text = JSON.stringify(reply);
  assert.ok(!text.includes(ownerOf("a")) && !text.includes('"owner"'), text);
  assert.equal((await owner({action:"nonsense", id:price.id}, valid)).error, "Unknown action.");
  assert.equal((await owner({action:"remove-price", id:"bad id!"}, valid)).status, 400);
});

test("the owner removes a price and a comment; each still counts toward its sender's daily limit", async t => {
  const {DB, owner, read, add, say, count} = setup(t);
  const first = await add("a", "a-1");
  await add("b", "b-1");
  await say("a", first.thread, "c-1");
  const valid = await token(good());
  const priceId = DB.prepare("SELECT id FROM observations WHERE owner=?").bind(ownerOf("a")).first().id;
  const commentId = DB.prepare("SELECT id FROM comments WHERE owner=?").bind(ownerOf("a")).first().id;
  assert.equal((await owner({action:"remove-price", id:priceId}, valid)).status, 200);
  assert.equal((await owner({action:"remove-comment", id:commentId}, valid)).status, 200);
  // Removing again is fine: nothing is left to remove.
  assert.equal((await owner({action:"remove-price", id:priceId}, valid)).status, 200);
  const {item} = await read({mode:"item", id:first.thread}, "viewer");
  assert.deepEqual([item.count, item.quotes.length, item.comments.length], [1, 1, 0]);
  assert.equal(count("SELECT COUNT(*) AS n FROM removed_recently WHERE owner=? AND kind='price'", ownerOf("a")), 1);
  assert.equal(count("SELECT COUNT(*) AS n FROM removed_recently WHERE owner=? AND kind='comment'", ownerOf("a")), 1);
});

test("the owner shows again a comment hidden by reports", async t => {
  const {DB, owner, lists, community, read, add, say, count} = setup(t);
  const first = await add("a", "a-1");
  await say("a", first.thread, "c-1");
  const commentId = DB.prepare("SELECT id FROM comments").first().id;
  for (const shopper of ["r1", "r2", "r3"]) assert.equal((await community(shopper, {action:"report-comment", id:commentId})).status, 200);
  const sees = async shopper => (await read({mode:"item", id:first.thread}, shopper)).item.comments.length;
  assert.equal(await sees("z"), 0);
  const valid = await token(good());
  const before = (await lists(valid)).comments[0];
  assert.deepEqual([before.id, before.reports, before.hidden], [commentId, 3, true]);
  assert.equal((await owner({action:"show-comment", id:commentId}, valid)).status, 200);
  assert.equal(await sees("z"), 1);
  assert.equal(count("SELECT COUNT(*) AS n FROM comment_reports WHERE comment=?", commentId), 0);
  assert.equal(count("SELECT COUNT(*) AS n FROM comments WHERE id=?", commentId), 1);
});

test("the owner removes a whole item and everything on it; examples can't be removed", async t => {
  const {DB, owner, community, read, add, say, count} = setup(t);
  const first = await add("a", "a-1");
  await add("b", "b-1");
  await say("a", first.thread, "c-1");
  const commentId = DB.prepare("SELECT id FROM comments").first().id;
  assert.equal((await community("r1", {action:"report-comment", id:commentId})).status, 200);
  assert.equal((await community("z", {action:"save", thread:first.thread, enabled:true})).status, 200);
  const other = await add("a", "a-2", {title:"Example toaster"});
  const valid = await token(good());
  assert.equal((await owner({action:"remove-item", id:first.thread}, valid)).status, 200);
  for (const table of ["threads", "observations", "comments", "reactions"])
    assert.equal(count("SELECT COUNT(*) AS n FROM " + table + " WHERE " + (table === "threads" ? "id" : "thread") + "=?", first.thread), 0, table);
  assert.equal(count("SELECT COUNT(*) AS n FROM comment_reports"), 0);
  const board = await read({mode:"board"}, "viewer");
  assert.ok(!board.threads.some(thing => thing.id === first.thread));
  assert.ok(board.threads.some(thing => thing.id === other.thread));
  const refused = await owner({action:"remove-item", id:"example-headphones"}, valid);
  assert.deepEqual([refused.status, refused.error], [400, "Examples are part of the site's code and can't be removed here."]);
});

test("the local owner door opens only on the local preview", async t => {
  const {call} = setup(t);
  const local = {OWNER_LOCAL:"yes"};
  assert.equal((await call("/api/owner", {env:local, url:"http://127.0.0.1:4395"})).status, 200);
  assert.equal((await call("/api/owner", {env:{...local, ASSETS:{fetch() {}}}, url:"http://127.0.0.1:4395"})).status, 403);
  assert.equal((await call("/api/owner", {env:local, url:site})).status, 403);
  assert.equal((await call("/api/owner", {env:{}, url:"http://127.0.0.1:4395"})).status, 403);
});

test("the owner page is built and served, kept out of search engines", async t => {
  const {call, owner} = setup(t);
  assert.ok(existsSync(new URL("../dist/static/owner.html", import.meta.url)) && existsSync(new URL("../dist/static/owner.js", import.meta.url)));
  const page = await worker.fetch(new Request(site + "/owner"), {});
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type"), /^text\/html/);
  assert.ok((await page.text()).includes('<meta name="robots" content="noindex">'));
  assert.equal((await worker.fetch(new Request(site + "/owner.js"), {})).status, 200);
  // Another site's page can't send a removal, even with the owner's sign-in.
  const valid = await token(good());
  const cross = await owner({action:"remove-price", id:"abc"}, valid, {from:"https://elsewhere.test"});
  assert.deepEqual([cross.status, cross.error], [403, "Request origin could not be verified."]);
  assert.equal((await call("/api/owner", {body:{action:"remove-price", id:"abc"}, tok:valid, from:site})).status, 200);
});
