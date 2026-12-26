import { useEffect, useRef, useState } from 'react';
import { Modal, StyleSheet, Text, TextInput, View } from 'react-native';

import { FieldButton } from '@/components/field-button';
import { KeyboardAwareScrollView } from '@/components/keyboard-aware-scroll-view';
import { ApiError } from '@/lib/api';
import { receiptPayload, type OfficeAccess, type OfficeJob } from '@/lib/office';
import { colours, radius, spacing } from '@/lib/theme';
import { useBusinessApi } from '@/lib/use-business-api';

const money = (cents: number) => '$' + (cents / 100).toFixed(2);

export function ReceiptForm({ job, access, onClose, onRefresh }: {
  job: OfficeJob; access: OfficeAccess; onClose: () => void; onRefresh: (message: string) => void;
}) {
  const request = useBusinessApi();
  const [amount, setAmount] = useState('');
  const [review, setReview] = useState<ReturnType<typeof receiptPayload>>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  function preview() {
    try { setReview(receiptPayload(job, access, amount)); setError(''); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Check the amount received.'); }
  }
  async function save() {
    if (!review || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setSaving(true);
    const ref = job.workNumber;
    let status = 'Could not confirm the payment for ' + ref + '. Check its balance before entering it again.';
    try {
      const result = await request<{ ok: boolean; revision: number }>('/api/trade-crm', {
        method: 'PATCH', body: JSON.stringify(review), signal: controller.signal,
      });
      if (result.ok && result.revision > job.revision) {
        status = ref + ' · Recorded ' + money(review.paidValueCents - job.paidValueCents) +
          ' received. Balance ' + money(job.invoicedValueCents - review.paidValueCents) + '.';
      }
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 409) status = 'The invoice changed. Check the new balance before recording a payment.';
      else if (reason instanceof ApiError && [400, 403].includes(reason.status)) status = reason.message;
    }
    if (!controller.signal.aborted) onRefresh(status);
  }

  return <Modal visible transparent animationType="slide" onRequestClose={() => { if (!saving) onClose(); }}>
    <KeyboardAwareScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.backdrop}>
      <View style={styles.card}>
        <Text accessibilityRole="header" style={styles.heading}>Payment received · {job.workNumber}</Text>
        <Text style={styles.text}>Only record money you have received. This does not charge the customer.</Text>
        <Text style={styles.text}>Paid so far {money(job.paidValueCents)} · Owing {money(job.invoicedValueCents - job.paidValueCents)}</Text>
        {review ? <>
          <Text style={styles.heading}>Record {money(review.paidValueCents - job.paidValueCents)}?</Text>
          <Text style={styles.text}>New balance {money(job.invoicedValueCents - review.paidValueCents)}</Text>
          <FieldButton loading={saving} onPress={() => void save()}>Confirm payment received</FieldButton>
          <FieldButton variant="secondary" disabled={saving} onPress={() => setReview(undefined)}>Change amount</FieldButton>
        </> : <>
          <Text style={styles.text}>Amount received now (AUD)</Text>
          <TextInput accessibilityLabel="Amount received now in dollars" style={styles.input} value={amount} keyboardType="decimal-pad"
            onChangeText={value => { setAmount(value); setError(''); }} maxLength={13} />
          {error && <Text role="alert" style={styles.error}>{error}</Text>}
          <FieldButton onPress={preview}>Review payment</FieldButton>
        </>}
        <FieldButton variant="quiet" disabled={saving} onPress={onClose}>Cancel</FieldButton>
      </View>
    </KeyboardAwareScrollView>
  </Modal>;
}

const styles = StyleSheet.create({
  backdrop: { flexGrow: 1, padding: spacing.md, backgroundColor: '#06131fd9', justifyContent: 'center' },
  card: { gap: spacing.md, padding: spacing.md, backgroundColor: colours.surface, borderRadius: radius.md },
  heading: { color: colours.ink, fontSize: 19, fontWeight: '800' },
  text: { color: colours.ink, fontSize: 16, lineHeight: 23 },
  error: { color: colours.red, fontSize: 16 },
  input: { minHeight: 50, padding: spacing.sm, color: colours.ink, backgroundColor: colours.cream, borderRadius: radius.sm, fontSize: 18 },
});
