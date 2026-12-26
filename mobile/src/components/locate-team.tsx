import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, StyleSheet, Text, View } from 'react-native';

import { FieldButton } from '@/components/field-button';
import { expireTeamLocations, readTeamLocations, teamDirections, type TeamShift } from '@/lib/locate-team';
import { stopShift } from '@/lib/shift-location';
import { colours, radius, spacing } from '@/lib/theme';
import { useBusinessApi } from '@/lib/use-business-api';
import { useApp } from '@/providers/app-provider';

const path = '/api/trade-fleet';

export function LocateTeam() {
  const { access, user, sync, choosingBusiness, loading } = useApp();
  const [visible, setVisible] = useState(false);
  useFocusEffect(useCallback(() => {
    setVisible(AppState.currentState === 'active');
    const listener = AppState.addEventListener('change', state => setVisible(state === 'active'));
    return () => { listener.remove(); setVisible(false); };
  }, []));

  // Unmount the list and discard positions on blur, lock, sign-out or business change.
  if (!visible || choosingBusiness || loading || access.status !== 'approved' || user?.authMode !== 'firebase') return null;
  if (!sync.online) return <Text style={styles.hint}>Reconnect to check team locations.</Text>;
  return <ActiveShifts key={user.localOwnerKey} owner={user.localOwnerKey} />;
}

function ActiveShifts({ owner }: { owner: string }) {
  const request = useBusinessApi();
  const [shifts, setShifts] = useState<TeamShift[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [confirm, setConfirm] = useState('');
  const [stopping, setStopping] = useState(false);
  const pending = useRef<AbortController | null>(null);

  useEffect(() => {
    if (stopping) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      if (signal.aborted || AppState.currentState !== 'active') return;
      try {
        const requestedAt = Date.now();
        const result = await request<unknown>(path, { signal, headers: { 'Cache-Control': 'no-store' } });
        if (signal.aborted) return;
        const active = readTeamLocations(result, requestedAt, Date.now());
        setShifts(active);
        setError('');
        timer = setTimeout(load, 15_000);
      } catch (cause) {
        if (signal.aborted) return;
        setShifts(null);
        setConfirm('');
        setError(cause instanceof Error ? cause.message : 'Could not load team locations.');
      }
    }
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [request, refresh, stopping]);

  useEffect(() => {
    if (!shifts?.length) return;
    const deadline = shifts.reduce((next, shift) =>
      Math.min(next, shift.expiresAt, shift.point?.validUntil ?? Infinity), Infinity);
    const timer = setTimeout(() => setShifts(current =>
      current && expireTeamLocations(current, Date.now())), Math.max(0, deadline - Date.now()));
    return () => clearTimeout(timer);
  }, [shifts]);

  useEffect(() => () => pending.current?.abort(), []);

  async function stop(shift: TeamShift, now: number) {
    if (pending.current || confirm !== shift.id || shift.expiresAt <= now || AppState.currentState !== 'active') return;
    const controller = new AbortController();
    pending.current = controller;
    setStopping(true);
    setShifts(null);
    setConfirm('');
    setNotice('');
    try {
      // Stopping our own phone must also stop its native location task.
      if (shift.own) await stopShift(owner, shift.id);
      else await request(path, { method: 'POST', body: JSON.stringify({ action: 'stop', id: shift.id }), signal: controller.signal });
    } catch {
      if (!controller.signal.aborted) setNotice('Could not confirm the stop. Check the refreshed list before trying again.');
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) { setStopping(false); setRefresh(value => value + 1); }
    }
  }

  async function directions(shift: TeamShift, now: number) {
    const url = teamDirections(shift, now);
    if (!url || AppState.currentState !== 'active') return;
    setNotice('');
    try { await Linking.openURL(url); }
    catch { setNotice('Could not open Google Maps on this device.'); }
  }

  return <View style={styles.list}>
    <Text style={styles.hint}>Only active shares appear here. Locations refresh every 15 seconds and disappear after two minutes without an update.</Text>
    {notice ? <Text accessibilityRole="alert" style={styles.error}>{notice}</Text> : null}
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    {!shifts && !error ? <Text style={styles.hint}>{stopping ? 'Stopping location sharing…' : 'Checking team locations…'}</Text> : null}
    {shifts?.length === 0 ? <Text style={styles.title}>Nobody is sharing a location right now.</Text> : null}
    {shifts?.map(shift => <View key={shift.id} style={styles.card}>
      <Text accessibilityRole="header" style={styles.title}>{shift.name}{shift.own ? ' (you)' : ''}</Text>
      <Text style={styles.hint}>{[shift.crew, shift.vehicle || 'Phone', 'Until ' + new Date(shift.endsAt)
        .toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' })].filter(Boolean).join(' · ')}</Text>
      {shift.point ? <Text style={styles.fresh}>Updated {new Date(shift.point.capturedAt)
        .toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit', second: '2-digit' })}{shift.point.accuracy !== null ? ' · ±' + Math.ceil(shift.point.accuracy) + ' m' : ''}</Text>
        : <Text style={styles.waiting}>Waiting for a recent, accurate location</Text>}
      {confirm === shift.id ? <>
        <Text style={styles.body}>Stop location sharing for {shift.name}? They will need to start sharing again to reappear here.</Text>
        <FieldButton variant="danger" onPress={() => void stop(shift, Date.now())}>Confirm stop</FieldButton>
        <FieldButton variant="secondary" onPress={() => setConfirm('')}>Cancel</FieldButton>
      </> : <>
        {shift.point ? <FieldButton variant="secondary" onPress={() => void directions(shift, Date.now())}>Directions in Google Maps</FieldButton> : null}
        <FieldButton variant="quiet" onPress={() => setConfirm(shift.id)}>Stop sharing</FieldButton>
      </>}
    </View>)}
    {shifts || error ? <FieldButton variant="secondary" onPress={() => {
      setConfirm(''); setNotice(''); setError(''); setShifts(null); setRefresh(value => value + 1);
    }}>Refresh locations</FieldButton> : null}
  </View>;
}

const styles = StyleSheet.create({
  list: { gap: spacing.md },
  card: { gap: spacing.sm, backgroundColor: colours.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colours.line, padding: spacing.md },
  title: { color: colours.ink, fontSize: 18, fontWeight: '700' },
  body: { color: colours.ink, fontSize: 16, lineHeight: 22 },
  hint: { color: colours.muted, fontSize: 15, lineHeight: 21 },
  fresh: { color: colours.green, fontSize: 15, fontWeight: '700' },
  waiting: { color: colours.amber, fontSize: 15 },
  error: { color: colours.red, lineHeight: 21 },
});
