// Reads a screenshot or a photo on this device: its words (Tesseract) and a store barcode (the browser's own
// barcode reader, or the zxing reader where there is none, as in Safari on iPhone). Nothing is uploaded.
// The reader files come from this site's /vendor folder (see public/vendor/NOTICE.txt); no outside site is contacted.
const scripts = new Map();
function loadScript(src) {
  if (!scripts.has(src)) scripts.set(src, new Promise((resolve, reject) => {
    const tag = document.createElement("script");
    tag.src = src;
    tag.onload = resolve;
    tag.onerror = () => {scripts.delete(src); reject(Error("The reader couldn't load. Check your connection and try again."));};
    document.head.append(tag);
  }));
  return scripts.get(src);
}
const here = path => new URL(path, location.href).href;
// A reader that can't load or finish never leaves the shopper waiting forever.
function within(promise, seconds, message) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => {timer = setTimeout(() => reject(Error(message)), seconds * 1000);})]).finally(() => clearTimeout(timer));
}

// Large phone photos are made smaller first: reading is faster and works just as well.
async function shrink(file, longest = 2000) {
  const image = await createImageBitmap(file);
  const scale = Math.min(1, longest / Math.max(image.width, image.height));
  if (scale === 1) {image.close?.(); return file;}
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close?.();
  return canvas;
}

let textWorker = null, report = null;
export async function readText(file, onStatus) {
  report = onStatus;
  onStatus?.("Getting the reader ready. The first time takes a little longer.");
  await loadScript(here("/vendor/tesseract/tesseract.min.js"));
  if (!textWorker) {
  const starting = textWorker = globalThis.Tesseract.createWorker("eng", 1, {
    workerPath: here("/vendor/tesseract/worker.min.js"),
    corePath: here("/vendor/tesseract/tesseract-core-simd-lstm.wasm.js"),
    langPath: here("/vendor/tesseract"),
    gzip: true,
    logger: m => {
      if (m.status === "recognizing text") report?.("Reading… " + Math.round((m.progress || 0) * 100) + "%");
    }
  }).catch(error => {if (textWorker === starting) textWorker = null; throw error;});
  }
  const starting = textWorker;
  const worker = await within(starting, 90, "The reader took too long to get ready. Check your connection and try again.")
    .catch(error => {stopReader(starting); throw error;});
  report?.("Reading…");
  const {data} = await within(worker.recognize(await shrink(file)), 90, "Reading took too long. Try a smaller or clearer picture.")
    .catch(error => {stopReader(starting); throw error;});
  return data.text || "";
}

// A reader that timed out may still be busy, and it reads one picture at a time, so it is stopped and the next
// picture gets a fresh one.
function stopReader(starting) {
  if (textWorker === starting) textWorker = null;
  starting.then(worker => worker.terminate()).catch(() => {});
}

const barcodeFormats = ["upc_a", "ean_13", "upc_e", "ean_8"];
export async function readBarcode(file) {
  let Detector = globalThis.BarcodeDetector;
  if (Detector) {
    try {
      const supported = await Detector.getSupportedFormats();
      if (!barcodeFormats.some(format => supported.includes(format))) Detector = null;
    } catch {Detector = null}
  }
  if (!Detector) {
    await loadScript(here("/vendor/zxing/barcode-detector.js"));
    const api = globalThis.BarcodeDetectionAPI;
    api.prepareZXingModule({overrides: {locateFile: (path, prefix) => path.endsWith(".wasm") ? here("/vendor/zxing/zxing_reader.wasm") : prefix + path}});
    Detector = api.BarcodeDetector;
  }
  const image = await shrink(file, 2400);
  const found = await within(new Detector({formats: barcodeFormats}).detect(image), 45, "The barcode reader took too long. Try again.");
  return found.find(code => /^\d{6,14}$/.test(code.rawValue))?.rawValue || "";
}

export async function fingerprint(file) {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
