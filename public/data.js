export const categories = [
    "Retail",
    "Groceries",
    "Tech",
    "Broadband",
    "Flights",
    "Hotels",
    "Rides",
    "Delivery",
    "Subscriptions",
    "Other"
];
export const currencies = [
    "USD",
    "EUR",
    "GBP",
    "CAD",
    "AUD",
    "INR",
    "JPY"
];
export function price(value, currency = "USD") {
    return new Intl.NumberFormat("en-US", {
        style: "currency",
        currency,
        currencyDisplay: "narrowSymbol",
        minimumFractionDigits: Number.isInteger(value / 100) ? 0 : 2,
        maximumFractionDigits: 2
    }).format(value / 100);
}
// A price far from the others: more than 3 times the middle price, or under a third of it, once a comparison has
// 4 prices. It may be a typo or a different item. It stays listed with a label, but the gap ("$X apart") leaves it out.
// The Worker uses the same rule (worker/read.js); the methods page explains it under "Keeping the data honest".
export const ODD_FROM = 4, ODD_RATIO = 3;
export function farFromMiddle(cents, median, count) {
    return count >= ODD_FROM && median > 0 && (cents > median * ODD_RATIO || cents * ODD_RATIO < median);
}
export function spread(t) {
    const values = t.quotes.map((q)=>q.cents).sort((a, b)=>a - b);
    const count = values.length, low = values[0] ?? 0, high = values[count - 1] ?? 0;
    const median = count ? (values[Math.floor((count - 1) / 2)] + values[Math.floor(count / 2)]) / 2 : 0;
    const kept = values.filter((v)=>!farFromMiddle(v, median, count));
    const gapLow = kept[0] ?? low, gapHigh = kept[kept.length - 1] ?? high;
    return {
        low,
        high,
        median,
        gapLow,
        gapHigh,
        farOff: count - kept.length,
        gap: gapHigh - gapLow,
        percent: gapLow > 0 ? Math.round((gapHigh - gapLow) / gapLow * 100) : null
    };
}
export function dayLabel(date) {
    return new Date(date.slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC"
    });
}
