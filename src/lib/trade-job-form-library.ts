export type TradeJobFormSelection =
  | { kind: "business"; templateKey: string; templateVersion: number; name: string }
  | { kind: "rental"; moduleKey: "minimum_standards" | "electrical_safety_check" | "gas_safety_check" | "smoke_alarm_check"; name: string }
  | { kind: "creditex"; programTemplateId: string; activityTemplateId: string; variantId?: string; name: string }
  | { kind: "safety-check"; checkKind: "electrical" | "electrical_visual" | "gas"; quantity?: number; name: string }
  | { kind: "piesa"; name: string };

export type TradeJobFormLibraryOption = {
  id: string;
  name: string;
  group: "Creditex forms" | "Rental assessments" | "Business forms";
  jurisdiction: string;
  description: string;
  categories: string[];
  searchText: string;
  selection: TradeJobFormSelection;
  added?: boolean;
  unavailableReason: string;
};

export function tradeJobFormSelectionId(selection: TradeJobFormSelection): string {
  switch (selection.kind) {
    case "business": return `business:${selection.templateKey}:${selection.templateVersion}`;
    case "rental": return `rental:${selection.moduleKey}`;
    case "creditex": return `creditex:${selection.programTemplateId}:${selection.activityTemplateId}`;
    case "piesa": return "piesa:veu-pre-installation-electrical-safety-assessment";
    case "safety-check": return `safety-check:${selection.checkKind}`;
  }
}

// Keep the original single-kind wire format for existing clients. Additional
// copies require an explicit quantity so duplicated selection IDs stay invalid.
export function safetySelectionsJson(selections: TradeJobFormSelection[]) {
  return JSON.stringify(selections.filter(item => item.kind === "safety-check").map(item =>
    item.quantity && item.quantity > 1 ? { kind: item.checkKind, quantity: item.quantity } : item.checkKind));
}
