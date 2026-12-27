export type InvoiceView = "action" | "unpaid" | "draft" | "paid" | "all";
type InvoiceRow = {
  workNumber: string; title: string; customerName: string; externalNumber: string; commercialReference: string;
  status: string; dueAt: string; outstandingCents: number;
};

// Calendar dates are not instants. Count whole days without shifting at daylight saving changes.
export function invoiceDueDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date.getTime() : null;
}

export function invoiceDueHint(item: InvoiceRow, now: Date) {
  if (item.outstandingCents <= 0) return "";
  if (!item.dueAt) return "No due date";
  const due = invoiceDueDay(item.dueAt);
  if (due === null) return "Check due date";
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const days = (due - today) / 86400000;
  if (days < 0) return `${-days} day${days === -1 ? "" : "s"} past due date`;
  if (days === 0) return "Due today";
  return days === 1 ? "Due tomorrow" : "";
}

const compact = (value: string) => value.toLowerCase().replace(/[\s./_-]/g, "");
export function invoiceMatches(item: InvoiceRow, search: string) {
  const fields = [item.workNumber, item.externalNumber, item.commercialReference, item.title, item.customerName];
  const query = search.trim().toLowerCase();
  const reference = compact(query);
  return fields.join(" ").toLowerCase().includes(query) ||
    Boolean(reference && fields.slice(0, 3).some(value => compact(value).includes(reference)));
}

export function invoiceViewRows<T extends InvoiceRow>(matches: readonly T[], view: InvoiceView) {
  if (view === "unpaid") {
    return matches.filter(item => item.outstandingCents > 0)
      .sort((a, b) => (invoiceDueDay(a.dueAt) ?? Number.MAX_SAFE_INTEGER) - (invoiceDueDay(b.dueAt) ?? Number.MAX_SAFE_INTEGER));
  }
  if (view === "action") return matches.filter(item => !["paid", "not_ready", "credited", "void"].includes(item.status));
  return view === "all" ? matches : matches.filter(item => item.status === view);
}
