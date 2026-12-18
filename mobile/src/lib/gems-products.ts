import { australianRegulatorDate } from '../../../src/lib/creditex-australian-regulator-date.ts';
import type { CREDITEX_PRODUCT_KIND_REGISTRY } from '../../../src/lib/creditex-official-product-registry';

type Registers = typeof CREDITEX_PRODUCT_KIND_REGISTRY;
type GemsKind = { [K in keyof Registers]: Registers[K] extends 'gems-products' ? K : never }[keyof Registers];

const categories = {
  air_conditioner: 'Air conditioners',
  electric_water_heater: 'Electric water heaters',
  gas_water_heater: 'Gas water heaters',
  close_control_air_conditioner: 'Close control air conditioners',
  refrigerator_freezer: 'Household fridges and freezers',
  television: 'Televisions',
  clothes_dryer: 'Clothes dryers',
  pool_pump: 'Pool pumps',
  electric_motor: 'Electric motors',
  commercial_refrigerator: 'Commercial fridges',
  chiller: 'Chillers',
} satisfies Record<GemsKind, string>;

export const GEMS_CATEGORIES = Object.entries(categories).map(([value, label]) => ({ value, label }));
const limit = 25;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isOptionalDate(value: unknown): value is string {
  if (value === '') return true;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function invalid(): never {
  throw new Error('Could not verify the GEMS results. Refresh and try again.');
}

export async function searchGemsProducts(
  category: string,
  query: string,
  signal: AbortSignal,
  request: (path: string, init: RequestInit) => Promise<unknown>,
) {
  if (!Object.hasOwn(categories, category) || query.trim().length > 120) return invalid();
  const installationDate = australianRegulatorDate(new Date());
  const params = new URLSearchParams({ productKind: category, installationDate, limit: String(limit), q: query.trim() });
  const data = await request(`/api/creditex/official-products?${params}`, { signal, credentials: 'omit' });
  if (!isRecord(data) || data.ok !== true || data.productKind !== category
    || data.installationDate !== installationDate || !isRecord(data.registry)
    || !Array.isArray(data.products) || typeof data.matchCount !== 'number'
    || !Number.isSafeInteger(data.matchCount) || data.matchCount < 0
    || data.products.length !== Math.min(data.matchCount, limit)) return invalid();

  const { snapshotId, status, lastCheckedAt, registryCode } = data.registry;
  if (registryCode !== 'gems-products' || typeof snapshotId !== 'string' || !snapshotId
    || (status !== 'current' && status !== 'stale')
    || typeof lastCheckedAt !== 'string' || !Number.isFinite(Date.parse(lastCheckedAt))) return invalid();

  const products = data.products.map((row: unknown) => {
    if (!isRecord(row) || row.registryCode !== registryCode || row.snapshotId !== snapshotId
      || row.productKind !== category || row.approvalStatus !== 'approved'
      || typeof row.id !== 'string' || !row.id || typeof row.model !== 'string' || !row.model
      || typeof row.brand !== 'string' || typeof row.registrationNumber !== 'string' || !row.registrationNumber
      || !isOptionalDate(row.eligibleTo) || (row.eligibleTo && row.eligibleTo < installationDate)
      || !isOptionalDate(row.eligibleFrom) || row.eligibleFrom > installationDate
      || !isRecord(row.attributes)) return invalid();
    return {
      id: row.id,
      brand: row.brand,
      model: row.model,
      registrationNumber: row.registrationNumber,
      eligibleTo: row.eligibleTo,
      market: row.attributes.gemsAustralianMarketBasis === 'registration'
        ? 'Australian registration' : 'Listed for Australia',
    };
  });
  return {
    products, installationDate, matchCount: data.matchCount, snapshotId,
    stale: status === 'stale', lastChecked: australianRegulatorDate(lastCheckedAt),
  };
}
