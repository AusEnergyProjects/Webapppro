export type ReceiptSuggestions = { date?: string; amount?: string };

function receiptDate(value: string, today: string) {
  // Only use a date on its own or beside a transaction date label. An expiry
  // date, card number or invoice reference is never a useful purchase date.
  const line = value.replace(/^(?:(?:purchase|transaction|sale)\s+)?date\b\s*:?\s*/i, '')
    .replace(/\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?$/i, '');
  const local = /^(\d{1,2})([/.-])(\d{1,2})\2(20\d{2}|\d{2})$/.exec(line);
  const date = local
    ? local[4].padStart(4, '20') + '-' + local[3].padStart(2, '0') + '-' + local[1].padStart(2, '0')
    : line;
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(date) || date > today) return;
  const time = Date.parse(date + 'T00:00:00Z');
  if (Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date) return date;
}

function receiptAmount(value: string) {
  // Require printed cents. Guessing missing decimal points could turn $10 into $1000.
  const match = /^(?:AUD\s*)?(?:A?\$\s*)?(\d{1,9}|\d{1,3}(?:,\d{3}){1,2})\.(\d{2})$/i.exec(value);
  if (!match) return;
  const dollars = Number(match[1].replaceAll(',', ''));
  if (!dollars && match[2] === '00') return;
  return String(dollars) + '.' + match[2];
}

// OCR is untrusted. Return just unambiguous, reviewable fields. Never retain
// merchant text, payment details or the entire OCR output in the draft.
export function receiptSuggestions(text: unknown, today: string): ReceiptSuggestions {
  if (typeof text !== 'string' || text.length > 16_384 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(text)) return {};
  const lines = text.split(/[\r\n]+/).map(line => line.trim().replace(/[ \t]+/g, ' ')).filter(Boolean);
  const dates = new Set<string>(), totals = new Set<string>();
  const excludeAmount = /\b(?:refund(?:ed)?|credit note|void(?:ed)?|reversal|USD|NZD|GBP|EUR|CAD|SGD)\b|\b(?:US|NZ|CA|SG)\$|[£€]/i.test(text);
  for (const [i, line] of lines.entries()) {
    const unrelated = /\b(?:expiry|expires|due|valid until|best before|delivery)(?: date)?\s*:?$/i.test(lines[i - 1] || '');
    const date = unrelated ? undefined : receiptDate(line, today);
    if (date) dates.add(date);
    if (excludeAmount) continue;
    const label = /^(?:(?:grand )?total(?: (?:amount|paid|due|incl\.? gst))?|amount paid)\b\s*:?\s*/i.exec(line);
    if (!label) continue;
    const amount = receiptAmount(line.slice(label[0].length) || lines[i + 1] || '');
    if (amount) totals.add(amount);
  }
  const result: ReceiptSuggestions = {};
  if (dates.size === 1) result.date = [...dates][0];
  if (totals.size === 1) result.amount = [...totals][0];
  return result;
}
