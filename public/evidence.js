// Shared by the website forms and the Worker. Keep this file free of browser-only APIs.
// Each answer is optional. An empty value means the shopper did not check or did not say.
export const noticeOptions = [
  ["", "Didn't check"],
  ["none", "I looked: it didn't say"],
  ["near-price", "Yes, next to the price"],
  ["behind-link", "Yes, in fine print or behind a link"],
  ["elsewhere", "Yes, somewhere else on the page"]
];
export const noticeShown = ["near-price", "behind-link", "elsewhere"];
export const setupQuestions = [
  {name:"signedIn", label:"Signed in?", options:[["yes","Signed in"],["no","Signed out or guest"]]},
  {name:"member", label:"Member or rewards account?", options:[["yes","Member"],["no","Not a member"]]},
  {name:"device", label:"Phone or computer?", options:[["phone","Phone"],["tablet","Tablet"],["computer","Computer"]]},
  {name:"surface", label:"App or website?", options:[["app","Company app"],["website","Website"]]},
  {name:"place", label:"Where were you?", options:[["home","At home"],["store","In or near the store"],["elsewhere","Somewhere else"]]},
  {name:"viewedBefore", label:"Looked at it before?", options:[["yes","Looked at it before"],["no","First look"]]}
];
export const shopperStates = ["AL","AK","AZ","AR","CA","CO","CT","DE","DC","FL","GA","HI","ID","IL","IN","IA","KS","KY","LA","ME","MD","MA","MI","MN","MS","MO","MT","NE","NV","NH","NJ","NM","NY","NC","ND","OH","OK","OR","PA","PR","RI","SC","SD","TN","TX","UT","VT","VA","WA","WV","WI","WY"];
// The site never sees a screenshot or page, only its fingerprint, so levels 1 and 2 say "not checked".
export const evidenceTierLabels = ["Typed in", "Proof kept, not checked", "Page capture, not checked"];
// A price whose fingerprint another shopper had already sent (proofLevel in worker/evidence.js).
export const copiedProofLabel = "Same proof as another shopper's price";
// How a notice shows up next to one price in the public list.
export const noticeBadges = {none:"Page didn't say it was personalized", "near-price":"Personalized-price notice next to the price",
  "behind-link":"Personalized-price notice in fine print", elsewhere:"Personalized-price notice elsewhere on the page"};

// A price check code groups reports from one organized test, e.g. "clt-grocery-1".
// Returns "" for no code and null for a code that is not allowed.
export function testCode(value) {
  if (value == null || value === "") return "";
  const code = String(value).trim().toLowerCase();
  return /^[a-z0-9][a-z0-9-]{1,39}$/.test(code) ? code : null;
}
export function optionLabel(options, value) {
  return options.find(([key]) => key === value)?.[1] || "";
}
