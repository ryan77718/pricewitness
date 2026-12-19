// The phone share helper and the app manifest load behind a sign-in (Cloudflare Access), and the server never reads a share.
import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import siteWorker from "../dist/server/index.js";
import {providerDirectory} from "../companion/providers.js";

const built = name => readFileSync(new URL("../dist/static/" + name, import.meta.url), "utf8");

test("the share helper is one classic script that reads a share on the phone", async () => {
  const code = built("share-worker.js");
  assert.doesNotMatch(code, /^\s*(import|export)\s/m);
  const listeners = {};
  const self = {addEventListener: (type, listener) => { listeners[type] = listener; }, location: new URL("https://pricewitness.test/share-worker.js")};
  vm.runInNewContext(code, {self, URL, URLSearchParams, Request, Response});
  assert.equal(typeof listeners.fetch, "function");
  const share = async fields => {
    let answer = null;
    listeners.fetch({request: new Request("https://pricewitness.test/share-price", {method: "POST", body: new URLSearchParams(fields)}), respondWith: p => { answer = p; }});
    const res = await answer;
    assert.equal(res.status, 303);
    return new URL(res.headers.get("location"));
  };
  const priced = await share({title: "A private order", text: "$12.45 · 123 Test St"});
  assert.equal(priced.hash, "#share=1&cents=1245");
  assert.equal(priced.search, "");
  // A long share is read in part on the phone, never refused with a bare error page.
  assert.equal((await share({text: "$12.45 " + "x".repeat(9000)})).hash, "#share=1&cents=1245");
  // A store from the site's own list, shared as a link with no price (no real store name beside a made-up price).
  const [store, [, domain]] = Object.entries(providerDirectory)[0];
  assert.equal(new URLSearchParams((await share({url: "https://www." + domain + "/p/private?order=secret"})).hash.slice(1)).get("provider"), store);
  let handled = false;
  listeners.fetch({request: new Request("https://pricewitness.test/"), respondWith: () => { handled = true; }});
  assert.equal(handled, false);
});

test("pages ask for the app manifest and register the share helper with the sign-in cookie", () => {
  assert.ok(built("index.html").includes('<link rel="manifest" href="/app.webmanifest" crossorigin="use-credentials">'));
  const app = built("app.js");
  assert.ok(app.includes('navigator.serviceWorker.register("/share-worker.js").catch('));
  assert.ok(!app.includes('type:"module"'));
});

test("the server never reads a phone share: it opens an empty price check", async () => {
  for (const method of ["POST", "GET"]) {
    const init = method === "POST" ? {method, body: new URLSearchParams({text: "$12.45 at Example Superstore"})} : {method};
    const res = await siteWorker.fetch(new Request("https://pricewitness.test/share-price", init), {});
    assert.equal(res.status, 303, method);
    assert.equal(res.headers.get("location"), "https://pricewitness.test/#share=1", method);
    assert.equal(res.headers.get("cache-control"), "no-store", method);
  }
  const server = readFileSync(new URL("../dist/server/index.js", import.meta.url), "utf8");
  assert.ok(!server.includes("sharedDraft") && !server.includes("shareRedirect"));
});
