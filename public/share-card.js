// The share card: a picture with the numbers in it, drawn on the shopper's device. It never includes a screenshot,
// an order or trip number, the exact minute, or anything about the shopper. Two sizes: "wide" (1200×630) for link
// previews on X, Facebook, Threads, Bluesky, Reddit, Nextdoor and texts, and "tall" (1080×1350) for Instagram and TikTok.
const sizes = {wide: [1200, 630], tall: [1080, 1350]};
const ink = "#20261f", muted = "#5b645b", paper = "#faf9f5", orange = "#c84e23", line = "#d6d8ce", green = "#3f7a46";

function fit(context, text, font, size, maxWidth, min = 0.55) {
  let scale = 1;
  context.font = font(size);
  while (context.measureText(text).width > maxWidth && scale > min) {
    scale -= 0.05;
    context.font = font(Math.round(size * scale));
  }
  return Math.round(size * scale);
}
function wrap(context, text, maxWidth) {
  const words = String(text || "").split(/\s+/).filter(Boolean), lines = [];
  let current = "";
  for (const word of words) {
    const next = current ? current + " " + word : word;
    if (context.measureText(next).width > maxWidth && current) {lines.push(current); current = word;}
    else current = next;
  }
  if (current) lines.push(current);
  return lines;
}

// card: {kicker, headline, you, others, footer} from speak.js cardLines, plus numbers in cents: low, high, mine.
export function drawCard(canvas, card, size = "wide") {
  const [width, height] = sizes[size] || sizes.wide, tall = size === "tall";
  canvas.width = width;
  canvas.height = height;
  const c = canvas.getContext("2d"), pad = tall ? 90 : 72, inner = width - pad * 2;
  const serif = px => "400 " + px + "px 'Instrument Serif', Georgia, 'Times New Roman', serif";
  const sans = (weight, px) => weight + " " + px + "px 'Inter', 'Segoe UI', Arial, sans-serif";
  const mono = px => "600 " + px + "px 'IBM Plex Mono', Consolas, monospace";
  c.fillStyle = paper; c.fillRect(0, 0, width, height);
  c.fillStyle = orange; c.fillRect(0, 0, width, tall ? 18 : 14);
  let y = pad + (tall ? 70 : 40);
  c.textBaseline = "alphabetic";
  if (card.kicker) {
    c.fillStyle = muted; c.font = mono(tall ? 30 : 26);
    c.fillText(card.kicker.toUpperCase(), pad, y);
    y += tall ? 120 : 92;
  }
  const headSize = fit(c, card.headline || "", serif, tall ? 118 : 96, inner);
  c.fillStyle = ink; c.font = serif(headSize);
  for (const text of wrap(c, card.headline, inner).slice(0, 2)) {c.fillText(text, pad, y); y += headSize * 1.02;}
  if (card.you) {
    c.fillStyle = muted; c.font = sans(500, tall ? 34 : 28);
    y += tall ? 6 : 0;
    for (const text of wrap(c, card.you, inner).slice(0, 2)) {c.fillText(text, pad, y); y += tall ? 46 : 38;}
  }
  // A simple scale: the range others saw, and where the shopper's price sits.
  const {low, high, mine} = card;
  if ([low, high, mine].every(Number.isFinite) && high >= low) {
    y += tall ? 70 : 34;
    const from = Math.min(low, mine), to = Math.max(high, mine), span = Math.max(1, to - from);
    const x = cents => pad + 20 + (inner - 40) * (cents - from) / span;
    c.strokeStyle = line; c.lineWidth = 4; c.lineCap = "round";
    c.beginPath(); c.moveTo(pad, y); c.lineTo(pad + inner, y); c.stroke();
    c.strokeStyle = green; c.lineWidth = tall ? 22 : 18;
    c.beginPath(); c.moveTo(x(low), y); c.lineTo(Math.max(x(low) + 1, x(high)), y); c.stroke();
    c.fillStyle = orange; c.beginPath(); c.arc(x(mine), y, tall ? 20 : 16, 0, Math.PI * 2); c.fill();
    c.fillStyle = paper; c.beginPath(); c.arc(x(mine), y, tall ? 7 : 6, 0, Math.PI * 2); c.fill();
    y += tall ? 70 : 52;
  } else y += tall ? 40 : 20;
  if (card.others) {
    c.fillStyle = ink; c.font = sans(650, tall ? 44 : 34);
    for (const text of wrap(c, card.others, inner).slice(0, 3)) {c.fillText(text, pad, y); y += tall ? 58 : 44;}
  }
  c.fillStyle = line; c.fillRect(pad, height - pad - (tall ? 70 : 54), inner, 2);
  c.fillStyle = muted; c.font = sans(500, tall ? 30 : 24);
  c.fillText(card.footer || "", pad, height - pad - (tall ? 12 : 8));
  c.fillStyle = ink; c.font = "700 " + (tall ? 38 : 30) + "px 'Barlow', 'Bahnschrift', Arial, sans-serif";
  c.textAlign = "right"; c.fillText("PriceWitness", width - pad, height - pad - (tall ? 12 : 8)); c.textAlign = "left";
  return canvas;
}

export function cardBlob(card, size) {
  const canvas = drawCard(document.createElement("canvas"), card, size);
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(Error("The card couldn't be made.")), "image/png"));
}

// Shares the card with the phone's share sheet where it can, else returns false so the page offers downloads.
export async function shareCard({card, caption, title}) {
  const file = new File([await cardBlob(card, "wide")], "pricewitness-check.png", {type: "image/png"});
  if (navigator.canShare?.({files: [file]})) {
    try {await navigator.share({files: [file], text: caption, title}); return "shared";}
    catch (error) {if (error.name === "AbortError") return "cancelled"; throw error;}
  }
  return "download";
}
