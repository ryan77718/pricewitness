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

// For anything that adds or changes something. Makes the private code if this browser has none yet,
// and runs the person check once if the server asks for it. With {check:false}, a request the server holds
// for the check comes back as it is, without showing the check (for small extras like "I shared it").
export async function send(url, {check = true, ...options} = {}) {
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
