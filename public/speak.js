// "Speak up": what a shopper can do after the price check says they were charged more than most.
// Three next moves: get money back from the company, put it on the record with an official office, and share it.
// Plus one line on the rights where they live. check.js formats every number and passes it in as ready-made words
// ("$36", "14 people"), so this file never formats money. Shared with the tests: keep it free of browser-only APIs.
// Voice: say what people saw, never why a company charged it. Never name or blame workers or drivers.
// No legal promises: say "may", give the source, and keep CHECKED up to date.

export const CHECKED = "2026-11-30"; // when the offices, rules and links below were last checked
export const RIGHTS_CHECKED = "2026-12-05"; // when the New York, New York City, Maryland and Seattle lines were checked again
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const checkedWords = (([year, month, day]) => months[month - 1] + " " + day + ", " + year)(CHECKED.split("-").map(Number));

// Every link this file gives out. Only these: each one was opened on the CHECKED date.
const links = {
  cardDispute: {label: "FTC: disputing a credit card charge", url: "https://consumer.ftc.gov/articles/using-credit-cards-and-disputing-charges"},
  scanners: {label: "NC Department of Agriculture: 19 stores fined for scanner errors", url: "https://www.ncagr.gov/news/press-releases/2026/10/19/19-stores-pay-fines-price-scanning-errors"},
  fees: {label: "FTC: the rule on hotel fees, questions and answers", url: "https://www.ftc.gov/business-guidance/resources/rule-unfair-or-deceptive-fees-frequently-asked-questions"},
  renewals: {label: "North Carolina law on automatic renewals (G.S. 75-41)", url: "https://ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_75/GS_75-41.html"},
  stateOffices: {label: "USA.gov: find your state's consumer office", url: "https://www.usa.gov/state-consumer"},
  airComplaint: {label: "DOT: file an air travel complaint", url: "https://www.transportation.gov/airconsumer/file-consumer-complaint"},
  rights: {label: "Future of Privacy Forum", url: "https://fpf.org/blog/clean-up-on-aisle-three-new-jersey-becomes-third-state-to-regulate-data-driven-pricing-this-year/"},
  rightsNY: {label: "NY Attorney General: the new notice law", url: "https://ag.ny.gov/press-release/2025/attorney-general-james-warns-new-yorkers-about-algorithmic-pricing-new-law-takes"},
  rightsMD: {label: "Maryland law, Chapter 154 of 2026", url: "https://mgaleg.maryland.gov/2026RS/Chapters_noln/CH_154_hb0895e.pdf"},
  rightsWA: {label: "Morgan Lewis: Seattle's new law", url: "https://www.morganlewis.com/pubs/2026/10/seattle-enacts-ban-on-algorithmic-price-discrimination"}
};

// Where to file. "answers" says plainly whether anyone has to reply.
const noReplyTime = "As far as we know, there's no set time to reply.";
const offices = {
  ftc: {name: "Federal Trade Commission (ReportFraud.ftc.gov)", url: "https://reportfraud.ftc.gov", phone: null,
    answers: "No. Reports go into a database that law enforcers use. The FTC doesn't settle individual cases."},
  dot: {name: "U.S. Department of Transportation (DOT)", url: links.airComplaint.url, phone: null,
    answers: "Yes: the airline must acknowledge within 30 days and answer within 60."},
  fcc: {name: "Federal Communications Commission (FCC)", url: "https://consumercomplaints.fcc.gov", phone: null,
    answers: "If the FCC forwards it, the provider answers within 30 days."},
  NC: {name: "NC Attorney General", url: "https://ncdoj.gov/file-a-complaint/consumer-complaint/", phone: null,
    answers: "Usually forwarded to the business."},
  NY: {name: "NY Attorney General", url: "https://ag.ny.gov/file-complaint/consumer", phone: null, answers: noReplyTime},
  MD: {name: "MD Attorney General", url: "https://oag.maryland.gov/i-need-to/Pages/business-complaints.aspx", phone: null, answers: noReplyTime},
  anyState: {name: "Your state's consumer office", url: links.stateOffices.url, phone: null,
    answers: "It depends on the office. Find yours on USA.gov's list."},
  ncScanners: {name: "NC Department of Agriculture, Standards Division", url: null, phone: "984-236-4750",
    answers: "By phone only. " + noReplyTime}
};
const stateOffice = {NC: offices.NC, NY: offices.NY, MD: offices.MD};

const problems = {Flights: "airline", Hotels: "hotel-fees", Broadband: "internet-phone", Subscriptions: "subscription"};
// Which kind of problem a category is, so the right steps and offices show.
export function problemFor(category, {inStore = false} = {}) {
  if (problems[category]) return problems[category];
  if (inStore && (category === "Retail" || category === "Groceries")) return "shelf-register";
  return "online-price";
}

// The facts arrive as ready-made words. Any of them may be empty, so every sentence checks first.
const factNames = ["store", "item", "details", "thing", "price", "others", "people", "when", "date", "more", "link", "notice"];
const defaultThing = {airline: "flight", "hotel-fees": "stay", "internet-phone": "plan", subscription: "plan"};
function read(facts, problem) {
  const f = {};
  for (const name of factNames) f[name] = String(facts?.[name] ?? "").replace(/\s+/g, " ").trim();
  f.thing ||= defaultThing[problem] || "item";
  // true when "others" is the range most people saw (the middle 80%), not every price.
  f.most = facts?.most === true;
  return f;
}
const words = (...parts) => parts.filter(Boolean).join(" ");
const article = thing => (/^[aeiou]/i.test(thing) ? "an " : "a ") + thing;
// What they bought: "Standard (Uptown to the airport)", "Standard", or "a ride (Uptown to the airport)".
const whatLabel = f => (f.item || article(f.thing)) + (f.details ? " (" + f.details + ")" : "");
// "14 people" becomes "14 other people". With no count, just "Other people".
const otherPeople = (people, fallback = "Other people") => !people ? fallback
  : /\bother\b/i.test(people) ? people : people.replace(/\b(people|person|shoppers?|customers?)\b/i, "other $1");
// "Most of the 14 other people" when the range is the middle 80%, so the words never claim more than people saw.
const lower = text => text.charAt(0).toLowerCase() + text.slice(1);
const whoSaw = (f, fallback = "Other people") => !f.most ? otherPeople(f.people, fallback)
  : f.people ? "Most of the " + otherPeople(f.people) : "Most other people";
// Checks within the last 2 hours, or in one price check event, count as around the same time.
const sameTime = when => /\b(?:1 hour|2 hours|minutes?)\b|price check/i.test(when);
const sameWhen = when => sameTime(when) ? "same time" : /^(?:today|in the last day)$/i.test(when) ? "same day" : "";
// Card images show the day only, never the minute.
const noMinutes = text => text.replace(/,?\s*(?:at\s+)?\d{1,2}:\d{2}(?::\d{2})?\s*(?:[ap]\.?m\b\.?)?/gi, "").replace(/\s+/g, " ").trim();

// The message a shopper copies into a chat or email to the company. Numbers only.
const asks = {
  "online-price": "Could you refund the difference?",
  "shelf-register": "Could you fix the price and refund the difference?",
  airline: "Could you refund the difference?",
  "hotel-fees": "Could you remove any fee that wasn't in the price shown when I booked?",
  "internet-phone": "Could you give me the same price, or refund the difference?",
  subscription: "Could you give me the same price, or refund the difference?"
};
function script(problem, f) {
  const first = "Hi, " + words(f.date && "on " + f.date, f.price ? "I was charged " + f.price : "I paid", "for " + whatLabel(f)) + ".";
  const time = sameTime(f.when) ? "around the same time" : f.when;
  const second = f.others ? words(f.most ? "Most other customers saw" : "Other customers saw", f.others, "for the same", f.thing, time) + "." : "";
  const ask = f.others || problem === "hotel-fees" ? asks[problem] : "Could you check this price and refund any difference?";
  return words(first, second, ask);
}

const cardDispute = "If you were charged more than the price shown when you paid, you may dispute the charge with your card company. " +
  "Your card company must get your letter within 60 days of the bill that shows the charge.";
const copy = "You can copy the message below.";
const keep = what => "Keep " + what + ".";

// Steps the shopper takes themselves, starting with the company.
const moneyBackSteps = {
  "online-price": f => ({
    title: "Ask " + (f.store || "the company") + " for the difference back",
    steps: [
      "Contact the support team at " + (f.store || "the company") + " first, by chat, email or phone.",
      "Ask for the difference back" + (f.more ? " (" + f.more + ")" : "") + ". " + copy,
      keep("your receipt or a screenshot of the price"),
      cardDispute
    ],
    links: [links.cardDispute]
  }),
  "shelf-register": f => ({
    title: "Ask the store to fix the price",
    steps: [
      "Take your receipt to the service desk" + (f.store ? " at " + f.store : "") + ". Ask them to fix the price and refund the difference" +
        (f.more ? " (" + f.more + ")" : "") + ".",
      "If you can, take a photo of the shelf tag.",
      "In North Carolina, the NC Department of Agriculture's Standards Division checks store scanners. " +
        "You may report a price that rang up wrong by phone: 984-236-4750.",
      "From July to September 2026, 19 North Carolina stores paid fines for scanner errors.",
      "In other states, you may ask your state's consumer office (see USA.gov's list)."
    ],
    links: [links.scanners, links.stateOffices]
  }),
  airline: f => ({
    title: "Ask " + (f.store || "the airline") + " for a refund",
    steps: [
      "Contact " + (f.store || "the airline") + " and ask for the difference back" + (f.more ? " (" + f.more + ")" : "") + ". " + copy,
      "DOT rules say airlines must give an automatic cash refund when they cancel a flight or change it a lot. " +
        "If that happened and you didn't take a new flight or a credit, you may be owed that refund.",
      keep("your booking email and a screenshot of the fare"),
      "If the airline doesn't help, you may file a complaint with the DOT."
    ],
    links: [links.airComplaint]
  }),
  "hotel-fees": f => ({
    title: "Ask " + (f.store || "the hotel") + " to remove the fee",
    steps: [
      "Ask " + (f.store || "the hotel") + " to remove any fee that wasn't in the price shown when you booked. " + copy,
      "Since May 2025, an FTC rule says hotels and vacation rentals must show the total price up front, with required fees in it.",
      keep("a screenshot of the price you were shown and your final bill"),
      cardDispute
    ],
    links: [links.fees, links.cardDispute]
  }),
  "internet-phone": f => ({
    title: "Ask " + (f.store || "your provider") + " for a better price",
    steps: [
      "Call " + (f.store || "your provider") + " and ask for the retention or loyalty team.",
      "Tell them " + (f.most ? "most other customers" : "other customers") + " saw " + (f.others || "lower prices") + ". Ask for the same price or the difference back. " + copy,
      keep("your bill or a screenshot of the price"),
      cardDispute
    ],
    links: [links.cardDispute]
  }),
  subscription: f => ({
    title: "Ask " + (f.store || "the company") + " for the difference back",
    steps: [
      "Contact the support team at " + (f.store || "the company") + " and ask for the difference back" + (f.more ? " (" + f.more + ")" : "") + ". " + copy,
      "In North Carolina, if a plan renews for more than 60 days at a time, the company must send you a notice 15 to 45 days before it renews. " +
        "If it didn't, the automatic renewal may not be valid (G.S. 75-41).",
      keep("the email or screenshot that shows the renewal price")
    ],
    links: [links.renewals]
  })
};

export function moneyBack(problem, facts) {
  if (!moneyBackSteps[problem]) problem = "online-price";
  const f = read(facts, problem);
  const {title, steps, links: sources} = moneyBackSteps[problem](f);
  return {title, steps, script: script(problem, f), links: sources.map(link => ({...link}))};
}

const stateCode = state => String(state ?? "").trim().toUpperCase();

// Official places to file, federal first, then the state. The shopper files it themselves: nothing is sent from here.
export function onTheRecord(problem, state, facts) {
  if (!moneyBackSteps[problem]) problem = "online-price";
  const code = stateCode(state), f = read(facts, problem);
  const list = [offices.ftc];
  if (problem === "airline") list.push(offices.dot);
  if (problem === "internet-phone") list.push(offices.fcc);
  list.push(stateOffice[code] || offices.anyState);
  if (problem === "shelf-register" && code === "NC") list.push(offices.ncScanners);

  // "Showed me a price": the shopper may have checked without buying.
  const charged = f.price
    ? (f.store ? f.store + " showed me a price of " + f.price : "I was shown a price of " + f.price) + " for " + whatLabel(f)
    : "I looked at " + whatLabel(f) + (f.store ? " from " + f.store : "");
  const notice = f.notice.replace(/[.!?]+$/, "");
  // The link gets a line of its own, so no word or period sticks to it when pasted.
  const text = [
    words(
      (f.date ? "On " + f.date + ", " : "") + charged + ".",
      f.others && "On PriceWitness, a site where shoppers compare prices, " + words(lower(whoSaw(f)), "reported seeing", f.others, "for the same", f.thing, f.when) + ".",
      f.more && "My price was " + f.more + " more.",
      notice ? "The page showed this notice: \"" + notice + ".\"" : "I did not see a notice that the price was personalized."),
    f.link && "Here is the comparison: " + f.link,
    "Please record this complaint and look into it."
  ].filter(Boolean).join("\n");
  return {
    offices: list.map(office => ({...office})),
    text,
    attach: ["Your screenshot or receipt", "The PriceWitness link" + (f.link ? ": " + f.link : "")],
    note: "To get money back, start with the company. The FTC and attorneys general use complaints like yours to spot patterns. " +
      "You file it yourself: PriceWitness sends nothing."
  };
}

// Laws on prices set from personal data, as of the CHECKED date.
const stateNames = {AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut",
  DE: "Delaware", DC: "Washington, DC", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana",
  IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan",
  MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire",
  NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma",
  OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas",
  UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming", PR: "Puerto Rico"};
const office = ({name, url}) => ({name, url});
const rights = {
  NY: {line: "In New York, since Nov 10, 2025, a price set using your personal data must come with a notice that says so. " +
    "New York City's council also voted on Nov 12, 2026 to ban these prices, but that ban isn't in force yet.", office: office(offices.NY), source: links.rightsNY},
  MD: {line: "In Maryland, since Oct 1, 2026, large food stores (15,000 square feet or more) and their delivery services may not use your " +
    "personal data to charge you a higher price for food.", office: office(offices.MD), source: links.rightsMD},
  CT: {line: "In Connecticut, a ban on setting prices using your personal data starts in 2027 for stores and delivery apps. " +
    "Sources don't agree on the exact date.", office: {name: "CT Attorney General", url: null}},
  NJ: {line: "In New Jersey, a ban on setting prices using your personal data starts Aug 1, 2027, for groceries and other basic needs. " +
    "Shoppers will be able to sue.", office: {name: "NJ Division of Consumer Affairs", url: null}},
  WA: {line: "In Seattle only (not the rest of Washington), starting Sep 1, 2027, large grocery chains and delivery services may not " +
    "use your personal data to set your price.", office: {name: "Seattle City Attorney", url: null}, source: links.rightsWA},
  NC: {line: "North Carolina has no personalized-pricing law yet. Complaints go to the FTC and the NC Attorney General.", office: office(offices.NC)}
};

export function rightsFor(state) {
  const code = stateCode(state), source = {...links.rights}, checked = CHECKED;
  if (rights[code]) return {line: rights[code].line, office: {...rights[code].office},
    source: {...(rights[code].source || source)}, checked: rights[code].source ? RIGHTS_CHECKED : CHECKED};
  if (!code) return {line: "Pick your state to see the rules where you are.", office: null, source, checked};
  return {line: "As of " + checkedWords + ", we don't know of a personalized-pricing law in " + (stateNames[code] || "your state") + ". " +
    "Complaints go to the FTC and your state's consumer office.", office: office(offices.anyState), source, checked};
}

// Posts for X and other sites: numbers, never motives. Three versions so posts aren't all the same.
// Each ends with the link and stays short enough to add a tag for the company.
const LINK_LENGTH = 23; // X counts every link as 23 characters
const ROOM = 250;  // 280 on X, minus room for "@company"
const postLength = text => text.replace(/https?:\/\/\S+/g, "x".repeat(LINK_LENGTH)).length;
const kicker = f => words("Same " + f.thing + (sameWhen(f.when) ? "," : ""), sameWhen(f.when));

function posts(f) {
  const closing = (lead, without) => f.link ? lead + " " + f.link : without;
  const saw = f.others && words(whoSaw(f), "saw", f.others);
  const quoted = f.price && "I was quoted " + f.price + ".";
  const first = (quoted || saw) ? kicker(f) + ": " + words(quoted, saw && saw + (f.when ? " (" + f.when + ")" : "") + ".") : "Same " + f.thing + ", same price?";
  const what = f.item ? " for " + whatLabel(f) : "";
  return [
    words(first, closing("Check yours:", "Check yours at PriceWitness.")),
    words(
      f.price ? "My price" + (f.store ? " at " + f.store : "") + what + ": " + f.price + "." : "Did you pay the same as everyone else?",
      saw && words(saw, "for the same", f.thing, f.when) + ".",
      f.more && "That's " + f.more + " more.",
      closing("Compare yours:", "Compare yours at PriceWitness.")),
    words(
      saw && words(saw, "for this", f.thing, f.when) + ".",
      f.price && "I was quoted " + f.price + (f.more ? ", " + f.more + " more" : "") + ".",
      closing("What did you pay?", "What did you pay? Check at PriceWitness."))
  ];
}

export function captions(facts) {
  const f = read(facts);
  // If a long item name makes a post too long, leave out details, then the item, the store and the time.
  const shorter = [f, {...f, details: ""}, {...f, details: "", item: ""}, {...f, details: "", item: "", store: ""},
    {...f, details: "", item: "", store: "", when: ""}, {...f, details: "", item: "", store: "", when: "", people: ""}];
  return [0, 1, 2].map(index => {
    const tries = shorter.map(version => posts(version)[index]);
    return tries.find(post => postLength(post) <= ROOM) || tries.at(-1);
  });
}

// Short lines for a share-card image. The day only, never the minute, and never the link.
export function cardLines(facts) {
  const f = read(facts);
  return {
    kicker: kicker(f),
    headline: f.price ? "I was quoted " + f.price : "",
    you: noMinutes([f.store, f.item, f.details].filter(Boolean).join(" · ")),
    others: f.others ? words(whoSaw(f, "Others"), "saw", f.others) : "",
    footer: [noMinutes(f.date), "Check yours at PriceWitness"].filter(Boolean).join(" · ")
  };
}
