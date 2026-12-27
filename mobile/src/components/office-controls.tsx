import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { FieldButton } from '@/components/field-button';
import { colours, radius, spacing } from '@/lib/theme';

export function OfficeSearch({ label, placeholder, value, onChange, onSearch }: {
  label: string; placeholder: string; value: string; onChange: (text: string) => void; onSearch: () => void;
}) {
  return <View style={styles.head}>
    <View style={[styles.input, styles.flex, styles.head]}>
      <TextInput style={styles.query} accessibilityLabel={label} maxLength={100}
        placeholder={placeholder} value={value} returnKeyType="search" autoCorrect={false} autoCapitalize="none"
        placeholderTextColor={colours.muted} onChangeText={onChange} onSubmitEditing={onSearch} />
      {!!value && <Pressable style={styles.refresh} accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => onChange('')}>
        <MaterialCommunityIcons name="close-circle-outline" size={22} color={colours.muted} />
      </Pressable>}
    </View>
    <FieldButton variant="secondary" onPress={onSearch}>Search</FieldButton>
  </View>;
}

export function Choice({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress}
    style={({ pressed }) => [styles.chip, selected && styles.selected, pressed && styles.pressed]}>
    <Text style={[styles.chipLabel, selected && styles.active]}>{label}</Text>
  </Pressable>;
}

export const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colours.cream },
  body: { padding: spacing.md, gap: spacing.sm, paddingBottom: spacing.xl },
  row: { flexDirection: 'row', gap: spacing.xs, alignItems: 'center', flexWrap: 'wrap' },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  flex: { flex: 1 }, copy: { gap: spacing.xs },
  name: { color: colours.ink, fontSize: 22, fontWeight: '800' },
  subtitle: { color: colours.ink, fontSize: 18, fontWeight: '700' },
  title: { color: colours.ink, fontSize: 17, fontWeight: '700' },
  good: { color: colours.green, fontSize: 15, fontWeight: '700' },
  hint: { color: colours.muted, fontSize: 15, lineHeight: 21 },
  error: { color: colours.red, fontSize: 16, lineHeight: 22 },
  amount: { color: colours.ink, fontSize: 15, lineHeight: 21 },
  refresh: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  chip: { paddingHorizontal: 12, paddingVertical: 8, minHeight: 44, backgroundColor: colours.mint, borderWidth: 1,
    borderColor: colours.line, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center', flexGrow: 1 },
  tile: { flexBasis: '46%', flexDirection: 'row', gap: spacing.xs, justifyContent: 'space-between' },
  selected: { borderColor: colours.green, backgroundColor: colours.mintStrong },
  chipLabel: { fontSize: 15, fontWeight: '700', flexShrink: 1, color: colours.ink },
  active: { color: colours.green }, pressed: { opacity: 0.7 },
  input: { backgroundColor: colours.surface, paddingLeft: spacing.sm, borderRadius: radius.sm,
    borderWidth: 1, borderColor: colours.line, minHeight: 50 },
  query: { flex: 1, color: colours.ink, fontSize: 16, minHeight: 44 },
  action: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48, padding: spacing.sm,
    borderWidth: 1, borderRadius: radius.sm, borderColor: colours.green },
  rule: { flexDirection: 'row', gap: spacing.sm, borderTopWidth: 1, borderColor: colours.line, paddingTop: spacing.sm },
  value: { flex: 2, textAlign: 'right' },
  warning: { color: colours.amber, fontSize: 15, lineHeight: 21 },
  card: { padding: spacing.md, gap: spacing.sm, backgroundColor: colours.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colours.line },
  contact: { minHeight: 44, justifyContent: 'center' },
});
