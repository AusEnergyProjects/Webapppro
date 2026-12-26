export type ShiftSchedule = {
  days: number[];
  start: number;
  end: number;
  share: boolean;
  mileage: boolean;
};

export function scheduleError(plan: ShiftSchedule): string {
  if (!Array.isArray(plan?.days) || !plan.days.length || plan.days.length !== new Set(plan.days).size
    || plan.days.some(day => !Number.isInteger(day) || day < 0 || day > 6)) return 'Choose at least one day.';
  if (![plan.start, plan.end].every(value => Number.isInteger(value) && value >= 0 && value < 1440)
    || plan.start >= plan.end) return 'Choose a finish time after the start on the same day.';
  if (plan.end - plan.start > 720) return 'Choose a shift of 12 hours or less.';
  if (typeof plan.share !== 'boolean' || typeof plan.mileage !== 'boolean' || (!plan.share && !plan.mileage)) {
    return 'Choose mileage, team sharing or both.';
  }
  return '';
}

export function clockLabel(minutes: number) {
  const hour = Math.floor(minutes / 60);
  return (hour % 12 || 12) + ':' + String(minutes % 60).padStart(2, '0') + (hour < 12 ? ' am' : ' pm');
}

export function shiftDay(at: number) {
  const date = new Date(at);
  return date.getFullYear() * 10000 + (date.getMonth() + 1) * 100 + date.getDate();
}

export function shiftWindow(plan: ShiftSchedule, at: number) {
  const now = new Date(at);
  const minute = now.getHours() * 60 + now.getMinutes();
  if (scheduleError(plan) || !plan.days.includes(now.getDay()) || minute < plan.start || minute >= plan.end) return null;
  // Rebuild the boundary in device-local time each day, including DST changes.
  // A repeated hour must never extend the server's 12 hour consent limit.
  const local = (minute: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, minute).getTime();
  const endsAt = Math.min(local(plan.end), local(plan.start) + 12 * 3_600_000);
  return endsAt > at ? { day: shiftDay(at), endsAt } : null;
}
