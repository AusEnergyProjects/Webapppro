import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), "utf8");
const command = read("../src/components/TLinkCommandCentre.tsx");
const searchRoute = read("../src/app/api/tlink-search/route.ts");
const dashboard = read("../src/components/DirectTradeDashboard.tsx");
const crm = read("../src/components/InstallerCrmWorkspace.tsx");
const products = read("../src/components/InstallerProductMarketplace.tsx");
const priceBook = read("../src/components/TradePriceBookWorkspace.tsx");
const supplierProducts = read("../src/components/SupplierCatalogueWorkspace.tsx");
const purchasing = read("../src/components/TradePurchasingWorkspace.tsx");
const styles = [
  read("../src/app/globals.css"),
  read("../src/app/protected-workspaces.css"),
  read("../src/components/TLinkChrome.css"),
].join("\n");
const adminCatalogueStyles = read("../src/components/AdminCatalogueWorkspace.module.css");

test("the TLink command centre uses a bounded role scoped server search", () => {
  assert.match(dashboard, /TLinkCommandCentre/);
  assert.match(command, /\/api\/tlink-search\?q=/);
  assert.doesNotMatch(command, /\/api\/(trade-crm|product-marketplace|supplier-products|trade-purchasing|trade-team)/);
  assert.match(command, /}, 220\)/);
  assert.match(command, /requestRef\.current\?\.abort\(\)/);
  assert.match(searchRoute, /requireFirebaseIdentity/);
  assert.match(searchRoute, /requireInstallerTeamAccess/);
  assert.match(searchRoute, /TradeAccessError/);
  assert.match(searchRoute, /sameOrigin\(request\)/);
  assert.match(searchRoute, /accountEntitlements/);
  assert.match(searchRoute, /RESULT_LIMIT = 32/);
  assert.match(searchRoute, /KIND_LIMIT = 8/);
  assert.match(searchRoute, /\.flat\(\)\.slice\(0, RESULT_LIMIT\)/);
  assert.match(searchRoute, /entitlements\.features\.business_operations/);
  assert.match(searchRoute, /teamAccess\?\.canViewPriceBook/);
  assert.match(searchRoute, /FROM trade_price_book_items/);
  assert.match(searchRoute, /entitlements\.features\.team_access/);
  assert.match(command, /partnerType === "installer"/);
  assert.match(command, /Australian Energy Assessments protected household contact details are never indexed/);
  assert.doesNotMatch(searchRoute, /address_line_1|private_notes/);
  assert.match(searchRoute, /protected_detail\.customer_source = 'platform_private'/);
  assert.match(searchRoute, /CASE WHEN work\.source_type = 'opportunity' OR detail\.customer_source = 'platform_private'/);
});

test("command results open the matching focused workspace", () => {
  assert.match(dashboard, /setCommandTarget\(target\)/);
  assert.match(crm, /navigationTarget\.kind === "job"/);
  assert.match(crm, /navigationTarget\.kind === "customer"/);
  assert.match(crm, /navigationTarget\.kind === "new-job"/);
  assert.match(priceBook, /navigationTarget\?\.kind === "product"/);
  assert.match(command, /Your products and prices/);
  assert.match(supplierProducts, /setCatalogueView\("catalogue"\)/);
  assert.match(purchasing, /setSelectedId\(navigationTarget\.id\)/);
  assert.match(command, /record\.kind !== "order"/);
  assert.match(command, /partnerType === "supplier" && businessOperations/);
  assert.doesNotMatch(dashboard, /TradePurchasingWorkspace user=\{user\} partnerType="installer"/);
});

test("command search supports keyboard and responsive field use", () => {
  assert.match(command, /event\.key\.toLowerCase\(\) === "k"/);
  assert.match(command, /event\.key === "ArrowDown"/);
  assert.match(command, /event\.key === "Enter"/);
  assert.match(command, /AbortController/);
  assert.match(command, /<dialog ref=\{dialogRef\}/);
  assert.match(command, /dialog\?\.showModal\(\)/);
  assert.match(command, /aria-activedescendant=/);
  assert.match(command, /selectedResult\.current\?\.scrollIntoView/);
  assert.match(styles, /\.tlink-command-backdrop/);
  assert.match(styles, /\.tlink-command-dialog/);
  assert.match(styles, /align-items: flex-end; padding: 0/);
});

test("the portal brand remains a horizontal row without clipped text", () => {
  assert.match(styles, /\.trade-portal-brand > \.tlink-brand \{[^}]*display: flex;[^}]*flex-direction: row/);
  assert.match(styles, /\.trade-portal-brand \.tlink-brand > span > small \{[^}]*white-space: nowrap/);
});

test("new TLink command copy avoids prohibited dash characters", () => {
  assert.doesNotMatch(command + searchRoute + dashboard, /[\u2013\u2014]/);
});

test("catalogue result sets default to responsive rows and columns", () => {
  assert.match(products, /marketplace-product-columns/);
  assert.match(supplierProducts, /supplier-product-columns/);
  assert.match(styles, /\.marketplace-product-columns/);
  assert.match(styles, /\.supplier-product-columns/);
  assert.match(adminCatalogueStyles, /\.workspace :global\(\.admin-catalogue-columns\)/);
  assert.match(styles, /grid-template-columns: var\(--marketplace-grid/);
  assert.match(adminCatalogueStyles, /\.workspace :global\(\.admin-catalogue-columns\) \{[^}]*gap: 10px/);
  assert.match(styles, /\.crm-dynamic-columns \{[^}]*gap: 10px/);
  assert.match(styles, /\.crm-record-data-row \{[^}]*display: grid;[^}]*gap: 10px/);
  assert.match(products, /aria-busy=\{catalogueLoading\}/);
  assert.match(products, /role="table" aria-label="Approved wholesale products"/);
  assert.match(products, /data-label=\{column\.label\}/);
  assert.match(styles, /\.marketplace-product-grid \[data-label\]::before/);
  assert.match(styles, /\.marketplace-product-grid > article \{ gap: 14px; grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); min-width: 0/);
  assert.match(styles, /\.marketplace-filterbar,[\s\S]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(styles, /@media \(max-width: 520px\) \{[\s\S]*\.marketplace-filterbar,[\s\S]*grid-template-columns: 1fr/);
  assert.match(styles, /\.trade-portal-shell > \.dashboard-workspace-nav \{[^}]*max-width: 100vw;[^}]*overflow-x: auto;[^}]*width: 100%/);
});
