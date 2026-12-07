class InputError extends Error {
  constructor(message,status=400){super(message);this.status=status}
}
const json=(value,status=200)=>Response.json(value,{status,headers:{"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
function field(value,max,label,optional=false){
  // An optional detail left blank (or only spaces) is stored as "".
  if(optional && (value==null || (typeof value==="string" && !value.trim()))) return "";
  if(typeof value!=="string" || !value.trim() || value.trim().length>max) throw new InputError("Check the "+label+" field.");
  return value.trim();
}
function identifier(value){if(typeof value!=="string" || !/^[a-zA-Z0-9-]{1,100}$/.test(value))throw new InputError("Invalid record.");return value}
// The one place the site learns who is signed in. Today the host supplies an authenticated id. Another sign-in,
// or a private code kept on the shopper's device, would change only this function: every limit and count below
// works on the plain id it returns ("" when no one is signed in).
export function shopperId(request){return request.headers.get("oai-authenticated-user-id")||""}
// Daily limits per signed-in person, over the last 24 hours. public/methods.html quotes these numbers.
// Prices from a connected app (posted with its connection code) are not limited and do not count.
export const PRICE_LIMIT_PER_DAY=100, COMMENT_LIMIT_PER_DAY=20, FEED_LIMIT=30;
// Lower limits in a shopper's first week, so a batch of brand-new accounts can't flood the site.
// Their prices still show right away; only how much they can add is smaller. They also count toward every
// "3 different shoppers" rule right away: a deliberate choice (Dec 2026) while the site is small, so answers
// appear sooner. To make new shoppers wait their first week instead, those rules would check isNewShopper too.
export const NEW_SHOPPER_DAYS=7, NEW_PRICE_LIMIT_PER_DAY=20, NEW_COMMENT_LIMIT_PER_DAY=5, NEW_FEED_LIMIT=3;
const dayAgo=()=>new Date(Date.now()-86400000).toISOString();
// A shopper is new until they have a price, comment or connected app on the site from before their first week.
// It is worked out each time from their own records, so nothing new is stored about anyone.
async function isNewShopper(db,owner){
  const since=new Date(Date.now()-NEW_SHOPPER_DAYS*86400000).toISOString();
  const {settled}=await db.prepare(`SELECT EXISTS(SELECT 1 FROM observations WHERE owner=? AND COALESCE(received_at,seen)<?)
    OR EXISTS(SELECT 1 FROM comments WHERE owner=? AND created<?) OR EXISTS(SELECT 1 FROM price_feeds WHERE owner=? AND created<?) AS settled`)
    .bind(owner,since,owner,since,owner,since).first();
  return !settled;
}
const limitText=(verb,limit,what,newcomer)=>"You've "+verb+" "+limit+" "+what+" in the last 24 hours, the most allowed"+(newcomer?" in your first week":"")+". Please try again tomorrow.";
// `skip` holds the rows this request would only repeat or replace, so a retry is never refused.
async function checkPriceLimit(db,owner,adding,skip){
  const {n}=await db.prepare("SELECT COUNT(*) AS n FROM observations WHERE owner=? AND received_at>=? AND channel IS NOT 'Connected app' AND id NOT IN ("+skip.map(()=>"?").join()+")")
    .bind(owner,dayAgo(),...skip).first();
  if(n+adding<=NEW_PRICE_LIMIT_PER_DAY)return;
  const newcomer=await isNewShopper(db,owner), limit=newcomer?NEW_PRICE_LIMIT_PER_DAY:PRICE_LIMIT_PER_DAY;
  if(n+adding>limit)throw new InputError(limitText("added",limit,"prices",newcomer),429);
}
async function checkCommentLimit(db,owner,id){
  const {n}=await db.prepare("SELECT COUNT(*) AS n FROM comments WHERE owner=? AND created>=? AND id<>?").bind(owner,dayAgo(),id).first();
  if(n<NEW_COMMENT_LIMIT_PER_DAY)return;
  const newcomer=await isNewShopper(db,owner), limit=newcomer?NEW_COMMENT_LIMIT_PER_DAY:COMMENT_LIMIT_PER_DAY;
  if(n>=limit)throw new InputError(limitText("posted",limit,"comments",newcomer),429);
}
async function write(db,owner,b){
  const op=b.action;
  if(op==="remove-quote"){
    await db.prepare("DELETE FROM observations WHERE id=? AND owner=?").bind(identifier(b.id),owner).run();return {};
  }
  if(op==="remove-comment"){
    // Reports go with the comment, and only when its author removes it.
    const id=identifier(b.id);
    await db.batch([db.prepare("DELETE FROM comment_reports WHERE comment=? AND EXISTS(SELECT 1 FROM comments WHERE id=? AND owner=?)").bind(id,id,owner),
      db.prepare("DELETE FROM comments WHERE id=? AND owner=?").bind(id,owner)]);
    return {};
  }
  // One report per person per comment. HIDE_AFTER_REPORTS reports from different people hide it from everyone but its author.
  if(op==="report-comment"){
    const id=identifier(b.id);
    const row=await db.prepare("SELECT owner FROM comments WHERE id=?").bind(id).first();
    if(!row)throw new InputError("Comment could not be found.",404);
    if(row.owner===owner)throw new InputError("You can't report your own comment.");
    await db.prepare("INSERT OR IGNORE INTO comment_reports(comment,owner,created) VALUES(?,?,?)").bind(id,owner,new Date().toISOString()).run();
    return {};
  }
  let t=b.thread?identifier(b.thread):null;
  const example=t && examples.some(e=>e.id===t);
  const existing=t && !example ? await db.prepare("SELECT id,offer_spec,campaign FROM threads WHERE id=?").bind(t).first() : null;
  if(t && !example && !existing)throw new InputError("Comparison could not be found.",404);
  if(op==="save"||op==="like"){
    if(!t||typeof b.enabled!=="boolean")throw new InputError("Choose a comparison.");
    const sql=b.enabled?"INSERT OR IGNORE INTO reactions(thread,owner,kind) VALUES(?,?,?)":"DELETE FROM reactions WHERE thread=? AND owner=? AND kind=?";
    await db.prepare(sql).bind(t,owner,op).run();return {thread:t};
  }
  // Speaking up: a shopper says they asked for money back, filed a complaint or shared the comparison, and later
  // what happened. Each counts once per person and comparison, and only totals are ever shown.
  if(op==="speak"||op==="outcome"){
    const kinds=op==="speak"?{asked:"spoke-asked",filed:"spoke-filed",shared:"spoke-shared"}:{refund:"outcome-refund",credit:"outcome-credit",none:"outcome-none",waiting:"outcome-waiting"};
    const kind=Object.hasOwn(kinds,b.kind)?kinds[b.kind]:null;
    if(!t||example||!kind)throw new InputError(op==="speak"?"Choose what you did.":"Choose what happened.");
    if(op==="speak"){await db.prepare("INSERT OR IGNORE INTO reactions(thread,owner,kind) VALUES(?,?,?)").bind(t,owner,kind).run();return {thread:t};}
    await db.batch([db.prepare("DELETE FROM reactions WHERE thread=? AND owner=? AND kind LIKE 'outcome-%'").bind(t,owner),
      db.prepare("INSERT INTO reactions(thread,owner,kind) VALUES(?,?,?)").bind(t,owner,kind)]);
    return {thread:t};
  }
  const alias=field(b.alias,32,"display name",true)||"Anonymous shopper";
  const key=identifier(b.key),now=new Date().toISOString();
  // A visitor's retry key cannot collide with another visitor's contribution.
  const digest=async(s)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),n=>n.toString(16).padStart(2,"0")).join("");
  const id=await digest(owner+"|"+key);
  if(op==="comment"){
    if(!t)throw new InputError("Choose a comparison.");
    const body=field(b.body,750,"comment");
    await checkCommentLimit(db,owner,id);
    await db.prepare("INSERT OR IGNORE INTO comments(id,thread,owner,alias,body,created) VALUES(?,?,?,?,?,?)").bind(id,t,owner,alias,body,now).run();return {thread:t};
  }
  if(op!=="quote"||example)throw new InputError("Start a new comparison to share a real price.");
  if(existing?.offer_spec)
    throw new InputError("Use the local quote form to confirm the market and observation time.");
  const batch=[];
  // Reports added to an existing comparison inherit its price check code.
  let campaign=existing?existing.campaign||"":testCode(b.campaign);
  if(campaign===null)throw new InputError("Use 2 to 40 letters, numbers or dashes for the price check code.");
  if(!t){
    // Item details are optional; the item, merchant, category and currency are not.
    const title=field(b.title,100,"item"),merchant=field(b.merchant,60,"merchant"),variant=field(b.variant,180,"item details",true),category=b.category,currency=b.currency;
    if(!categories.includes(category)||!currencies.includes(currency))throw new InputError("Choose a category and currency.");
    const key=[title,merchant,variant,category,currency].map(x=>x.trim().replace(/\s+/g," ").toLowerCase());
    // Reports from an organized price check stay in their own comparison.
    t=await digest(JSON.stringify(campaign?[...key,campaign]:key));
    batch.push(db.prepare("INSERT OR IGNORE INTO threads(id,title,merchant,category,variant,currency,created,campaign) VALUES(?,?,?,?,?,?,?,?)").bind(t,title,merchant,category,variant,currency,now,campaign||null));
  }
  if(!Array.isArray(b.quotes)||b.quotes.length<1||b.quotes.length>2)throw new InputError("Enter one or two price sightings.");
  await checkPriceLimit(db,owner,b.quotes.length,b.quotes.map((_,i)=>id+"-"+i));
  for(const [i,q] of b.quotes.entries()){
    if(!q||!Number.isSafeInteger(q.cents)||q.cents<0||q.cents>99999999999)throw new InputError("Enter a valid price.");
    if(typeof q.seen!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(q.seen)||Number.isNaN(Date.parse(q.seen))||new Date(q.seen).toISOString().slice(0,10)!==q.seen||q.seen>new Date(Date.now()+86400000).toISOString().slice(0,10))throw new InputError("Enter the date you saw this price.");
    let observed=null;
    if(q.observedAt!=null && q.observedAt!==""){
      observed=confirmedTime(q.observedAt);
      if(Date.parse(observed)>Date.now()+60000)throw new InputError("The time seen cannot be in the future.");
    }
    const evidence=evidenceInput(q),record={id:id+"-"+i,thread:t,cents:q.cents,evidence,campaign,
      observed:observed||q.seen,tier:await proofLevel(db,owner,evidence.proofHash,1),received:now};
    record.hash=await recordFingerprint(record);
    batch.push(db.prepare("INSERT OR IGNORE INTO observations(id,thread,owner,alias,cents,context,seen,observed_at,"+evidenceColumnNames+") VALUES("+Array(22).fill("?").join()+")")
      .bind(record.id,t,owner,alias,q.cents,field(q.context,180,"price details",true),q.seen,observed,...evidenceColumns(record)));
    batch.push(logEvidence(db,record.id));
  }
  await db.batch(batch);return {thread:t};
}
export async function communityApi(request,env){
  const owner=shopperId(request);
  try{
    if(request.method==="GET")return json(await communityRead(env.DB,owner,request.url));
    if(request.method!=="POST")return json({error:"Method unavailable."},405);
    if(!owner)return json({error:"Sign in to contribute."},401);
    const origin=request.headers.get("origin");
    if(origin && origin!==new URL(request.url).origin)return json({error:"Request origin could not be verified."},403);
    if(!request.headers.get("content-type")?.includes("application/json"))return json({error:"JSON required."},415);
    const raw=await request.text();if(raw.length>8192)return json({error:"This entry is too long."},413);
    let b;try{b=JSON.parse(raw)}catch{return json({error:"Invalid request."},400)}
    if(!b||Array.isArray(b)||typeof b!=="object")return json({error:"Invalid request."},400);
    return json(await write(env.DB,owner,b));
  }catch(e){if(e instanceof InputError)return json({error:e.message},e.status);console.error("Community request failed",e?.name);return json({error:"The community feed is temporarily unavailable. Please try again."},503)}
}
