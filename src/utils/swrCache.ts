export interface SwrCacheRecord<T> {
  value: T;
  timestamp: number;
}

export interface SwrReadResult<T> {
  value: T;
  timestamp: number;
  fresh: boolean;
}

const memorySwrCache = new Map<string, SwrCacheRecord<unknown>>();
const inFlightRequests = new Map<string, Promise<unknown>>();
const activeBackgroundRevalidations = new Set<string>();

function readFromLocalStorage<T>(storageKey: string): SwrCacheRecord<T> | null {
  if (typeof window === 'undefined' || !window.localStorage || !storageKey) return null;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    const rec = parsed as Record<string, unknown>;
    const ts = typeof rec.timestamp === 'number' && Number.isFinite(rec.timestamp) ? rec.timestamp : 0;
    if (ts <= 0) return null;
    if ('value' in rec) {
      return { value: rec.value as T, timestamp: ts };
    }
    if ('data' in rec) {
      return { value: rec.data as T, timestamp: ts };
    }
    if ('plans' in rec) {
      return { value: rec.plans as T, timestamp: ts };
    }
    return null;
  } catch {
    return null;
  }
}

function writeToLocalStorage<T>(storageKey: string, record: SwrCacheRecord<T>): void {
  if (typeof window === 'undefined' || !window.localStorage || !storageKey) return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(record));
  } catch {
    // Ignore storage quota / private-mode errors
  }
}

export function readSwrCache<T>(
  cacheKey: string,
  storageKey: string | null,
  freshTtlMs: number,
  staleTtlMs: number
): SwrReadResult<T> | null {
  const now = Date.now();
  let record = memorySwrCache.get(cacheKey) as SwrCacheRecord<T> | undefined;

  if (!record && storageKey) {
    const fromStorage = readFromLocalStorage<T>(storageKey);
    if (fromStorage) {
      record = fromStorage;
      memorySwrCache.set(cacheKey, fromStorage as SwrCacheRecord<unknown>);
    }
  }

  if (!record || typeof record.timestamp !== 'number') return null;
  const ageMs = Math.max(0, now - record.timestamp);
  if (ageMs >= staleTtlMs) {
    return null;
  }
  return {
    value: record.value,
    timestamp: record.timestamp,
    fresh: ageMs < freshTtlMs,
  };
}

export function writeSwrCache<T>(
  cacheKey: string,
  storageKey: string | null,
  value: T,
  timestamp = Date.now()
): void {
  const record: SwrCacheRecord<T> = { value, timestamp };
  memorySwrCache.set(cacheKey, record as SwrCacheRecord<unknown>);
  if (storageKey) {
    writeToLocalStorage(storageKey, record);
  }
}

export function invalidateSwrCache(cacheKey: string, storageKey?: string | null): void {
  memorySwrCache.delete(cacheKey);
  if (storageKey && typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(storageKey);
    } catch {
      // ignore
    }
  }
}

/**
 * Coalesces concurrent async calls under the same key into a single network/Firestore request.
 */
export function dedupeInFlight<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const existing = inFlightRequests.get(key) as Promise<T> | undefined;
  if (existing) {
    return existing;
  }
  const promise = fetcher().finally(() => {
    if (inFlightRequests.get(key) === promise) {
      inFlightRequests.delete(key);
    }
  });
  inFlightRequests.set(key, promise as Promise<unknown>);
  return promise;
}

/**
 * Stale-while-revalidate + TTL cache + in-flight request deduplication helper.
 */
export async function swrFetch<T>(options: {
  cacheKey: string;
  storageKey?: string | null;
  freshTtlMs: number;
  staleTtlMs: number;
  forceRefresh?: boolean;
  isOnline?: boolean;
  fetcher: () => Promise<T>;
  isCacheable?: (value: T) => boolean;
  onBackgroundRevalidate?: (freshValue: T) => void;
}): Promise<T> {
  const {
    cacheKey,
    storageKey = null,
    freshTtlMs,
    staleTtlMs,
    forceRefresh = false,
    isOnline = typeof navigator === 'undefined' || navigator.onLine !== false,
    fetcher,
    isCacheable,
    onBackgroundRevalidate,
  } = options;

  const cached = !forceRefresh
    ? readSwrCache<T>(cacheKey, storageKey, freshTtlMs, staleTtlMs)
    : null;

  const runFetch = () =>
    dedupeInFlight(forceRefresh ? `${cacheKey}::force` : cacheKey, async () => {
      const fresh = await fetcher();
      const okToCache = isCacheable ? isCacheable(fresh) : fresh !== undefined && fresh !== null;
      if (okToCache) {
        writeSwrCache(cacheKey, storageKey, fresh);
      }
      return fresh;
    });

  if (cached) {
    if (!cached.fresh && isOnline && !activeBackgroundRevalidations.has(cacheKey)) {
      activeBackgroundRevalidations.add(cacheKey);
      void runFetch()
        .then((fresh) => {
          onBackgroundRevalidate?.(fresh);
        })
        .catch(() => {
          // Non-fatal: stale value already returned
        })
        .finally(() => {
          activeBackgroundRevalidations.delete(cacheKey);
        });
    }
    return cached.value;
  }

  return runFetch();
}
