import {test} from "node:test";
import assert from "node:assert/strict";
import {readScreen, priceChoices, productCode} from "../public/read-text.js";
import {addExampleStores} from "./example-stores.mjs";
addExampleStores();

test("a ride screenshot gives the store and every fare to choose from, and nothing else from the screen", () => {
  const read = readScreen("9:41\nExample Ride App\nChoose a ride\nStandard  4 min away\n$36.50\nComfort\n$41.20\nPickup: 12 Elm St, Charlotte\nPat's Visa •••• 4242");
  assert.equal(read.store, "Example Ride App");
  assert.deepEqual(priceChoices(read).map(c => c.cents), [4120, 3650]);
  assert.equal(read.guess, 4120);
  // Only the store and amounts come out: no address, name or card digits.
  assert.doesNotMatch(JSON.stringify(read), /Elm|Pat|4242|Charlotte/);
});

test("a delivery checkout separates fees, tax, tip and the total", () => {
  const read = readScreen("Example Meal App\nSubtotal $23.45\nDelivery Fee $1.99\nService Fee $3.52\nEstimated Tax $2.10\nTotal $31.06\nDriver tip $5.00");
  assert.equal(read.store, "Example Meal App");
  assert.equal(read.totalCents, 3106);
  assert.equal(read.feesCents, 551);
  assert.equal(read.guess, 3106);
  const choices = priceChoices(read);
  assert.equal(choices[0].label, "Total");
  assert.ok(!choices.some(c => c.cents === 500), "the tip is never offered as the price");
});

test("a shelf tag gives the price and the was-price, never the unit price", () => {
  const read = readScreen("LARGE EGGS GRADE A 12 CT\n$4.99\nReg. $5.49\nUnit price $0.42/ct\n041 220 00012 3");
  assert.equal(read.guess, 499);
  assert.equal(read.listCents, 549);
  assert.ok(!priceChoices(read).some(c => c.cents === 42));
});

test("reading slips are handled: S for $, thousands, bare decimals, percentages", () => {
  assert.equal(readScreen("Total S36.50").totalCents, 3650);
  assert.equal(readScreen("Laptop $1,299.99").guess, 129999);
  assert.equal(readScreen("Eggs 4.99").guess, 499);
  assert.equal(readScreen("Save 36.50% today").guess, null);
  assert.equal(readScreen("").store, "");
  assert.equal(readScreen("Example Grocer\nMilk $3.29").store, "Example Grocer");
});

test("a personalized-price notice is found and quoted", () => {
  const read = readScreen("Total $31.06\nThis price was set by an algorithm using your personal data.\nPlace order");
  assert.equal(read.notice, "elsewhere");
  assert.equal(read.noticeText, "This price was set by an algorithm using your personal data");
  // Only the notice's own words: the rest of the line can hold a name or an address.
  const line = readScreen("Deliver to Jordan Smith 12 Elm St Charlotte NC 28202 Personalized pricing may apply\nTotal $31.06");
  assert.equal(line.noticeText, "Personalized pricing");
  assert.doesNotMatch(JSON.stringify(line), /Jordan|Elm|28202/);
  assert.equal(readScreen("Total $31.06").notice, "");
});

test("each amount takes its label from the words next to it", () => {
  const sale = readScreen("Reg $19.99 Sale $12.97");
  assert.equal(sale.listCents, 1999);
  assert.equal(sale.guess, 1297);
  const plan = readScreen("Example Internet\nExample plan service $79.99/mo");
  assert.deepEqual([plan.store, plan.guess, plan.feesCents], ["Example Internet", 7999, null]);
  assert.equal(readScreen("$36.50 total").totalCents, 3650);
});

test("everyday words and model numbers are not taken for stores or prices", () => {
  assert.equal(readScreen("Ship to Charlotte NC United States\nTotal $31.06").store, "");
  assert.equal(readScreen("United\nFlight 1234").store, "United");
  // A short one-word store name is read too. It is a real store, so no price is written beside it.
  assert.equal(readScreen("9:41\nLyft\nChoose a ride").store, "Lyft");
  assert.equal(readScreen("Target practice set").store, "");
  assert.ok(!priceChoices(readScreen("Example phone S24 $799.99")).some(c => c.cents === 2400));
});

test("store barcodes become the 12-digit number stores use", () => {
  // Short codes on small packages (UPC-E) stand for a full 12-digit one.
  assert.equal(productCode("04963406"), "049000006346");
  assert.equal(productCode("0496340"), "049000006346");
  assert.equal(productCode("496340"), "049000006346");
  assert.equal(productCode("04963405"), "04963405", "a wrong check digit is not expanded");
  assert.equal(productCode("0012345678905"), "012345678905");
  assert.equal(productCode("012345678905"), "012345678905");
  assert.equal(productCode("4006381333931"), "4006381333931");
  assert.equal(productCode("not a code"), "");
});
