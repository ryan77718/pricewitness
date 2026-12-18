// The owner's page (/owner): lists what can be removed and sends each removal to /api/owner (worker/owner.js).
// Only the site's owner gets the lists; everyone else is told this page is not for them.
import {price} from "./data.js";
const $ = selector => document.querySelector(selector);
const h = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const when = hour => hour ? new Date(hour).toLocaleString([], {dateStyle:"medium", timeStyle:"short"}) : "";
const plural = (n, word) => n + " " + word + (n === 1 ? "" : "s");
const status = $("#owner-status");
let lists = {prices:[], comments:[], items:[]};

async function load() {
  let response, data = {};
  try {
    response = await fetch("/api/owner", {cache:"no-store"});
    data = await response.json().catch(() => ({}));
  } catch {
    status.textContent = "Couldn't load. Try again.";
    return;
  }
  if (response.status === 403) {
    status.innerHTML = "This page is only for the site's owner. <a href=\"/\">Back to prices</a>";
    return false;
  }
  if (!response.ok) {
    status.textContent = data.error || "Couldn't load. Try again.";
    return false;
  }
  lists = data;
  $("#owner-lists").hidden = false;
  draw();
  return true;
}
function row(text, buttons) {
  return "<div class=\"owner-row\"><div>" + text + "</div><div class=\"detail-tools\">" + buttons + "</div></div>";
}
const button = (action, id, label, extra = "") => "<button type=\"button\" class=\"small-btn\" data-owner=\"" + action + "\" data-id=\"" + h(id) + "\"" + extra + ">" + label + "</button>";
function draw() {
  $("#owner-comments").innerHTML = lists.comments.map(c => row(
    "<strong>" + h(c.title) + "</strong> · " + h(c.alias) + " · " + h(when(c.hour)) + "<p>" + h(c.body) + "</p>" +
      (c.reports > 0 ? "<small>" + (c.hidden ? "Hidden · " + plural(c.reports, "report") : plural(c.reports, "report")) + "</small>" : ""),
    (c.hidden ? button("show-comment", c.id, "Show again") : "") + button("remove-comment", c.id, "Remove"))).join("") || "<p class=\"muted\">Nothing here.</p>";
  $("#owner-prices").innerHTML = lists.prices.map(p => row(
    "<strong>" + h(p.title) + "</strong> · " + h(p.merchant) + "<br><small>" + h(price(p.cents, p.currency)) + " · " + h(p.alias) + " · seen " + h(p.seen) +
      (p.hour ? " · added " + h(when(p.hour)) : "") + " · ID " + h(p.id.slice(0, 10)) + "</small>",
    button("remove-price", p.id, "Remove"))).join("") || "<p class=\"muted\">Nothing here.</p>";
  $("#owner-items").innerHTML = lists.items.map(t => row(
    "<strong>" + h(t.title) + "</strong> · " + h(t.merchant) + "<br><small>" + plural(t.prices, "price") + " · " + plural(t.comments, "comment") + " · started " + h(when(t.hour)) + "</small>",
    button("remove-item", t.id, "Remove item", " data-prices=\"" + t.prices + "\" data-comments=\"" + t.comments + "\""))).join("") || "<p class=\"muted\">Nothing here.</p>";
  filter();
}
// Typing in Find hides the rows whose text lacks any of the words (case ignored).
function filter() {
  const words = $("#owner-find").value.toLowerCase().split(/\s+/).filter(Boolean);
  for (const el of document.querySelectorAll(".owner-row")) {
    const text = el.textContent.toLowerCase();
    el.hidden = !words.every(word => text.includes(word));
  }
}
const asks = {
  "remove-price": () => "Remove this price for everyone? This can't be undone here.",
  "remove-comment": () => "Remove this comment for everyone? This can't be undone here.",
  "remove-item": el => "Remove this item and its " + plural(Number(el.dataset.prices), "price") + " and " + plural(Number(el.dataset.comments), "comment") + " for everyone? This can't be undone here.",
  "show-comment": () => "Show this comment to everyone again? Its reports are cleared, so people can report it again."
};
document.addEventListener("click", async event => {
  const el = event.target.closest("[data-owner]");
  if (!el) return;
  const action = el.dataset.owner;
  if (!confirm(asks[action](el))) return;
  el.disabled = true;
  try {
    const response = await fetch("/api/owner", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({action, id:el.dataset.id})});
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Couldn't do that. Try again.");
    await load();
    status.textContent = action === "show-comment" ? "Shown again." : "Removed.";
  } catch (error) {
    el.disabled = false;
    status.textContent = error.message || "Couldn't do that. Try again.";
  }
});
$("#owner-find").addEventListener("input", filter);
if (await load()) status.textContent = "";
