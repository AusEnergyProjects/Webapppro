import { GEMS_CATEGORIES, searchGemsProducts } from '../src/lib/gems-products.ts';

// Test current registrations so a legitimate change in the register doesn't break this check.
async function verifyProducts() {
  let snapshotId;
  const counts = {};
  for (const { value } of GEMS_CATEGORIES) {
    const search = q => searchGemsProducts(value, q, new AbortController().signal,
      async (path, init) => (await fetch(path, init)).json());
    const result = await search('');
    snapshotId ??= result.snapshotId;
    const product = result.products[0];
    if (result.stale || result.snapshotId !== snapshotId || !product) throw Error(value + ': no current result');
    for (const q of [product.model, product.registrationNumber]) {
      const filtered = await search(q);
      if (filtered.snapshotId !== snapshotId || !filtered.products.some(row => row.id === product.id)) {
        throw Error(value + ': search failed for ' + q);
      }
    }
    counts[value] = result.matchCount;
  }
  return { snapshotId, counts };
}

verifyProducts()
  .catch(error => ({ error: error.message }))
  .then(result => fetch('/result', { method: 'POST', body: JSON.stringify(result) }));
