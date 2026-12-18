// No account and no email: the first time a shopper adds a price, saves an item, comments or connects an app,
// this browser makes a private random code and keeps it. The code links what they added, so they can see and
// remove it. The server stores only a fingerprint of it (shopperId in worker/api.js).
// Clearing this site's data or using another device starts a new code.
const STORE = "pricewitness-device";

// If the browser won't let the site save anything, the code lasts until the page is closed.
let memoryCode = "";
function savedCode() {
  try {return localStorage.getItem(STORE) || memoryCode;} catch {return memoryCode;}
}
function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  memoryCode = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  try {localStorage.setItem(STORE, memoryCode);} catch {}
  return memoryCode;
}
function codeHeaders(create) {
  const code = savedCode() || (create ? newCode() : "");
  return code ? {"X-PW-Device": code} : {};
}
// True once this browser has made its code, which happens the first time it adds something.
export const hasCode = () => !!savedCode();

// The person check is tied to this device's code, so one passed check can't be spent on another code.
// Cloudflare sees only this short fingerprint, never the code (worker/api.js works out the same value).
async function checkTag(code) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("turnstile:" + code)));
  return Array.from(bytes.slice(0, 16), n => n.toString(16).padStart(2, "0")).join("");
}

// Cloudflare's person check (Turnstile) loads only when the server asks for it: once, the first time a new device
// adds something. Nothing from Cloudflare loads on any other visit.
let checkScript = null;
function loadCheck() {
  checkScript ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.onload = () => resolve(window.turnstile);
    script.onerror = () => {checkScript = null; script.remove(); reject(Error("The person check couldn't load. Check your connection and try again."));};
    document.head.append(script);
  });
  return checkScript;
}
const CHECK_TIME_LIMIT = 2 * 60 * 1000;
async function personCheck(siteKey, code) {
  const [turnstile, cData] = await Promise.all([loadCheck(), checkTag(code)]);
  // Inside an open dialog, so it shows above the page if the check needs a tap.
  const box = document.createElement("div");
  box.className = "person-check";
  box.innerHTML = '<p role="status">One quick check that you’re a person, run by Cloudflare. A new device does this once.</p><div></div>' +
    '<button type="button" class="text-btn">Cancel</button>';
  const dialog = document.querySelector("dialog[open]");
  (dialog || document.body).append(box);
  let widget, timer, watch;
  try {
    return await new Promise((resolve, reject) => {
      const stop = text => reject(Error(text));
      box.querySelector("button").onclick = () => stop("The person check was cancelled, so nothing was added.");
      // Never leaves a button waiting forever: gives up after two minutes, or if the dialog it sits in closes.
      timer = setTimeout(() => stop("The person check took too long. Please try again."), CHECK_TIME_LIMIT);
      watch = setInterval(() => {
        if (!box.isConnected || (dialog && !dialog.open)) stop("The person check was closed, so nothing was added.");
      }, 500);
      widget = turnstile.render(box.children[1], {sitekey: siteKey, cData, callback: resolve,
        "error-callback": () => stop("The person check didn't work. Please try again."),
        "expired-callback": () => stop("The person check timed out. Please try again.")});
    });
  } finally {
    clearTimeout(timer); clearInterval(watch);
    try {if (widget !== undefined) turnstile.remove(widget);} catch {}
    box.remove();
  }
}

// The first time this browser adds something public (a price or a comment), it shows a short note first.
const ACK = "pricewitness-ack", ACK_VERSION = "2026-12-18";
const publicAdds = new Set(["quote", "comment", "publish"]);
export function needsNote(body, saved) {
  let action = ""; try {action = JSON.parse(body).action;} catch {}
  return publicAdds.has(action) && saved !== ACK_VERSION;
}
// If the browser won't let the site save anything, the note shows once until the page is closed.
let memoryNote = "";
function savedNote() {
  try {return localStorage.getItem(ACK) || memoryNote;} catch {return memoryNote;}
}
function saveNote() {
  memoryNote = ACK_VERSION;
  try {localStorage.setItem(ACK, ACK_VERSION);} catch {}
}
// Shown in the open dialog like the person check, so it sits right where the person pressed. "Cancel" adds nothing.
async function acknowledge() {
  const box = document.createElement("div");
  box.className = "person-check ack-note";
  box.setAttribute("role", "group");
  box.setAttribute("aria-labelledby", "ack-title");
  box.innerHTML = '<h3 id="ack-title">Before you add anything</h3><ul>' +
    '<li>Prices, comments and the name you type are public: everyone who can open PriceWitness can see them.</li>' +
    '<li>Don’t post personal details, yours or anyone else’s: no full names, addresses, phone numbers, or order or account numbers.</li>' +
    '<li>The name to show is free text. Anyone can type any name, so a name doesn’t prove who added something.</li>' +
    '<li>Add only prices you really saw.</li></ul>' +
    '<p>You can remove your own prices and comments from this device at any time. <a href="/rules" target="_blank" rel="noopener">House rules</a></p>' +
    '<div class="form-actions"><button type="button" class="small-btn" data-ack="no">Cancel</button><button type="button" class="primary" data-ack="yes">I understand</button></div>';
  (document.querySelector("dialog[open]") || document.body).append(box);
  box.scrollIntoView({block: "nearest"});
  const yes = box.querySelector('[data-ack="yes"]'), dialog = document.querySelector("dialog[open]");
  yes.focus();
  let watch;
  try {
    await new Promise((resolve, reject) => {
      yes.onclick = resolve;
      box.querySelector('[data-ack="no"]').onclick = () => reject(Error("Nothing was added."));
      // Never leaves a button waiting forever if the dialog the note sits in is closed.
      watch = setInterval(() => {
        if (!box.isConnected || (dialog && !dialog.open)) reject(Error("Nothing was added."));
      }, 500);
    });
    saveNote();
  } finally {
    clearInterval(watch);
    box.remove();
  }
}

// For anything that adds or changes something. Makes the private code if this browser has none yet,
// and runs the person check once if the server asks for it. With {check:false}, a request the server holds
// for the check comes back as it is, without showing the check (for small extras like "I shared it").
export async function send(url, {check = true, ...options} = {}) {
  if (needsNote(options.body, savedNote())) await acknowledge();
  const headers = codeHeaders(true);
  const go = extra => fetch(url, {...options, headers: {...options.headers, ...headers, ...extra}});
  const response = await go({});
  if (response.status !== 428 || !check) return response;
  const asked = await response.clone().json().catch(() => ({}));
  if (asked.check !== "turnstile" || !asked.siteKey) return response;
  return go({"X-PW-Check": await personCheck(asked.siteKey, headers["X-PW-Device"])});
}
// For reading. Sends the code only if this browser already has one, so a first visit makes nothing.
export function read(url, options = {}) {
  return fetch(url, {...options, headers: {...options.headers, ...codeHeaders(false)}});
}
