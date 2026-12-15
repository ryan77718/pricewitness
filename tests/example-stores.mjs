// Made-up stores for the tests, so no test puts a real store's name beside a made-up price.
// They exist only inside a test run. Nothing outside tests/ loads this file: the build (scripts/build.mjs) reads
// public/, companion/ and worker/ only. The site's own list (companion/providers.js) keeps only real stores, and
// the site refuses every other store ("Choose a supported app."); the last test in feeds.test.mjs checks both.
import {readFileSync} from "node:fs";
import {providerDirectory} from "../companion/providers.js";
import {markets} from "../public/markets.js";

// Each made-up store follows the rules (clock window, fields, ways to buy) of one kind of store in the real list.
// Their web addresses end in .example, a name kept for examples that no real website can have.
export const exampleStores = {
  "Example Pet Shop": ["online", "petshop.example"],
  "Example Ride App": ["ride", "rideapp.example"],
  "Example Cab App": ["ride", "cabapp.example"],
  "Example Superstore": ["retail", "superstore.example"],
  "Example Corner Shop": ["retail", "cornershop.example"],
  "Example Meal App": ["meal", "mealapp.example"],
  "Example Takeout App": ["meal", "takeout.example"],
  "Example Grocer": ["grocery", "grocer.example"],
  "Example Hotel Site": ["hotel", "hotelsite.example"],
  "Example Airline": ["flight", "airline.example"],
  "Example Software": ["software", "software.example"],
  "Example Internet": ["broadband", "internet.example"]
};

// For tests of the page's and the companion's own code: adds the made-up stores to this test run's copy of the list.
export function addExampleStores() {
  for (const [name, [kind, domain]] of Object.entries(exampleStores)) {
    const twin = Object.keys(providerDirectory).find(other => providerDirectory[other][0] === kind && !Object.hasOwn(exampleStores, other));
    if (!twin) throw new Error("No store in the list is of the kind " + kind);
    providerDirectory[name] = [kind, domain];
    markets[name] = {...markets[twin], domain};
  }
}

// For tests of the server: a copy of the built server (dist/server/index.js) whose list also holds the made-up
// stores. The copy is made in memory for this test run; the built file is not changed.
export async function exampleWorker() {
  const built = readFileSync(new URL("../dist/server/index.js", import.meta.url), "utf8");
  const start = "const providerDirectory = {";
  if (built.split(start).length !== 2) throw new Error("The built server's list of stores was not found exactly once.");
  const added = Object.entries(exampleStores).map(([name, entry]) => JSON.stringify(name) + ":" + JSON.stringify(entry) + ",").join("");
  const copy = built.replace(start, () => start + added);
  return import("data:text/javascript;base64," + Buffer.from(copy).toString("base64"));
}
