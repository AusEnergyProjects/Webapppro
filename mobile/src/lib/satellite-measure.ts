import { openBrowserAsync } from 'expo-web-browser';

import { apiRequest } from './api';
import { businessSessionRevision } from './business-session';
import { API_BASE_URL } from './config';
import { getFieldPrincipal } from './field-session';
import type { FieldJob } from './types';

export async function openSatelliteMeasure(job?: Pick<FieldJob, 'protectedJob' | 'serviceAddress'>, expectedBusinessKey?: string) {
  const changed = 'Your business changed. Reopen the job before measuring.';
  if (job && !expectedBusinessKey) throw new Error(changed);
  const revision = businessSessionRevision();
  const address = job?.protectedJob === false && typeof job.serviceAddress === 'string' ? job.serviceAddress.trim() : '';
  const { launch } = await apiRequest<{ launch: string }>('/api/trade-map/measure', {
    method: 'POST',
    body: JSON.stringify({ address }),
  }, undefined, { expectedBusinessKey });
  if (expectedBusinessKey?.startsWith('field:') && (await getFieldPrincipal())?.localOwnerKey !== expectedBusinessKey) {
    throw new Error(changed);
  }
  if (businessSessionRevision() !== revision) throw new Error(changed);
  if (typeof launch !== 'string' || !/^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{24,4096}$/.test(launch)) {
    throw new Error('Could not open the satellite map. Try again.');
  }
  // The Google Maps browser key is restricted to TLink's HTTPS origin.
  await openBrowserAsync(`${API_BASE_URL}/direct-trade/dashboard/measure#${launch}`, {
    dismissButtonStyle: 'done', enableDefaultShareMenuItem: false, createTask: false,
  });
}
