import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useCallback, useEffect, useState } from 'react';
import { AppState, DeviceEventEmitter, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { usePathname } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import { FieldButton } from '@/components/field-button';
import {
  getShiftStatus, localShift, SHIFT_CHANGED, SHIFT_HOURS, ShiftPermissionError, startShift, stopShift,
  type Shift, type ShiftHours,
} from '@/lib/shift-location';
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

  const restore = useCallback(async () => {
    try {
      setLocal(await localShift(owner));
      if (owner === null) setError('');
    } catch { setError('Could not check location sharing. Unlock this phone and try again.'); }
  }, [owner]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => { if (AppState.currentState === 'active') void restore(); });
    const state = AppState.addEventListener('change', next => { if (next === 'active') void restore(); });
    const change = DeviceEventEmitter.addListener(SHIFT_CHANGED, event => {
      if (event) setDelivery(event);
      else setLocal(null);
    });
    return () => { cancelAnimationFrame(frame); state.remove(); change.remove(); };
  }, [restore]);

  useEffect(() => {
    if (!local) return;
    const timer = setTimeout(() => void restore(), Math.max(0, local.endsAt - Date.now()));
    return () => clearTimeout(timer);
  }, [local, restore]);

  async function inspect() {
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
        <Text style={styles.active} accessibilityLiveRegion="polite">{error || 'Shift location sharing is on'}</Text>
        {local ? <Pressable accessibilityRole="button" accessibilityLabel="Stop sharing location" style={styles.stop}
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
    ? delivery?.id !== local.id ? 'Waiting for location' : delivery.result === 'sent' ? 'Sharing location' : 'Waiting to send'
    : 'Share location for a shift';
  return <>
    <View style={styles.bar}>
      <MaterialCommunityIcons name={local ? 'map-marker-radius' : 'map-marker-outline'} color={colours.green} size={20} />
      {local ? <>
        <Text style={styles.active} accessibilityLiveRegion="polite">{label} until {finishTime(local)}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Stop sharing location" style={styles.stop}
          disabled={busy} onPress={() => void stop(local)}>
          <Text style={styles.stopText}>{busy ? 'Stopping...' : 'Stop'}</Text>
        </Pressable>
      </> : <Pressable accessibilityRole="button" style={styles.trigger} disabled={busy} onPress={() => void inspect()}>
        <Text style={styles.prompt}>{label}</Text>
        <MaterialCommunityIcons name="chevron-right" size={20} color={colours.green} />
      </Pressable>}
    </View>
    {!open && error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    <Modal visible={open} transparent animationType="fade" onRequestClose={() => { if (!busy) setOpen(false); }}>
      <View style={styles.scrim}>
        <ScrollView style={styles.panel} contentContainerStyle={styles.content}>
          <Text accessibilityRole="header" style={styles.title}>Shift location</Text>
          {details ? <>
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
