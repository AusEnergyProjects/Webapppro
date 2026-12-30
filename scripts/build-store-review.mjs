import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { resolve, relative, isAbsolute, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdirSync, cpSync, writeFileSync, existsSync } from "node:fs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const output = process.argv[2];
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", windowsHide: true }).trim();
if (git("status", "--porcelain")) throw new Error("Commit the reviewed sources before packaging.");
const revision = git("rev-parse", "HEAD");
if (!output || !isAbsolute(output) || !relative(root,output).startsWith("..") || existsSync(output)) {
  throw new Error("Choose a new, absolute review service directory outside the source checkout.");
}
await import("./check-store-review.mjs");
mkdirSync(resolve(output,".openai"), { recursive:true });
writeFileSync(resolve(output,".openai/hosting.json"), JSON.stringify({
  project_id: "appgprj_6b235b497bc08191bf06f2b915cd367c", d1: "DB", r2: "EVIDENCE",
},null,2)+"\n");
cpSync(resolve(root,"drizzle"),resolve(output,"drizzle"), { recursive:true });
await build({
  absWorkingDir: root, entryPoints:["store-review/worker.ts"], bundle:true, format:"esm",
  platform:"neutral", mainFields:["module","main"], conditions:["worker","browser"],
  loader:{ ".png":"dataurl", ".ttf":"dataurl", ".pdf":"dataurl" },
  target:"es2022", minify:true, external:["cloudflare:workers","node:*"],
  outfile:resolve(output,"worker.mjs"),
  legalComments:"inline",
});
if (git("rev-parse","HEAD") !== revision || git("status", "--porcelain")) throw new Error("Source changed during build.");
writeFileSync(resolve(output,"source-revision.txt"), revision+"\n");
writeFileSync(resolve(output,"wrangler.json"), JSON.stringify({
  name: "tlink-store-review", main:"index.js", no_bundle:true, compatibility_date:"2026-05-15",
  compatibility_flags:["nodejs_compat","global_fetch_strictly_public"],
},null,2)+"\n");
cpSync(resolve(root,"store-review/package.mjs"),resolve(output,"package.mjs"));
writeFileSync(resolve(output,".gitignore"), "/dist/\n");
