import {providerDirectory} from "../companion/providers.js";

// Labels are what shoppers read on the add-a-price form. variantOptional and optional:true mark details a shopper can
// skip: the Worker accepts them blank (worker/feeds.js), and the form folds them under "Add details".
const goods={category:"Retail",minutes:1440,modes:["Pickup","In store","Delivery","Shipping"],basis:"Item price before tax",location:"store",
  offer:"What did you buy? Include the size",variant:"Model, color, condition or seller",variantOptional:true};
const productCode={name:"productCode",label:"Barcode or item number",max:48,optional:true};
const storefront={name:"marketCountry",label:"Country of the booking site (two letters, like US)",type:"country"};
const plans={name:"phase",label:"Which price is this?",choices:["Standard","Introductory","Renewal","Retention"]};
const profiles={
  retail:goods,
  online:{...goods,modes:["Shipping"],extras:[productCode]},
  marketplace:{...goods,modes:["Shipping"],variant:"Color, condition, seller and who ships it",extras:[productCode]},
  tech:{...goods,category:"Tech",modes:["Shipping","Pickup","In store"],variant:"Storage size, color, condition, seller or bundle",extras:[productCode]},
  onlinetech:{...goods,category:"Tech",modes:["Shipping"],variant:"Storage size, color, condition, seller or bundle",extras:[productCode]},
  grocery:{...goods,category:"Groceries",modes:["Pickup","Delivery"],variant:"Brand, size and how many",extras:[productCode]},
  ride:{category:"Rides",minutes:15,modes:["On demand"],basis:"Upfront fare before tip",location:"route",offer:"Ride type (like UberX)",variant:"Pickup and drop-off landmarks (no home addresses)"},
  meal:{category:"Delivery",minutes:30,modes:["Delivery","Pickup"],basis:"Checkout total before tip",location:"store",offer:"What you ordered, in a few words",variant:"Items, sizes and how many of each"},
  hotel:{category:"Hotels",minutes:30,modes:["One room · cash rate"],basis:"Full stay including taxes and mandatory fees",location:"property",
    offer:"Hotel name",variant:"Room type, cancellation rule, meals, and pay now or later",
    extras:[storefront,{name:"city",label:"Hotel's city and state",max:80},{name:"checkIn",label:"Check-in date",type:"date"},{name:"checkOut",label:"Check-out date",type:"date"},{name:"adults",label:"Adults sharing this room (no children)",type:"integer",max:8}]},
  flight:{category:"Flights",minutes:15,modes:["Nonstop one-way · one adult"],basis:"One adult cash fare including taxes and mandatory fees",location:"airports",
    offer:"Flight number (like AA123)",variant:"Fare type, bags and change rules (like Basic Economy, carry-on only)",
    extras:[storefront,{name:"departure",label:"From airport (3 letters, like CLT)",type:"airport"},{name:"arrival",label:"To airport (3 letters, like LGA)",type:"airport"},{name:"flyDate",label:"Departure date",type:"date"}]},
  broadband:{category:"Broadband",minutes:1440,modes:["Home internet"],basis:"Monthly service price before tax, excluding equipment and one-time fees",location:"service",
    offer:"Plan name",variant:"Speed, contract, and how long the promo price lasts",extras:[plans]},
  software:{category:"Subscriptions",minutes:1440,modes:["Monthly","Annual paid upfront","Annual billed monthly"],basis:"Charge per billing period before tax",location:"digital",
    offer:"Plan name",variant:"Edition, number of people, where you pay (app store or website) and how long the offer lasts",extras:[plans]}
};
export const markets=Object.fromEntries(Object.entries(providerDirectory).map(([name,[profile,domain]])=>[name,{...profiles[profile],domain}]));

export function usesOrigin(spec) {
  const {location}=markets[spec.provider];
  return ["route","service"].includes(location) || (location==="store" && spec.fulfillment!=="Shipping");
}
export function usesDestination(spec) {
  return markets[spec.provider].location==="route" || ["Delivery","Shipping"].includes(spec.fulfillment);
}
export function needsBranch(spec) {
  return markets[spec.provider].location==="store" && spec.fulfillment!=="Shipping";
}
export function marketLabel(spec) {
  const {location}=markets[spec.provider];
  if(location==="property")return spec.city+" · "+spec.checkIn+" to "+spec.checkOut+" · "+spec.adults+" adult"+(spec.adults==="1"?"":"s")+" · "+spec.marketCountry+" storefront";
  if(location==="airports")return spec.departure+" → "+spec.arrival+" · "+spec.flyDate+" · "+spec.marketCountry+" storefront";
  if(location==="digital")return "US storefront · "+spec.fulfillment+" · "+spec.phase;
  if(location==="service")return "Service ZIP "+spec.originZip+" · "+spec.phase;
  const branch=needsBranch(spec)?spec.branch+" · ":"";
  if(spec.fulfillment==="Shipping")return "Shipped to "+spec.destinationZip;
  return branch+spec.originZip+(usesDestination(spec)?" → "+spec.destinationZip:"")+" · "+spec.fulfillment;
}
export function windowLabel(start, minutes) {
  if (!start) return "";
  const date = new Date(start);
  if (minutes === 1440) return date.toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"}) + " (UTC day)";
  const options = {hour:"numeric",minute:"2-digit"};
  const end = new Date(date.getTime()+minutes*60000);
  return date.toLocaleDateString(undefined,{month:"short",day:"numeric"}) + " · " +
    date.toLocaleTimeString(undefined,options) + "-" + end.toLocaleTimeString(undefined,{...options,timeZoneName:"short"});
}
