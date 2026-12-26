import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { openBrowserAsync } from 'expo-web-browser';
import { router } from 'expo-router';
import { activeOffice } from '@/lib/office';
import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { GemsProductsButton } from '@/components/gems-products';
import { API_BASE_URL } from '@/lib/config';
import { openSatelliteMeasure } from '@/lib/satellite-measure';
import { colours, radius, spacing } from '@/lib/theme';
import type { FieldJob } from '@/lib/types';
import { useApp } from '@/providers/app-provider';

type ToolsProps = { job: FieldJob; completed?: never; toggleCompleted?: never }
  | { job?: never; completed: boolean; toggleCompleted: () => void };

export function JobToolsButton({ job, completed, toggleCompleted }: ToolsProps) {
  const { user, sync, businesses, access, choosingBusiness } = useApp();
  const [busy, setBusy] = useState<'measure' | 'rebates'>();
  const business = !job && user?.authMode === 'firebase' && activeOffice(user, businesses, access.status === 'approved', choosingBusiness);
  async function open(tool: 'measure' | 'rebates') {
    if (!user || busy) return;
    if (!sync.online) {
      Alert.alert('Connection needed', 'Connect to the internet to open this tool.');
      return;
    }
    setBusy(tool);
    try {
      if (tool === 'measure') await openSatelliteMeasure(job, user.localOwnerKey);
      else {
        await openBrowserAsync(API_BASE_URL + '/direct-trade/dashboard/rebates', { dismissButtonStyle: 'done', createTask: false });
      }
    } catch (error) {
      Alert.alert('Could not open tool', error instanceof Error ? error.message : 'Check your connection and try again.');
    } finally { setBusy(undefined); }
  }
  return <View style={styles.row}>
    <Pressable accessibilityRole="button" accessibilityLabel="Rebate calculator" disabled={Boolean(busy)}
      onPress={() => void open('rebates')} style={styles.button}>
      {busy === 'rebates' ? <ActivityIndicator color={colours.green} /> : <MaterialCommunityIcons name="calculator" size={19} color={colours.green} />}
      <Text style={styles.label}>Rebates</Text>
    </Pressable>
    {user?.memberId && job?.fieldLane !== 'creditex_manual' ? <Pressable accessibilityRole="button"
      accessibilityLabel="Measure on satellite map" disabled={Boolean(busy)} onPress={() => void open('measure')} style={styles.button}>
      {busy === 'measure' ? <ActivityIndicator color={colours.green} /> : <MaterialCommunityIcons name="ruler-square" size={19} color={colours.green} />}
      <Text style={styles.label}>Measure</Text>
    </Pressable> : null}
    {toggleCompleted ? <Pressable accessibilityRole="button" accessibilityState={{ selected: completed }}
      onPress={toggleCompleted} style={[styles.button, completed && styles.selected]}>
      <MaterialCommunityIcons name={completed ? 'calendar-today' : 'clipboard-check-outline'} size={19} color={colours.green} />
      <Text style={styles.label}>{completed ? 'Schedule' : 'Completed'}</Text>
    </Pressable> : <GemsProductsButton />}
    {business && <Pressable accessibilityRole="button" accessibilityLabel="Business" disabled={!sync.online}
      onPress={() => router.push('/business')} style={[styles.button, styles.business]}>
      <MaterialCommunityIcons name="briefcase-outline" size={19} color={colours.green} />
      <Text style={styles.label}>{sync.online ? 'Business' : 'Business · Reconnect to open'}</Text>
      <MaterialCommunityIcons name="chevron-right" size={18} color={colours.green} />
    </Pressable>}
  </View>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.xs, flexWrap: 'wrap', alignItems: 'center' },
  button: { flexGrow: 1, minHeight: 46, borderRadius: radius.sm, backgroundColor: colours.mint,
    paddingHorizontal: spacing.xs, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5 },
  selected: { backgroundColor: colours.mintStrong, borderColor: colours.green, borderWidth: 1 },
  business: { flexBasis: '100%', borderWidth: 1, borderColor: colours.line },
  label: { color: colours.ink, fontWeight: '700', fontSize: 14, flexShrink: 1 },
});
