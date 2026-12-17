import { copyFileSync, mkdirSync } from "node:fs";

// The review Site contains only its audited Worker, its schema and these packaging inputs.
mkdirSync("dist/server", { recursive:true });
copyFileSync("worker.mjs","dist/server/index.js");
copyFileSync("wrangler.json","dist/server/wrangler.json");
