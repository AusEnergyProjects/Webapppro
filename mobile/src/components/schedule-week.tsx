import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { addDays, localWorkDate, startOfWeek } from '@/lib/schedule';
import { colours, radius, spacing } from '@/lib/theme';

export function ScheduleWeek({ selectedDate, selectDay, showingDay = true, scheduled }: {
  selectedDate: Date;
  selectDay: (date: Date) => void;
  showingDay?: boolean;
  scheduled?: ReadonlyMap<string, readonly unknown[]>;
}) {
  const selectedKey = localWorkDate(selectedDate);
  const week = useMemo(() => {
    const start = startOfWeek(selectedDate);
    const full = new Intl.DateTimeFormat('en-AU', { weekday: 'long', day: 'numeric', month: 'long' });
    const narrow = new Intl.DateTimeFormat('en-AU', { weekday: 'narrow' });
    return Array.from({ length: 7 }, (_, index) => {
      const date = addDays(start, index);
      return { date, key: localWorkDate(date), label: full.format(date), narrow: narrow.format(date) };
    });
  }, [selectedDate]);
  return <View style={styles.calendarCard}>
    <View style={styles.calendarTop}>
      <Pressable accessibilityRole="button" accessibilityLabel="Previous week" onPress={() => selectDay(addDays(selectedDate, -7))} style={styles.iconButton}><MaterialCommunityIcons name="chevron-left" size={26} color={colours.ink} /></Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Jump to today" onPress={() => selectDay(new Date())} style={styles.monthButton}>
        <Text style={styles.month}>{selectedDate.toLocaleDateString('en-AU', { month: 'long', year: 'numeric' })}</Text>
        <Text style={styles.todayLink}>Jump to today</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Next week" onPress={() => selectDay(addDays(selectedDate, 7))} style={styles.iconButton}><MaterialCommunityIcons name="chevron-right" size={26} color={colours.ink} /></Pressable>
    </View>
    <View style={styles.dayStrip}>{week.map(({ date, key, label, narrow }) => {
      const active = key === selectedKey && showingDay;
      const count = scheduled?.get(key)?.length ?? 0;
      return <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: active }}
        accessibilityLabel={!scheduled ? label : `${label}, ${count} ${count === 1 ? 'job' : 'jobs'}`}
        onPress={() => selectDay(date)} style={[styles.day, active && styles.dayActive]}>
        <Text style={[styles.dayName, active && styles.dayTextActive]}>{narrow}</Text>
        <Text style={[styles.dayNumber, active && styles.dayTextActive]}>{date.getDate()}</Text>
        <View style={[styles.jobDot, count > 0 && (active ? styles.jobDotActive : styles.jobDotAvailable)]} />
      </Pressable>;
    })}</View>
  </View>;
}

const styles = StyleSheet.create({
  calendarCard: { backgroundColor: colours.surface, borderWidth: 1, borderColor: colours.line, borderRadius: radius.lg, padding: spacing.sm, gap: spacing.sm },
  calendarTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  iconButton: { width: 42, height: 42, borderRadius: 14, backgroundColor: colours.mint, alignItems: 'center', justifyContent: 'center' },
  monthButton: { flex: 1, minHeight: 44, justifyContent: 'center' },
  month: { color: colours.ink, fontWeight: '800', fontSize: 17, textAlign: 'center' },
  todayLink: { color: colours.green, fontWeight: '700', fontSize: 12, textAlign: 'center', marginTop: 2 },
  dayStrip: { flexDirection: 'row', justifyContent: 'space-between', gap: 4 },
  day: { flex: 1, minHeight: 60, alignItems: 'center', justifyContent: 'center', borderRadius: 14, gap: 3 },
  dayActive: { backgroundColor: colours.green },
  dayName: { color: colours.muted, fontSize: 12, fontWeight: '800' },
  dayNumber: { color: colours.ink, fontSize: 18, fontWeight: '800' },
  dayTextActive: { color: colours.forest },
  jobDot: { width: 6, height: 6, borderRadius: 3 },
  jobDotActive: { backgroundColor: colours.forest },
  jobDotAvailable: { backgroundColor: colours.green },
});
