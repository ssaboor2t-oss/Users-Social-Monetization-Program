import {
  doc,
  DocumentData,
  DocumentSnapshot,
  FirestoreError,
  onSnapshot,
  Unsubscribe,
} from 'firebase/firestore';
import { db } from '../firebase';

type SharedDocDataCallback = (snapshot: DocumentSnapshot<DocumentData>) => void;
type SharedDocErrorCallback = (error: FirestoreError) => void;

interface SharedDocSubscriber {
  onNext: SharedDocDataCallback;
  onError?: SharedDocErrorCallback;
}

interface SharedDocEntry {
  unsub: Unsubscribe;
  subscribers: Set<SharedDocSubscriber>;
  hasSnapshot: boolean;
  lastSnapshot: DocumentSnapshot<DocumentData> | null;
}

const sharedDocPool = new Map<string, SharedDocEntry>();

/**
 * Ref-counted single-document Firestore onSnapshot multiplexer.
 * Prevents duplicate concurrent listeners across AuthContext, observeUserAccount,
 * observeUserWallet, and observeUserCompletedTaskIds for the same document path.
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
    if (current.subscribers.size === 0) {
      sharedDocPool.delete(key);
      try {
        current.unsub();
      } catch {
        // ignore unsubscribe errors
      }
    }
  };
}

export function clearSharedDocCache(): void {
  sharedDocPool.forEach((entry) => {
    try {
      entry.unsub();
    } catch {
      // ignore unsubscribe errors
    }
  });
  sharedDocPool.clear();
}

