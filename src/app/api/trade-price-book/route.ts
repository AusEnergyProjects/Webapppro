import { getD1 } from "../../../../db";
import { mfaErrorResponse, adminJson, cleanAdminText, sameOrigin } from "@/lib/admin-server";
import { normalisePriceBookInput, normalisePriceBookCategory, parsePriceBookSolarPanel, priceBookSolarEquipment, PRICE_BOOK_ITEM_TYPES } from "@/lib/trade-price-book";
import { requireInstallerTeamAccess, type TeamAccess } from "@/lib/trade-team-server";
import { verifiedTradeAccountPredicate } from "@/lib/trade-access-server";

export const runtime = "edge";

type Row = Record<string, unknown>;

function errorResponse(error: unknown) {
  const mfa = mfaErrorResponse(error);
  if (mfa) return mfa;
  const code = error instanceof Error ? error.message : "";
  const stockCode = `${code} ${error instanceof Error && error.cause instanceof Error ? error.cause.message : ""}`;
  if (stockCode.includes("STOCK_UNITS_LOCKED")) return adminJson({ ok: false, error: "This item tracks stock. Keep its type and unit unchanged, or finish its stock movements and turn tracking off first." }, 409);
  if (code === "AUTH_REQUIRED") return adminJson({ ok: false, error: "Sign in to continue." }, 401);
  if (["ACCOUNT_INACTIVE", "INSTALLER_ONLY", "FULL_ACCESS_REQUIRED", "TEAM_ACCESS_REQUIRED", "TEAM_ACCESS_RECORD_REQUIRED"].includes(code)) {
    return adminJson({ ok: false, error: "An active verified installer account is required." }, 403);
  }
  if (code === "PRICE_BOOK_VIEW_REQUIRED") return adminJson({ ok: false, error: "Ask the business owner for permission to view the price book." }, 403);
  if (code === "PRICE_BOOK_MANAGEMENT_REQUIRED") return adminJson({ ok: false, error: "Ask the business owner for permission to manage the price book." }, 403);
  if (code === "PRICE_BOOK_ITEM_NOT_FOUND") return adminJson({ ok: false, error: "Price-book item not found." }, 404);
  if (code === "PRICE_BOOK_REQUEST_CONFLICT") return adminJson({ ok: false, error: "This item was already saved with different details or changed after saving. Open the price book to review it." }, 409);
  if (code === "PRICE_BOOK_LIMIT") return adminJson({ ok: false, error: "This workspace has reached its 5,000 item price-book limit." }, 409);
  if (code === "CATALOGUE_ITEM_UNAVAILABLE") return adminJson({ ok: false, error: "That catalogue item is no longer available. Choose another item or enter the supplier details manually." }, 409);
  if (code === "INVALID_PRICE_BOOK_SKILL") return adminJson({ ok: false, error: "Choose a required skill already listed on the business profile." }, 400);
  if (code === "INVALID_PRICE_BOOK_CATEGORY") return adminJson({ ok: false, error: "Use a category name of up to 80 characters, or leave it blank." }, 400);
  if (code.startsWith("INVALID_PRICE_BOOK_COVERAGE")) return adminJson({ ok: false, error: "Coverage must be a positive area in m², with up to three decimal places. Use Material or Equipment charged by roll, pack, bag or each." }, 400);
  if (code.startsWith("INVALID_PRICE_BOOK_SOLAR_PANEL")) return adminJson({ ok: false, error: "Solar panels need valid watts, width and length from the datasheet. Use Material or Equipment as the item type." }, 400);
  if (code.startsWith("INVALID_PRICE_BOOK") || ["INVALID_DECIMAL", "INVALID_MONEY"].includes(code)) {
    return adminJson({ ok: false, error: "Check the item name, type, cost, sell price, GST and duration." }, 400);
  }
  return adminJson({ ok: false, error: "The price-book request could not be completed." }, 500);
}

function requirePriceBookAccess(access: TeamAccess, manage = false) {
  if (manage ? !access.canManagePriceBook && !access.isOwner : !access.canViewPriceBook && !access.isOwner) {
    throw new Error(manage ? "PRICE_BOOK_MANAGEMENT_REQUIRED" : "PRICE_BOOK_VIEW_REQUIRED");
  }
}

function parseList(value: unknown) {
  try {
    const parsed = JSON.parse(String(value || "[]"));
    return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : [];
  } catch { return []; }
}

async function capabilityOptions(ownerUid: string) {
  const account = await getD1().prepare("SELECT capabilities FROM trade_accounts WHERE firebase_uid = ?")
    .bind(ownerUid).first<Row>();
  return parseList(account?.capabilities);
}

async function catalogueReference(id: string) {
  if (!id) return null;
  const row = await getD1().prepare(`SELECT p.id, p.model_number, p.name, p.unit_price_cents_ex_gst, a.business_name
    FROM supplier_products p JOIN trade_accounts a ON a.firebase_uid = p.firebase_uid
    WHERE p.id = ? AND p.listing_status = 'published' AND p.review_status = 'approved'
      AND ${verifiedTradeAccountPredicate("a")} AND a.partner_type = 'supplier'`)
    .bind(id).first<Row>();
  if (!row) throw new Error("CATALOGUE_ITEM_UNAVAILABLE");
  return row;
}

async function preparedInput(ownerUid: string, body: Row) {
  const raw = { ...body };
  const reference = await catalogueReference(cleanAdminText(body.supplierProductId, 180));
  if (reference) {
    raw.supplierName = reference.business_name;
    raw.supplierSku = reference.model_number;
    raw.supplierCost = (Number(reference.unit_price_cents_ex_gst) / 100).toFixed(2);
  }
  const input = normalisePriceBookInput(raw, cleanAdminText);
  const capabilities = await capabilityOptions(ownerUid);
  if (input.requiredSkill && !capabilities.includes(input.requiredSkill)) throw new Error("INVALID_PRICE_BOOK_SKILL");
  return input;
}

function itemPayload(row: Row) {
  return {
    id: String(row.id), itemCode: String(row.item_code), name: String(row.name), description: String(row.description),
    itemType: String(row.item_type), category: String(row.category || ""), unitLabel: String(row.unit_label), supplierCostCentsExGst: Number(row.supplier_cost_cents_ex_gst),
    sellPriceCentsExGst: Number(row.sell_price_cents_ex_gst), taxCode: String(row.tax_code), markupBasisPoints: Number(row.markup_basis_points),
    marginBasisPoints: Number(row.margin_basis_points), expectedDurationMinutes: Number(row.expected_duration_minutes),
    requiredSkill: String(row.required_skill), supplierName: String(row.supplier_name), supplierSku: String(row.supplier_sku),
    supplierProductId: String(row.supplier_product_id), recordStatus: String(row.record_status), priceRevision: Number(row.price_revision),
    createdAt: String(row.created_at), updatedAt: String(row.updated_at),
    solarPanel: parsePriceBookSolarPanel(row.solar_panel_json),
    coverageM2PerUnit: row.coverage_m2_per_unit_milli == null ? null : Number(row.coverage_m2_per_unit_milli) / 1000,
  };
}

async function ownedItem(ownerUid: string, itemId: string) {
  const row = await getD1().prepare("SELECT * FROM trade_price_book_items WHERE id = ? AND firebase_uid = ?")
    .bind(itemId, ownerUid).first<Row>();
  if (!row) throw new Error("PRICE_BOOK_ITEM_NOT_FOUND");
  return row;
}

function matchesCreatedItem(row: Row, input: Awaited<ReturnType<typeof preparedInput>>) {
  return row.record_status === "active" && Number(row.price_revision) === 1
    && row.name === input.name && row.description === input.description && row.item_type === input.itemType
    && row.unit_label === input.unitLabel && Number(row.supplier_cost_cents_ex_gst) === input.supplierCostCentsExGst
    && Number(row.sell_price_cents_ex_gst) === input.sellPriceCentsExGst && row.tax_code === input.taxCode
    && Number(row.expected_duration_minutes) === input.expectedDurationMinutes && row.required_skill === input.requiredSkill
    && row.supplier_name === input.supplierName && row.supplier_sku === input.supplierSku && row.supplier_product_id === input.supplierProductId
    && String(row.category || "") === (input.category ?? "")
    && JSON.stringify(parsePriceBookSolarPanel(row.solar_panel_json)) === JSON.stringify(input.solarPanel ?? null)
    && (row.coverage_m2_per_unit_milli == null ? null : Number(row.coverage_m2_per_unit_milli)) === (input.coverageM2PerUnitMilli ?? null);
}

async function priceBookRequestId(ownerUid: string, actorUid: string, clientRequestId: unknown) {
  if (clientRequestId === undefined) return null;
  if (typeof clientRequestId !== "string" || !/^[A-Za-z0-9_-]{16,100}$/.test(clientRequestId)) throw new Error("INVALID_PRICE_BOOK_REQUEST");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([ownerUid, actorUid, clientRequestId])));
  return `price-book-request-${[...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("").slice(0, 48)}`;
}

async function libraryPayload(ownerUid: string, url: URL) {
  const search = cleanAdminText(url.searchParams.get("search"), 100);
  const itemType = url.searchParams.get("itemType") || "";
  if (itemType && !PRICE_BOOK_ITEM_TYPES.some((type) => type === itemType)) throw new Error("INVALID_PRICE_BOOK_TYPE");
  const category = normalisePriceBookCategory(url.searchParams.get("category") || "");
  const status = ["active", "archived", "all"].includes(url.searchParams.get("status") || "") ? url.searchParams.get("status")! : "active";
  const conditions = ["firebase_uid = ?"]; const bindings: unknown[] = [ownerUid];
  if (status !== "all") { conditions.push("record_status = ?"); bindings.push(status); }
  if (itemType) { conditions.push("item_type = ?"); bindings.push(itemType); }
  if (category) { conditions.push("category = ? COLLATE NOCASE"); bindings.push(category); }
  if (search) {
    conditions.push("(name LIKE ? ESCAPE '\\' OR item_code LIKE ? ESCAPE '\\' OR supplier_name LIKE ? ESCAPE '\\' OR supplier_sku LIKE ? ESCAPE '\\' OR category LIKE ? ESCAPE '\\')");
    const pattern = `%${search.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_")}%`;
    bindings.push(pattern, pattern, pattern, pattern, pattern);
  }
  const db = getD1();
  const [items, counts, capabilities, catalogue, categories] = await Promise.all([
    db.prepare(`SELECT * FROM trade_price_book_items WHERE ${conditions.join(" AND ")}
      ORDER BY record_status = 'archived', name COLLATE NOCASE, item_code LIMIT 500`).bind(...bindings).all<Row>(),
    db.prepare(`SELECT COUNT(*) total, SUM(CASE WHEN record_status = 'active' THEN 1 ELSE 0 END) active_count,
      SUM(CASE WHEN record_status = 'archived' THEN 1 ELSE 0 END) archived_count
      FROM trade_price_book_items WHERE firebase_uid = ?`).bind(ownerUid).first<Row>(),
    capabilityOptions(ownerUid),
    db.prepare(`SELECT p.id, p.model_number, p.name, p.unit_price_cents_ex_gst, a.business_name
      FROM supplier_products p JOIN trade_accounts a ON a.firebase_uid = p.firebase_uid
      WHERE p.listing_status = 'published' AND p.review_status = 'approved'
        AND ${verifiedTradeAccountPredicate("a")} AND a.partner_type = 'supplier'
      ORDER BY p.updated_at DESC, p.name COLLATE NOCASE LIMIT 100`).all<Row>(),
    db.prepare(`SELECT MIN(category) category FROM trade_price_book_items
      WHERE firebase_uid = ? AND category <> '' GROUP BY category COLLATE NOCASE
      ORDER BY category COLLATE NOCASE`).bind(ownerUid).all<Row>(),
  ]);
  return {
    items: items.results.map(itemPayload),
    counts: { total: Number(counts?.total || 0), active: Number(counts?.active_count || 0), archived: Number(counts?.archived_count || 0) },
    capabilityOptions: capabilities,
    categoryOptions: categories.results.map((row) => String(row.category)),
    catalogueOptions: catalogue.results.map((row) => ({ id: String(row.id), supplierSku: String(row.model_number), name: String(row.name),
      supplierCostCentsExGst: Number(row.unit_price_cents_ex_gst), supplierName: String(row.business_name) })),
  };
}

export async function GET(request: Request) {
  if (!sameOrigin(request)) return adminJson({ ok: false, error: "Request origin was not accepted." }, 403);
  try {
    const access = await requireInstallerTeamAccess(request); requirePriceBookAccess(access); const url = new URL(request.url);
    if (url.searchParams.get("mode") === "document_products") {
      const rows = await getD1().prepare(`SELECT id, item_code, name FROM trade_price_book_items
        WHERE firebase_uid = ? AND record_status = 'active' ORDER BY name COLLATE NOCASE, item_code LIMIT 5000`)
        .bind(access.ownerUid).all<Row>();
      return adminJson({ ok: true, products: rows.results.map((row) => ({ id: String(row.id), itemCode: String(row.item_code), name: String(row.name) })) });
    }
    if (url.searchParams.get("mode") === "solar_panels") {
      const rows = await getD1().prepare(`SELECT id, name, supplier_sku, supplier_product_id, solar_panel_json
        FROM trade_price_book_items WHERE firebase_uid = ? AND record_status = 'active'
          AND solar_panel_json != 'null' AND item_type IN ('material', 'equipment')
        ORDER BY name COLLATE NOCASE, item_code LIMIT 5000`).bind(access.ownerUid).all<Row>();
      const solarPanels = rows.results.flatMap((row) => {
        const solarPanel = parsePriceBookSolarPanel(row.solar_panel_json);
        return solarPanel ? [priceBookSolarEquipment({ id: String(row.id), name: String(row.name),
          supplierSku: String(row.supplier_sku || ""), supplierProductId: String(row.supplier_product_id || ""), solarPanel })] : [];
      });
      return adminJson({ ok: true, solarPanels });
    }
    if (url.searchParams.get("mode") === "solar_equipment") {
      const kind = url.searchParams.get("kind") || "";
      if (!["inverter", "battery", "hot_water"].includes(kind)) return adminJson({ ok: false, error: "Choose inverter, battery or hot water equipment." }, 400);
      const rows = await getD1().prepare(`SELECT id, name, supplier_sku, supplier_product_id
        FROM trade_price_book_items WHERE firebase_uid = ? AND record_status = 'active'
          AND item_type IN ('material', 'equipment') AND unit_label = 'each'
        ORDER BY name COLLATE NOCASE, item_code LIMIT 5000`).bind(access.ownerUid).all<Row>();
      return adminJson({ ok: true, equipment: rows.results.map((row) => ({ id: String(row.id), kind, name: String(row.name),
        manufacturer: "", model: String(row.supplier_sku || row.name), quantity: 1, priceBookItemId: String(row.id),
        ...(row.supplier_product_id ? { catalogueProductId: String(row.supplier_product_id) } : {}) })) });
    }
    const itemId = cleanAdminText(url.searchParams.get("itemId"), 180);
    if (itemId) {
      await ownedItem(access.ownerUid, itemId);
      const history = await getD1().prepare(`SELECT price_revision, supplier_cost_cents_ex_gst, sell_price_cents_ex_gst,
        tax_code, markup_basis_points, margin_basis_points, change_type, changed_at
        FROM trade_price_book_price_history WHERE price_book_item_id = ? AND firebase_uid = ?
        ORDER BY price_revision DESC LIMIT 20`).bind(itemId, access.ownerUid).all<Row>();
      return adminJson({ ok: true, history: history.results.map((row) => ({ priceRevision: Number(row.price_revision),
        supplierCostCentsExGst: Number(row.supplier_cost_cents_ex_gst), sellPriceCentsExGst: Number(row.sell_price_cents_ex_gst),
        taxCode: String(row.tax_code), markupBasisPoints: Number(row.markup_basis_points), marginBasisPoints: Number(row.margin_basis_points),
        changeType: String(row.change_type), changedAt: String(row.changed_at) })) });
    }
    return adminJson({ ok: true, access: { canView: true, canManage: access.isOwner || access.canManagePriceBook }, ...(await libraryPayload(access.ownerUid, url)) });
  } catch (error) { return errorResponse(error); }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return adminJson({ ok: false, error: "Request origin was not accepted." }, 403);
  try {
    const access = await requireInstallerTeamAccess(request); requirePriceBookAccess(access, true); const body = await request.json() as Row;
    if (cleanAdminText(body.action, 30) !== "create") return adminJson({ ok: false, error: "Unsupported price-book action." }, 400);
    const db = getD1(); const requestItemId = await priceBookRequestId(access.ownerUid, access.actorUid, body.clientRequestId);
    const input = await preparedInput(access.ownerUid, body);
    if (requestItemId) {
      const existing = await db.prepare("SELECT * FROM trade_price_book_items WHERE id=? AND firebase_uid=?").bind(requestItemId, access.ownerUid).first<Row>();
      if (existing) {
        if (!matchesCreatedItem(existing, input)) throw new Error("PRICE_BOOK_REQUEST_CONFLICT");
        return adminJson({ ok: true, item: itemPayload(existing) }, 201);
      }
    }
    const count = await db.prepare("SELECT COUNT(*) count FROM trade_price_book_items WHERE firebase_uid = ?")
      .bind(access.ownerUid).first<Row>();
    if (Number(count?.count || 0) >= 5_000) throw new Error("PRICE_BOOK_LIMIT");
    const id = requestItemId || crypto.randomUUID(); const now = new Date().toISOString();
    const itemCode = `PB-${(requestItemId ? id.slice(-16) : id.slice(0, 8)).toUpperCase()}`;
    await db.batch([
      db.prepare(`INSERT${requestItemId ? " OR IGNORE" : ""} INTO trade_price_book_items
        (id, firebase_uid, item_code, name, description, item_type, unit_label, supplier_cost_cents_ex_gst,
        sell_price_cents_ex_gst, tax_code, markup_basis_points, margin_basis_points, expected_duration_minutes,
        required_skill, supplier_name, supplier_sku, supplier_product_id, record_status, price_revision,
        created_by_uid, updated_by_uid, created_at, updated_at, solar_panel_json, category, coverage_m2_per_unit_milli)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 1, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(id, access.ownerUid, itemCode, input.name, input.description, input.itemType, input.unitLabel,
          input.supplierCostCentsExGst, input.sellPriceCentsExGst, input.taxCode, input.markupBasisPoints,
          input.marginBasisPoints, input.expectedDurationMinutes, input.requiredSkill, input.supplierName,
          input.supplierSku, input.supplierProductId, access.actorUid, access.actorUid, now, now, JSON.stringify(input.solarPanel ?? null), input.category ?? "", input.coverageM2PerUnitMilli ?? null),
      db.prepare(`INSERT${requestItemId ? " OR IGNORE" : ""} INTO trade_price_book_price_history
        (id, price_book_item_id, firebase_uid, price_revision, supplier_cost_cents_ex_gst, sell_price_cents_ex_gst,
        tax_code, markup_basis_points, margin_basis_points, change_type, changed_by_uid, changed_at)
        VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, 'created', ?, ?)`)
        .bind(requestItemId ? `${id}-created` : crypto.randomUUID(), id, access.ownerUid, input.supplierCostCentsExGst, input.sellPriceCentsExGst,
          input.taxCode, input.markupBasisPoints, input.marginBasisPoints, access.actorUid, now),
    ]);
    const saved = await ownedItem(access.ownerUid, id);
    if (!matchesCreatedItem(saved, input)) throw new Error("PRICE_BOOK_REQUEST_CONFLICT");
    return adminJson({ ok: true, item: itemPayload(saved) }, 201);
  } catch (error) { return errorResponse(error); }
}

export async function PATCH(request: Request) {
  if (!sameOrigin(request)) return adminJson({ ok: false, error: "Request origin was not accepted." }, 403);
  try {
    const access = await requireInstallerTeamAccess(request); requirePriceBookAccess(access, true); const body = await request.json() as Row;
    const action = cleanAdminText(body.action, 30); const itemId = cleanAdminText(body.itemId, 180);
    const existing = await ownedItem(access.ownerUid, itemId); const db = getD1(); const now = new Date().toISOString();
    if (action === "archive") {
      await db.prepare(`UPDATE trade_price_book_items SET record_status = 'archived', updated_by_uid = ?, updated_at = ?
        WHERE id = ? AND firebase_uid = ? AND record_status = 'active'`).bind(access.actorUid, now, itemId, access.ownerUid).run();
      return adminJson({ ok: true, item: itemPayload((await ownedItem(access.ownerUid, itemId))) });
    }
    if (action !== "update") return adminJson({ ok: false, error: "Unsupported price-book action." }, 400);
    if (existing.record_status !== "active") return adminJson({ ok: false, error: "Archived price-book items cannot be changed." }, 409);
    const input = await preparedInput(access.ownerUid, { ...body,
      ...(!Object.hasOwn(body, "solarPanel") ? { solarPanel: parsePriceBookSolarPanel(existing.solar_panel_json) } : {}),
      ...(!Object.hasOwn(body, "coverageM2PerUnit") ? { coverageM2PerUnit: existing.coverage_m2_per_unit_milli == null ? null : Number(existing.coverage_m2_per_unit_milli) / 1000 } : {}) });
    const priceChanged = Number(existing.supplier_cost_cents_ex_gst) !== input.supplierCostCentsExGst
      || Number(existing.sell_price_cents_ex_gst) !== input.sellPriceCentsExGst || String(existing.tax_code) !== input.taxCode;
    const priceRevision = Number(existing.price_revision) + (priceChanged ? 1 : 0);
    const statements = [db.prepare(`UPDATE trade_price_book_items SET name = ?, description = ?, item_type = ?, unit_label = ?,
      supplier_cost_cents_ex_gst = ?, sell_price_cents_ex_gst = ?, tax_code = ?, markup_basis_points = ?, margin_basis_points = ?,
      expected_duration_minutes = ?, required_skill = ?, supplier_name = ?, supplier_sku = ?, supplier_product_id = ?,
      price_revision = ?, updated_by_uid = ?, updated_at = ?, solar_panel_json = ?, category = COALESCE(?, category),
      coverage_m2_per_unit_milli = CASE WHEN ? THEN ? ELSE coverage_m2_per_unit_milli END WHERE id = ? AND firebase_uid = ? AND record_status = 'active'`)
      .bind(input.name, input.description, input.itemType, input.unitLabel, input.supplierCostCentsExGst, input.sellPriceCentsExGst,
        input.taxCode, input.markupBasisPoints, input.marginBasisPoints, input.expectedDurationMinutes, input.requiredSkill,
        input.supplierName, input.supplierSku, input.supplierProductId, priceRevision, access.actorUid, now, JSON.stringify(input.solarPanel ?? null), input.category ?? null,
        Object.hasOwn(body, "coverageM2PerUnit") ? 1 : 0, input.coverageM2PerUnitMilli ?? null, itemId, access.ownerUid)];
    if (priceChanged) statements.push(db.prepare(`INSERT INTO trade_price_book_price_history
      (id, price_book_item_id, firebase_uid, price_revision, supplier_cost_cents_ex_gst, sell_price_cents_ex_gst,
      tax_code, markup_basis_points, margin_basis_points, change_type, changed_by_uid, changed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'price_updated', ?, ?)`)
      .bind(crypto.randomUUID(), itemId, access.ownerUid, priceRevision, input.supplierCostCentsExGst,
        input.sellPriceCentsExGst, input.taxCode, input.markupBasisPoints, input.marginBasisPoints, access.actorUid, now));
    await db.batch(statements);
    return adminJson({ ok: true, item: itemPayload((await ownedItem(access.ownerUid, itemId))) });
  } catch (error) { return errorResponse(error); }
}
