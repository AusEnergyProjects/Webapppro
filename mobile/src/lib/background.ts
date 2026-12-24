import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';

import { firebaseAuth } from '@/lib/auth';
import { getFieldPrincipal } from '@/lib/field-session';
import { runSync } from '@/lib/sync';
import { processRentalSaveQueue } from '@/lib/rental-save-queue';
import { readNativeWorkspace } from '@/lib/native-workspace';
import { expireShift } from '@/lib/shift-location';

export const FIELD_SYNC_TASK = 'aea-field-secure-sync-v1';

TaskManager.defineTask(FIELD_SYNC_TASK, async () => {
  if (await readNativeWorkspace() === 'creditex') return BackgroundTask.BackgroundTaskResult.Success;
  const expiry = await expireShift().then(() => BackgroundTask.BackgroundTaskResult.Success, () => BackgroundTask.BackgroundTaskResult.Failed);
  if (!firebaseAuth.currentUser && !await getFieldPrincipal()) {
    return expiry;
  }
  try {
    await runSync();
    // Keep the OS task alive for rental photos and the durable finish request.
    await processRentalSaveQueue();
    return expiry;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

export async function registerBackgroundSync() {
  await BackgroundTask.registerTaskAsync(FIELD_SYNC_TASK, { minimumInterval: 15 });
}

export async function unregisterBackgroundSync() {
  await BackgroundTask.unregisterTaskAsync(FIELD_SYNC_TASK);
}
