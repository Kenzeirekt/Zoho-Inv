export const LEGACY_UNSCOPED_STORAGE_KEYS = [
  "stockwise-cache-items-v1",
  "stockwise-cache-subcategories-v1",
  "stockwise-sync-queue-v1"
];

export function getSyncQueueStorageKey(userId) {
  if (!userId) return null;
  return `stockwise-sync-queue-v2:${userId}`;
}

export function getCachedItemsStorageKey(userId) {
  if (!userId) return null;
  return `stockwise-cache-items-v2:${userId}`;
}

export function getCachedSubcategoriesStorageKey(userId) {
  if (!userId) return null;
  return `stockwise-cache-subcategories-v2:${userId}`;
}

export function filterQueueForUser(entries, userId) {
  if (!userId || !Array.isArray(entries)) return [];
  return entries.filter((entry) => entry && entry.ownerUserId === userId);
}

export function createScopedQueueEntry({
  ownerUserId,
  idempotencyKey,
  type,
  method,
  path,
  body,
  label,
  id = null,
  createdAt = new Date().toISOString()
}) {
  if (!ownerUserId) {
    throw new Error("Cannot queue offline action without an authenticated user");
  }
  return {
    id: id || `Q-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    ownerUserId,
    idempotencyKey,
    type,
    method,
    path,
    body,
    label,
    createdAt,
    lastError: null,
    authBlocked: false
  };
}

export async function processScopedSyncQueue({ queue, activeUserId, sendRequest, generateIdempotencyKey }) {
  if (!activeUserId || !Array.isArray(queue) || queue.length === 0) {
    return { syncedCount: 0, remaining: [], sessionExpired: false };
  }

  let syncedCount = 0;
  let sessionExpired = false;
  const remaining = [];

  for (let i = 0; i < queue.length; i += 1) {
    const rawEntry = queue[i];
    if (!rawEntry || rawEntry.ownerUserId !== activeUserId) {
      continue;
    }
    if (rawEntry.authBlocked) {
      remaining.push(rawEntry);
      continue;
    }

    const entry = rawEntry.idempotencyKey
      ? rawEntry
      : { ...rawEntry, idempotencyKey: generateIdempotencyKey() };

    try {
      await sendRequest(entry);
      syncedCount += 1;
    } catch (err) {
      if (err?.status === 401) {
        sessionExpired = true;
        remaining.push({
          ...entry,
          lastError: "Session expired — sign in again as this user to sync"
        });
        const tail = filterQueueForUser(queue.slice(i + 1), activeUserId);
        remaining.push(...tail);
        break;
      }
      if (err?.isNetworkError) {
        const tail = filterQueueForUser(queue.slice(i), activeUserId);
        remaining.push(...tail);
        break;
      }
      if (err?.status === 403) {
        remaining.push({
          ...entry,
          authBlocked: true,
          lastError: err.message || "Permission denied for this queued action"
        });
        continue;
      }
      remaining.push({
        ...entry,
        lastError: err?.message || "Sync failed"
      });
    }
  }

  return { syncedCount, remaining, sessionExpired };
}
