import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import { FieldButton } from '@/components/field-button';
import { clockLabel, scheduleError, type ShiftSchedule } from '@/lib/shift-schedule';
import { colours, radius, spacing } from '@/lib/theme';

type Props = {
  initial: ShiftSchedule | null;
  busy: boolean;
  onSave: (value: ShiftSchedule | null) => void;
};

const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const times = ['start', 'end'] as const;

export function ShiftScheduleForm({ initial, busy, onSave }: Props) {
  const [plan, setPlan] = useState<ShiftSchedule>(initial ?? {
    days: [1, 2, 3, 4, 5], start: 7 * 60, end: 19 * 60, share: false, mileage: false,
  });
  const [editing, setEditing] = useState<typeof times[number] | null>(null);
  const problem = scheduleError(plan);
  const minutes = editing ? plan[editing] : 0;
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  const afternoon = hour >= 12;

  function choice(label: string, name: string, selected: boolean, pick: () => void, day = false) {
    return <Pressable key={name} accessibilityRole={day ? 'checkbox' : 'radio'} accessibilityLabel={name}
      accessibilityState={{ checked: selected, disabled: busy }} disabled={busy} onPress={pick}
      style={[styles.choice, selected && styles.selected]}>
      <Text style={[styles.value, selected && styles.selectedText]}>{label}</Text>
    </Pressable>;
  }

  return <>
    <Text style={styles.label} accessibilityRole="header">Repeat each week</Text>
    <View style={styles.options}>
      {[1, 2, 3, 4, 5, 6, 0].map(day => {
        const checked = plan.days.includes(day);
        return choice(weekdays[day].slice(0, 3), weekdays[day], checked, () => setPlan({
          ...plan, days: checked ? plan.days.filter(value => value !== day) : [...plan.days, day],
        }), true);
      })}
    </View>
    <Text style={styles.hint}>Use this phone’s local time. Choose up to 12 hours on the same day.</Text>
    <View style={styles.options}>
      {times.map(key => {
        const name = key === 'start' ? 'Start' : 'Finish';
        return <Pressable key={key} accessibilityRole="button" accessibilityLabel={name + ' time ' + clockLabel(plan[key])}
          accessibilityState={{ expanded: editing === key, disabled: busy }} disabled={busy}
          onPress={() => setEditing(editing === key ? null : key)} style={[styles.time, editing === key && styles.editing]}>
          <Text style={styles.hint}>{name}</Text>
          <Text style={styles.label}>{clockLabel(plan[key])}</Text>
        </Pressable>;
      })}
    </View>
    {editing && <View style={styles.picker}>
      <Text style={styles.label}>{editing === 'start' ? 'Start' : 'Finish'} time</Text>
      <Text style={styles.hint}>Hour</Text>
      <View style={styles.options}>
        {Array.from({ length: 12 }, (_, i) => i + 1).map(value => choice(String(value), 'Hour ' + value,
          value === (hour % 12 || 12), () => setPlan({ ...plan, [editing]: (value % 12 + (afternoon ? 12 : 0)) * 60 + minute })))}
      </View>
      <Text style={styles.hint}>Minutes</Text>
      <View style={styles.options}>
        {[0, 15, 30, 45].map(value => choice(String(value).padStart(2, '0'), value + ' minutes',
          value === minute, () => setPlan({ ...plan, [editing]: hour * 60 + value })))}
      </View>
      <View style={styles.options}>
        {['AM', 'PM'].map((period, i) => choice(period, period, afternoon === (i === 1),
          () => setPlan({ ...plan, [editing]: (hour % 12 + i * 12) * 60 + minute })))}
      </View>
      <FieldButton disabled={busy} variant="secondary" onPress={() => setEditing(null)}>Done · {clockLabel(minutes)}</FieldButton>
    </View>}
    <Text style={styles.body}>Tracking starts automatically when TLink is on screen during these hours. It can’t start while closed. Tap the start reminder or open TLink yourself.</Text>
    <Text style={styles.body}>Once started, TLink collects your precise location in the background, even when your phone is locked. Tracking stops at your finish time or whenever you stop it.</Text>
    <View style={styles.row}>
      <Text style={styles.label}>Track my mileage</Text>
      <Switch accessibilityLabel="Track my mileage" accessibilityHint="Saves estimated kilometres on this phone."
        disabled={busy} value={plan.mileage}
        trackColor={{ true: colours.green }} onValueChange={mileage => setPlan({ ...plan, mileage })} />
    </View>
    <Text style={styles.hint}>Estimated kilometres stay on this phone. Review each shift in Expenses &amp; mileage and remove private travel before exporting.</Text>
    <View style={styles.row}>
      <Text style={styles.label}>Share with managers</Text>
      <Switch accessibilityLabel="Share my location with managers" accessibilityHint="Shows your latest location on the Locate team map."
        disabled={busy} value={plan.share}
        trackColor={{ true: colours.green }} onValueChange={share => setPlan({ ...plan, share })} />
    </View>
    <Text style={styles.hint}>Authorised managers at this business can see your latest location on the Locate team map when sharing is on. Leave it off to track mileage privately.</Text>
    <Text style={styles.hint}>{Platform.OS === 'ios'
      ? 'Allow notifications for reminders. Choose While Using the App, then Always for location.'
      : 'Allow location and notifications. A notification stays visible while tracking.'}</Text>
    {problem ? <Text accessibilityLiveRegion="polite" style={plan.share || plan.mileage ? styles.error : styles.hint}>{problem}</Text> : null}
    <FieldButton disabled={Boolean(problem)} loading={busy} onPress={() => onSave(plan)}>
      {initial ? 'Save schedule' : 'Enable schedule'}
    </FieldButton>
    {initial && <FieldButton variant="danger" disabled={busy} onPress={() => onSave(null)}>Turn off schedule</FieldButton>}
  </>;
}

const styles = StyleSheet.create({
  label: { flexShrink: 1, fontSize: 17, fontWeight: '700', color: colours.ink },
  value: { fontSize: 16, fontWeight: '700', color: colours.ink },
  hint: { color: colours.muted, lineHeight: 20 },
  body: { color: colours.ink, fontSize: 16, lineHeight: 23 },
  error: { color: colours.red, lineHeight: 20 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44, gap: spacing.sm },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  choice: { flexBasis: '21%', minWidth: 48, minHeight: 48, flexGrow: 1, justifyContent: 'center',
    alignItems: 'center', borderRadius: radius.sm, borderWidth: 1, borderColor: colours.line },
  selected: { borderColor: colours.green, backgroundColor: colours.green },
  selectedText: { color: colours.forest },
  time: { flexGrow: 1, flexBasis: '45%', minWidth: 100, borderColor: colours.line, borderWidth: 1,
    borderRadius: radius.sm, padding: spacing.sm, gap: spacing.xs },
  editing: { borderColor: colours.green, backgroundColor: colours.mintStrong },
  picker: { gap: spacing.sm, padding: spacing.sm, backgroundColor: colours.mint, borderRadius: radius.sm },
});
