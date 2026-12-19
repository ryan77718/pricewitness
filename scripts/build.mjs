import {readFile,writeFile,mkdir,readdir,cp,rename,rm} from "node:fs/promises";
import {createHash} from "node:crypto";
import {extname,dirname} from "node:path";
import {companionZip} from "./companion-zip.mjs";
const types={".webmanifest":"application/manifest+json",".html":"text/html; charset=utf-8",".css":"text/css; charset=utf-8",".js":"text/javascript; charset=utf-8",".svg":"image/svg+xml",".jpg":"image/jpeg",".png":"image/png",".webp":"image/webp"};
const assets={};
for(const entry of await readdir("public",{withFileTypes:true})){
  // Folders (public/vendor) hold large reader files. They are copied to dist/static and served as plain files, not built into the Worker.
  if(!entry.isFile())continue;
  const name=entry.name;
  const content=await readFile("public/"+name);
  const etag = '"' + createHash("sha256").update(content).digest("hex") + '"';
  assets[name]={type:types[extname(name)],etag,body:content.toString("base64")};
}
const providers=await readFile("companion/providers.js");
assets["companion/providers.js"]={type:types[".js"],etag:'"'+createHash("sha256").update(providers).digest("hex")+'"',body:providers.toString("base64")};
const extension=await companionZip();
assets["price-companion.zip"]={type:"application/zip",etag:'"'+createHash("sha256").update(extension).digest("hex")+'"',body:extension.toString("base64")};
const shared=[providers.toString("utf8"),...await Promise.all(["data","markets","share-draft","evidence"].map(name=>readFile("public/"+name+".js","utf8")))];
const data=shared.join("\n").replace(/^export /gm,"").replace(/^import .*?;\r?$/gm,"");
// The phone's share helper (a service worker) is built as one classic script from share-worker.js and its imports.
// A classic service worker's script is fetched with the site's cookies, so it loads behind a sign-in such as
// Cloudflare Access. Chrome fetched the module version without the cookie and got the sign-in page.
const helperParts=[providers.toString("utf8"),...await Promise.all(["markets","share-draft","share-worker"].map(name=>readFile("public/"+name+".js","utf8")))];
const helper=Buffer.from("// Built by scripts/build.mjs from companion/providers.js and public/markets.js, share-draft.js and share-worker.js.\n(()=>{\n"+helperParts.join("\n").replace(/^export /gm,"").replace(/^import .*?;\r?$/gm,"")+"\n})();\n");
assets["share-worker.js"]={type:types[".js"],etag:'"'+createHash("sha256").update(helper).digest("hex")+'"',body:helper.toString("base64")};
const api = (await Promise.all(["examples","api","read","feeds","evidence","owner"].map(name=>readFile("worker/"+name+".js","utf8")))).join("\n");
const runtime=await readFile("worker/router.js","utf8");
await mkdir("dist/server",{recursive:true});await mkdir("dist/.openai",{recursive:true});
const staging = "dist/server/build-" + process.pid + ".tmp";
await writeFile(staging,"const assets="+JSON.stringify(assets)+";\n"+data+"\n"+api+"\n"+runtime);
await rename(staging,"dist/server/index.js");
await rm("dist/static",{recursive:true,force:true});await cp("public/vendor","dist/static/vendor",{recursive:true});
// On Cloudflare these are served as plain files without running the Worker (wrangler.jsonc), so page views cost
// nothing and don't count toward the daily request limit. The Worker keeps its own copy for the local preview and tests.
for(const [name,asset] of Object.entries(assets)){
  await mkdir(dirname("dist/static/"+name),{recursive:true});await writeFile("dist/static/"+name,Buffer.from(asset.body,"base64"));
}
await writeFile("dist/static/_headers",["/*","  X-Content-Type-Options: nosniff","  Referrer-Policy: same-origin","  Permissions-Policy: camera=(), microphone=(), geolocation=()","  X-Frame-Options: DENY","  Content-Security-Policy: frame-ancestors 'none'",""].join(String.fromCharCode(10)));
await cp(".openai/hosting.json","dist/.openai/hosting.json");await cp("drizzle","dist/.openai/drizzle",{recursive:true});
console.log("Built PriceWitness with "+Object.keys(assets).length+" assets.");
