import { strict as assert } from "node:assert";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const endpoint = "https://tlink.test/api/trade-map/measure";
const address = "12 Main Street, Melbourne VIC 3000";

async function fixture(configured = true, satellite = false) {
  const dependencies = {
    "cloudflare:workers": `export const env = { CRM_INTEGRATION_ENCRYPTION_KEY: "${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url")}" };`,
    "@/lib/admin-server": `export const sameOrigin = req => !req.headers.has("origin") || req.headers.get("origin") === new URL(req.url).origin;
      export const mfaErrorResponse = () => null;
      export const adminJson = (body, status=200) => Response.json(body, {status, headers:{"Cache-Control":"no-store"}});`,
    "@/lib/trade-access-server": "export class TradeAccessError extends Error {}",
    "@/lib/trade-team-server": `export async function requireInstallerTeamAccess(req) {
      if (!["TLinkField sample", "Bearer sample"].includes(req.headers.get("authorization"))) throw Error("AUTH_REQUIRED");
    }`,
  };
  const bundle = await build({
    stdin: { contents: `export {POST} from './src/app/api/trade-map/measure/route.ts';
      export {encryptProtectedPayload, decryptProtectedPayload} from './src/lib/trade-integration-crypto';`, resolveDir: root },
    write: false, platform: "node", bundle: true, format: "esm",
    define: { "process.env": JSON.stringify({
      ...configured && { TLINK_GOOGLE_MAPS_BROWSER_KEY: "website-key", TLINK_GOOGLE_MAPS_MAP_ID: "owned" },
      ...satellite && { TLINK_MAPTILER_BROWSER_KEY: "satellite-key" },
    }) },
    plugins: [{ name: "map-boundaries", setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => dependencies[args.path] ? { namespace: "stub", path: args.path } : undefined);
      builder.onLoad({ filter: /.*/, namespace: "stub" }, args => ({ contents: dependencies[args.path] }));
    } }],
  });
  const route = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);
  return {
    ...route,
    post: (data, headers = {}, query = "") => route.POST(new Request(endpoint + query, { method: "POST", headers, body: JSON.stringify(data) })),
  };
}

test("installer auth is required to open a private, read-only satellite view", async () => {
  const { post, decryptProtectedPayload } = await fixture();
  assert.equal((await post({ address })).status, 401);
  assert.equal((await post({ address }, { authorization: "TLinkField sample", origin: "https://elsewhere.test" })).status, 403);
  assert.equal((await post({ address, workOrderId: "other-job" }, { authorization: "Bearer sample" })).status, 403);
  for (const authorization of ["TLinkField sample", "Bearer sample"]) {
    const issued = await post({ address }, { authorization });
    assert.equal(issued.status, 200);
    const { launch, ...rest } = await issued.json();
    assert.deepEqual(rest, { ok: true });
    assert.equal(issued.headers.get("cache-control"), "no-store");
    assert.doesNotMatch(launch, /Main Street|website-key|sample/);
    const payload = await decryptProtectedPayload(launch);
    assert.deepEqual(Object.keys(payload).sort(), ["address", "expiresAt", "purpose"]);
    const view = await post({ launch }, { origin: "https://tlink.test" });
    assert.equal(view.headers.get("cache-control"), "no-store");
    assert.equal(view.headers.has("set-cookie"), false);
    assert.deepEqual(await view.json(), { ok: true, apiKey: "website-key", mapId: "owned", address });
  }
});

test("satellite measure uses the website MapTiler key independently of Google design billing", async () => {
  for (const google of [true, false]) {
    const { post } = await fixture(google, true);
    assert.equal((await post({ address })).status, 401);
    const { launch } = await (await post({ address }, { authorization: "TLinkField sample" })).json();
    assert.doesNotMatch(launch, /website-key|satellite-key|Main Street/);
    assert.equal((await post({ launch }, { origin: "https://elsewhere.test" })).status, 403);
    assert.deepEqual(await (await post({ launch })).json(), { ok: true, provider: "maptiler", apiKey: "satellite-key", address });
  }
});

test("the same short-lived Measure launch opens Google imagery first and can fall back without returning both keys", async () => {
  for (const google of [true, false]) {
    const { post } = await fixture(google, true);
    const design = "?provider=design";
    assert.equal((await post({ address }, {}, design)).status, 401);
    const { launch } = await (await post({ address }, { authorization: "Bearer sample" })).json();
    assert.equal((await post({ launch }, { origin: "https://other.test" }, design)).status, 403);
    const backup = { ok: true, provider: "maptiler", apiKey: "satellite-key", address };
    const first = await post({ launch }, {}, design);
    assert.deepEqual(await first.json(), google ? { ok: true, apiKey: "website-key", mapId: "owned", address } : backup);
    assert.deepEqual(await (await post({ launch })).json(), backup);
  }
});

test("no fallback credentials or hidden address are exposed", async () => {
  const auth = { authorization: "TLinkField sample" };
  const unconfigured = await fixture(false);
  assert.equal((await unconfigured.post({ address }, auth)).status, 503);
  const { post } = await fixture();
  for (const address of ["", "Withheld 3000", "Redacted 3000", "name@customer.test 3000"]) {
    const { launch } = await (await post({ address }, auth)).json();
    const view = await post({ launch });
    assert.equal(view.status, 200);
    assert.equal((await view.json()).address, "");
  }
});

test("expired, altered, cross-origin and unrelated protected payloads cannot open a map", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 100000 });
  const { post, encryptProtectedPayload } = await fixture();
  const { launch } = await (await post({ address }, { authorization: "Bearer sample" })).json();
  const foreign = await encryptProtectedPayload({ purpose: "other", expiresAt: Date.now() + 30000, address });
  const changed = launch.slice(0, -6) + (launch.at(-6) === "A" ? "B" : "A") + launch.slice(-5);
  for (const value of [foreign, changed, "not-encrypted", launch + ".bad"]) {
    assert.equal((await post({ launch: value })).status, 403);
  }
  assert.equal((await post({ launch }, { origin: "https://elsewhere.test" })).status, 403);
  assert.equal((await post({ launch: "x".repeat(8200) })).status, 413);
  t.mock.timers.tick(60000);
  const expired = await post({ launch });
  assert.equal(expired.status, 403);
  assert.doesNotMatch(await expired.text(), /website-key|Main Street/);
});
