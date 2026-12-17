import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { FieldButton } from './field-button';
import { colours, radius, spacing } from '@/lib/theme';
import { KeyboardAwareScrollView } from '@/components/keyboard-aware-scroll-view';

export function FieldSelect({ label, value, options, onChange, disabled = false, inline = false, placeholder = 'Choose an option' }: {
  label: string; value: string; options: readonly { value: string; label: string }[];
  onChange: (value: string) => void; disabled?: boolean; inline?: boolean; placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const selected = options.find((option) => option.value === value);
  if (inline && options.length <= 4 && options.every(option => option.label.length <= 26)) {
    return <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.choices} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {options.map(option => {
          const checked = option.value === value;
          return <Pressable key={option.value} accessibilityRole="radio" accessibilityLabel={option.label}
            accessibilityState={{ checked, disabled }} disabled={disabled} onPress={() => onChange(option.value)}
            style={[styles.choice, checked && styles.active, disabled && !checked && styles.disabled]}>
            <Text style={[styles.choiceText, checked && styles.activeText]}>{checked ? '✓ ' : ''}{option.label}</Text>
          </Pressable>;
        })}
      </View>
    </View>;
  }
  const shown = options.filter((option) => option.label.toLowerCase().includes(search.trim().toLowerCase()));
  return <View style={styles.field}>
    <Text style={styles.label}>{label}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${selected?.label || placeholder}`} disabled={disabled} onPress={() => { setSearch(''); setOpen(true); }} style={[styles.input, disabled && styles.disabled]}>
      <Text style={styles.value}>{selected?.label || placeholder} ▾</Text>
    </Pressable>
    <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)} transparent>
      <View style={styles.backdrop}><View style={styles.sheet} accessibilityViewIsModal>
        <Text style={styles.heading}>{label}</Text>
        <KeyboardAwareScrollView keyboardShouldPersistTaps="handled">
          {options.length > 8 ? <TextInput accessibilityLabel={`Search ${label.toLowerCase()}`} value={search} onChangeText={setSearch} placeholder="Search" placeholderTextColor={colours.muted} style={[styles.input, styles.value]} /> : null}
          {shown.map((option) => <Pressable key={option.value} accessibilityRole="radio" accessibilityState={{ selected: value === option.value }} onPress={() => { onChange(option.value); setOpen(false); }} style={styles.option}>
            <Text style={[styles.value, option.value === value && styles.selected]}>{option.value === value ? '● ' : '○ '}{option.label}</Text>
          </Pressable>)}
          {!shown.length ? <Text style={styles.value}>No matching options.</Text> : null}
        </KeyboardAwareScrollView>
        <FieldButton variant="secondary" onPress={() => setOpen(false)}>Close</FieldButton>
      </View></View>
    </Modal>
  </View>;
}

const styles = StyleSheet.create({
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  choice: { flexGrow: 1, flexBasis: '40%', borderColor: colours.line, backgroundColor: colours.surfaceRaised,
    borderWidth: 1, borderRadius: radius.md, minHeight: 48, justifyContent: 'center', padding: spacing.sm },
  choiceText: { color: colours.ink, fontSize: 15, textAlign: 'center' },
  active: { backgroundColor: '#086548', borderColor: '#086548' },
  activeText: { color: '#ffffff', fontWeight: '700' },
  field: { gap: spacing.xs }, label: { color: colours.ink, fontWeight: '700', fontSize: 15 },
  input: { backgroundColor: colours.surfaceRaised, borderColor: colours.line, borderWidth: 1, borderRadius: radius.md, padding: spacing.md, minHeight: 48 },
  value: { color: colours.ink, fontSize: 16 }, heading: { color: colours.ink, fontSize: 22, fontWeight: '800' },
  disabled: { opacity: 0.5 }, selected: { color: colours.green, fontWeight: '700' },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
  sheet: { maxHeight: '85%', backgroundColor: colours.cream, padding: spacing.lg, paddingBottom: 36, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, gap: spacing.md },
  option: { minHeight: 52, justifyContent: 'center', paddingVertical: spacing.sm, borderBottomWidth: 1, borderColor: colours.line },
});
