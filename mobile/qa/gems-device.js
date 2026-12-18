import { registerRootComponent } from 'expo';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { publicApiRequest } from '../src/lib/api';
import { GEMS_CATEGORIES, searchGemsProducts } from '../src/lib/gems-products';

// Run in an isolated Expo session against the public catalogue. Use today's
// registrations so a legitimate change in the register doesn't break this test.
async function verifyProducts() {
  let snapshotId;
  const counts = {};
  for (const { value } of GEMS_CATEGORIES) {
    const search = q => searchGemsProducts(value, q, new AbortController().signal, publicApiRequest);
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
  return { platform: Platform.OS, snapshotId, counts };
}

let task;
function CatalogueCheck() {
  useEffect(() => {
    task ??= verifyProducts()
      .catch(error => ({ error: error.message }))
      .then(result => fetch('http://127.0.0.1:8892/result', { method: 'POST', body: JSON.stringify(result) }));
  }, []);
  return null;
}

registerRootComponent(CatalogueCheck);
