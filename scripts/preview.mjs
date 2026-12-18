import {createServer} from "node:http";
import {localDatabase} from "./local-database.mjs";
import {mkdirSync,existsSync} from "node:fs";
import {stat,readFile} from "node:fs/promises";
import {resolve,sep,extname} from "node:path";
import {pathToFileURL} from "node:url";
import {spawnSync} from "node:child_process";
if(!existsSync("dist/server/index.js") || !process.env.PW_SKIP_BUILD){
 const run=spawnSync(process.execPath,["scripts/build.mjs"],{stdio:"inherit"});if(run.status!==0)process.exit(1);
}
const bundle = pathToFileURL(resolve("dist/server/index.js"));
let revision, worker;
async function currentWorker() {
  const {mtimeNs} = await stat(bundle, {bigint:true});
  if (mtimeNs !== revision) {
    worker = import(bundle.href + "?build=" + mtimeNs);
    revision = mtimeNs;
  }
  return (await worker).default;
}
mkdirSync(".sites-runtime",{recursive:true});const DB=localDatabase(process.env.PW_LOCAL_DB||".sites-runtime/preview.sqlite");
const port=Number(process.env.PORT||4387);
// The person check is off locally. To try it, set PW_REQUIRE_BOT_CHECK=yes with Cloudflare's published Turnstile
// test keys in PW_TURNSTILE_SITE_KEY and PW_TURNSTILE_SECRET.
const env={DB,...(process.env.PW_REQUIRE_BOT_CHECK?{REQUIRE_BOT_CHECK:process.env.PW_REQUIRE_BOT_CHECK,
  TURNSTILE_SITE_KEY:process.env.PW_TURNSTILE_SITE_KEY,TURNSTILE_SECRET:process.env.PW_TURNSTILE_SECRET}:{}),
  // PW_OWNER_LOCAL=yes makes this local preview's visitor the owner (worker/owner.js), for trying the owner page.
  ...(process.env.PW_OWNER_LOCAL==="yes"?{OWNER_LOCAL:"yes"}:{})};
// The large reader files in public/vendor are copied to dist/static by the build and served here as plain files.
const staticRoot=resolve("dist/static"),staticTypes={".js":"text/javascript; charset=utf-8",".wasm":"application/wasm",".gz":"application/octet-stream",".txt":"text/plain; charset=utf-8"};
async function serveStatic(req,res){
 let path;try{path=decodeURIComponent(new URL(req.url,"http://127.0.0.1").pathname)}catch{return false}
 if(!path.startsWith("/vendor/")||!["GET","HEAD"].includes(req.method))return false;
 const file=resolve(staticRoot,"."+path);
 if(!file.startsWith(staticRoot+sep)||!staticTypes[extname(file)])return false;
 try{
  const body=await readFile(file);
  res.writeHead(200,{"Content-Type":staticTypes[extname(file)],"Content-Length":body.length,"Cache-Control":"public, max-age=86400","X-Content-Type-Options":"nosniff"});
  res.end(req.method==="HEAD"?undefined:body);return true;
 }catch{return false}
}
createServer(async(req,res)=>{
 try{
  if(await serveStatic(req,res))return;
  const chunks=[];let size=0;for await(const part of req){size+=part.length;if(size>8192){res.writeHead(413);res.end();return}chunks.push(part)}
  const headers=new Headers();for(const [k,v] of Object.entries(req.headers))if(typeof v==="string")headers.set(k,v);
  // The browser sends its own private device code (public/device.js), as on the hosted site.
  const request=new Request("http://127.0.0.1:"+port+req.url,{method:req.method,headers,body:chunks.length?Buffer.concat(chunks):undefined});
  const response=await (await currentWorker()).fetch(request,env);res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
 }catch{res.writeHead(500);res.end("Preview error")}
}).listen(port,"127.0.0.1",()=>console.log("PriceWitness running at http://127.0.0.1:"+port));
