// Test shoppers. Each name gets a fixed private device code, as public/device.js would make in a browser;
// the server stores only its fingerprint, which ownerOf works out the same way shopperId does.
import {createHash} from "node:crypto";
export const deviceKey = name => createHash("sha256").update("test-shopper:" + name).digest("base64url");
export const ownerOf = name => createHash("sha256").update("pricewitness-device:" + deviceKey(name)).digest("hex");
