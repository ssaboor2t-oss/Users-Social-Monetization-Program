import { Capacitor } from '@capacitor/core';
import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  setPersistence,
  User as FirebaseUser,
} from 'firebase/auth';
import {
  addDoc,
  CollectionReference,
  doc,
  DocumentData,
  DocumentReference,
  Firestore,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  PartialWithFieldValue,
  persistentLocalCache,
  persistentMultipleTabManager,
  persistentSingleTabManager,
  setDoc,
  SetOptions,
  UpdateData,
  updateDoc,
  WithFieldValue,
  WriteBatch,
  writeBatch,
} from 'firebase/firestore';
import { getStorage, FirebaseStorage } from 'firebase/storage';
import firebaseConfig from '../firebase-applet-config.json';

const FIRESTORE_DATABASE_ID =
  firebaseConfig.firestoreDatabaseId ||
  'ai-studio-monetizeprosocia-54b23ab1-2fc4-4def-a39d-b9fb38b8588c';

const app = initializeApp(firebaseConfig);

function isSingleWebViewWrapper(): boolean {
  try {
    if (Capacitor.isNativePlatform()) return true;
  } catch {
    // ignore Capacitor check errors
  }
  if (typeof window === 'undefined') return false;
  const proto = window.location.protocol;
  const host = window.location.hostname;
  return (
    proto === 'file:' ||
    proto === 'capacitor:' ||
    proto === 'ionic:' ||
    host === 'appassets.androidplatform.net'
  );
}

function createFirestoreInstance(): Firestore {
  // On Capacitor Android APK / single-WebView wrappers, multi-tab Web Locks & BroadcastChannel
  // lease coordination can stall or trigger async ca9/b815 errors in Android System WebView.
  // Use single-tab forced ownership cache on APK while preserving multi-tab cache on Web/EXE.
  if (isSingleWebViewWrapper()) {
    try {
      return initializeFirestore(
        app,
        {
          experimentalAutoDetectLongPolling: true,
          localCache: persistentLocalCache({
            tabManager: persistentSingleTabManager({ forceOwnership: true }),
          }),
        },
        FIRESTORE_DATABASE_ID
      );
    } catch {
      try {
        return initializeFirestore(
          app,
          {
            experimentalAutoDetectLongPolling: true,
            localCache: persistentLocalCache({
              tabManager: persistentSingleTabManager(undefined),
            }),
          },
          FIRESTORE_DATABASE_ID
        );
      } catch {
        try {
          return initializeFirestore(
            app,
            {
              experimentalAutoDetectLongPolling: true,
              localCache: memoryLocalCache(),
            },
            FIRESTORE_DATABASE_ID
          );
        } catch {
          return getFirestore(app, FIRESTORE_DATABASE_ID);
        }
      }
    }
  }

  // Primary on Web & Electron: IndexedDB persistent cache shared safely across browser tabs so refreshes
  // only pay Firestore reads for changed delta documents.
  try {
    return initializeFirestore(
      app,
      {
        experimentalAutoDetectLongPolling: true,
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      FIRESTORE_DATABASE_ID
    );
  } catch {
    // Fallback for restricted WebViews / single-tab private contexts
    try {
      return initializeFirestore(
        app,
        {
          experimentalAutoDetectLongPolling: true,
          localCache: persistentLocalCache({}),
        },
        FIRESTORE_DATABASE_ID
      );
    } catch {
      try {
        return initializeFirestore(
          app,
          {
            experimentalAutoDetectLongPolling: true,
            localCache: memoryLocalCache(),
          },
          FIRESTORE_DATABASE_ID
        );
      } catch {
        return getFirestore(app, FIRESTORE_DATABASE_ID);
      }
    }
  }
}

export const db: Firestore = createFirestoreInstance();
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
export const storage: FirebaseStorage | null = (() => {
  try {
    return firebaseConfig.storageBucket
      ? getStorage(app, `gs://${firebaseConfig.storageBucket}`)
      : getStorage(app);
  } catch {
    return null;
  }
})();

export async function ensureFirebaseAuth(): Promise<FirebaseUser | null> {
  if (auth.currentUser) return auth.currentUser;
  try {
    await authPersistenceReady;
    if (typeof auth.authStateReady === 'function') {
      await auth.authStateReady();
    }
    return auth.currentUser;
  } catch {
    return auth.currentUser;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function cleanFirestoreValue<T>(value: T): T {
  if (value === undefined || value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    const cleaned = value
      .filter((item) => item !== undefined)
      .map((item) => cleanFirestoreValue(item));
    return cleaned as unknown as T;
  }
  if (!isPlainObject(value)) {
    // Preserve Firestore sentinels (serverTimestamp, increment, arrayUnion, Timestamp, Date, etc.)
    return value;
  }
  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value)) {
    if (val !== undefined) {
      result[key] = cleanFirestoreValue(val);
    }
  }
  return result as T;
}

export function stripUndefinedFields<T extends Record<string, unknown>>(data: T): T {
  return cleanFirestoreValue(data);
}

export function safeSetDoc<AppModelType, DbModelType extends DocumentData>(
  reference: DocumentReference<AppModelType, DbModelType>,
  data: WithFieldValue<AppModelType> | PartialWithFieldValue<AppModelType>,
  options?: SetOptions
): Promise<void> {
  const sanitized = cleanFirestoreValue(data);
  return options
    ? setDoc(reference, sanitized as PartialWithFieldValue<AppModelType>, options)
    : setDoc(reference, sanitized as WithFieldValue<AppModelType>);
}

export function safeUpdateDoc<AppModelType, DbModelType extends DocumentData>(
  reference: DocumentReference<AppModelType, DbModelType>,
  data: UpdateData<DbModelType>
): Promise<void> {
  const sanitized = cleanFirestoreValue(data);
  return updateDoc(reference, sanitized);
}

export function safeAddDoc<AppModelType, DbModelType extends DocumentData>(
  reference: CollectionReference<AppModelType, DbModelType>,
  data: WithFieldValue<AppModelType>
): Promise<DocumentReference<AppModelType, DbModelType>> {
  const sanitized = cleanFirestoreValue(data);
  return addDoc(reference, sanitized);
}

export function safeWriteBatch(firestoreInstance: Firestore = db): WriteBatch {
  const batch = writeBatch(firestoreInstance);
  const originalSet = batch.set.bind(batch);
  const originalUpdate = batch.update.bind(batch);

  batch.set = ((
    documentRef: DocumentReference<unknown, DocumentData>,
    data: unknown,
    options?: SetOptions
  ) => {
    const sanitized = cleanFirestoreValue(data);
    return options
      ? originalSet(documentRef, sanitized as PartialWithFieldValue<unknown>, options)
      : originalSet(documentRef, sanitized as WithFieldValue<unknown>);
  }) as WriteBatch['set'];

  batch.update = ((
    documentRef: DocumentReference<unknown, DocumentData>,
    dataOrField: unknown,
    ...more: unknown[]
  ) => {
    if (isPlainObject(dataOrField)) {
      return originalUpdate(
        documentRef,
        cleanFirestoreValue(dataOrField) as UpdateData<DocumentData>
      );
    }
    return (originalUpdate as (...args: unknown[]) => WriteBatch)(
      documentRef,
      dataOrField,
      ...more
    );
  }) as WriteBatch['update'];

  return batch;
}

export const authPersistenceReady: Promise<void> = setPersistence(
  auth,
  browserLocalPersistence
).catch((err) => {
  console.warn('Failed to set Firebase browserLocalPersistence:', err);
});

export async function ensureLocalAuthPersistence(): Promise<void> {
  await authPersistenceReady;
  await setPersistence(auth, browserLocalPersistence).catch(() => {});
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function logFirestorePermissionSummary(
  error: unknown,
  operationType: OperationType,
  path: string | null,
  context?: Record<string, unknown>
): void {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  const msg = error instanceof Error ? error.message : String(error || '');
  const combined = `${code} ${msg}`.toLowerCase();
  if (
    !combined.includes('permission-denied') &&
    !combined.includes('permission_denied') &&
    !combined.includes('insufficient permissions') &&
    !combined.includes('403')
  ) {
    return;
  }

  const currentUser = auth.currentUser;
  const cleanPath = (path || '').replace(/^\/+/, '');
  const collectionName = cleanPath ? cleanPath.split('/')[0] : 'unknown';
  const authEmail = (currentUser?.email || '').trim();
  console.error('[Firestore 403 / Permission-Denied Summary]', {
    collection: collectionName,
    path: cleanPath || collectionName,
    operation: operationType,
    code: code || 'permission-denied',
    message: msg,
    authClaims: {
      signedIn: Boolean(currentUser),
      uid: currentUser?.uid ?? null,
      email: authEmail || null,
      emailLower: authEmail ? authEmail.toLowerCase() : null,
      emailVerified: currentUser?.emailVerified ?? null,
      isAnonymous: currentUser?.isAnonymous ?? null,
      providerIds:
        currentUser?.providerData?.map((p) => p?.providerId).filter(Boolean) || [],
    },
    ...(context ? { context } : {}),
  });
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
  shouldThrow = true
): FirestoreErrorInfo {
  const currentUser = auth.currentUser;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: currentUser?.uid ?? null,
      email: currentUser?.email ?? null,
      emailVerified: currentUser?.emailVerified ?? null,
      isAnonymous: currentUser?.isAnonymous ?? null,
      tenantId: currentUser?.tenantId ?? null,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
  };
  logFirestorePermissionSummary(error, operationType, path);
  console.error(
    'Firestore Error:',
    JSON.stringify({
      error: errInfo.error,
      operationType: errInfo.operationType,
      path: errInfo.path,
      signedIn: Boolean(currentUser),
      uid: errInfo.authInfo.userId,
      email: errInfo.authInfo.email,
      emailVerified: errInfo.authInfo.emailVerified,
      isAnonymous: errInfo.authInfo.isAnonymous,
      providerIds: errInfo.authInfo.providerInfo?.map((p) => p.providerId).filter(Boolean) || [],
    })
  );
  if (shouldThrow) {
    throw new Error(JSON.stringify(errInfo));
  }
  return errInfo;
}

export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration (client is offline).');
      return false;
    }
    return true;
  }
}

