// Checks on the built pages and settings for the invite-only opening (what the pages say and which switches are set).
import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync, existsSync} from "node:fs";
import siteWorker from "../dist/server/index.js";
import {localDatabase} from "../scripts/local-database.mjs";
import {needsNote} from "../public/device.js";

const built = name => readFileSync(new URL("../dist/static/" + name, import.meta.url), "utf8");

test("home has an Add a price button, and adding says Adding…", () => {
  const index = built("index.html"), app = built("app.js"), check = built("check.js"), panel = built("feed-panel.js");
  assert.ok(index.includes('data-act="add-price"') && index.includes("Saw a price? Add it so others can compare."));
  assert.ok(app.includes('case "add-price"') && app.includes("addTo:t=>share(t,true)"));
  assert.ok(check.includes("Find the item first, so your price joins other people's.") && check.includes("Yours will be the first price there."));
  assert.ok(!check.includes("shown without your name"));
  for (const [name, text] of [["check.js", check], ["app.js", app], ["feed-panel.js", panel]]) assert.ok(text.includes("Adding…"), name);
});

test("Connect an app is hidden: footer, You page, item page and store list", () => {
  const index = built("index.html"), app = built("app.js"), panel = built("feed-panel.js");
  assert.ok(index.includes('data-act="feeds" data-apps hidden'));
  assert.ok(panel.includes("export const APPS_SHOWN = false"));
  assert.ok(/import\s*\{[^}]*APPS_SHOWN[^}]*\}\s*from\s*"\.\/feed-panel\.js"/.test(app));
  assert.ok(app.includes("if(APPS_SHOWN)for(const el of document.querySelectorAll(\"[data-apps]\"))el.hidden=false;"));
  assert.ok(app.includes("APPS_SHOWN&&t.offer_spec"));
  assert.ok(panel.includes("Pick the store or app where you saw the price."));
});

test("the privacy box and methods say what can and can't be removed, and that Cloudflare's sign-in sees email addresses", () => {
  const app = built("app.js"), methods = built("methods.html");
  for (const text of ["can’t be taken back", "Cloudflare’s sign-in", "deletes the store, item and ZIP codes it saved"]) assert.ok(app.includes(text), text);
  assert.ok(!app.includes("so you can see and remove them"));
  assert.ok(methods.includes("Never collected by PriceWitness:") && methods.includes("Invite-only sign-in."));
  assert.ok(!methods.includes("<strong>Never collected:</strong> names, email addresses"));
  assert.ok(methods.includes("Disconnecting an app deletes the store, item and ZIP codes it saved."));
  assert.ok(methods.includes("Cloudflare also keeps the site's error notes for 7 days"));
});

test("the house rules page is built, served at /rules and linked from home, methods and the first-add note", async t => {
  assert.ok(existsSync(new URL("../dist/static/rules.html", import.meta.url)));
  const DB = localDatabase(":memory:"); t.after(() => DB.close());
  const response = await siteWorker.fetch(new Request("https://example.test/rules"), {DB});
  assert.equal(response.status, 200);
  assert.ok((response.headers.get("content-type") || "").startsWith("text/html"));
  const page = await response.text();
  for (const text of ["price_witness@outlook.com", "Please ask before copying the data in bulk.", "run by its founder"]) assert.ok(page.includes(text), text);
  for (const name of ["index.html", "methods.html", "device.js"]) assert.ok(built(name).includes('href="/rules"'), name);
  assert.ok(built("app.js").includes('<a href="/rules">The full house rules</a>'));
});

test("the first public add asks for the note once; saves, likes and reports never do", () => {
  const body = action => JSON.stringify({action, thread: "x"});
  for (const action of ["quote", "comment", "publish"]) {
    assert.equal(needsNote(body(action), ""), true, action);
    assert.equal(needsNote(body(action), undefined), true, action);
    assert.equal(needsNote(body(action), "2026-12-18"), false, action);
  }
  for (const action of ["save", "like", "report-comment", "speak", "connect", "disconnect"]) assert.equal(needsNote(body(action), ""), false, action);
  for (const odd of ["not json", "", undefined, "null", "5", "[]"]) assert.equal(needsNote(odd, ""), false, String(odd));
});

test("wrangler.jsonc keeps placeholders, turns on error notes without request details, and keeps apps off", () => {
  // Every comment in the file is on its own line, so dropping those lines leaves plain JSON.
  const text = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
  const config = JSON.parse(text.split(/\r?\n/).filter(line => !line.trim().startsWith("//")).join("\n"));
  assert.deepEqual(config.observability, {enabled: true, logs: {invocation_logs: false}});
  assert.equal(config.d1_databases[0].database_id, "REPLACE_WITH_DATABASE_ID");
  for (const name of ["TURNSTILE_SITE_KEY", "OWNER_EMAILS", "ACCESS_TEAM", "ACCESS_AUD"]) assert.equal(config.vars[name], "", name);
  assert.equal(config.vars.CONNECT_APPS, "no");
});
