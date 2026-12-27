import { strict as assert } from "node:assert";
import test from "node:test";
import { findTLinkTools } from "../src/lib/tlink-tool-search.ts";

const enabled = { businessOperations: true, priceBook: true, teamAccess: true, leadAccess: true, bulkImport: true };
const search = (term, flags = {}, partner = "installer") => findTLinkTools(term, partner, { ...enabled, ...flags });

test("everyday trade language opens the right workspace or finance tab", () => {
  for (const [term, workspace, view] of [
    ["STAFF permissions", "team"], ["licence renew", "team"], ["invite worker", "team"],
    ["measure", "design"], ["roof", "design"], ["job map", "map"], ["completed jobs", "work", "jobs"],
    ["bookings", "work", "schedule"], ["paperwork", "forms"], ["induction", "training"],
    ["invoices", "finance", "invoices"], ["unpaid", "finance", "invoices"], ["quote", "finance", "quotes"],
    ["profit", "finance", "reports"], ["labour rates", "finance", "pricebook"], ["network", "network"],
    ["follow-ups", "email-templates"], ["import", "work", "import"], ["chat", "messages"],
    ["verification", "account"], ["rebate", "calculator"], ["tasks", "tasks"], ["today", "work", "today"],
    ["integrations", "work", "integrations"], ["leads", "work", "leads"], ["sales", "sales"],
  ]) assert.deepEqual(search(term)[0]?.destination, view ? { workspace, view } : { workspace }, term);
});

test("wholesale and trade searches respect dashboard feature gates", () => {
  assert.deepEqual(search("permissions", { teamAccess: false }), []);
  assert.deepEqual(search("manage team", { businessOperations: false }), []);
  assert.deepEqual(search("price book", { priceBook: false }), []);
  assert.deepEqual(search("offered", { leadAccess: false }), []);
  assert.deepEqual(search("training", {}, "supplier"), []);
  assert.deepEqual(search("orders", { businessOperations: false }, "supplier"), []);
  assert.deepEqual(search("bulk", { bulkImport: false }, "supplier"), []);
  assert.equal(search("orders", {}, "supplier")[0].destination.workspace, "orders");
  assert.equal(search("products", {}, "supplier")[0].destination.workspace, "products");
  assert.equal(search("import", {}, "supplier")[0].destination.workspace, "import");
});

test("tool matches are bounded and don't swallow searches for particular records", () => {
  for (const term of ["", "q", "%%", "jobs 1234", "123 Main Road", "Sally Smith", "0400 000 000"]) {
    assert.deepEqual(search(term), []);
  }
  assert.ok(search("in").length <= 4);
  assert.equal(search("map")[0].destination.workspace, "map");
});
