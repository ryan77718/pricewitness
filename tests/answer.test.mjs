import {test} from "node:test";
import assert from "node:assert/strict";
import {exampleWorker, addExampleStores} from "./example-stores.mjs";
const {default: worker} = await exampleWorker();
addExampleStores();
import {localDatabase} from "../scripts/local-database.mjs";
import {answerFor,answerWords,sureness,usualRange,whenPhrase,readLink,readWhat,searchPlan,rankMatches,thingFor,pairWords,readMoney,ordinaryReasons} from "../public/answer.js";
import {deviceKey, ownerOf} from "./device.mjs";

const usd = cents => "$" + (cents / 100).toFixed(cents % 100 ? 2 : 0);
const stats = extra => ({category:"Rides", n:5, people:5, low:2800, p10:2800, median:2950, p90:3100, high:3100, proof:0,
  timed:true, spanHours:0, spanDays:1, earliest:new Date(Date.now() - 90 * 60000).toISOString(), scope:{kind:"window", minutes:120}, ...extra});

test("the answer is gray below 3 other people, and green or orange against the usual range", () => {
  assert.equal(answerFor(stats({people:2}), 5000).color, "gray");
  assert.equal(answerFor(stats({people:0, n:0}), 5000).color, "gray");
  assert.deepEqual(answerFor(stats(), 2950), {color:"green", key:"same", range:{low:2800, high:3100, most:false}});
  assert.equal(answerFor(stats(), 2500).key, "less");
  // Up to 2% above the top still counts as about the same.
  assert.equal(answerFor(stats(), 3162).key, "same");
  const more = answerFor(stats(), 3600);
  assert.equal(more.color, "orange");
  assert.deepEqual(more.more, [500, 800]);
  // With 10 or more people, the usual range is the middle 80%.
  assert.deepEqual(usualRange(stats({n:40, people:30, p10:2850, p90:3050})), {low:2850, high:3050, most:true});
});

test("the answer says what people saw, in plain words, and never why", () => {
  const orange = answerWords(stats({people:14, n:14, p10:2800, p90:3100}), 3600, usd);
  assert.equal(orange.headline, "Others saw lower prices for the same ride.");
  assert.equal(orange.detail, "You: $36. Most others: $28–$31 (14 people, in the last 2 hours). That's $5–$8 more.");
  const gray = answerWords(stats({people:1, n:1, low:2800, high:2800}), 3600, usd);
  assert.match(gray.detail, /^Only 1 other person added a price in the last 2 hours\. They saw \$28\./);
  assert.match(answerWords(stats({people:0, n:0, scope:{kind:"recent", days:30}}), 3600, usd).detail, /^No one else has added a price for this in the last 30 days\./);
  for (const words of [orange, gray, answerWords(stats(), 2900, usd)])
    assert.doesNotMatch(words.headline + words.detail, /because|scam|target|personal data|algorithm/i);
  assert.equal(whenPhrase(stats({timed:false, earliest:"2026-01-01"}), Date.parse("2026-01-06T12:00:00")), "in the last 6 days");
  assert.equal(whenPhrase(stats({scope:{kind:"check", code:"clt-1"}})), "in price check clt-1");
  assert.ok(ordinaryReasons("Rides").length >= 3 && ordinaryReasons("Unknown").length >= 3);
});

test("how sure: people and timing add up to strong, some or weak; fingerprints the site can't check add nothing", () => {
  assert.equal(sureness(stats({people:2})), null);
  assert.equal(sureness(stats({people:12, n:12, spanHours:1})).level, "strong");
  assert.equal(sureness(stats({people:3, n:3, spanHours:0})).level, "some");
  const weak = sureness(stats({people:3, n:3, spanHours:null, timed:false, spanDays:9}));
  assert.equal(weak.level, "weak");
  assert.equal(weak.why, "3 people, spread over 9 days.");
  assert.equal(sureness(stats({people:4, n:4, spanHours:5})).why, "4 people, all within 6 hours.");
  // Every price sent with a screenshot fingerprint: still the same level and the same words.
  for (const extra of [{people:6, n:6, spanHours:40}, {people:12, n:12, spanHours:null, timed:false, spanDays:1}])
    assert.deepEqual(sureness(stats({...extra, proof:extra.n})), sureness(stats({...extra, proof:0})));
  assert.equal(sureness(stats({people:6, n:6, spanHours:40, proof:6})).level, "weak");
});

test("links, shared text and typed words become a store, an item number, item words and a price", () => {
  assert.deepEqual(readLink("https://www.amazon.com/Sony-WH-1000XM5-Canceling-Headphones/dp/B09XS7JWHH/ref=sr_1_1?keywords=x"),
    {provider:"Amazon", site:"Amazon", code:"B09XS7JWHH", name:"Sony WH 1000XM5 Canceling Headphones"});
  assert.equal(readLink("https://www.walmart.com/ip/Apple-AirPods-Pro-2nd-Generation/1752657021").code, "1752657021");
  assert.equal(readLink("https://www.target.com/p/apple-airpods-pro-2nd-generation/-/A-85978612").code, "85978612");
  assert.equal(readLink("https://www.bestbuy.com/site/apple-airpods-pro-2/6447382.p?skuId=6447382").code, "6447382");
  assert.deepEqual(readLink("https://shop.example.org/item?sku=AB-1234"), {provider:"", site:"shop.example.org", code:"AB-1234", name:""});
  assert.equal(readLink("not a link"), null);
  const shared = readWhat("My Example Ride App trip $36.50 https://www.rideapp.example/ride");
  assert.equal(shared.provider, "Example Ride App");
  assert.equal(shared.cents, 3650);
  const typed = readWhat("Example Grocer eggs $4.99");
  assert.deepEqual([typed.provider, typed.cents, typed.words], ["Example Grocer", 499, "Example Grocer eggs"]);
  assert.deepEqual(searchPlan(typed), ["Example Grocer eggs", "Example Grocer", "eggs"]);
  assert.deepEqual(searchPlan(readWhat("example ride app to the airport")), ["example ride app to the airport", "example ride app airport", "Example Ride App", "airport"]);
  // A short one-word store name is read too. It is a real store, so no price is written beside it.
  assert.deepEqual(searchPlan(readWhat("uber to the airport")), ["uber to the airport", "uber airport", "Uber", "airport"]);
  assert.deepEqual(searchPlan(readWhat("https://www.amazon.com/Sony-WH-1000XM5-Headphones/dp/B09XS7JWHH")),
    ["B09XS7JWHH", "Sony WH 1000XM5 Headphones", "Amazon"]);
  assert.equal(readMoney("$1,234.5"), 123450);
  assert.equal(readMoney("36"), 3600);
  assert.equal(readMoney("3x"), null);
  assert.equal(pairWords("signed-out", 3600, 3100, usd), "Signed in: $36. Signed out: $31. Signed out was $5 lower.");
});

test("a price typed or shared is never left in the search words", () => {
  for (const [text, cents] of [["Example Ride App to the airport 36.50", 3650], ["Total: 36.50 USD Example Ride App", 3650], ["Example Cab App ride 36 dollars", 3600],
    ["Example Ride App $36", 3600], ["USD 1,234.50 laptop", 123450], ["Example Ride App €36", null], ["£20 lunch", null]]) {
    const what = readWhat(text);
    assert.equal(what.cents, cents, text);
    for (const q of searchPlan(what)) assert.doesNotMatch(q, /\d/, text + " searched " + q);
  }
  // Sizes and model numbers without money words stay searchable.
  assert.equal(readWhat("ground beef 2 pounds").words, "ground beef 2 pounds");
  assert.equal(readWhat("iPhone 15 128GB").words, "iPhone 15 128GB");
  // Shared text is read for the store, link and price only: no order numbers, names or addresses are searched.
  const shared = readWhat("Order #123-4567 for Pat Doe, 12 Elm St. Example Ride App total $36.50", {shared:true});
  assert.deepEqual([shared.provider, shared.cents, shared.words], ["Example Ride App", 3650, ""]);
  assert.deepEqual(searchPlan(shared), ["Example Ride App"]);
  assert.deepEqual(searchPlan(readWhat("Pat's order 555-1212", {shared:true})), []);
});

function fixture(t) {
  const DB = localDatabase(":memory:");
  t.after(() => DB.close());
  return async function call(path, owner, body, params = {}) {
    const headers = {"content-type":"application/json", origin:"https://pricewitness.test"};
    if (owner) headers["x-pw-device"] = deviceKey(owner);
    const req = new Request("https://pricewitness.test" + path + "?" + new URLSearchParams(params), {headers, method:body ? "POST" : "GET", body:body ? JSON.stringify(body) : undefined});
    const response = await worker.fetch(req, {DB});
    return {status:response.status, ...await response.json()};
  };
}
const today = () => new Date().toISOString().slice(0, 10);

test("the answer read returns only other people's prices, never the viewer's own", async t => {
  const call = fixture(t);
  const add = (owner, key, cents, seen = today(), context = "", alias = "") => call("/api/community", owner, {action:"quote", key, title:"Dozen eggs", merchant:"Test Grocer",
    category:"Groceries", variant:"Large, grade A, 12 count", currency:"USD", alias, quotes:[{cents, context, seen}]});
  // One-tap reports may leave the details blank.
  const {thread, status} = await add("me", "mine", 9900);
  assert.equal(status, 200);
  for (const [i, cents] of [399, 449, 429].entries()) await add("other-" + i, "k" + i, cents);
  await add("old", "old", 100, new Date(Date.now() - 45 * 86400000).toISOString().slice(0, 10));
  const mine = (await call("/api/community", "me", null, {mode:"answer", id:thread})).answer;
  assert.deepEqual([mine.n, mine.people, mine.low, mine.high], [3, 3, 399, 449]);
  assert.equal(mine.scope.kind, "recent");
  assert.equal(mine.timed, false);
  assert.equal(mine.spanDays, 1);
  assert.ok(!JSON.stringify(mine).includes("other-0"));
  // A visitor sees the $99 too, but it is far from the others (over 3 times the middle), so the answer leaves it out.
  const visitor = (await call("/api/community", "", null, {mode:"answer", id:thread})).answer;
  assert.deepEqual([visitor.n, visitor.farOff, visitor.high], [3, 1, 449]);
  assert.equal((await call("/api/community", "", null, {mode:"answer", id:"missing"})).status, 404);
  const example = (await call("/api/community", "", null, {mode:"answer", id:"example-ride"})).answer;
  assert.ok(example.examples);
  assert.equal(example.scope.kind, "example");
  // Separate adds with fresh keys are all kept, so a second double-check pair is never dropped.
  await add("me", "pair-1", 500);
  await add("me", "pair-2", 600);
  const item = (await call("/api/community", "me", null, {mode:"item", id:thread})).item;
  assert.equal(item.quotes.filter(q => q.own).length, 3);
  assert.ok(item.quotes.filter(q => q.own).every(q => q.alias === "Anonymous shopper"));
  // One person adding many prices still counts once, with their newest price.
  for (let i = 0; i < 12; i++) await add("repeater", "r" + i, 460 + i);
  const after = (await call("/api/community", "me", null, {mode:"answer", id:thread})).answer;
  assert.deepEqual([after.n, after.people, after.high], [4, 4, 471]);
});

test("ride answers gather the same offer from nearby windows and round other people's times", async t => {
  const call = fixture(t);
  const spec = {provider:"Example Ride App", offer:"Example ride", variant:"Uptown to the airport", fulfillment:"On demand", originZip:"28202", destinationZip:"28208"};
  const ride = (owner, minutesAgo, cents, extra = {}) => call("/api/feeds", owner, {action:"publish", spec:{...spec, ...extra}, context:"",
    eventId:"e-" + owner, cents, observedAt:new Date(Date.now() - minutesAgo * 60000).toISOString()});
  const latest = await ride("a", 10, 3600);
  assert.equal(latest.status, 200);
  await ride("b", 50, 2900, {offer:"example RIDE "});
  await ride("c", 100, 3000);
  await ride("d", 200, 1000);
  await ride("e", 20, 5000, {destinationZip:"28209"});
  const {answer} = await call("/api/community", "a", null, {mode:"answer", id:latest.thread});
  assert.equal(answer.scope.kind, "window");
  assert.deepEqual([answer.n, answer.people, answer.low, answer.high], [2, 2, 2900, 3000]);
  assert.equal(answer.spanHours, null);
  const visitor = (await call("/api/community", "", null, {mode:"answer", id:latest.thread})).answer;
  assert.equal(visitor.people, 3);
  // Timing uses clock hours only, the same detail anyone can see for each price.
  assert.ok([1, 2].includes(visitor.spanHours));
  assert.equal(visitor.spanMinutes, undefined);
  assert.match(visitor.earliest, /T\d\d:00:00\.000Z$/);
});

test("a store the site doesn't know: the plan drops it, never searches a size alone, and stops at 8", () => {
  const plan = searchPlan(readWhat("Example Bakery oat milk 64 oz"));
  assert.deepEqual(plan, ["Example Bakery oat milk 64 oz", "example bakery oat milk", "bakery oat milk 64 oz", "bakery oat milk", "oat milk 64 oz", "oat milk", "example", "bakery"]);
  assert.ok(plan.every(q => !/^(\d\S*|oz|lb|count)$/.test(q)), plan.join(" | "));
  // With words that are all sizes and counts, nothing is searched on its own.
  assert.ok(searchPlan(readWhat("Example Bakery 12 pack 64 oz")).every(q => !/^(\d\S*|oz|pack)$/.test(q)));
  assert.ok(searchPlan(readWhat("Example Bakery oat milk 64 oz extra words that make a very long list of searches")).length <= 8);
});

test("matches holding more of the shopper's words come first", () => {
  const headphones = {id:"h", title:"Example headphones", merchant:"Example Marketplace", variant:"Over-ear", market:""};
  const oat = {id:"o", title:"Oat milk", merchant:"Example Bakery", variant:"64 oz", market:""};
  assert.deepEqual(rankMatches([headphones, oat], readWhat("Example Bakery oat milk 64 oz")).map(t => t.id), ["o", "h"]);
  // Equal scores keep the server's order.
  const first = {id:"1", title:"Oat milk", merchant:"Example Bakery", variant:"", market:""}, second = {id:"2", title:"Oat milk", merchant:"Example Dairy Stand", variant:"", market:""};
  assert.deepEqual(rankMatches([first, second], readWhat("oat milk")).map(t => t.id), ["1", "2"]);
  assert.deepEqual(rankMatches([second, first], readWhat("oat milk")).map(t => t.id), ["2", "1"]);
  // A link has no words, so the rows come back as they were.
  const rows = [headphones, oat];
  assert.equal(rankMatches(rows, readWhat("https://www.amazon.com/Sony-WH-1000XM5-Headphones/dp/B09XS7JWHH")), rows);
});

test("typing store, item and size finds the item", async t => {
  const call = fixture(t);
  const add = (owner, key, merchant, title) => call("/api/community", owner, {action:"quote", key, title, merchant, category:"Groceries", variant:"", currency:"USD", alias:"",
    quotes:[{cents:499, context:"", seen:today()}]});
  const bakery = await add("a", "a-1", "Example Bakery", "Oat milk");
  assert.equal(bakery.status, 200);
  const dairy = await add("b", "b-1", "Example Dairy Stand", "Oat milk, 64 oz");
  assert.equal(dairy.status, 200);
  // The same steps as check.js: each search of the plan in turn, the first with results wins, the best match first.
  const find = async text => {
    const what = readWhat(text);
    for (const q of searchPlan(what)) {
      const {threads} = await call("/api/community", "viewer", null, {mode:"board", view:"feed", category:"All", q, sort:"newest", offset:0});
      const usable = threads.filter(item => !item.examples);
      if (usable.length) return rankMatches(usable, what)[0];
    }
    return null;
  };
  assert.equal((await find("Example Bakery oat milk 64 oz")).id, bakery.thread);
  assert.equal((await find("Example Bakery oat milk")).id, bakery.thread);
  assert.equal((await find("Example Dairy Stand oat milk 64 oz")).id, dairy.thread);
  // Even when only a single word finds anything, the item with more of the words is first.
  assert.equal((await find("Example Bakery oat milk half gallon")).id, bakery.thread);
});

test("not enough yet says how many of the prices are the shopper's own", () => {
  const thing = thingFor("Rides");
  const none = answerWords(stats({people:0, n:0, mine:2, scope:{kind:"recent", days:30}}), 3600, usd);
  assert.equal(none.detail, "No one else has added a price for this in the last 30 days. Your 2 prices aren't counted: the check compares yours with other people's. " +
    "An answer needs prices from at least 3 other people. Ask a friend to check the same " + thing + " and add their price.");
  const one = answerWords(stats({people:1, n:1, low:2800, high:2800, mine:1}), 3600, usd);
  assert.equal(one.detail, "Only 1 other person added a price in the last 2 hours. They saw $28. Your price isn't counted: the check compares yours with other people's. " +
    "An answer needs prices from at least 3 other people. Ask a friend to check the same " + thing + " and add their price.");
  // With none of their own, nothing is said about "your" prices, and the old "10 seconds" promise is gone.
  const bare = answerWords(stats({people:0, n:0, mine:0, scope:{kind:"recent", days:30}}), 3600, usd);
  assert.ok(!bare.detail.includes("Your ") && !bare.detail.includes("10 seconds"), bare.detail);
});

test("the price check read says how many of the viewer's own prices are in it, and nothing more about them", async t => {
  const call = fixture(t);
  const add = (owner, key, amounts) => call("/api/community", owner, {action:"quote", key, title:"Example kettle", merchant:"Example Marketplace", category:"Retail",
    variant:"1.7 litre", currency:"USD", alias:"", quotes:amounts.map(cents => ({cents, context:"", seen:today()}))});
  const first = await add("me", "m-1", [98765, 43210]);
  assert.equal(first.status, 200);
  assert.equal((await add("x", "x-1", [3333])).status, 200);
  const read = owner => call("/api/community", owner, null, {mode:"answer", id:first.thread});
  const mine = await read("me");
  assert.equal(mine.answer.mine, 2);
  assert.equal((await read("x")).answer.mine, 1);
  assert.equal((await read("")).answer.mine, 0);
  // Their own amounts never come back: only how many.
  const text = JSON.stringify(mine);
  assert.ok(!text.includes("98765") && !text.includes("43210"), text);
  const example = (await call("/api/community", "me", null, {mode:"answer", id:"example-headphones"})).answer;
  assert.ok(!("mine" in example));
});
