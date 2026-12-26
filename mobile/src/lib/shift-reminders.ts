import * as Notifications from 'expo-notifications';

import { notificationsMuted } from '@/lib/device';
import { type ShiftSchedule, shiftDay } from '@/lib/shift-schedule';

const PREFIX = 'tlink.shift.start.';

export async function updateShiftReminders(plan: ShiftSchedule | null, skipDay?: number) {
  const pending = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(pending.filter(item => item.identifier.startsWith(PREFIX))
    .map(item => Notifications.cancelScheduledNotificationAsync(item.identifier)));
  if (!plan || await notificationsMuted() || !(await Notifications.getPermissionsAsync()).granted) return false;
  const hour = Math.floor(plan.start / 60);
  const minute = plan.start % 60;
  const now = new Date();
  for (const day of plan.days) {
    const skipToday = skipDay === shiftDay(now.getTime()) && now.getDay() === day
      && now.getHours() * 60 + now.getMinutes() < plan.start;
    await Notifications.scheduleNotificationAsync({
      identifier: PREFIX + day,
      content: { title: 'TLink shift', body: 'Open TLink to start your scheduled shift.' },
      trigger: skipToday ? {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7, hour, minute),
      } : { type: Notifications.SchedulableTriggerInputTypes.WEEKLY, weekday: day + 1, hour, minute },
    });
  }
  return true;
}
