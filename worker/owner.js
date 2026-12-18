// The site's owner: remove a price, a comment or a whole item, and show again a comment hidden by reports.
// Every invited person passes the same Cloudflare Access sign-in, so the sign-in alone can't tell the owner apart.
// Access signs a token for each visit (header Cf-Access-Jwt-Assertion, or the CF_Authorization cookie). The owner
// is a visitor whose token is signed by the Access team ACCESS_TEAM, is for the application ACCESS_AUD, has not
// expired, and names an email in OWNER_EMAILS. With a setting missing, or no Access in front of the site, nobody
// is the owner. The page is public/owner.html; README.md, "Owner tools", says how to set it up.
const fromBase64url = text => Uint8Array.from(atob(text.replace(/-/g,"+").replace(/_/g,"/").padEnd(Math.ceil(text.length/4)*4,"=")), c => c.charCodeAt(0));
const readPart = text => JSON.parse(new TextDecoder().decode(fromBase64url(text)));
// Access's public keys: fetched at most once an hour, or again when a token names a key not seen yet.
let accessKeys = null;
async function accessKey(team, kid) {
  if (!accessKeys || accessKeys.team !== team || Date.now() - accessKeys.at > 3600000 || !accessKeys.keys.some(k => k.kid === kid)) {
    const response = await fetch("https://" + team + "/cdn-cgi/access/certs");
    if (!response.ok) return null;
    accessKeys = {team, at: Date.now(), keys: (await response.json()).keys || []};
  }
  return accessKeys.keys.find(k => k.kid === kid) || null;
}
export async function ownerEmail(request, env) {
  // The local preview only: no ASSETS binding, opened at 127.0.0.1, and PW_OWNER_LOCAL=yes (scripts/preview.mjs).
  if (env.OWNER_LOCAL === "yes" && !env.ASSETS && new URL(request.url).hostname === "127.0.0.1") return "local preview";
  const owners = String(env.OWNER_EMAILS || "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
  const team = String(env.ACCESS_TEAM || "").trim().toLowerCase(), aud = String(env.ACCESS_AUD || "").trim();
  if (!owners.length || !aud || !/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(team)) return "";
  const cookie = /(?:^|;\s*)CF_Authorization=([^;]+)/.exec(request.headers.get("cookie") || "");
  const token = request.headers.get("cf-access-jwt-assertion") || cookie?.[1] || "";
  const parts = token.split(".");
  if (parts.length !== 3 || token.length > 8192) return "";
  try {
    const header = readPart(parts[0]), claims = readPart(parts[1]);
    if (header.alg !== "RS256" || typeof header.kid !== "string") return "";
    const jwk = await accessKey(team, header.kid);
    if (!jwk) return "";
    const key = await crypto.subtle.importKey("jwk", {kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256"}, {name: "RSASSA-PKCS1-v1_5", hash: "SHA-256"}, false, ["verify"]);
    const signed = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, fromBase64url(parts[2]), new TextEncoder().encode(parts[0] + "." + parts[1]));
    const now = Date.now() / 1000, auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!signed || claims.iss !== "https://" + team || !auds.includes(aud) || !(claims.exp > now) || (claims.nbf != null && claims.nbf > now + 60)) return "";
    const email = typeof claims.email === "string" ? claims.email.trim().toLowerCase() : "";
    return owners.includes(email) ? email : "";
  } catch { return ""; }
}
// The owner's three lists, the newest 100 of each (hidden comments first). Times are to the hour, and no device
// code or fingerprint of one is ever returned.
async function ownerLists(db) {
  const [prices, comments, items] = await db.batch([
    db.prepare(`SELECT o.id,o.thread,t.title,t.merchant,t.currency,o.cents,o.alias,o.seen,o.received_at FROM observations o JOIN threads t ON t.id=o.thread
      ORDER BY COALESCE(o.received_at,'') DESC,o.rowid DESC LIMIT 100`),
    db.prepare(`SELECT c.id,c.thread,t.title,c.alias,c.body,c.created,(SELECT COUNT(*) FROM comment_reports r WHERE r.comment=c.id) AS reports FROM comments c
      LEFT JOIN threads t ON t.id=c.thread ORDER BY (reports>=?) DESC,c.created DESC,c.id DESC LIMIT 100`).bind(HIDE_AFTER_REPORTS),
    db.prepare(`SELECT t.id,t.title,t.merchant,t.created,(SELECT COUNT(*) FROM observations o WHERE o.thread=t.id) AS prices,
      (SELECT COUNT(*) FROM comments c WHERE c.thread=t.id) AS comments FROM threads t ORDER BY t.created DESC,t.id DESC LIMIT 100`)
  ]);
  return {
    prices: prices.results.map(r => ({id: r.id, thread: r.thread, title: r.title, merchant: r.merchant, currency: r.currency, cents: r.cents, alias: r.alias, seen: r.seen,
      hour: r.received_at ? hourStart(r.received_at) : null})),
    comments: comments.results.map(r => ({id: r.id, thread: r.thread, title: r.title || examples.find(e => e.id === r.thread)?.title || "Removed item", alias: r.alias, body: r.body,
      hour: hourStart(r.created), reports: r.reports, hidden: r.reports >= HIDE_AFTER_REPORTS})),
    items: items.results.map(r => ({id: r.id, title: r.title, merchant: r.merchant, hour: hourStart(r.created), prices: r.prices, comments: r.comments}))
  };
}
// GET lists what the owner can remove. POST {action, id} removes or shows again, and always answers {} (removals are
// idempotent). Written like communityApi in api.js: same origin, JSON and size checks, same messages.
export async function ownerApi(request, env) {
  try {
    if (request.method !== "GET" && request.method !== "POST") return json({error: "Method unavailable."}, 405);
    if (!await ownerEmail(request, env)) return json({error: "This page is only for the site's owner."}, 403);
    if (request.method === "GET") return json(await ownerLists(env.DB));
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) return json({error: "Request origin could not be verified."}, 403);
    if (!request.headers.get("content-type")?.includes("application/json")) return json({error: "JSON required."}, 415);
    const raw = await request.text(); if (raw.length > 8192) return json({error: "This entry is too long."}, 413);
    let b; try { b = JSON.parse(raw); } catch { return json({error: "Invalid request."}, 400); }
    if (!b || Array.isArray(b) || typeof b !== "object") return json({error: "Invalid request."}, 400);
    const id = identifier(b.id), db = env.DB;
    if (b.action === "remove-price") {
      await db.batch([clearOldNotes(db), removalNotes(db, "price", "id=?", [id]), db.prepare("DELETE FROM observations WHERE id=?").bind(id)]);
    } else if (b.action === "remove-comment") {
      await db.batch([clearOldNotes(db), removalNotes(db, "comment", "id=?", [id]),
        db.prepare("DELETE FROM comment_reports WHERE comment=?").bind(id), db.prepare("DELETE FROM comments WHERE id=?").bind(id)]);
    } else if (b.action === "show-comment") {
      await db.prepare("DELETE FROM comment_reports WHERE comment=?").bind(id).run();
    } else if (b.action === "remove-item") {
      if (examples.some(e => e.id === id)) throw new InputError("Examples are part of the site's code and can't be removed here.");
      // Receipts (local_price_events) and the fingerprint list (evidence_log) stay: a receipt stops a resent app
      // event from bringing a price back, and a removed price's fingerprint stays in the daily list, as with any removal.
      await db.batch([clearOldNotes(db), removalNotes(db, "price", "thread=?", [id]), removalNotes(db, "comment", "thread=?", [id]),
        db.prepare("DELETE FROM comment_reports WHERE comment IN (SELECT id FROM comments WHERE thread=?)").bind(id),
        db.prepare("DELETE FROM comments WHERE thread=?").bind(id), db.prepare("DELETE FROM reactions WHERE thread=?").bind(id),
        db.prepare("DELETE FROM observations WHERE thread=?").bind(id), db.prepare("DELETE FROM threads WHERE id=?").bind(id)]);
    } else {
      throw new InputError("Unknown action.");
    }
    return json({});
  } catch (e) {
    if (e instanceof InputError) return json({error: e.message}, e.status);
    console.error("Owner request failed", e?.name);
    return json({error: "The owner tools are temporarily unavailable. Please try again."}, 503);
  }
}
