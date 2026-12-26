import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, DeviceEventEmitter, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { usePathname } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ShiftScheduleForm } from '@/components/shift-schedule-form';
import { FieldButton } from '@/components/field-button';
import {
  getShiftStatus, localShift, SHIFT_CHANGED, SHIFT_HOURS, ShiftPermissionError, startShift, stopShift,
  scheduleStatus, setShiftSchedule, startScheduledShift, type ScheduleStatus, type Shift, type ShiftHours,
} from '@/lib/shift-location';
import { clockLabel, shiftWindow, type ShiftSchedule } from '@/lib/shift-schedule';
import { colours, radius, spacing } from '@/lib/theme';

function finishTime(shift: Shift) {
  return new Date(shift.endsAt).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
}

export function ShiftSharing({ owner }: { owner: string | null }) {
  const home = usePathname() === '/work';
  const [local, setLocal] = useState<Shift | null>(null);
  const [delivery, setDelivery] = useState<{ id: string; result: 'sent' | 'missed' } | null>(null);
  const [details, setDetails] = useState<Awaited<ReturnType<typeof getShiftStatus>> | null>(null);
  const [hours, setHours] = useState<ShiftHours>(8);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [settings, setSettings] = useState(false);

  const [editing, setEditing] = useState(false);
  const [schedule, setSchedule] = useState<ScheduleStatus | null>(null);
  const [notice, setNotice] = useState('');
  const checking = useRef(false);
  const failed = useRef<number | null>(null);

  const restore = useCallback(async (retry = false) => {
    if (checking.current) return;
    checking.current = true;
    try {
      const active = await localShift(owner);
      setLocal(active);
      if (!owner) { setError(''); return; }
      const saved = await scheduleStatus(owner);
      setSchedule(saved);
      if (active || !saved || saved.paused || open || busy || AppState.currentState !== 'active') return;
      const window = shiftWindow(saved.plan, Date.now());
      if (!window || (!retry && failed.current === window.day)) return;
      failed.current = window.day;
      setBusy(true);
      setError('');
      try {
        const started = await startScheduledShift(owner);
        if (started) { setLocal(started); failed.current = null; }
      } catch (cause) {
        setSchedule(await scheduleStatus(owner));
        setSettings(cause instanceof ShiftPermissionError);
        setError(cause instanceof Error ? cause.message : 'Shift did not start. Open Schedule to try again.');
      } finally { setBusy(false); }
    } catch { setError('Could not check location sharing. Unlock this phone and try again.'); }
    finally { checking.current = false; }
  }, [owner, open, busy]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => { if (!busy && AppState.currentState === 'active') void restore(); });
    const state = AppState.addEventListener('change', next => { if (!busy && next === 'active') void restore(true); });
    const change = DeviceEventEmitter.addListener(SHIFT_CHANGED, event => {
      if (event?.result === 'mileage-error') setNotice('Could not save some mileage. Check storage and review the trip in Expenses & mileage.');
      else if (event?.result === 'reminder-error') setNotice('Check shift reminders in your phone settings.');
      else if (event) setDelivery(event);
      else setLocal(null);
    });
    return () => { cancelAnimationFrame(frame); state.remove(); change.remove(); };
  }, [restore, busy]);

  useEffect(() => {
    if (local) {
      const timer = setTimeout(() => void restore(), Math.max(0, local.endsAt - Date.now()));
      return () => clearTimeout(timer);
    }
    if (!schedule || busy || open) return;
    const timer = setInterval(() => { if (AppState.currentState === 'active') void restore(); }, 15_000);
    return () => clearInterval(timer);
  }, [local, schedule, restore, busy, open]);

  async function save(plan: ShiftSchedule | null, pause = false) {
    if (!owner || busy) return;
    setBusy(true);
    setError('');
    setSettings(false);
    try {
      const reminders = await setShiftSchedule(owner, plan, pause);
      failed.current = null;
      setSchedule(await scheduleStatus(owner));
      setNotice(plan && !reminders ? 'Schedule saved without reminders. Open TLink during your hours to start.' : '');
      setOpen(false);
    } catch (cause) {
      setSettings(cause instanceof ShiftPermissionError);
      setError(cause instanceof Error ? cause.message : 'Could not save your schedule. Unlock your phone and try again.');
    } finally { setBusy(false); }
  }

  function editSchedule() {
    setEditing(true);
    setOpen(true);
    setDetails(null);
    setError('');
    setSettings(false);
  }

  async function inspect() {
    setEditing(false);
    if (!owner) return;
    setBusy(true);
    setDetails(null);
    setError('');
    setSettings(false);
    setOpen(true);
    try { setDetails(await getShiftStatus(owner)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Reconnect to check location sharing.'); }
    finally { setBusy(false); }
  }

  async function start() {
    if (!owner || busy || !details || details.mine || local) return;
    setBusy(true);
    setError('');
    setSettings(false);
    try {
      setLocal(await startShift(owner, hours));
      setOpen(false);
    } catch (cause) {
      setSettings(cause instanceof ShiftPermissionError);
      setError(cause instanceof Error ? cause.message : 'Sharing could not start. Try again.');
    } finally { setBusy(false); }
  }

  async function stop(shift: Shift) {
    setBusy(true);
    setError('');
    try {
      const outcome = await stopShift(owner, shift.id);
      if (owner) setSchedule(await scheduleStatus(owner));
      if (outcome === 'changed') { await restore(); return; }
      if (outcome === 'device-only') {
        setError('Sharing stopped on this phone. The business map may still show the last location until the shift ends.');
      }
      setLocal(null);
      setDetails(null);
      setOpen(false);
    } catch {
      if (owner === null) {
        setError('Could not verify the stop on this phone. Unlock it and tap Stop again.');
        return;
      }
      setError('Could not confirm the stop on the business map. Reconnect and check sharing again.');
      setDetails(null);
      setOpen(true);
    } finally { setBusy(false); }
  }

  if (owner === null) {
    if (!local && !error) return null;
    return <SafeAreaView edges={['top']} style={styles.locked}>
      <View style={styles.bar}>
        <Text style={styles.active} accessibilityLiveRegion="polite">{error || (local?.localOnly ? 'Recording mileage' : 'Shift location sharing is on')}</Text>
        {local ? <Pressable accessibilityRole="button" accessibilityLabel={local.localOnly ? 'Stop mileage recording' : 'Stop sharing location'} style={styles.stop}
          disabled={busy} onPress={() => void stop(local)}>
          <Text style={styles.stopText}>{busy ? 'Stopping...' : 'Stop'}</Text>
        </Pressable> : <Pressable accessibilityRole="button" style={styles.stop} onPress={() => void restore()}>
          <Text style={styles.stopText}>Check phone</Text>
        </Pressable>}
      </View>
    </SafeAreaView>;
  }
  if (!home && !local && !open && !error) return null;
  const label = local
    ? local.localOnly ? 'Recording mileage' : delivery?.id !== local.id ? 'Waiting for location' : delivery.result === 'sent' ? 'Sharing location' : 'Waiting to send'
    : 'Share location for a shift';
  return <>
    <View style={styles.bar}>
      <MaterialCommunityIcons name={local ? 'map-marker-radius' : 'map-marker-outline'} color={colours.green} size={20} />
      {local ? <>
        <Text style={styles.active} accessibilityLiveRegion="polite">{label}{local.mileageId && !local.localOnly ? ' + km' : ''} until {finishTime(local)}</Text>
        {local.day ? <Switch accessibilityLabel="Use schedule today" value disabled={busy}
          onValueChange={() => void stop(local)} /> : null}
        <Pressable accessibilityRole="button" accessibilityLabel={local.localOnly ? 'Stop mileage recording' : 'Stop sharing location'} style={styles.stop}
          disabled={busy} onPress={() => void stop(local)}>
          <Text style={styles.stopText}>{busy ? 'Stopping...' : local.day ? 'Stop today' : 'Stop'}</Text>
        </Pressable>
      </> : <Pressable accessibilityRole="button" style={styles.trigger} disabled={busy} onPress={() => void inspect()}>
        <Text style={styles.prompt}>{label}</Text>
        <MaterialCommunityIcons name="chevron-right" size={20} color={colours.green} />
      </Pressable>}
      {!local && !schedule ? <Pressable accessibilityRole="button" style={styles.stop} disabled={busy} onPress={editSchedule}>
        <Text style={styles.business}>Set hours</Text>
      </Pressable> : null}
    </View>
    {!local && schedule ? <View style={styles.bar}>
      <Pressable accessibilityRole="button" accessibilityLabel="Edit shift schedule" style={styles.trigger} disabled={busy} onPress={editSchedule}>
        <Text style={styles.prompt}>{schedule.paused ? 'Paused today' : clockLabel(schedule.plan.start) + ' – ' + clockLabel(schedule.plan.end)} · Edit</Text>
      </Pressable>
      <Text style={styles.hint}>Today</Text>
      <Switch accessibilityLabel="Use schedule today" disabled={busy} value={!schedule.paused}
        onValueChange={enabled => void save(schedule.plan, !enabled)} />
    </View> : null}
    {notice ? <Text style={styles.hint} accessibilityLiveRegion="polite">{notice}</Text> : null}
    {!open && error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    {!open && error && schedule && !local ? <FieldButton variant="quiet" disabled={busy}
      onPress={() => settings ? void Linking.openSettings() : void restore(true)}>{settings ? 'Open settings' : 'Try again'}</FieldButton> : null}
    <Modal visible={open} transparent animationType="fade" onRequestClose={() => { if (!busy) setOpen(false); }}>
      <View style={styles.scrim}>
        <ScrollView style={styles.panel} contentContainerStyle={styles.content}>
          <Text accessibilityRole="header" style={styles.title}>{editing ? 'Shift schedule' : 'Shift location'}</Text>
          {editing && open ? <ShiftScheduleForm initial={schedule?.plan ?? null} busy={busy} onSave={plan => void save(plan)} /> : details ? <>
            <Text style={styles.business}>{details.business}</Text>
            {details.mine ? <>
              <Text style={styles.body}>You already have a shift open until {finishTime(details.mine)}{details.mine.vehicle ? ' for ' + details.mine.vehicle : ''}. Stop that shift before sharing from this phone.</Text>
              <FieldButton variant="danger" loading={busy} onPress={() => { if (details.mine) void stop(details.mine); }}>Stop existing shift</FieldButton>
            </> : <>
              <Text style={styles.body}>TLink collects your precise location and shares it with authorised managers at this business on the Locate team map. Sharing continues in the background, even when you use another app or lock your phone.</Text>
              <Text style={styles.body}>Only the latest location is shown. Stop anytime in TLink. Sharing ends automatically after the time you choose.</Text>
              <Text style={styles.hint}>{Platform.OS === 'ios'
                ? 'Choose While Using the App, then Always. A location indicator appears while sharing in the background.'
                : 'Allow location and notifications. A notification stays visible while sharing.'}</Text>
              <View style={styles.options}>
                {SHIFT_HOURS.map(value => <Pressable key={value} accessibilityRole="radio"
                  accessibilityLabel={value + (value === 1 ? ' hour' : ' hours')} accessibilityState={{ checked: value === hours }}
                  disabled={busy} style={[styles.option, value === hours && styles.chosen]} onPress={() => setHours(value)}>
                  <Text style={styles.duration}>{value} h</Text>
                </Pressable>)}
              </View>
              <FieldButton loading={busy} onPress={() => void start()}>Start sharing for {hours} {hours === 1 ? 'hour' : 'hours'}</FieldButton>
            </>}
          </> : <FieldButton loading={busy} onPress={() => void inspect()}>Check sharing again</FieldButton>}
          {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
          {settings ? <FieldButton variant="secondary" onPress={() => void Linking.openSettings().catch(() =>
            setError('Open Settings on your phone and select TLink.'))}>Open settings</FieldButton> : null}
          <FieldButton variant="quiet" disabled={busy} onPress={() => { setOpen(false); setError(''); }}>Cancel</FieldButton>
        </ScrollView>
      </View>
    </Modal>
  </>;
}

const styles = StyleSheet.create({
  locked: { backgroundColor: colours.forest },
  bar: { minHeight: 44, paddingHorizontal: spacing.md, gap: spacing.sm, flexDirection: 'row', alignItems: 'center', backgroundColor: colours.mint },
  trigger: { flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  prompt: { flex: 1, color: colours.green, fontWeight: '700' },
  active: { flex: 1, color: colours.ink, fontWeight: '700' },
  stop: { minHeight: 44, paddingHorizontal: spacing.sm, justifyContent: 'center' },
  stopText: { color: colours.red, fontSize: 16, fontWeight: '800' },
  scrim: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#000a', padding: spacing.md },
  panel: { width: '100%', maxWidth: 480, maxHeight: '90%', flexGrow: 0, borderRadius: radius.lg, backgroundColor: colours.surface },
  content: { padding: spacing.lg, gap: spacing.md },
  title: { color: colours.ink, fontSize: 22, fontWeight: '800' },
  business: { color: colours.green, fontSize: 17, fontWeight: '700' },
  body: { color: colours.ink, fontSize: 16, lineHeight: 23 },
  hint: { color: colours.muted, lineHeight: 20 },
  options: { flexDirection: 'row', gap: spacing.xs },
  option: { minHeight: 48, flex: 1, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colours.line, borderRadius: radius.sm },
  chosen: { borderColor: colours.green, backgroundColor: colours.mintStrong },
  duration: { color: colours.ink, fontWeight: '700' },
  error: { color: colours.red, lineHeight: 20 },
});
