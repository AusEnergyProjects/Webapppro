import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useEffect, useState } from 'react';
import { ActivityIndicator, AppState, Linking, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { FieldButton } from '@/components/field-button';
import { FieldSelect } from '@/components/field-select';
import { KeyboardAwareScrollView } from '@/components/keyboard-aware-scroll-view';
import { Screen } from '@/components/screen';
import { publicApiRequest } from '@/lib/api';
import { API_BASE_URL } from '@/lib/config';
import { GEMS_CATEGORIES, searchGemsProducts } from '@/lib/gems-products';
import { colours, radius, spacing } from '@/lib/theme';

export function GemsProductsButton() {
  const [open, setOpen] = useState(false);
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel="Products" onPress={() => setOpen(true)}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}>
      <MaterialCommunityIcons name="magnify" size={21} color={colours.green} />
      <Text style={styles.link}>Products</Text>
    </Pressable>
    {open ? <Modal visible animationType="slide" onRequestClose={() => setOpen(false)}>
      <ProductSearch onClose={() => setOpen(false)} />
    </Modal> : null}
  </>;
}

function ProductSearch({ onClose }: { onClose: () => void }) {
  const [category, setCategory] = useState(GEMS_CATEGORIES[0].value);
  const [query, setQuery] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [linkError, setLinkError] = useState(false);
  const retry = () => setRefresh(value => value + 1);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') setRefresh(value => value + 1);
    });
    return () => subscription.remove();
  }, []);

  async function openCalculator() {
    setLinkError(false);
    try { await Linking.openURL(`${API_BASE_URL}/calculator`); }
    catch { setLinkError(true); }
  }

  return <Screen scroll={false}>
    <View style={styles.row}>
      <Text accessibilityRole="header" style={styles.title}>GEMS products</Text>
      <FieldButton variant="quiet" onPress={onClose}>Close</FieldButton>
    </View>
    <KeyboardAwareScrollView key={category} contentContainerStyle={styles.search}>
      <FieldSelect label="Category" value={category} options={GEMS_CATEGORIES} onChange={value => {
        if (value !== category) { setCategory(value); setQuery(''); }
      }} />
      <TextInput accessibilityLabel="Brand, model or registration" placeholder="Brand, model or registration"
        placeholderTextColor={colours.muted} style={styles.input} value={query} onChangeText={setQuery}
        clearButtonMode="while-editing" returnKeyType="search" maxLength={120} autoCorrect={false} autoCapitalize="none" />
      <Pressable accessibilityRole="link" onPress={openCalculator} style={styles.calculator}>
        <Text style={styles.link}>Open rebate calculator</Text>
        <MaterialCommunityIcons name="open-in-new" size={18} color={colours.green} />
      </Pressable>
      {linkError ? <Text accessibilityRole="alert" style={styles.error}>Could not open your browser. Try again.</Text> : null}
      <ProductResults key={JSON.stringify([query, refresh])} category={category} query={query} retry={retry} />
    </KeyboardAwareScrollView>
  </Screen>;
}

function displayDate(date: string) {
  return new Date(date + 'T00:00:00Z').toLocaleDateString('en-AU', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  });
}

function ProductResults({ category, query, retry }: { category: string; query: string; retry: () => void }) {
  const [result, setResult] = useState<Awaited<ReturnType<typeof searchGemsProducts>>>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const delay = setTimeout(() => {
      searchGemsProducts(category, query, controller.signal, publicApiRequest).then(data => {
        if (!controller.signal.aborted) setResult(data);
      }).catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    }, query ? 300 : 0);
    return () => { clearTimeout(delay); controller.abort(); };
  }, [category, query]);

  if (failed) return <>
    <Text accessibilityRole="alert" style={styles.error}>Could not load GEMS products. Check your connection and try again.</Text>
    <FieldButton variant="secondary" onPress={retry}>Try again</FieldButton>
  </>;
  if (!result) return <ActivityIndicator accessibilityLabel="Loading products" color={colours.green} />;
  const { matchCount, products } = result;
  return <View style={styles.results}>
    {result.stale ? <Text accessibilityRole="alert" style={styles.warning}>Using an older register checked {displayDate(result.lastChecked)}.</Text> : null}
    <View style={styles.row}>
      <Text accessibilityLiveRegion="polite" style={styles.meta}>
        {matchCount > products.length ? `Showing ${products.length} of ${matchCount.toLocaleString('en-AU')}` : `${matchCount} ${matchCount === 1 ? 'match' : 'matches'}`}
        {' as at '}{displayDate(result.installationDate)}
      </Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Refresh products" onPress={retry} style={styles.button}>
        <MaterialCommunityIcons name="refresh" size={22} color={colours.green} />
      </Pressable>
    </View>
    {matchCount > products.length ? <Text style={styles.detail}>Enter a model or registration to narrow the list.</Text> : null}
    {!matchCount ? <Text style={styles.detail}>{query.trim() ? 'No matches. Try part of the model number or a different category.' : 'No products returned for this category. Try refreshing.'}</Text> : null}
    {products.map(product => <View key={product.id} style={styles.product}>
      <Text selectable style={styles.model}>{product.brand} {product.model}</Text>
      <Text selectable style={styles.detail}>{product.market} · {product.registrationNumber}</Text>
      <Text style={styles.detail}>{product.eligibleTo ? `Ends ${displayDate(product.eligibleTo)}` : 'No end date published'}</Text>
    </View>)}
  </View>;
}

const styles = StyleSheet.create({
  search: { gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  title: { flex: 1, color: colours.ink, fontWeight: '800', fontSize: 24 },
  button: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.sm, minHeight: 44, minWidth: 44, gap: spacing.xs },
  pressed: { opacity: 0.65 },
  link: { color: colours.green, fontWeight: '700', fontSize: 15, flexShrink: 1 },
  calculator: { flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: spacing.sm },
  input: { minHeight: 48, padding: spacing.md, borderWidth: 1, borderColor: colours.line, borderRadius: radius.md, color: colours.ink, backgroundColor: colours.surfaceRaised, fontSize: 16 },
  results: { gap: spacing.xs, paddingBottom: spacing.lg },
  product: { borderTopWidth: 1, borderColor: colours.line, paddingVertical: spacing.sm, gap: 3 },
  model: { color: colours.ink, fontWeight: '700', fontSize: 17 },
  meta: { flex: 1, color: colours.ink, fontWeight: '600', fontSize: 15 },
  detail: { color: colours.muted, fontSize: 15, lineHeight: 21 },
  warning: { color: colours.amber, fontSize: 15 },
  error: { color: colours.red, fontSize: 15 },
});
