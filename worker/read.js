// All browser-facing reads are bounded. Large comparisons return bin counts, not a list of every price.
const BOARD_SIZE = 10;
const RECORDS_PER_PAGE = 12;
const BIN_COUNT = 16;
// A comment reported by this many different people is hidden from everyone but its author, and leaves every comment count.
export const HIDE_AFTER_REPORTS = 3;
const commentShown = alias => `((SELECT COUNT(*) FROM comment_reports cr WHERE cr.comment=${alias}.id)<${HIDE_AFTER_REPORTS})`;

function pageNumber(value) {
  const n = Number(value || 0);
  if (!Number.isSafeInteger(n) || n < 0 || n > 1000000000) throw new InputError("Invalid page.");
  return n;
}
async function allRows(statement) {
  return (await statement.run()).results;
}
// A price sent with a screenshot or page fingerprint that another shopper had already sent (proofLevel in evidence.js
// stores it at level 0). It stays listed and in the price counts, but it is not another shopper, and the private
// price check leaves it out. `o` names the observations table in the query.
const copiedSQL = o => `(${o}.tier=0 AND ${o}.proof_hash IS NOT NULL)`;
const metricsSQL = `
 (SELECT COUNT(*) FROM observations o WHERE o.thread=t.id) AS count,
 (SELECT COUNT(DISTINCT owner) FROM observations o WHERE o.thread=t.id AND NOT ${copiedSQL("o")}) AS shoppers,
 (SELECT MIN(cents) FROM observations o WHERE o.thread=t.id) AS low,
 (SELECT MAX(cents) FROM observations o WHERE o.thread=t.id) AS high,
 (SELECT MAX(seen) FROM observations o WHERE o.thread=t.id) AS lastSeen,
 (SELECT AVG(cents) FROM (SELECT cents, ROW_NUMBER() OVER (ORDER BY cents) AS rn, COUNT(*) OVER () AS k
   FROM observations o WHERE o.thread=t.id) WHERE rn IN ((k+1)/2,(k+2)/2)) AS median,
 (SELECT COUNT(*) FROM comments c WHERE c.thread=t.id AND ${commentShown("c")}) AS replies,
 (SELECT COUNT(*) FROM reactions r WHERE r.thread=t.id AND r.kind='like') AS votes`;
// The gap ("$X apart") leaves out prices far from the middle (farFromMiddle in public/data.js): they stay listed, labelled.
// gapSQL reads count and median from a subquery named x.
const farSQL = x => `(${x}.count>=${ODD_FROM} AND ${x}.median>0 AND (o.cents>${x}.median*${ODD_RATIO} OR o.cents*${ODD_RATIO}<${x}.median))`;
const gapSQL = x => `
 (SELECT MIN(cents) FROM observations o WHERE o.thread=${x}.id AND NOT ${farSQL(x)}) AS gapLow,
 (SELECT MAX(cents) FROM observations o WHERE o.thread=${x}.id AND NOT ${farSQL(x)}) AS gapHigh,
 (SELECT COUNT(*) FROM observations o WHERE o.thread=${x}.id AND ${farSQL(x)}) AS farOff`;
function asSummary(row) {
  const gapLow = row.gapLow ?? row.low, gapHigh = row.gapHigh ?? row.high;
  const percent = gapLow > 0 ? Math.round((gapHigh-gapLow)/gapLow*100) : null;
  return {...row, gapLow, gapHigh, farOff:row.farOff||0, percent, saved:!!row.saved, liked:!!row.liked};
}
// Other people see when an item was started only to the hour, and a price check's start (its first price's minute) too.
// A clock window's start stays: it names the window every price in the item belongs to (methods page, Privacy).
const publicThread = t => ({...t, created: t.created ? hourStart(t.created) : t.created,
  period_start: t.period_start && t.period_minutes === 0 ? hourStart(t.period_start) : t.period_start});
async function sampleSummaries(db, owner) {
  const ids = examples.map(e=>e.id);
  const slots = ids.map(()=>"?").join(",");
  const [reactions, comments] = await db.batch([
    db.prepare(`SELECT thread, SUM(kind='like') AS votes, MAX(owner=? AND kind='like') AS liked,
      MAX(owner=? AND kind='save') AS saved FROM reactions WHERE thread IN (${slots}) GROUP BY thread`).bind(owner,owner,...ids),
    db.prepare(`SELECT thread, SUM(${commentShown("c")}) AS replies, MAX(owner=?) AS mine FROM comments c WHERE thread IN (${slots}) GROUP BY thread`).bind(owner,...ids)
  ]);
  const flags = new Map(reactions.results.map(r=>[r.thread,r]));
  const counts = new Map(comments.results.map(r=>[r.thread,r]));
  return examples.map(t=>{
    const {quotes,comments, ...base} = t;
    const {low,high,median,gapLow,gapHigh,farOff}=spread(t);
    return asSummary({...base, low, high, median, gapLow, gapHigh, farOff, count:quotes.length, shoppers:quotes.length, lastSeen:t.created.slice(0,10), replies:0, ...flags.get(t.id), ...counts.get(t.id)});
  });
}
function applySearch(params,owner) {
  const where=["EXISTS(SELECT 1 FROM observations o WHERE o.thread=t.id)"], args=[];
  const category=params.get("category"), view=params.get("view"), q=(params.get("q")||"").trim().slice(0,120);
  if(category && category!=="All") {where.push("t.category=?");args.push(category)}
  const terms=[...new Set(q.toLowerCase().split(/\s+/).filter(Boolean))];
  for (const term of terms) {
    where.push("instr(lower(t.title||' '||t.merchant||' '||t.variant||' '||t.category||' '||t.market||' '||coalesce(json_extract(t.offer_spec,'$.productCode'),'')||' '||coalesce(t.campaign,'')),lower(?))>0");
    args.push(term);
  }
  if(view==="saved") {
    where.push("t.id IN (SELECT thread FROM reactions WHERE owner=? AND kind='save')");args.push(owner);
  }
  if(view==="mine"){
    where.push("(t.id IN (SELECT thread FROM observations WHERE owner=?) OR t.id IN (SELECT thread FROM comments WHERE owner=?))");args.push(owner,owner);
  }
  return {clause:where.join(" AND "),args,category,view,terms};
}
async function readBoard(db,owner,params) {
  const filter=applySearch(params,owner);
  const sort=params.get("sort")||"newest";
  const order={newest:"created DESC",gap:"CASE WHEN gapLow>0 THEN (gapHigh-gapLow)*1.0/gapLow ELSE -1 END DESC",discussed:"replies DESC",helpful:"votes DESC",reports:"count DESC"};
  const offset=pageNumber(params.get("offset"));
  // At most the fixed number of examples can precede the requested live rows.
  const realStart=Math.max(0,offset-examples.length);
  const orderSql=Object.hasOwn(order,sort)?order[sort]:order.newest;
  const base=" FROM threads t WHERE "+filter.clause;
  const sql=`SELECT * FROM (SELECT x.*, ${gapSQL("x")} FROM (SELECT t.*, ${metricsSQL},
    EXISTS(SELECT 1 FROM reactions WHERE thread=t.id AND owner=? AND kind='save') AS saved,
    EXISTS(SELECT 1 FROM reactions WHERE thread=t.id AND owner=? AND kind='like') AS liked ${base}) x)
    ORDER BY ${orderSql}, created DESC,id DESC LIMIT ? OFFSET ?`;
  const [liveCount, real, samples]=await Promise.all([
    db.prepare("SELECT COUNT(*) AS n"+base).bind(...filter.args).first(),
    allRows(db.prepare(sql).bind(owner,owner,...filter.args,BOARD_SIZE+offset-realStart,realStart)),
    sampleSummaries(db,owner)
  ]);
  const score=t=>({gap:t.gapLow>0?(t.gapHigh-t.gapLow)/t.gapLow:-1,discussed:t.replies,helpful:t.votes,reports:t.count}[sort]||0);
  const rank=(a,b)=>score(b)-score(a)||b.created.localeCompare(a.created)||b.id.localeCompare(a.id);
  const matching=samples.filter(t=>(!filter.category||filter.category==="All"||t.category===filter.category)
     && (filter.view!=="saved"||t.saved) && (filter.view!=="mine"||t.mine)
     && filter.terms.every(term=>[t.title,t.merchant,t.variant,t.category].join(" ").toLowerCase().includes(term)));
  const pageStart=offset-realStart;
  const threads=[...real.map(asSummary),...matching].sort(rank).slice(pageStart,pageStart+BOARD_SIZE);
  const total=liveCount.n+matching.length;
  // signedIn is always true: anyone can add a price, with no account (see shopperId in api.js).
  // Times are rounded after sorting and slicing, so paging doesn't move.
  return {threads:threads.map(publicThread),total,exampleCount:matching.length,next:offset+threads.length<total?offset+threads.length:null,signedIn:true};
}
function sampleDistribution(t) {
  const values=t.quotes.map(q=>q.cents).sort((a,b)=>a-b);
  const count=values.length,low=values[0],high=values[count-1];
  const median=(values[Math.floor((count-1)/2)]+values[Math.floor(count/2)])/2;
  const width=Math.max(1,Math.ceil((high-low+1)/BIN_COUNT));
  const bins=new Map();
  for (const v of values) {
    const i=count<=8?v:Math.floor((v-low)/width);
    const bin=bins.get(i)||{minSeen:v,maxSeen:v,lo:count<=8?v:low+i*width,hi:count<=8?v:Math.min(high,low+(i+1)*width-1),n:0};
    bin.maxSeen=v;bin.n++;bins.set(i,bin);
  }
  return {count,low,high,median,bins:[...bins.values()],currency:t.currency,examples:true};
}
async function realDistribution(db,t) {
  const mid=Math.floor((t.count-1)/2), size=t.count%2?1:2;
  const width=Math.max(1,Math.ceil((t.high-t.low+1)/BIN_COUNT));
  const grouped=t.count<=8
    ? db.prepare("SELECT cents AS lo,cents AS hi,COUNT(*) AS n FROM observations WHERE thread=? GROUP BY cents ORDER BY cents").bind(t.id)
    : db.prepare(`SELECT ?+bucket*? AS lo,MIN(?,?+(bucket+1)*?-1) AS hi,MIN(cents) AS minSeen,MAX(cents) AS maxSeen,COUNT(*) AS n
        FROM (SELECT cents,CAST((cents-?)/? AS INTEGER) AS bucket FROM observations WHERE thread=?)
        GROUP BY bucket ORDER BY bucket`).bind(t.low,width,t.high,t.low,width,t.low,width,t.id);
  const [middle,buckets]=await db.batch([
    db.prepare("SELECT cents FROM observations WHERE thread=? ORDER BY cents LIMIT ? OFFSET ?").bind(t.id,size,mid),
    grouped
  ]);
  const cents=middle.results.map(r=>r.cents);
  return {currency:t.currency,count:t.count,low:t.low,high:t.high,median:cents.reduce((a,b)=>a+b,0)/cents.length,bins:buckets.results,examples:false};
}
function requestedBand(params) {
  if (!params.has("min") && !params.has("max")) return null;
  const amounts=["min","max"].map(key=>{
    const raw=params.get(key);
    if (!/^\d{1,11}$/.test(raw ?? "")) throw new InputError("Invalid price range.");
    return Number(raw);
  });
  if (amounts[0]>amounts[1]) throw new InputError("Invalid price range.");
  return amounts;
}
async function getRecordPage(db, owner, id, kind, offset, sample, band=null) {
  if(kind==="sightings" && sample) {
    const quotes=band ? sample.quotes.filter(q=>q.cents>=band[0] && q.cents<=band[1]) : sample.quotes;
    return {rows:quotes.slice(offset,offset+RECORDS_PER_PAGE),more:offset+RECORDS_PER_PAGE<quotes.length};
  }
  // Comments: hidden ones reach only their author, marked hidden:1; every row says whether this viewer reported it.
  const [query,args]=kind==="comments"
    ? [`SELECT id,alias,body,created,(owner=?) AS own,
        EXISTS(SELECT 1 FROM comment_reports cr WHERE cr.comment=c.id AND cr.owner=?) AS reported,
        NOT ${commentShown("c")} AS hidden
        FROM comments c WHERE thread=? AND (owner=? OR ${commentShown("c")}) ORDER BY created DESC,id DESC LIMIT ? OFFSET ?`,
      [owner,owner,id,owner]]
    : ["SELECT id,alias,cents,context,seen,observed_at,channel,list_cents,fees_cents,total_cents,search_rank,notice,notice_text,conditions,shopper_state,tier,campaign,record_hash,(owner=?) AS own," +
      copiedSQL("observations") + " AS proof_copied FROM observations WHERE thread=?" +
      (band ? " AND cents BETWEEN ? AND ?" : "") + " ORDER BY seen DESC,observed_at DESC,id DESC LIMIT ? OFFSET ?",
      [owner,id,...(band||[])]];
  const rows=await allRows(db.prepare(query).bind(...args,RECORDS_PER_PAGE+1,offset));
  const page=rows.slice(0,RECORDS_PER_PAGE);
  // Other people see a comment's time only to the hour; its author sees the exact time.
  return {rows:kind==="comments"?page.map(r=>r.own?r:{...r,created:hourStart(r.created)}):page.map(publicSighting),more:rows.length>RECORDS_PER_PAGE};
}
// The lowest and highest prices in the gap, so the price tags match the "$X apart" headline.
async function endpointReports(db,owner,t,sample) {
  const low = t.gapLow ?? t.low, high = t.gapHigh ?? t.high;
  const prices = low === high ? [low] : [low,high];
  if (sample) return prices.map(cents => sample.quotes.find(q => q.cents === cents));
  const results = await db.batch(prices.map(cents => db.prepare(
    "SELECT id,cents,context,seen,observed_at,channel,alias,(owner=?) AS own FROM observations WHERE thread=? AND cents=? ORDER BY seen DESC,observed_at DESC,id DESC LIMIT 1"
  ).bind(owner,t.id,cents)));
  return results.map(result => result.results[0]).filter(Boolean).map(publicSighting);
}
// The speak-up count: how many people asked for money back, filed a complaint or shared, and what they say happened.
// Totals only, and only once enough people have added prices for the numbers to mean something.
const SPEAK_MIN_PEOPLE = 3;
async function speakUpSummary(db, thread, people) {
  if (people < SPEAK_MIN_PEOPLE) return null;
  const rows = await allRows(db.prepare(`SELECT kind, COUNT(*) AS n FROM reactions WHERE thread=? AND (kind LIKE 'spoke-%' OR kind LIKE 'outcome-%') GROUP BY kind`).bind(thread));
  // A total under 3 could point to one person (say, the only high price on the page), so it shows as 0.
  const n = Object.fromEntries(rows.map(r => [r.kind, r.n >= SPEAK_MIN_PEOPLE ? r.n : 0]));
  return {people, asked:n["spoke-asked"]||0, filed:n["spoke-filed"]||0, shared:n["spoke-shared"]||0,
    refund:n["outcome-refund"]||0, credit:n["outcome-credit"]||0, none:n["outcome-none"]||0, waiting:n["outcome-waiting"]||0};
}
async function readItem(db,owner,id,includeRecords=true) {
  const sample=examples.find(e=>e.id===id);
  const t=sample?(await sampleSummaries(db,owner)).find(s=>s.id===id):await db.prepare(`
    SELECT x.*, ${gapSQL("x")} FROM (SELECT t.*, ${metricsSQL},
    EXISTS(SELECT 1 FROM reactions WHERE thread=t.id AND owner=? AND kind='save') AS saved,
    EXISTS(SELECT 1 FROM reactions WHERE thread=t.id AND owner=? AND kind='like') AS liked
    FROM threads t WHERE id=?) x`).bind(owner,owner,id).first();
  if(!t||!t.count)throw new InputError("This comparison is no longer available.",404);
  const [plot,edges,quotes,replies,evidence,speakup]=await Promise.all([
    sample?sampleDistribution(sample):realDistribution(db,t),
    endpointReports(db,owner,t,sample),
    includeRecords && getRecordPage(db,owner,id,"sightings",0,sample),
    includeRecords && getRecordPage(db,owner,id,"comments",0,sample),
    sample?null:evidenceSummary(db,t),
    sample?null:speakUpSummary(db,t.id,t.shoppers)
  ]);
  const summary={...publicThread(asSummary(t)),plot:{...plot,edges,farOff:t.farOff||0},evidence,speakup};
  return includeRecords ? {...summary,quotes:quotes.rows,comments:replies.rows,moreQuotes:quotes.more,moreComments:replies.more} : summary;
}
// The private price check ("Was I charged fairly?"). This read returns only what other people saw, and how many of the
// prices in it are the viewer's own (`mine`), never their amounts.
// The shopper's own price never reaches the server: their device compares it (public/answer.js).
// public/methods.html#answer describes these rules in plain words.
const ANSWER_ROWS = 5000;
const ANSWER_RECENT_DAYS = 30;  // Typed reports: prices from the last 30 days.
const ANSWER_MIN_PEOPLE = 3;    // The timing spread appears only once this many other people checked.
// The same offer across clock windows, up to now: the last 2 hours for short windows, the last 7 days for daily ones.
const answerLookback = minutes => minutes >= 1440 ? 7*1440 : 120;
function answerStats(t, all, scope) {
  // Each person counts once, with their newest price, so no one person can set the usual range.
  const newest = new Map(), later = (a, b) => (a.observed_at||a.seen) > (b.observed_at||b.seen) ||
    ((a.observed_at||a.seen) === (b.observed_at||b.seen) && a.seq > b.seq);
  for (const row of all) {
    const prior = newest.get(row.who);
    if (!prior || later(row, prior)) newest.set(row.who, row);
  }
  // Prices far from the middle are left out, the same rule as the gap (farFromMiddle in public/data.js),
  // so one typo or fake price can't stretch the usual range. Everything below counts only the prices kept.
  const everyone = [...newest.values()];
  const sorted = everyone.map(r=>r.cents).sort((a,b)=>a-b);
  const middle = sorted.length ? (sorted[Math.floor((sorted.length-1)/2)]+sorted[Math.floor(sorted.length/2)])/2 : 0;
  const rows = everyone.filter(r=>!farFromMiddle(r.cents, middle, everyone.length));
  const cents = rows.map(r=>r.cents).sort((a,b)=>a-b), n = cents.length, people = n, farOff = everyone.length - n;
  const stats = {id:t.id, title:t.title, merchant:t.merchant, category:t.category, variant:t.variant, currency:t.currency,
    market:t.market||"", period_start:t.period_start ? (t.period_minutes === 0 ? hourStart(t.period_start) : t.period_start) : null, period_minutes:t.period_minutes||null, campaign:t.campaign||"",
    offer_spec:t.offer_spec||null, examples:!!t.examples, scope, n, people, farOff, proof:rows.filter(r=>r.tier>0).length,
    timed:n>0 && rows.every(r=>r.observed_at)};
  if (!n) return stats;
  const at = share => cents[Math.round(share*(n-1))];
  const days = rows.map(r=>(r.observed_at||r.seen).slice(0,10)).sort();
  Object.assign(stats, {low:cents[0], p10:at(.1), median:(cents[Math.floor((n-1)/2)]+cents[Math.floor(n/2)])/2, p90:at(.9), high:cents[n-1],
    spanDays:Math.round((Date.parse(days.at(-1))-Date.parse(days[0]))/86400000)+1});
  if (stats.timed) {
    // Other shoppers' times are only ever used to the clock hour, the same detail anyone can see for each price.
    const hours = rows.map(r=>Math.floor(Date.parse(r.observed_at)/3600000));
    stats.earliest = new Date(Math.min(...hours)*3600000).toISOString();
    stats.spanHours = people >= ANSWER_MIN_PEOPLE ? Math.max(...hours)-Math.min(...hours) : null;
  } else {
    stats.earliest = days[0];
    stats.spanHours = null;
  }
  return stats;
}
async function readAnswer(db, owner, id) {
  const sample = examples.find(e=>e.id===id);
  if (sample) return answerStats(sample, sample.quotes.map((q,seq)=>({cents:q.cents, who:q.id, tier:0, seen:q.seen, observed_at:null, seq})), {kind:"example"});
  const t = await db.prepare("SELECT id,title,merchant,category,variant,currency,market,period_start,period_minutes,offer_spec,campaign FROM threads WHERE id=?").bind(id).first();
  if (!t) throw new InputError("This comparison is no longer available.",404);
  let scope, where, args;
  if (t.campaign) {
    // An organized price check is one test: every price in it counts.
    scope = {kind:"check", code:t.campaign}; where = "thread=?"; args = [t.id];
  } else if (t.offer_spec && t.period_start) {
    // The shopper is checking a price they see now, so the comparison runs up to now, whichever window they picked.
    const lookback = answerLookback(t.period_minutes), step = t.period_minutes*60000, now = Date.now();
    const from = new Date(Math.floor((now-lookback*60000)/step)*step).toISOString();
    const key = JSON.stringify(offerKey(JSON.parse(t.offer_spec)));
    const nearby = await allRows(db.prepare(`SELECT id,offer_spec FROM threads WHERE merchant=? AND campaign IS NULL AND offer_spec IS NOT NULL
      AND period_start>=? AND period_start<=? ORDER BY period_start DESC LIMIT 500`).bind(t.merchant, from, new Date(now).toISOString()));
    const ids = nearby.filter(row=>JSON.stringify(offerKey(JSON.parse(row.offer_spec)))===key).map(row=>row.id).slice(0,40);
    scope = {kind:"window", minutes:lookback};
    if (!ids.length) return {...answerStats(t, [], scope), mine:0};
    where = "thread IN ("+ids.map(()=>"?").join(",")+")"; args = ids;
  } else {
    const from = new Date(Date.now()-ANSWER_RECENT_DAYS*86400000).toISOString().slice(0,10);
    scope = {kind:"recent", days:ANSWER_RECENT_DAYS}; where = "thread=? AND seen>=?"; args = [t.id, from];
  }
  // The viewer's own prices are left out: the check compares them with everyone else. So are copies of another
  // shopper's proof, which would count one sighting twice.
  const independent = " AND NOT " + copiedSQL("observations");
  const rows = await allRows(db.prepare("SELECT cents,owner AS who,tier,seen,observed_at,rowid AS seq FROM observations WHERE "+where+" AND owner<>?"+independent+" ORDER BY coalesce(observed_at,seen) DESC,rowid DESC LIMIT ?")
    .bind(...args, owner, ANSWER_ROWS));
  const people = (await db.prepare("SELECT COUNT(DISTINCT owner) AS n FROM observations WHERE thread=?"+independent).bind(t.id).first()).n;
  const mine = owner ? (await db.prepare("SELECT COUNT(*) AS n FROM observations WHERE "+where+" AND owner=?").bind(...args, owner).first()).n : 0;
  return {...answerStats(t, rows, scope), mine, speakup:await speakUpSummary(db, t.id, people)};
}
// The private You page (words and markup in public/you.js). It is worked out from the shopper's own prices each
// time it is asked for: nothing is stored, and the answer holds no price, no date, no count of prices and no shopper id.
// public/methods.html#you describes these rules in plain words.
// The same number as MIN_SETUP_SHOPPERS (evidence.js) and SPEAK_MIN_PEOPLE above: how many different shoppers an
// item needs before its setup totals and speak-up totals can show.
const YOU_SHOPPERS = 3;
const YOU_ITEMS = 200;  // Only the items this shopper added a counted price to most recently are looked at.
async function readYou(db, owner) {
  const none = {stickers:[], did:null};
  if (!owner) return none;
  // "Newest" and "most recently" go by when the site received a price (received_at), then by rowid. A price from the
  // list of stores that replaces the same shopper's earlier one keeps its rowid and gets a new received_at
  // (recordLocalPrice in feeds.js), so rowid alone would call it old. A row with no received_at sorts as older
  // than every row that has one.
  const received = "COALESCE(o.received_at,'')";
  // shoppers: different shoppers on the item. ahead: other shoppers whose first counted price there was stored
  // before this shopper's first one (place in line goes by rowid, which a replaced price keeps). Both stop counting
  // at YOU_SHOPPERS, which is all the rules below need.
  const upTo = extra => `(SELECT COUNT(*) FROM (SELECT DISTINCT o.owner FROM observations o
    WHERE o.thread=m.thread AND NOT ${copiedSQL("o")}${extra} LIMIT ${YOU_SHOPPERS}))`;
  // The one price of this shopper's that the site received most recently, among all of them or only those `only` keeps.
  const lastOf = only => db.prepare(`SELECT o.thread, t.title, ${copiedSQL("o")} AS copied FROM observations o JOIN threads t ON t.id=o.thread
      WHERE o.owner=?${only} ORDER BY ${received} DESC, o.rowid DESC LIMIT 1`).bind(owner);
  const [latest, latestCounted, counted] = await db.batch([
    // The price this shopper added most recently, whether or not it counts.
    lastOf(""),
    // Their newest price: of their prices that are not copies, the one received most recently.
    lastOf(` AND NOT ${copiedSQL("o")}`),
    // One row per item this shopper has a counted price on. A copy of another shopper's proof is not a counted price,
    // the same rule as `shoppers` in metricsSQL, so the You page always agrees with the item page. Copies are left
    // out here, so an item where this shopper has only a copy can never give a sticker.
    db.prepare(`SELECT m.thread, t.period_start, t.period_minutes, t.campaign,
      ${upTo("")} AS shoppers, ${upTo(" AND o.rowid<m.first AND o.owner<>?")} AS ahead
      FROM (SELECT o.thread, MAX(${received}) AS got, MAX(o.rowid) AS top, MIN(o.rowid) AS first FROM observations o
        WHERE o.owner=? AND NOT ${copiedSQL("o")} GROUP BY o.thread ORDER BY got DESC, top DESC LIMIT ?) m
      JOIN threads t ON t.id=m.thread`).bind(owner, owner, YOU_ITEMS)
  ]);
  const last = latest.results[0], newest = latestCounted.results[0], rows = counted.results;
  // No prices at all: never added one, or removed every one.
  if (!last) return none;
  // Among the first three different shoppers still on an item that has at least three.
  const reached = row => row.shoppers >= YOU_SHOPPERS && row.ahead < YOU_SHOPPERS;
  const stickers = rows.length ? ["first-price"] : [];
  if (rows.some(reached)) stickers.push("three-shoppers");
  // One sentence about the newest price, which is never a copy. A shopper whose prices are all copies has none.
  const did = newest ? {kind:"added", item:newest.thread, title:newest.title} : null;
  const row = newest && rows.find(r => r.thread === newest.thread);
  if (row) {
    // "Needs more shoppers" is said only while the item's clock window is still running. A typed comparison or a
    // price check has no window. (A closed window can still take a late price for 24 hours, feeds.js, so it may
    // yet reach three; the sentence just stops counting down once the window has closed.)
    const running = !row.period_start || !!row.campaign || Date.parse(row.period_start) + row.period_minutes*60000 > Date.now();
    if (reached(row)) did.kind = "reached";
    else if (row.shoppers < YOU_SHOPPERS && running) Object.assign(did, {kind:"short", needed:YOU_SHOPPERS - row.shoppers});
  }
  // Only when the price added most recently is a copy does the answer name it, so the page can say it counts toward
  // nothing. Otherwise there is no `copy` key at all, and the empty answer stays exactly as above.
  return last.copied ? {stickers, did, copy:{item:last.thread, title:last.title}} : {stickers, did};
}
async function communityRead(db,owner,url) {
  const p=new URL(url).searchParams, mode=p.get("mode");
  if(mode==="you") return {you:await readYou(db,owner)};
  if(mode==="answer") return {answer:await readAnswer(db,owner,identifier(p.get("id"))),signedIn:true};
  if(mode==="featured") {
    // The home headline needs prices from two different shoppers (copies of another shopper's proof don't count),
    // so one shopper's two prices never make it.
    const live = await allRows(db.prepare(`SELECT t.id,t.title FROM threads t WHERE
      (SELECT COUNT(DISTINCT o.owner) FROM observations o WHERE o.thread=t.id AND NOT ${copiedSQL("o")})>=2
      ORDER BY t.created DESC,t.id DESC LIMIT 4`));
    const choices = [...live];
    for (const sample of examples) {
      if (choices.length >= 4) break;
      choices.push({id:sample.id,title:sample.title});
    }
    const selected = choices.find(choice=>choice.id===p.get("id")) || choices[0];
    return {item:await readItem(db,owner,selected.id,false),choices};
  }
  if(mode==="board") return readBoard(db,owner,p);
  if(mode==="item") return {item:await readItem(db,owner,identifier(p.get("id"))),signedIn:true};
  if(mode==="sightings"||mode==="comments") {
    const id=identifier(p.get("id"));
    return getRecordPage(db,owner,id,mode,pageNumber(p.get("offset")),examples.find(e=>e.id===id),mode==="sightings"?requestedBand(p):null);
  }
  // Older clients receive the first bounded page with the original field names.
  const board=await readBoard(db,owner,p);
  return {...board,threads:await Promise.all(board.threads.map(t=>readItem(db,owner,t.id)))};
}
