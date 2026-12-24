import {
  collection,
  doc,
  DocumentData,
  DocumentSnapshot,
  FirestoreError,
  limit,
  onSnapshot,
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
  unsub: Unsubscribe;
  subscribers: Set<SharedQuerySubscriber>;
  hasSnapshot: boolean;
  lastSnapshot: QuerySnapshot<DocumentData> | null;
  unsubTimer: number | null;
}

const UNSUB_GRACE_MS = 2500;
const sharedDocPool = new Map<string, SharedDocEntry>();
const sharedQueryPool = new Map<string, SharedQueryEntry>();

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
    const newEntry: SharedQueryEntry = {
      unsub: () => {},
      subscribers: new Set([subscriber]),
      hasSnapshot: false,
      lastSnapshot: null,
      unsubTimer: null,
    };
    sharedQueryPool.set(key, newEntry);
    const q = query(
      collection(db, safeCol),
      where(safeField, '==', safeVal),
      limit(3)
    );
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
}

