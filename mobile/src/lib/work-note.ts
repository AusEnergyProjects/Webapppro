/** Interpret an explicit duration at the start only. Keep the remainder verbatim for review. */
export function draftWorkNote(input: string) {
  const match = /^(?:(\d{1,2})\s*(?:hours?|hrs?|h)\b(?:\s+(?:and\s+)?(\d{1,2})\s*(?:minutes?|mins?|m)\b)?|(\d{1,4})\s*(?:minutes?|mins?|m)\b)[\s,.:;-]+(.+)$/i.exec(input.trim());
  if (!match || Number(match[2]) >= 60) return;
  const minutes = Number(match[1] || 0) * 60 + Number(match[2] || match[3] || 0);
  const note = match[4].trim();
  if (!minutes || minutes > 1440 || !note || /^(?:and\s+)?\d+\s*(?:minutes?|mins?|m|hours?|hrs?|h)\b/i.test(note)) return;
  return { minutes, note };
}
