import {
  collection,
  doc,
  DocumentData,
  DocumentSnapshot,
  FirestoreError,
  getDocFromServer,
  getDocsFromServer,
  limit,
  onSnapshot,
  Query,
  query,
  QuerySnapshot,
  Unsubscribe,
  where,
} from 'firebase/firestore';
import { db } from '../firebase';

type SharedDocDataCallback = (snapshot: DocumentSnapshot<DocumentData>) => void;
type SharedDocErrorCallback = (error: FirestoreError) => void;
type SharedQueryDataCallback = (snapshot: QuerySnapshot<DocumentData>) => void;

interface SharedDocSubscriber {
  onNext: SharedDocDataCallback;
  onError?: SharedDocErrorCallback;
}

interface SharedDocEntry {
  col: string;
  docId: string;
  unsub: Unsubscribe;
  subscribers: Set<SharedDocSubscriber>;
  hasSnapshot: boolean;
  lastSnapshot: DocumentSnapshot<DocumentData> | null;
  unsubTimer: number | null;
}

interface SharedQuerySubscriber {
  onNext: SharedQueryDataCallback;
  onError?: SharedDocErrorCallback;
}

interface SharedQueryEntry {
  col: string;
  q: Query<DocumentData>;
  unsub: Unsubscribe;
  subscribers: Set<SharedQuerySubscriber>;
  hasSnapshot: boolean;
  lastSnapshot: QuerySnapshot<DocumentData> | null;
  unsubTimer: number | null;
}

const UNSUB_GRACE_MS = 2500;
const SERVER_REFRESH_MIN_GAP_MS = 120_000;
const USER_STATE_COLLECTIONS = new Set([
  'users',
  'userAccounts',
  'userWallets',
  'wallets',
  'adminRoles',
]);
const sharedDocPool = new Map<string, SharedDocEntry>();
const sharedQueryPool = new Map<string, SharedQueryEntry>();
let lastUserServerRefreshAt = 0;
let userServerRefreshInFlight: Promise<void> | null = null;

/**
 * Ref-counted single-document Firestore onSnapshot multiplexer.
 * Prevents duplicate concurrent listeners across AuthContext, observeUserAccount,
 * observeUserWallet, and observeUserCompletedTaskIds for the same document path,
 * and uses a brief grace timer so StrictMode / effect re-runs never tear down and
 * immediately recreate the same watch target in a single tick.
 */
export function subscribeSharedDoc(
  collectionPath: string,
  docId: string,
  onNext: SharedDocDataCallback,
  onError?: SharedDocErrorCallback
): Unsubscribe {
  const safeCol = collectionPath.trim();
  const safeId = docId.trim();
  if (!safeCol || !safeId) {
    return () => {};
  }

  const key = `${safeCol}/${safeId}`;
  const subscriber: SharedDocSubscriber = { onNext, onError };
  let entry = sharedDocPool.get(key);

  if (!entry) {
    const newEntry: SharedDocEntry = {
      col: safeCol,
      docId: safeId,
      unsub: () => {},
      subscribers: new Set([subscriber]),
      hasSnapshot: false,
      lastSnapshot: null,
      unsubTimer: null,
    };
    sharedDocPool.set(key, newEntry);
    newEntry.unsub = onSnapshot(
      doc(db, safeCol, safeId),
      (snapshot) => {
        newEntry.hasSnapshot = true;
        newEntry.lastSnapshot = snapshot;
        newEntry.subscribers.forEach((sub) => {
          try {
            sub.onNext(snapshot);
          } catch {
            // isolate subscriber errors
          }
        });
      },
      (error) => {
        newEntry.subscribers.forEach((sub) => {
          try {
            sub.onError?.(error);
          } catch {
            // isolate subscriber errors
          }
        });
      }
    );
    entry = newEntry;
  } else {
    if (entry.unsubTimer !== null) {
      window.clearTimeout(entry.unsubTimer);
      entry.unsubTimer = null;
    }
    entry.subscribers.add(subscriber);
    if (entry.hasSnapshot && entry.lastSnapshot) {
      const cachedSnap = entry.lastSnapshot;
      try {
        subscriber.onNext(cachedSnap);
      } catch {
        // isolate subscriber errors
      }
    }
  }

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    const current = sharedDocPool.get(key);
    if (!current) return;
    current.subscribers.delete(subscriber);
    if (current.subscribers.size === 0 && current.unsubTimer === null) {
      current.unsubTimer = window.setTimeout(() => {
        const latest = sharedDocPool.get(key);
        if (!latest || latest !== current) return;
        latest.unsubTimer = null;
        if (latest.subscribers.size === 0) {
          sharedDocPool.delete(key);
          try {
            latest.unsub();
          } catch {
            // ignore unsubscribe errors
          }
        }
      }, UNSUB_GRACE_MS);
    }
  };
}

/**
 * Ref-counted equality-query Firestore onSnapshot multiplexer (limit 3)
 * used for verified email fallback listeners on `users` and `userAccounts`.
 */
export function subscribeSharedEmailQuery(
  collectionPath: string,
  fieldName: string,
  emailValue: string,
  onNext: SharedQueryDataCallback,
  onError?: SharedDocErrorCallback
): Unsubscribe {
  const safeCol = collectionPath.trim();
  const safeField = fieldName.trim();
  const safeVal = emailValue.trim().toLowerCase();
  if (!safeCol || !safeField || !safeVal) {
    return () => {};
  }

  const key = `query:${safeCol}:${safeField}==${safeVal}`;
  const subscriber: SharedQuerySubscriber = { onNext, onError };
  let entry = sharedQueryPool.get(key);

  if (!entry) {
    const q = query(
      collection(db, safeCol),
      where(safeField, '==', safeVal),
      limit(3)
    );
    const newEntry: SharedQueryEntry = {
      col: safeCol,
      q,
      unsub: () => {},
      subscribers: new Set([subscriber]),
      hasSnapshot: false,
      lastSnapshot: null,
      unsubTimer: null,
    };
    sharedQueryPool.set(key, newEntry);
    newEntry.unsub = onSnapshot(
      q,
      (snapshot) => {
        newEntry.hasSnapshot = true;
        newEntry.lastSnapshot = snapshot;
        newEntry.subscribers.forEach((sub) => {
          try {
            sub.onNext(snapshot);
          } catch {
            // isolate subscriber errors
          }
        });
      },
      (error) => {
        newEntry.subscribers.forEach((sub) => {
          try {
            sub.onError?.(error);
          } catch {
            // isolate subscriber errors
          }
        });
      }
    );
    entry = newEntry;
  } else {
    if (entry.unsubTimer !== null) {
      window.clearTimeout(entry.unsubTimer);
      entry.unsubTimer = null;
    }
    entry.subscribers.add(subscriber);
    if (entry.hasSnapshot && entry.lastSnapshot) {
      const cachedSnap = entry.lastSnapshot;
      try {
        subscriber.onNext(cachedSnap);
      } catch {
        // isolate subscriber errors
      }
    }
  }

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    const current = sharedQueryPool.get(key);
    if (!current) return;
    current.subscribers.delete(subscriber);
    if (current.subscribers.size === 0 && current.unsubTimer === null) {
      current.unsubTimer = window.setTimeout(() => {
        const latest = sharedQueryPool.get(key);
        if (!latest || latest !== current) return;
        latest.unsubTimer = null;
        if (latest.subscribers.size === 0) {
          sharedQueryPool.delete(key);
          try {
            latest.unsub();
          } catch {
            // ignore unsubscribe errors
          }
        }
      }, UNSUB_GRACE_MS);
    }
  };
}

export function clearSharedDocCache(): void {
  sharedDocPool.forEach((entry) => {
    if (entry.unsubTimer !== null) {
      window.clearTimeout(entry.unsubTimer);
      entry.unsubTimer = null;
    }
    try {
      entry.unsub();
    } catch {
      // ignore unsubscribe errors
    }
  });
  sharedDocPool.clear();
  sharedQueryPool.forEach((entry) => {
    if (entry.unsubTimer !== null) {
      window.clearTimeout(entry.unsubTimer);
      entry.unsubTimer = null;
    }
    try {
      entry.unsub();
    } catch {
      // ignore unsubscribe errors
    }
  });
  sharedQueryPool.clear();
  lastUserServerRefreshAt = 0;
}

/**
 * Forces live server verification (getDocFromServer / getDocsFromServer) for all active
 * shared user/account/wallet/role listeners when online, bypassing stale offline cache on
 * app boot and page focus.
 */
export async function refreshSharedUserDocsFromServer(options?: {
  force?: boolean;
}): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }
  if (userServerRefreshInFlight) {
    return userServerRefreshInFlight;
  }
  const now = Date.now();
  if (!options?.force && now - lastUserServerRefreshAt < SERVER_REFRESH_MIN_GAP_MS) {
    return;
  }

  const docEntries = Array.from(sharedDocPool.values()).filter(
    (e) => USER_STATE_COLLECTIONS.has(e.col) && e.subscribers.size > 0
  );
  const queryEntries = Array.from(sharedQueryPool.values()).filter(
    (e) => USER_STATE_COLLECTIONS.has(e.col) && e.subscribers.size > 0
  );

  if (docEntries.length === 0 && queryEntries.length === 0) {
    return;
  }

  lastUserServerRefreshAt = now;
  userServerRefreshInFlight = (async () => {
    const tasks: Array<Promise<void>> = [
      ...docEntries.map(async (entry) => {
        try {
          const serverSnap = await getDocFromServer(doc(db, entry.col, entry.docId));
          entry.hasSnapshot = true;
          entry.lastSnapshot = serverSnap;
          entry.subscribers.forEach((sub) => {
            try {
              sub.onNext(serverSnap);
            } catch {
              // isolate subscriber errors
            }
          });
        } catch {
          // ignore offline/transient or permission errors
        }
      }),
      ...queryEntries.map(async (entry) => {
        try {
          const serverSnap = await getDocsFromServer(entry.q);
          entry.hasSnapshot = true;
          entry.lastSnapshot = serverSnap;
          entry.subscribers.forEach((sub) => {
            try {
              sub.onNext(serverSnap);
            } catch {
              // isolate subscriber errors
            }
          });
        } catch {
          // ignore offline/transient or permission errors
        }
      }),
    ];
    await Promise.allSettled(tasks);
  })().finally(() => {
    userServerRefreshInFlight = null;
  });

  return userServerRefreshInFlight;
}


