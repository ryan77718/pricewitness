// Checks on the built pages and settings for the invite-only opening (what the pages say and which switches are set).
import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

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
