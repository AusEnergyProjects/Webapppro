import type { FinanceView } from "../components/TradeFinanceWorkspace";

export type ToolAccess = {
  businessOperations: boolean;
  priceBook: boolean;
  teamAccess: boolean;
  leadAccess: boolean;
  bulkImport: boolean;
};

export type ToolDestination =
  | { workspace: "finance"; view: FinanceView }
  | { workspace: "work"; view: "today" | "jobs" | "customers" | "schedule" | "leads" | "templates" | "import" | "integrations" }
  | { workspace: "team" | "design" | "forms" | "map" | "network" | "calculator" | "account" | "tasks" | "training"
      | "sales" | "messages" | "email-templates" | "wattzun" | "products" | "orders" | "import" };

type Entry = [string, string, string, ToolDestination, (keyof ToolAccess)?];

// These are destinations, never write actions. The normal workspace and its
// server checks decide what the person can see or change when they arrive.
const common: Entry[] = [
  ["Business settings", "Profile and verification", "account details abn business address logo contact", { workspace: "account" }],
  ["Products", "Catalogue and stock", "inventory materials supplies", { workspace: "products" }, "priceBook"],
];
const supplier: Entry[] = [
  ["Orders", "Supply and warranties", "purchase delivery fulfilment", { workspace: "orders" }, "businessOperations"],
  ["Import", "Update the catalogue", "upload spreadsheet bulk prices", { workspace: "import" }, "bulkImport"],
];
const installer: Entry[] = [
  ["Manage team", "People, permissions and documents", "staff access roles invite worker employee contractor licence license renewal insurance expiry files team member", { workspace: "team" }, "teamAccess"],
  ["Home dashboard", "Records that need attention", "today overdue bookings unfinished review", { workspace: "work", view: "today" }],
  ["Jobs", "Find past and current work", "completed jobs history", { workspace: "work", view: "jobs" }],
  ["Customers", "Contacts and job history", "client directory", { workspace: "work", view: "customers" }],
  ["Schedule", "Bookings and assignments", "calendar appointments roster dispatch reschedule", { workspace: "work", view: "schedule" }],
  ["Design & Measure", "Satellite area and distance", "aerial roof solar panels insulation map measurements", { workspace: "design" }],
  ["Customer & job map", "Find work by location", "address pins nearby", { workspace: "map" }],
  ["Forms", "Business and compliance forms", "documents checklist paperwork creditex", { workspace: "forms" }],
  ["Training", "Your courses and progress", "induction onboarding modules", { workspace: "training" }],
  ["Tasks", "Work to complete", "to do reminders checklist", { workspace: "tasks" }],
  ["Quotes", "Prepare and follow up quotes", "estimate pricing finance", { workspace: "finance", view: "quotes" }],
  ["Invoices", "Billing and payments", "overdue unpaid outstanding finance receipts", { workspace: "finance", view: "invoices" }],
  ["Price book", "Items and prices", "labour rates costing finance pricelist", { workspace: "finance", view: "pricebook" }, "priceBook"],
  ["Reports", "Business results and projections", "income expenses profit revenue finance", { workspace: "finance", view: "reports" }],
  ["Sales", "Prospects and next steps", "pipeline follow up", { workspace: "sales" }],
  ["Leads", "Offered opportunities", "new work opportunities", { workspace: "work", view: "leads" }, "leadAccess"],
  ["Connect", "Calls and messages", "inbox chat phone sms", { workspace: "messages" }],
  ["Follow-ups", "SMS and email reminders", "remind clients templates follow up", { workspace: "email-templates" }],
  ["Templates", "Reusable work templates", "saved jobs", { workspace: "work", view: "templates" }],
  ["Import data", "Bring existing records into TLink", "bulk upload spreadsheet csv", { workspace: "work", view: "import" }],
  ["Integrations", "Connect other services", "sync calendar connections", { workspace: "work", view: "integrations" }],
  ["Calculator", "Rebates for quotes and invoices", "rebate savings", { workspace: "calculator" }],
  ["Trade network", "Local leads and subcontractors", "find trades subcontractor", { workspace: "network" }],
  ["Wattzun", "Assistant and preferences", "ai help", { workspace: "wattzun" }],
];

function words(value: string): string[] {
  return value.toLowerCase().match(/[a-z0-9]+/g) ?? [];
}

export function findTLinkTools(query: string, partner: "installer" | "supplier", access: ToolAccess) {
  const terms = words(query);
  if (!terms.length || !terms.some(term => term.length >= 2) || terms.length > 8) return [];
  const tools = partner === "installer" ? installer : supplier;
  return [...common, ...tools].flatMap(([title, detail, aliases, destination, gate]) => {
    if (gate && !access[gate]) return [];
    if (partner === "installer" && !access.businessOperations && destination.workspace !== "account") return [];
    const labels = words(title);
    const tokens = [...labels, ...words(detail + " " + aliases)];
    if (!terms.every(term => tokens.some(token => token.startsWith(term)))) return [];
    const rank = terms.every(term => labels.includes(term)) ? 0
      : terms.every(term => labels.some(label => label.startsWith(term))) ? 1
      : terms.every(term => words(detail).includes(term)) ? 2 : 3;
    return [{ kind: "tool" as const, id: title, title, detail, destination, label: "Tool", meta: "Open", rank }];
  }).sort((a, b) => a.rank - b.rank).slice(0, 4);
}
