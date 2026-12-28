import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';

import { FieldButton } from '@/components/field-button';
import { useBusinessApi } from '@/lib/use-business-api';
import { colours, spacing } from '@/lib/theme';
import type { FieldJob } from '@/lib/types';
import { useApp } from '@/providers/app-provider';

type Approval = { id: string; quoteNumber: string; versionNumber: number; expiresAt: string };

export function ApprovedQuoteAction({ job }: { job: FieldJob }) {
  const { user, businesses, access, choosingBusiness, sync, loading } = useApp();
  if (!user || loading || choosingBusiness || !sync.online || access.status !== 'approved'
    || job.protectedJob || job.fieldLane === 'creditex_manual' || job.stage === 'cancelled'
    || job.assigneeMemberId !== user.memberId
    || businesses.some(item => item.ownerUid === user.ownerId && item.role === 'owner' && user.authMode === 'firebase')) {
    return null;
  }
  return <AssignedQuote key={JSON.stringify([user.localOwnerKey, job.id])} jobId={job.id} />;
}

function AssignedQuote({ jobId }: { jobId: string }) {
  const request = useBusinessApi();
  const [approval, setApproval] = useState<Approval>();
  const [confirm, setConfirm] = useState(false);
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState('');

  useFocusEffect(useCallback(() => {
    let controller: AbortController | undefined;
    let idle: number | undefined;
    function clear() {
      if (idle !== undefined) cancelIdleCallback(idle);
      controller?.abort();
      setApproval(undefined);
      setConfirm(false);
      setMessage('');
    }
    function check() {
      clear();
      idle = requestIdleCallback(() => {
        const next = new AbortController();
        controller = next;
        void request<{ approval: Approval | null }>('/api/trade-quotes?approval=mine&workOrderId=' + encodeURIComponent(jobId),
          { signal: next.signal }).then(({ approval: item }) => {
          if (!next.signal.aborted && item?.id && Date.parse(item.expiresAt) > Date.now()) setApproval(item);
        }).catch(() => {
          if (!next.signal.aborted) setApproval(undefined);
        });
      });
    }
    if (AppState.currentState === 'active') check();
    const listener = AppState.addEventListener('change', state => state === 'active' ? check() : clear());
    return () => { listener.remove(); clear(); };
  }, [jobId, request]));

  async function send() {
    if (!confirm || !approval || sending || AppState.currentState !== 'active') return;
    setSending(true);
    try {
      const result = await request<{ ok: boolean }>('/api/trade-quotes', { method: 'POST',
        body: JSON.stringify({ action: 'send_approved_quote', workOrderId: jobId, approvalId: approval.id, consentConfirmed: true }) });
      setMessage(result.ok ? 'Quote submitted for delivery. The office can check its email status.'
        : 'Could not confirm delivery. Ask the office to check before trying again.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not confirm delivery. Ask the office to check.');
    } finally {
      setSending(false);
      setApproval(undefined);
      setConfirm(false);
    }
  }
  if (message) return <Text accessibilityLiveRegion="polite" style={styles.note}>{message}</Text>;
  if (!approval) return null;
  return <View style={styles.panel}>
    <Text style={styles.title}>Approved quote {approval.quoteNumber} · Version {approval.versionNumber}</Text>
    <Text style={styles.note}>Price and recipient locked. Send once before {new Date(approval.expiresAt).toLocaleString('en-AU')}.</Text>
    {confirm ? <>
      <FieldButton loading={sending} onPress={() => void send()}>Confirm email to saved recipient</FieldButton>
      <FieldButton variant="quiet" disabled={sending} onPress={() => setConfirm(false)}>Cancel</FieldButton>
    </> : <FieldButton variant="secondary" onPress={() => setConfirm(true)}>Send approved quote</FieldButton>}
  </View>;
}

const styles = StyleSheet.create({
  panel: { gap: spacing.sm, paddingVertical: spacing.sm },
  title: { fontSize: 17, fontWeight: '700', color: colours.ink },
  note: { color: colours.muted, fontSize: 15, lineHeight: 21 },
});
