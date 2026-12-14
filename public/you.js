// The private You page: every word, picture and piece of markup in its "Your stickers" section.
// Nothing here touches the page when the file loads, so the tests can import it (like answer.js).
// The server works out which stickers apply each time the page is opened (readYou in worker/read.js) and
// stores nothing; public/methods.html#you gives the rules in plain words.
// The look: stickers sit upright on a plain sheet, and the one hand-drawn mark is the circle round the number
// that mattered. Pictures carry no words; every label and description is written here.

const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

// Only the stickers listed here are ever shown, in this order. An id the page doesn't know is skipped.
export const stickers = {
  "first-price": {src:"/sticker-first-price.png", label:"Your first price", alt:"A smiling price tag with a check mark beside it"},
  "three-shoppers": {src:"/sticker-three-shoppers.png", label:"One of an item's first 3 shoppers", alt:"Three smiling shopping bags side by side"}
};
export const words = {
  heading: "Your stickers",
  introSome: "Thank-you stickers for what your prices do on the site. Only you can see them.",
  introNone: "Thank-you stickers for what your prices do on the site will show up here. Only you can see them.",
  empty: "No prices on the site are linked to this browser right now.",
  emptyButton: "Check a price",
  note: "This page lives in this browser. If you clear this site's data or switch devices, it starts fresh.",
  loading: "Loading your stickers…",
  failed: "Your stickers couldn't load.",
  retry: "Try again"
};

// The circled number is real text; the circle is drawn behind it in CSS, so the sentence reads normally aloud.
const circled = n => '<span class="mk-circle">' + n + "</span>";
// The item's name, typed by a shopper, shown as a link that opens the item.
function itemLink(did) {
  const title = esc(did.title);
  return /^[a-zA-Z0-9-]{1,100}$/.test(did.item) ? `<a href="/?item=${did.item}" data-act="detail" data-id="${did.item}">${title}</a>` : title;
}
// One sentence about the shopper's newest price (of their prices that are not copies, the one the site received
// most recently), or "" when there is nothing to say. Each sentence is read against the records as they are now, so
// none says what a price once did. A number is circled only when it is the count of shoppers that mattered: never a
// price, a gap or a count of prices. `withCopy` is true when the line about a copy shows too: a price was added after
// the newest one, so the thank-you sentence says which price it means.
export function didSentence(did, withCopy = false) {
  if (!did || typeof did.title !== "string" || !did.title.trim() || typeof did.item !== "string") return "";
  const item = itemLink(did);
  if (did.kind === "reached") return `You are one of the first ${circled(3)} shoppers with a price on ${item} right now. An item's totals for how people checked can show once it has that many.`;
  if (did.kind === "short" && (did.needed === 1 || did.needed === 2))
    return `${item} needs ${circled(did.needed)} more ${did.needed === 1 ? "shopper" : "shoppers"} before its totals for how people checked can show.`;
  if (withCopy) return `Your newest price that counts toward a sticker is on ${item}. Thank you for adding it.`;
  return `Your newest price is on ${item}. Thank you for adding it.`;
}
// One line about the shopper's most recently added price that is still on the site, when it is a copy of another
// shopper's proof, or "". A price added later and then removed is not remembered, so the line never says which
// price the shopper added last of all.
// It counts toward no sticker, so there is no circle.
export function copySentence(copy) {
  if (!copy || typeof copy.title !== "string" || !copy.title.trim() || typeof copy.item !== "string") return "";
  return `Your most recently added price still on the site, on ${itemLink(copy)}, came with the same proof another shopper had already sent, so it doesn't count toward a sticker.`;
}

// The section once the server has answered. `you` is {stickers:[ids], did}, with `copy` as well only when the price
// added most recently is a copy. With no stickers there is no sheet at all: an empty sheet would look like slots
// waiting to be filled. The sentence and the line about a copy share one box, the sentence first.
// A shopper whose only prices are copies has no stickers and the line about a copy: no sheet, and not the "no prices" line.
export function youSection(you) {
  const sent = Array.isArray(you?.stickers) ? you.stickers : [];
  const shown = Object.keys(stickers).filter(id => sent.includes(id));
  const copyLine = copySentence(you?.copy);
  const sentence = [didSentence(you?.did, !!copyLine), copyLine].filter(Boolean).join(" ");
  const hasPrice = shown.length > 0 || !!sentence;
  const figures = shown.map(id => {
    const s = stickers[id];
    return `<figure class="you-sticker"><img src="${s.src}" alt="${esc(s.alt)}" width="96" height="96"><figcaption>${esc(s.label)}</figcaption></figure>`;
  }).join("");
  return `<p class="side-sub you-intro">${esc(shown.length ? words.introSome : words.introNone)}</p>` +
    (shown.length ? `<div class="you-sheet"><div class="you-stickers">${figures}</div></div>` : "") +
    (sentence ? `<p class="side-sub you-did">${sentence}</p>` : "") +
    (hasPrice ? `<p class="form-note you-note">${esc(words.note)}</p>` :
      `<p class="side-sub">${esc(words.empty)}</p><div class="detail-tools"><button type="button" data-act="check" class="small-btn">${esc(words.emptyButton)}</button></div>`);
}
export const youLoading = () => `<p class="side-sub">${esc(words.loading)}</p>`;
// "Try again" reads the stickers again and refills only this section (retryYou in app.js); the rest of the dialog,
// including a name being typed, is left alone.
export const youFailed = () => `<p class="side-sub">${esc(words.failed)} <button type="button" data-act="you-retry" class="text-btn">${esc(words.retry)}</button></p>`;
// The heading and the place the section is filled in. The dialog shows this at once, with the loading words.
// The section can take keyboard focus (tabindex -1), so focus has somewhere to go when "Try again" is replaced.
export const youBlock = inner => `<h3>${esc(words.heading)}</h3><div id="you-stickers" tabindex="-1" aria-live="polite">${inner}</div>`;
