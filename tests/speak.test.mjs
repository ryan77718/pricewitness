import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {CHECKED, problemFor, moneyBack, onTheRecord, rightsFor, captions, cardLines} from "../public/speak.js";

const PROBLEMS = ["online-price", "shelf-register", "airline", "hotel-fees", "internet-phone", "subscription"];
const STATES = ["NC", "NY", "MD", "CT", "NJ", "WA", "TX", ""];
// The only links the brief allows. Every one was checked on Nov 30, 2026.
const ALLOWED = new Set([
  "https://consumer.ftc.gov/articles/using-credit-cards-and-disputing-charges",
  "https://www.ncagr.gov/news/press-releases/2026/10/19/19-stores-pay-fines-price-scanning-errors",
  "https://www.ftc.gov/business-guidance/resources/rule-unfair-or-deceptive-fees-frequently-asked-questions",
  "https://ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_75/GS_75-41.html",
  "https://reportfraud.ftc.gov",
  "https://www.transportation.gov/airconsumer/file-consumer-complaint",
  "https://consumercomplaints.fcc.gov",
  "https://ncdoj.gov/file-a-complaint/consumer-complaint/",
  "https://ag.ny.gov/file-complaint/consumer",
  "https://oag.maryland.gov/i-need-to/Pages/business-complaints.aspx",
  "https://www.usa.gov/state-consumer",
  "https://fpf.org/blog/clean-up-on-aisle-three-new-jersey-becomes-third-state-to-regulate-data-driven-pricing-this-year/",
  // Checked again on Dec 5, 2026, after a review found the post above doesn't cover these.
  "https://ag.ny.gov/press-release/2025/attorney-general-james-warns-new-yorkers-about-algorithmic-pricing-new-law-takes",
  "https://mgaleg.maryland.gov/2026RS/Chapters_noln/CH_154_hb0895e.pdf",
  "https://www.morganlewis.com/pubs/2026/10/seattle-enacts-ban-on-algorithmic-price-discrimination"
]);

// Made-up store, labelled as an example: never a real brand beside a price.
const LINK = "https://pricewitness.example/c/clt-1?from=share&store=Example+Rides";
const full = {store: "Example Rides", item: "Standard", details: "Uptown to the airport", thing: "ride", price: "$36", others: "$28–$31",
  people: "14 people", when: "in the last 2 hours", date: "Dec 4", more: "$5–$8", link: LINK, notice: ""};
const NOTICE = "THIS PRICE WAS SET BY AN ALGORITHM USING YOUR PERSONAL DATA";
const long = {...full, store: "Example Marketplace Super Center Downtown", item: "Example Brand Wireless Noise Cancelling Over-Ear Headphones, Midnight Blue, 2026 Edition",
  details: "Sold by Example Marketplace, shipped from the north warehouse, with the two-year protection plan and gift wrap", when: "in the last 3 hours"};
// Every fact on its own, every fact left out on its own, nothing at all, and junk values.
const factSets = [full, long, {...full, notice: NOTICE}, {}, undefined, Object.fromEntries(Object.keys(full).map(key => [key, ""])),
  Object.fromEntries(Object.keys(full).map(key => [key, undefined])), Object.fromEntries(Object.keys(full).map(key => [key, null])),
  ...Object.keys(full).map(key => ({...full, [key]: ""})), ...Object.keys(full).map(key => ({[key]: full[key]})),
  {...full, when: "today"}, {...full, when: "in the last 6 days"}, {...full, people: "1 person", others: "$30"}];

const withoutLinks = text => text.replace(/https?:\/\/\S+/g, "LINK");
const postLength = text => text.replace(/https?:\/\/\S+/g, "x".repeat(23)).length;

// What the shopper sends or posts: never a motive, never a worker, never a promise.
const BANNED = /\bscam|rip-?off|\btargeted\b|\btargeting\b|discriminat|because of|\bmy data\b|personal data/i;
const MOTIVE = /\bwhy\b|algorithm|surveillance|on purpose|greed|goug/i;
const WORKERS = /\b(?:drivers?|workers?|cashiers?|clerks?|employees?|staff|couriers?|dashers?|shoppers? who)\b/i;
const PROMISE = /you will get|you'll get|you will be|guarantee|will be refunded|will refund|definitely|for sure/i;

function tidy(label, text) {
  assert.equal(typeof text, "string", label);
  assert.doesNotMatch(text, /undefined|null|NaN|\[object/, label + ": " + text);
  assert.doesNotMatch(text, / {2}|^\s|\s$|\s\n|\n\s/, label + " has extra spaces: " + JSON.stringify(text));
  const plain = withoutLinks(text);
  assert.doesNotMatch(plain, /\s[.,;:!?)]/, label + " has a space before punctuation: " + text);
  assert.doesNotMatch(plain, /\(\s*\)|""|[,;:]\s*[.,;:!?]|\.\.|[,;:!?][A-Za-z]/, label + " has dangling punctuation: " + text);
  assert.doesNotMatch(plain, /^[.,;:!?)]|[,;:(]$/m, label + " starts or ends badly: " + text);
  assert.doesNotMatch(plain, /\b(?:for|at|on|in|of|the|a|an|and|to|with|by|saw|from)[.,;:!?]/i, label + " has a dangling word: " + text);
}

// Everything the module can say for one set of facts, labelled.
function everything(facts) {
  const out = [];
  for (const problem of PROBLEMS) {
    const back = moneyBack(problem, facts);
    out.push([problem + " title", back.title], [problem + " script", back.script], ...back.steps.map((step, i) => [problem + " step " + i, step]),
      ...back.links.map(link => [problem + " link label", link.label]));
    for (const state of STATES) {
      const record = onTheRecord(problem, state, facts);
      out.push([problem + " " + state + " complaint", record.text], [problem + " " + state + " note", record.note],
        ...record.attach.map(item => [problem + " attach", item]),
        ...record.offices.flatMap(office => [[problem + " office name", office.name], [problem + " office answers", office.answers]]));
    }
  }
  for (const state of STATES) out.push([state + " rights", rightsFor(state).line]);
  captions(facts).forEach((caption, i) => out.push(["caption " + i, caption]));
  for (const [key, line] of Object.entries(cardLines(facts))) if (line) out.push(["card " + key, line]);
  return out;
}

// What the shopper sends to a company, an office or the public.
function sent(facts) {
  const out = captions(facts).map(caption => ["caption", caption]);
  for (const problem of PROBLEMS) {
    out.push([problem + " script", moneyBack(problem, facts).script]);
    for (const state of STATES) out.push([problem + " complaint", onTheRecord(problem, state, facts).text]);
  }
  out.push(...Object.entries(cardLines(facts)).map(([key, line]) => ["card " + key, line]));
  return out;
}

// A rough reading-grade score (Flesch-Kincaid), for plain English at about 6th grade.
const syllables = word => {
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (!w) return 0;
  if (w.length <= 3) return 1;
  return Math.max(1, (w.replace(/(?:[^laeiouy]es|[^laeiouy]ed|[^laeiouy]e)$/, "").replace(/^y/, "").match(/[aeiouy]{1,2}/g) || []).length);
};
function grade(text) {
  const plain = withoutLinks(text).replace(/\$[\d,.–-]+/g, "money").replace(/[\d:–-]+/g, "two");
  const sentences = plain.split(/[.!?]+(?:\s|$)/).filter(s => /[a-z]/i.test(s));
  const list = plain.split(/\s+/).filter(word => /[a-z]/i.test(word));
  const total = list.reduce((sum, word) => sum + syllables(word), 0);
  return {grade: 0.39 * list.length / sentences.length + 11.8 * total / list.length - 15.59, longest: Math.max(...sentences.map(s => s.trim().split(/\s+/).length))};
}

test("CHECKED is the date the offices, rules and links were checked", () => {
  assert.equal(CHECKED, "2026-11-30");
  assert.match(rightsFor("TX").line, /Nov 30, 2026/);
});

test("problemFor sorts every category into a problem", () => {
  const expected = {Retail: "online-price", Groceries: "online-price", Tech: "online-price", Broadband: "internet-phone", Flights: "airline",
    Hotels: "hotel-fees", Rides: "online-price", Delivery: "online-price", Subscriptions: "subscription", Other: "online-price"};
  for (const [category, problem] of Object.entries(expected)) assert.equal(problemFor(category), problem, category);
  assert.equal(problemFor("Retail", {inStore: true}), "shelf-register");
  assert.equal(problemFor("Groceries", {inStore: true}), "shelf-register");
  for (const category of ["Tech", "Rides", "Delivery", "Other"]) assert.equal(problemFor(category, {inStore: true}), "online-price");
  assert.equal(problemFor("Flights", {inStore: true}), "airline");
  assert.equal(problemFor("Unknown"), "online-price");
  assert.equal(problemFor(), "online-price");
});

test("moneyBack: steps, a polite script with numbers only, and sources for every problem", () => {
  assert.equal(moneyBack("online-price", full).script,
    "Hi, on Dec 4 I was charged $36 for Standard (Uptown to the airport). Other customers saw $28–$31 for the same ride around the same time. Could you refund the difference?");
  for (const problem of PROBLEMS) {
    const back = moneyBack(problem, full);
    assert.deepEqual(Object.keys(back), ["title", "steps", "script", "links"]);
    assert.ok(back.title && back.steps.length >= 3, problem);
    assert.ok(back.steps.every(step => typeof step === "string" && step), problem);
    assert.match(back.steps.join(" "), /\bmay\b/, problem + " says may, never a promise");
    assert.ok(back.links.length >= 1, problem + " gives a source");
    assert.match(back.script, /^Hi, on Dec 4 I was charged \$36 for Standard \(Uptown to the airport\)\./, problem);
    assert.match(back.script, /\$28–\$31/, problem);
    assert.match(back.script, /\?$/, problem + " ends with a polite question");
    assert.doesNotMatch(back.script, /https?:/, problem + " script has numbers only, no link");
  }
  const online = moneyBack("online-price", full);
  assert.match(online.steps[0], /support team at Example Rides first/);
  assert.match(online.steps.join(" "), /charged more than the price shown when you paid, you may dispute the charge.*within 60 days of the bill/);
  assert.equal(online.links[0].label, "FTC: disputing a credit card charge");
  const shelf = moneyBack("shelf-register", full).steps.join(" ");
  assert.match(shelf, /service desk/);
  assert.match(shelf, /Standards Division.*984-236-4750/);
  assert.match(shelf, /19 North Carolina stores/);
  assert.match(moneyBack("airline", full).steps.join(" "), /DOT rules.*automatic cash refund.*cancel.*change/);
  assert.match(moneyBack("hotel-fees", full).steps.join(" "), /Since May 2025, an FTC rule.*total price up front/);
  assert.match(moneyBack("hotel-fees", full).script, /remove any fee that wasn't in the price shown/);
  assert.match(moneyBack("internet-phone", full).steps.join(" "), /retention or loyalty team/);
  assert.match(moneyBack("internet-phone", full).steps.join(" "), /dispute the charge/);
  assert.match(moneyBack("subscription", full).steps.join(" "), /more than 60 days.*15 to 45 days.*may not be valid \(G\.S\. 75-41\)/);
  // With no store, the steps still read well.
  assert.match(moneyBack("online-price", {}).steps[0], /^Contact the support team at the company first/);
  assert.equal(moneyBack("online-price", {}).script, "Hi, I paid for an item. Could you check this price and refund any difference?");
  assert.equal(moneyBack("unknown-problem", full).title, moneyBack("online-price", full).title);
});

test("onTheRecord: federal offices first, then the state, each saying whether anyone must reply", () => {
  for (const problem of PROBLEMS) for (const state of STATES) {
    const record = onTheRecord(problem, state, full);
    assert.deepEqual(Object.keys(record), ["offices", "text", "attach", "note"]);
    const names = record.offices.map(office => office.name);
    assert.equal(names[0], "Federal Trade Commission (ReportFraud.ftc.gov)");
    assert.equal(record.offices[0].url, "https://reportfraud.ftc.gov");
    assert.match(record.offices[0].answers, /^No\. Reports go into a database that law enforcers use\. The FTC doesn't settle individual cases\.$/);
    assert.equal(names.includes("U.S. Department of Transportation (DOT)"), problem === "airline", problem + " DOT");
    assert.equal(names.includes("Federal Communications Commission (FCC)"), problem === "internet-phone", problem + " FCC");
    if (problem === "airline") assert.equal(record.offices[1].answers, "Yes: the airline must acknowledge within 30 days and answer within 60.");
    if (problem === "internet-phone") assert.equal(record.offices[1].answers, "If the FCC forwards it, the provider answers within 30 days.");
    const stateOffice = {NC: "NC Attorney General", NY: "NY Attorney General", MD: "MD Attorney General"}[state] || "Your state's consumer office";
    const federal = problem === "airline" || problem === "internet-phone" ? 2 : 1;
    assert.equal(names[federal], stateOffice, problem + " " + state);
    assert.equal(names.includes("NC Department of Agriculture, Standards Division"), problem === "shelf-register" && state === "NC");
    for (const office of record.offices) {
      assert.deepEqual(Object.keys(office), ["name", "url", "phone", "answers"]);
      assert.ok(office.name && office.answers, office.name);
      assert.ok(office.url || office.phone, office.name + " has a way to reach it");
      assert.ok(office.phone === null || /^\d{3}-\d{3}-\d{4}$/.test(office.phone), office.name);
    }
    assert.deepEqual(record.attach, ["Your screenshot or receipt", "The PriceWitness link: " + LINK]);
    assert.match(record.note, /start with the company/);
    assert.match(record.note, /patterns/);
    assert.match(record.note, /You file it yourself/);
  }
  assert.equal(onTheRecord("online-price", "NC", full).offices[1].answers, "Usually forwarded to the business.");
  assert.equal(onTheRecord("online-price", "TX", full).offices[1].url, "https://www.usa.gov/state-consumer");
  assert.equal(onTheRecord("shelf-register", "nc", full).offices.at(-1).phone, "984-236-4750");

  const text = onTheRecord("online-price", "NC", full).text;
  assert.equal(text, "On Dec 4, Example Rides showed me a price of $36 for Standard (Uptown to the airport). " +
    "On PriceWitness, a site where shoppers compare prices, 14 other people reported seeing $28–$31 for the same ride in the last 2 hours. " +
    "My price was $5–$8 more. I did not see a notice that the price was personalized.\n" +
    "Here is the comparison: " + LINK + "\n" +
    "Please record this complaint and look into it.");
  // A notice the shopper saw is quoted word for word, and replaces the "no notice" line.
  const noticed = onTheRecord("online-price", "NY", {...full, notice: NOTICE}).text;
  assert.ok(noticed.includes("The page showed this notice: \"" + NOTICE + ".\""));
  assert.doesNotMatch(noticed, /did not see a notice/);
  assert.match(onTheRecord("airline", "", {}).text, /^I looked at a flight. I did not see a notice that the price was personalized\.\nPlease record this complaint and look into it\.$/);
  assert.deepEqual(onTheRecord("online-price", "", {}).attach, ["Your screenshot or receipt", "The PriceWitness link"]);
});

test("rightsFor: the personalized-pricing rules for each state, with the source", () => {
  const source = {label: "Future of Privacy Forum", url: "https://fpf.org/blog/clean-up-on-aisle-three-new-jersey-becomes-third-state-to-regulate-data-driven-pricing-this-year/"};
  const ownSource = {NY: /ag\.ny\.gov\/press-release/, MD: /mgaleg\.maryland\.gov/, WA: /morganlewis\.com/};
  for (const state of STATES) {
    const rights = rightsFor(state);
    assert.deepEqual(Object.keys(rights), ["line", "office", "source", "checked"]);
    if (ownSource[state]) {assert.match(rights.source.url, ownSource[state], state); assert.equal(rights.checked, "2026-12-05");}
    else {assert.deepEqual(rights.source, source, state); assert.equal(rights.checked, "2026-11-30");}
    assert.ok(rights.line, state);
    assert.doesNotMatch(rights.line, /will (?:get|win)|guarantee/i, state);
  }
  const ny = rightsFor("NY");
  assert.match(ny.line, /New York.*since Nov 10, 2025.*notice/);
  assert.match(ny.line, /New York City's council.*Nov 12, 2026.*ban.*isn't in force yet/);
  assert.deepEqual(ny.office, {name: "NY Attorney General", url: "https://ag.ny.gov/file-complaint/consumer"});
  const md = rightsFor("MD");
  assert.match(md.line, /Maryland, since Oct 1, 2026, large food stores \(15,000 square feet or more\) and their delivery services.*higher price for food/);
  assert.deepEqual(md.office, {name: "MD Attorney General", url: "https://oag.maryland.gov/i-need-to/Pages/business-complaints.aspx"});
  assert.match(rightsFor("CT").line, /Connecticut.*2027.*stores and delivery apps.*Sources don't agree/);
  assert.deepEqual(rightsFor("CT").office, {name: "CT Attorney General", url: null});
  assert.match(rightsFor("NJ").line, /New Jersey.*Aug 1, 2027.*groceries.*sue/);
  assert.deepEqual(rightsFor("NJ").office, {name: "NJ Division of Consumer Affairs", url: null});
  assert.match(rightsFor("WA").line, /Seattle only.*Sep 1, 2027.*large grocery chains and delivery services/);
  assert.deepEqual(rightsFor("WA").office, {name: "Seattle City Attorney", url: null});
  assert.equal(rightsFor("NC").line, "North Carolina has no personalized-pricing law yet. Complaints go to the FTC and the NC Attorney General.");
  assert.deepEqual(rightsFor("NC").office, {name: "NC Attorney General", url: "https://ncdoj.gov/file-a-complaint/consumer-complaint/"});
  assert.equal(rightsFor("TX").line, "As of Nov 30, 2026, we don't know of a personalized-pricing law in Texas. Complaints go to the FTC and your state's consumer office.");
  assert.deepEqual(rightsFor("TX").office, {name: "Your state's consumer office", url: "https://www.usa.gov/state-consumer"});
  assert.equal(rightsFor("").line, "Pick your state to see the rules where you are.");
  assert.equal(rightsFor("").office, null);
  assert.equal(rightsFor(undefined).office, null);
  assert.deepEqual(rightsFor(" ny "), ny);
  assert.match(rightsFor("ZZ").line, /in your state\./);
});

test("captions: three different posts, numbers only, ending with the link, short enough for X", () => {
  const posts = captions(full);
  assert.equal(posts[0], "Same ride, same time: I was quoted $36. 14 other people saw $28–$31 (in the last 2 hours). Check yours: " + LINK);
  for (const facts of factSets) {
    const list = captions(facts);
    assert.equal(list.length, 3);
    assert.equal(new Set(list).size, 3, "three different captions: " + JSON.stringify(list));
    for (const caption of list) {
      // 280 on X, counting a link as 23, with room left to tag the company.
      assert.ok(postLength(caption) <= 280, "too long for X: " + caption);
      assert.ok(postLength(caption) <= 250, "no room to tag the company: " + caption);
      if (facts?.link) assert.ok(caption.endsWith(facts.link), "ends with the link: " + caption);
    }
  }
  // A long item name is left out rather than making the post too long.
  assert.ok(captions(long).every(caption => caption.includes("$36") && caption.endsWith(LINK)));
  assert.match(captions({...full, when: "in the last 6 days"})[0], /^Same ride: /);
  assert.match(captions({...full, when: "today"})[0], /^Same ride, same day: /);
});

test("cardLines: short lines for a share-card image, with no minute-level time and no link", () => {
  assert.deepEqual(cardLines(full), {kicker: "Same ride, same time", headline: "I was quoted $36", you: "Example Rides · Standard · Uptown to the airport",
    others: "14 other people saw $28–$31", footer: "Dec 4 · Check yours at PriceWitness"});
  for (const facts of factSets) {
    const card = cardLines(facts);
    assert.deepEqual(Object.keys(card), ["kicker", "headline", "you", "others", "footer"]);
    const all = Object.values(card).join("\n");
    assert.doesNotMatch(all, /https?:|\?from=|store=|pricewitness\.example/, "never the link or its query string");
    assert.ok(card.kicker && card.footer.endsWith("Check yours at PriceWitness"));
  }
  const timed = cardLines({...full, date: "Dec 4, 3:42 PM", details: "picked up at 3:42 pm"});
  assert.equal(timed.footer, "Dec 4 · Check yours at PriceWitness");
  assert.doesNotMatch(Object.values(timed).join(" "), /\d:\d\d/);
  assert.equal(cardLines({others: "$28–$31"}).others, "Others saw $28–$31");
  assert.equal(cardLines({...full, people: "1 person", others: "$30"}).others, "1 other person saw $30");
});

test("empty or missing facts never print undefined, doubled spaces or dangling punctuation", () => {
  for (const facts of factSets) for (const [label, text] of everything(facts)) tidy(label, text);
});

test("voice: what people saw, never why, never a worker, never a promise", () => {
  for (const facts of factSets) {
    for (const [label, text] of sent(facts)) {
      // Quoting a state law's notice is fine; the shopper's own words never say why.
      const own = text.split(NOTICE).join("");
      assert.doesNotMatch(own, BANNED, label + ": " + text);
      assert.doesNotMatch(own, MOTIVE, label + ": " + text);
    }
    for (const [label, text] of everything(facts)) {
      assert.doesNotMatch(text, WORKERS, label + ": " + text);
      assert.doesNotMatch(text, PROMISE, label + ": " + text);
      assert.doesNotMatch(text, /money back for sure|get your money back\b(?! from)/i, label + ": " + text);
      assert.doesNotMatch(text, /\b(?:scam|rip-?off|discriminat)/i, label + ": " + text);
    }
  }
});

test("plain English: short sentences at about a 6th-grade reading level", () => {
  const blocks = [
    ...PROBLEMS.map(problem => [problem, moneyBack(problem, full).steps.join(" ") + " " + moneyBack(problem, full).script]),
    ["complaint", onTheRecord("online-price", "NC", full).text], ["note", onTheRecord("online-price", "NC", full).note],
    ["captions", captions(full).join(" ")], ["rights", STATES.map(state => rightsFor(state).line).join(" ")]
  ];
  for (const [label, text] of blocks) {
    const {grade: level, longest} = grade(text);
    assert.ok(level <= 8.5, label + " reads at grade " + level.toFixed(1) + ": " + text);
    assert.ok(longest <= 32, label + " has a sentence of " + longest + " words");
  }
  const everyStep = PROBLEMS.flatMap(problem => moneyBack(problem, full).steps).join(" ");
  assert.ok(grade(everyStep).grade <= 7.5, "all steps together read at grade " + grade(everyStep).grade.toFixed(1));
});

test("every link is https and comes from the brief's list", () => {
  const urls = [];
  for (const problem of PROBLEMS) {
    urls.push(...moneyBack(problem, full).links.map(link => link.url));
    for (const state of STATES) urls.push(...onTheRecord(problem, state, full).offices.map(office => office.url).filter(Boolean));
  }
  for (const state of STATES) {
    const rights = rightsFor(state);
    urls.push(rights.source.url);
    if (rights.office?.url) urls.push(rights.office.url);
  }
  for (const url of urls) {
    assert.match(url, /^https:\/\//, url);
    assert.ok(ALLOWED.has(url), "not in the brief: " + url);
  }
  // Every link in the brief is used somewhere.
  for (const url of ALLOWED) assert.ok(urls.includes(url), "unused: " + url);
  // No other link hides inside the words: the only one is the shopper's own PriceWitness link.
  for (const facts of factSets) for (const [label, text] of everything(facts))
    for (const found of text.match(/https?:\/\/\S+/g) || []) assert.ok(found === facts?.link || ALLOWED.has(found), label + ": " + found);
});

test("speak.js runs anywhere: no browser-only APIs, no imports, and it never formats money itself", () => {
  const source = readFileSync(new URL("../public/speak.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /\b(?:window|document|navigator|localStorage|sessionStorage|fetch|location)\b/);
  assert.doesNotMatch(source, /^import /m);
  assert.doesNotMatch(source, /toFixed|NumberFormat|toLocaleString/);
  // Results are copies: changing one doesn't change the next.
  const first = onTheRecord("airline", "NC", full);
  first.offices[0].name = "changed";
  moneyBack("online-price", full).links[0].url = "changed";
  rightsFor("NY").office.url = "changed";
  assert.equal(onTheRecord("airline", "NC", full).offices[0].name, "Federal Trade Commission (ReportFraud.ftc.gov)");
  assert.match(moneyBack("online-price", full).links[0].url, /^https:/);
  assert.match(rightsFor("NY").office.url, /^https:/);
});

test("when the range is what most people saw, every message says most", () => {
  const facts = {store:"Example Rides", item:"Standard", thing:"ride", price:"$36", others:"$28–$31", people:"14 people", when:"in the last 2 hours",
    date:"Dec 4", more:"$5–$8", link:"https://pricewitness.example/?item=x&check=1", most:true};
  for (const caption of captions(facts)) assert.match(caption, /Most of the 14 other people saw \$28–\$31/);
  assert.match(cardLines(facts).others, /^Most of the 14 other people saw/);
  assert.match(onTheRecord("online-price", "NC", facts).text, /most of the 14 other people reported seeing/);
  assert.match(moneyBack("online-price", facts).script, /Most other customers saw/);
  assert.doesNotMatch(onTheRecord("online-price", "NC", facts).text, /charged me/);
  // More than 2 hours is not "around the same time".
  assert.doesNotMatch(moneyBack("online-price", {...facts, when:"in the last 3 hours"}).script, /same time/);
});
