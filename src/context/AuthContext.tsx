import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { GoogleAuth } from '@codetrix-studio/capacitor-google-auth';
import {
  browserLocalPersistence,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  setPersistence,
  signInWithCredential,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  User as FirebaseUser,
  UserCredential,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
} from 'firebase/firestore';
import { auth, authPersistenceReady, db, ensureFirebaseAuth, googleProvider } from '../firebase';
import { clearSharedDocCache, subscribeSharedDoc } from '../utils/sharedDocSnapshot';
import {
  checkAccountBlockStatusForAuth,
  clearCanonicalSessionMapping,
  isCurrentAccountBlocked,
  isNetworkOnline,
  resetUserAccountsPermissionCache,
  resolveAccountSuspensionState,
  resolveActiveCanonicalUid,
  resolveAuthoritativeBalanceFromDocs,
  resolveBestRealUserName,
  setCanonicalSessionMapping,
  setClientBlockedState,
  syncAndMergeCanonicalUserAccount,
} from '../services/firestoreService';
import * as adminApi from '../services/adminApi';
import { safeStr } from '../utils/crypto';
import { pickHighestAuthorityRole } from '../utils/userRoleBadge';
import * as storage from '../utils/storage';
import {
  AuthContext,
  type AuthContextValue,
  type CanonicalUserAccount,
  type LoginAuthMethod,
} from './useAuth';

const GOOGLE_WEB_CLIENT_ID =
  '677915322754-eck6f84simtgq6dokvq1r4lqdnh83tq7.apps.googleusercontent.com';

function isCapacitorNativeAndroid(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

interface ElectronRuntimeWindow extends Window {
  electronAPI?: { isElectron?: boolean; platform?: string };
  process?: { versions?: { electron?: string } };
  google?: {
    accounts?: {
      id?: {
        initialize: (config: {
          client_id: string;
          callback: (response: { credential?: string }) => void;
          auto_select?: boolean;
          cancel_on_tap_outside?: boolean;
          use_fedcm_for_prompt?: boolean;
        }) => void;
        prompt: () => void;
        cancel: () => void;
      };
    };
  };
}

function isElectronDesktop(): boolean {
  if (typeof window !== 'undefined') {
    const win = window as ElectronRuntimeWindow;
    if (win.electronAPI?.isElectron) return true;
    if (win.process?.versions?.electron) return true;
  }
  if (typeof navigator !== 'undefined' && navigator.userAgent.includes('Electron')) {
    return true;
  }
  return false;
}

function getRuntimePlatform(): 'android_apk' | 'windows_exe' | 'web' {
  if (isCapacitorNativeAndroid()) return 'android_apk';
  if (isElectronDesktop()) return 'windows_exe';
  return 'web';
}

function isFileOrCustomSchemeWrapper(): boolean {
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

let googleAuthInitPromise: Promise<void> | null = null;
let nativeSilentRestoreAttempted = false;
const inFlightUserDocSync = new Map<string, Promise<string>>();

function isVerifiedFirebaseUser(fb: FirebaseUser | null | undefined): fb is FirebaseUser {
  if (!fb || fb.isAnonymous) return false;
  if (fb.emailVerified) return true;
  return Boolean(fb.providerData?.some((p) => p?.providerId === 'google.com'));
}

function ensureNativeGoogleAuthInitialized(): Promise<void> {
  if (!isCapacitorNativeAndroid()) return Promise.resolve();
  if (!googleAuthInitPromise) {
    googleAuthInitPromise = GoogleAuth.initialize({
      clientId: GOOGLE_WEB_CLIENT_ID,
      scopes: ['profile', 'email'],
      grantOfflineAccess: true,
    }).catch(() => {
      googleAuthInitPromise = null;
    });
  }
  return googleAuthInitPromise;
}

async function trySilentNativeGoogleRestore(): Promise<FirebaseUser | null> {
  if (!isCapacitorNativeAndroid() || nativeSilentRestoreAttempted) {
    return auth.currentUser;
  }
  if (auth.currentUser) return auth.currentUser;
  if (storage.isSessionLocked()) return null;
  const savedBackend = storage.getBackendAuthSession();
  const savedUser = storage.getUser();
  const savedCandidateUid = savedBackend?.ownerUid || savedBackend?.userId || savedUser?.userId;
  const savedCandidateEmail = savedBackend?.email || savedUser?.identifier;
  if (isCurrentAccountBlocked(savedCandidateUid, savedCandidateEmail)) {
    return null;
  }
  const hasSavedAccount = Boolean(
    savedBackend ||
      (savedUser && savedUser.userId && !savedUser.userId.startsWith('guest_'))
  );
  if (!hasSavedAccount) return null;

  nativeSilentRestoreAttempted = true;
  try {
    await ensureNativeGoogleAuthInitialized();
    const timeoutPromise = new Promise<null>((resolve) =>
      window.setTimeout(() => resolve(null), 2500)
    );
    const refreshed = await Promise.race([
      GoogleAuth.refresh().catch(() => null),
      timeoutPromise,
    ]);
    const idToken = refreshed?.idToken;
    if (!idToken) return auth.currentUser;
    await setPersistence(auth, browserLocalPersistence).catch(() => {});
    const credential = GoogleAuthProvider.credential(idToken);
    const cred = await signInWithCredential(auth, credential);
    const restoredUser = cred.user || auth.currentUser;
    if (restoredUser) {
      const blockStatus = await checkAccountBlockStatusForAuth({
        uid: restoredUser.uid,
        email: restoredUser.email,
        preferServer: true,
      }).catch(() => ({ isBlocked: false }));
      if (blockStatus.isBlocked) {
        await GoogleAuth.signOut().catch(() => {});
        await signOut(auth).catch(() => {});
        return null;
      }
    }
    return restoredUser;
  } catch {
    return auth.currentUser;
  }
}

const CANONICAL_SYNC_CACHE_KEY = 'boss_social_synced_canon_v1';
const SESSION_CANON_SERVER_VERIFIED_KEY = 'boss_social_session_canon_verified_v1';
const PRESENCE_SYNC_SESSION_KEY = 'boss_social_presence_synced_v1';

interface CachedCanonicalSync {
  authUid: string;
  email: string;
  canonicalUid: string;
}

function readSessionVerifiedCanonicalSync(authUid: string, emailLower: string): string | null {
  try {
    if (sessionStorage.getItem(SESSION_CANON_SERVER_VERIFIED_KEY) !== authUid) {
      return null;
    }
    const raw = sessionStorage.getItem(CANONICAL_SYNC_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedCanonicalSync>;
    if (!parsed.authUid || !parsed.canonicalUid) return null;
    if (parsed.authUid !== authUid) return null;
    if (emailLower && parsed.email && parsed.email !== emailLower) return null;
    if (parsed.canonicalUid.includes('@') || parsed.canonicalUid.startsWith('guest_')) return null;
    return parsed.canonicalUid;
  } catch {
    return null;
  }
}

function saveCachedCanonicalSync(authUid: string, emailLower: string, canonicalUid: string): void {
  if (!authUid || !canonicalUid) return;
  try {
    const payload = JSON.stringify({
      authUid,
      email: emailLower,
      canonicalUid,
    } satisfies CachedCanonicalSync);
    sessionStorage.setItem(CANONICAL_SYNC_CACHE_KEY, payload);
    sessionStorage.setItem(SESSION_CANON_SERVER_VERIFIED_KEY, authUid);
    localStorage.setItem(CANONICAL_SYNC_CACHE_KEY, payload);
  } catch {
    // ignore storage errors
  }
}

function clearCachedCanonicalSync(): void {
  try {
    sessionStorage.removeItem(CANONICAL_SYNC_CACHE_KEY);
    sessionStorage.removeItem(SESSION_CANON_SERVER_VERIFIED_KEY);
    sessionStorage.removeItem(PRESENCE_SYNC_SESSION_KEY);
    localStorage.removeItem(CANONICAL_SYNC_CACHE_KEY);
  } catch {
    // ignore
  }
}

async function syncFirebaseUserToFirestore(
  fbUser: FirebaseUser,
  hints?: { email?: string | null; name?: string | null; forceFullSync?: boolean }
): Promise<string> {
  const fallbackUid = fbUser?.uid || '';
  if (!isVerifiedFirebaseUser(fbUser)) return fallbackUid;
  const uid = fbUser.uid;
  const providerEmail =
    fbUser.providerData?.find((p) => typeof p?.email === 'string' && p.email.trim())?.email || '';
  const fbEmailLower = (fbUser.email || hints?.email || providerEmail || '').trim().toLowerCase();

  if (!hints?.forceFullSync && !isCurrentAccountBlocked(uid, fbEmailLower)) {
    const sessionCanon = readSessionVerifiedCanonicalSync(uid, fbEmailLower);
    if (sessionCanon) {
      setCanonicalSessionMapping(sessionCanon, [sessionCanon, uid], fbEmailLower);
      if (fbEmailLower) {
        storage.mapEmailToUid(fbEmailLower, sessionCanon);
      }
      return sessionCanon;
    }
  }

  const existingPromise = inFlightUserDocSync.get(uid);
  if (existingPromise) {
    return existingPromise;
  }

  const syncTask = (async (): Promise<string> => {
    const deviceId = storage.getOrCreateDeviceId();
    const platform = getRuntimePlatform();
    const priorSession = storage.getBackendAuthSession();
    const providerEmail =
      fbUser.providerData?.find((p) => typeof p?.email === 'string' && p.email.trim())?.email || '';
    const fbEmailLower = (fbUser.email || hints?.email || providerEmail || '').trim().toLowerCase();
    const priorEmailLower = (priorSession?.email || '').trim().toLowerCase();
    const isSameEmailPriorSession = Boolean(
      fbEmailLower && priorEmailLower && priorEmailLower === fbEmailLower
    );
    // STRICT GMAIL ISOLATION: Never pass another Gmail's UID as previousShadowUid on a shared device
    const rawShadowUid = isSameEmailPriorSession
      ? priorSession?.ownerUid && priorSession.ownerUid !== uid
        ? priorSession.ownerUid
        : priorSession?.userId && priorSession.userId !== uid
          ? priorSession.userId
          : null
      : null;
    const previousShadowUid =
      rawShadowUid && !rawShadowUid.includes('@') ? rawShadowUid : null;

    try {
      const mergeRes = await syncAndMergeCanonicalUserAccount({
        fbUser: {
          uid: fbUser.uid,
          email: fbEmailLower || fbUser.email,
          displayName: fbUser.displayName || hints?.name || null,
          photoURL: fbUser.photoURL,
          emailVerified: fbUser.emailVerified || isVerifiedFirebaseUser(fbUser),
        },
        hintName: hints?.name || (isSameEmailPriorSession ? priorSession?.name || null : null),
        previousShadowUid,
        platform,
        deviceId,
        authProvider: 'google',
      });
      const canonicalUid = mergeRes.uid || uid;
      const mergedEmail = (mergeRes.email || fbEmailLower || fbUser.email || '').trim().toLowerCase();
      if (mergeRes.isBlocked) {
        clearCachedCanonicalSync();
        setClientBlockedState({
          uid: canonicalUid,
          email: mergedEmail || fbEmailLower,
          linkedUids: mergeRes.linkedUids || [canonicalUid, uid],
          blocked: true,
          persist: true,
        });
        return canonicalUid;
      }
      setCanonicalSessionMapping(
        canonicalUid,
        mergeRes.linkedUids || [canonicalUid, uid],
        mergedEmail
      );
      if (mergedEmail) {
        storage.mapEmailToUid(mergedEmail, canonicalUid);
      }
      saveCachedCanonicalSync(uid, mergedEmail || fbEmailLower, canonicalUid);
      return canonicalUid;
    } catch (err) {
      console.warn(
        'Firestore canonical sync notice:',
        err instanceof Error ? err.message : String(err)
      );
      return resolveActiveCanonicalUid(uid) || uid;
    }
  })().finally(() => {
    inFlightUserDocSync.delete(uid);
  });

  inFlightUserDocSync.set(uid, syncTask);
  return syncTask;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [resolvedCanonicalUid, setResolvedCanonicalUid] = useState<string | null>(() => {
    const backendUid = storage.getBackendAuthSession()?.userId;
    const cand = resolveActiveCanonicalUid() || (backendUid && !backendUid.includes('@') ? backendUid : null);
    return cand && !cand.includes('@') ? cand : null;
  });
  const [canonicalUser, setCanonicalUser] = useState<CanonicalUserAccount | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [authRedirectError, setAuthRedirectError] = useState<string | null>(null);

  const ensureAnonymousAuth = useCallback(async (): Promise<FirebaseUser | null> => {
    return ensureFirebaseAuth();
  }, []);

  const clearAuthRedirectError = useCallback(() => {
    setAuthRedirectError(null);
  }, []);

  const syncUserSessionPresence = useCallback(
    async (params: {
      uid?: string;
      email?: string;
      name?: string;
      photoURL?: string;
      authMethod: LoginAuthMethod;
    }): Promise<void> => {
      const currentFb = auth.currentUser;
      let resolvedUid = params.uid || currentFb?.uid || '';
      const isInteractiveLogin = params.authMethod !== 'session_restore';
      if (isVerifiedFirebaseUser(currentFb)) {
        resolvedUid = await syncFirebaseUserToFirestore(currentFb, {
          forceFullSync: isInteractiveLogin,
        });
        if (resolvedUid && !resolvedUid.includes('@')) setResolvedCanonicalUid(resolvedUid);
      } else if (params.uid && !params.uid.startsWith('guest_') && !params.uid.includes('@')) {
        setResolvedCanonicalUid(params.uid);
      }
      const targetUid = resolvedUid || params.uid || '';
      if (isCurrentAccountBlocked(targetUid, params.email || currentFb?.email)) {
        return;
      }
      if (!isInteractiveLogin && targetUid) {
        try {
          if (sessionStorage.getItem(PRESENCE_SYNC_SESSION_KEY) === targetUid) {
            return;
          }
        } catch {
          // ignore
        }
      }
      const deviceId = storage.getOrCreateDeviceId();
      await adminApi.syncAdminUserPresence({
        uid: targetUid,
        email: params.email || currentFb?.email || '',
        name: params.name || currentFb?.displayName || undefined,
        photoURL: params.photoURL || currentFb?.photoURL || undefined,
        platform: getRuntimePlatform(),
        deviceId,
        authMethod: params.authMethod,
      });
      if (targetUid) {
        try {
          sessionStorage.setItem(PRESENCE_SYNC_SESSION_KEY, targetUid);
        } catch {
          // ignore
        }
      }
    },
    []
  );

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;

    if (isCapacitorNativeAndroid()) {
      void ensureNativeGoogleAuthInitialized();
    }

    void authPersistenceReady
      .then(async () => {
        if (!active || isCapacitorNativeAndroid()) return;
        try {
          const redirectRes = await getRedirectResult(auth);
          if (!active) return;
          if (isVerifiedFirebaseUser(redirectRes?.user)) {
            setFirebaseUser(redirectRes.user);
            const canonical = await syncFirebaseUserToFirestore(redirectRes.user, {
              forceFullSync: true,
            });
            if (active) setResolvedCanonicalUid(canonical || redirectRes.user.uid);
          }
        } catch (err) {
          if (!active) return;
          const rawMsg = err instanceof Error ? err.message : '';
          if (rawMsg) {
            setAuthRedirectError(rawMsg);
          }
        }
      })
      .finally(() => {
        if (!active) return;
        unsubscribe = onAuthStateChanged(auth, (fb) => {
          if (!active) return;
          resetUserAccountsPermissionCache();
          const verified = isVerifiedFirebaseUser(fb) ? fb : null;
          if (verified) {
            setFirebaseUser(verified);
            const verifiedEmail = (verified.email || '').trim().toLowerCase();
            const storedBackend = storage.getBackendAuthSession();
            if (
              storedBackend?.email &&
              verifiedEmail &&
              storedBackend.email.trim().toLowerCase() !== verifiedEmail
            ) {
              clearSharedDocCache();
              clearCachedCanonicalSync();
              clearCanonicalSessionMapping();
              storage.clearBackendAuthSession();
              storage.clearUser();
              setCanonicalUser(null);
              setResolvedCanonicalUid(null);
            }
            void syncFirebaseUserToFirestore(verified).then((canonical) => {
              if (!active) return;
              const finalUid = canonical || verified.uid;
              setResolvedCanonicalUid(finalUid);
              if (isCurrentAccountBlocked(finalUid, verifiedEmail)) {
                setCanonicalUser((prev) => ({
                  uid: prev?.uid || finalUid,
                  name: prev?.name || verified.displayName || 'Boss Member',
                  email: prev?.email || verifiedEmail,
                  walletBalance: prev?.walletBalance || 0,
                  balancePKR: prev?.balancePKR || 0,
                  isVerified: false,
                  isBlocked: true,
                  isSuspended: true,
                  role: prev?.role,
                  photoURL: prev?.photoURL,
                }));
              }
            });
            setIsAuthLoading(false);
            return;
          }

          if (isCapacitorNativeAndroid() && !nativeSilentRestoreAttempted) {
            void trySilentNativeGoogleRestore().then((restored) => {
              if (!active) return;
              const restoredVerified = isVerifiedFirebaseUser(restored) ? restored : null;
              if (restoredVerified) {
                setFirebaseUser(restoredVerified);
                void syncFirebaseUserToFirestore(restoredVerified).then((canonical) => {
                  if (active) setResolvedCanonicalUid(canonical || restoredVerified.uid);
                });
                setIsAuthLoading(false);
                return;
              }
              setFirebaseUser(null);
              const sanitizeUid = (candidate?: string | null): string | null =>
                candidate && !candidate.startsWith('guest_') && !candidate.includes('@')
                  ? candidate
                  : null;
              const stored = storage.getBackendAuthSession();
              const storedUser = storage.getUser();
              const fallbackUid =
                sanitizeUid(stored?.ownerUid) ||
                sanitizeUid(stored?.userId) ||
                sanitizeUid(storedUser?.userId) ||
                sanitizeUid(resolveActiveCanonicalUid()) ||
                null;
              if (fallbackUid) {
                setResolvedCanonicalUid(fallbackUid);
              } else {
                setResolvedCanonicalUid(null);
                setCanonicalUser(null);
              }
              setIsAuthLoading(false);
            });
            return;
          }

          setFirebaseUser(null);
          const sanitizeUid = (candidate?: string | null): string | null =>
            candidate && !candidate.startsWith('guest_') && !candidate.includes('@')
              ? candidate
              : null;
          const stored = storage.getBackendAuthSession();
          const storedUser = storage.getUser();
          const fallbackUid =
            sanitizeUid(stored?.ownerUid) ||
            sanitizeUid(stored?.userId) ||
            sanitizeUid(storedUser?.userId) ||
            sanitizeUid(resolveActiveCanonicalUid()) ||
            null;
          if (fallbackUid) {
            setResolvedCanonicalUid(fallbackUid);
          } else {
            setResolvedCanonicalUid(null);
            setCanonicalUser(null);
          }
          setIsAuthLoading(false);
        });
      });

    return () => {
      active = false;
      if (unsubscribe) {
        unsubscribe();
      }
    };
  }, []);

  const sanitizeTargetUid = (candidate?: string | null): string | null =>
    candidate && !candidate.startsWith('guest_') && !candidate.includes('@') ? candidate : null;

  const targetCanonicalUid =
    sanitizeTargetUid(resolvedCanonicalUid) ||
    sanitizeTargetUid(firebaseUser?.uid ? resolveActiveCanonicalUid(firebaseUser.uid) : null) ||
    sanitizeTargetUid(firebaseUser?.uid) ||
    sanitizeTargetUid(canonicalUser?.uid);

  const fbDisplayNameRef = React.useRef<string | null>(firebaseUser?.displayName ?? null);
  fbDisplayNameRef.current = firebaseUser?.displayName ?? null;
  const fbPhotoUrlRef = React.useRef<string | null>(firebaseUser?.photoURL ?? null);
  fbPhotoUrlRef.current = firebaseUser?.photoURL ?? null;

  // Live canonical account listener across users/{uid}, userAccounts/{uid}, userWallets/{uid}, and adminRoles/{uid}
  // Computes active walletBalance in memory without client-side balance writes or upward-only session latching
  useEffect(() => {
    const targetUid = targetCanonicalUid;
    if (!targetUid || isAuthLoading) return;

    let cancelled = false;
    const unsubs: Array<() => void> = [];
    let uRaw: Record<string, unknown> | null = null;
    let aRaw: Record<string, unknown> | null = null;
    let wRaw: Record<string, unknown> | null = null;
    let lwRaw: Record<string, unknown> | null = null;
    let authURaw: Record<string, unknown> | null = null;
    let authARaw: Record<string, unknown> | null = null;
    let authWRaw: Record<string, unknown> | null = null;
    let authLwRaw: Record<string, unknown> | null = null;
    let emailLwRaw: Record<string, unknown> | null = null;
    let adminRoleRaw: Record<string, unknown> | null = null;
    let authAdminRoleRaw: Record<string, unknown> | null = null;
    let emailAdminRoleRaw: Record<string, unknown> | null = null;
    let uFromCache = false;
    let aFromCache = false;
    let wFromCache = false;
    let authUFromCache = false;
    let authAFromCache = false;
    let serverZeroRefreshDone = false;
    let serverZeroRefreshInFlight = false;
    let serverBlockRefreshDone = false;
    let serverBlockRefreshInFlight = false;
    let serverBlockTimer: ReturnType<typeof setTimeout> | null = null;
    let hasAnySnapshot = false;
    const receivedBalSources = new Set<string>();
    let expectedBalSourcesCount = 4;

    const readActiveAdminRole = (rawDoc: Record<string, unknown> | null): string | null => {
      if (!rawDoc) return null;
      const isDisabled =
        rawDoc.active === false ||
        rawDoc.isActive === false ||
        rawDoc.revoked === true ||
        ['inactive', 'revoked', 'disabled', 'removed'].includes(
          safeStr(rawDoc.status).trim().toLowerCase()
        );
      if (isDisabled) return null;
      const r = safeStr(rawDoc.role || rawDoc.staffRole || rawDoc.position).trim();
      return r || 'admin';
    };

    const expectedEmailLower = (
      firebaseUser?.email ||
      auth.currentUser?.email ||
      storage.getBackendAuthSession()?.email ||
      storage.getUser()?.identifier ||
      ''
    )
      .trim()
      .toLowerCase();

    const docMatchesEmail = (docData: Record<string, unknown> | null): boolean => {
      if (!docData) return false;
      if (!expectedEmailLower) return true;
      const docEmail = safeStr(docData.email || docData.userEmail).trim().toLowerCase();
      return !docEmail || docEmail === expectedEmailLower;
    };

    const emitCanonical = () => {
      if (cancelled || !hasAnySnapshot) return;
      const safeU = docMatchesEmail(uRaw) ? uRaw : null;
      const safeA = docMatchesEmail(aRaw) ? aRaw : null;
      const safeW = docMatchesEmail(wRaw) ? wRaw : null;
      const safeLw = docMatchesEmail(lwRaw) ? lwRaw : null;
      const safeAuthU = docMatchesEmail(authURaw) ? authURaw : null;
      const safeAuthA = docMatchesEmail(authARaw) ? authARaw : null;
      const safeAuthW = docMatchesEmail(authWRaw) ? authWRaw : null;
      const safeAuthLw = docMatchesEmail(authLwRaw) ? authLwRaw : null;
      const safeEmailLw = docMatchesEmail(emailLwRaw) ? emailLwRaw : null;

      if (!safeU && !safeA && !safeW && !safeLw && !safeAuthU && !safeAuthA && !safeAuthW && !safeAuthLw && !safeEmailLw) return;
      const authUidNow = auth.currentUser?.uid && !auth.currentUser.isAnonymous ? auth.currentUser.uid : '';
      const accountPairs: Array<{ doc: Record<string, unknown> | null; fromCache: boolean }> = [
        { doc: safeU, fromCache: uFromCache },
        { doc: safeA, fromCache: aFromCache },
        { doc: safeAuthU, fromCache: authUFromCache },
        { doc: safeAuthA, fromCache: authAFromCache },
      ].filter((p) => Boolean(p.doc));

      const blockResolution = resolveAccountSuspensionState({
        userDoc: safeU || safeAuthU,
        accountDoc: safeA || safeAuthA,
        extraPrimaryDocs: [
          safeU && safeAuthU ? safeAuthU : null,
          safeA && safeAuthA ? safeAuthA : null,
        ],
      });

      const allAccDocsFromCache =
        accountPairs.length > 0 && accountPairs.every((p) => p.fromCache);

      const triggerCanonicalServerBlockVerify = () => {
        if (serverBlockRefreshInFlight || cancelled) return;
        serverBlockRefreshInFlight = true;
        void Promise.allSettled([
          getDocFromServer(doc(db, 'users', targetUid)),
          getDocFromServer(doc(db, 'userAccounts', targetUid)),
          getDocFromServer(doc(db, 'userWallets', targetUid)),
          ...(authUidNow && authUidNow !== targetUid
            ? [
                getDocFromServer(doc(db, 'users', authUidNow)),
                getDocFromServer(doc(db, 'userAccounts', authUidNow)),
              ]
            : []),
        ]).then(([sU, sA, sW, sAU, sAA]) => {
          serverBlockRefreshInFlight = false;
          serverBlockRefreshDone = true;
          if (cancelled) return;
          if (sU.status === 'fulfilled') {
            uFromCache = false;
            uRaw = sU.value.exists() ? (sU.value.data() as Record<string, unknown>) : null;
          }
          if (sA.status === 'fulfilled') {
            aFromCache = false;
            aRaw = sA.value.exists() ? (sA.value.data() as Record<string, unknown>) : null;
          }
          if (sW.status === 'fulfilled') {
            wFromCache = false;
            wRaw = sW.value.exists() ? (sW.value.data() as Record<string, unknown>) : null;
          }
          if (sAU && sAU.status === 'fulfilled') {
            authUFromCache = false;
            authURaw = sAU.value.exists() ? (sAU.value.data() as Record<string, unknown>) : null;
          }
          if (sAA && sAA.status === 'fulfilled') {
            authAFromCache = false;
            authARaw = sAA.value.exists() ? (sAA.value.data() as Record<string, unknown>) : null;
          }
          emitCanonical();
        });
      };

      // Network-first when online: never emit stale cached canonical user before server confirms
      if (isNetworkOnline() && allAccDocsFromCache && !serverBlockRefreshDone) {
        if (serverBlockTimer) {
          clearTimeout(serverBlockTimer);
          serverBlockTimer = null;
        }
        triggerCanonicalServerBlockVerify();
        return;
      } else if (!allAccDocsFromCache && serverBlockTimer) {
        clearTimeout(serverBlockTimer);
        serverBlockTimer = null;
      }

      const { balancePKR: maxBal } = resolveAuthoritativeBalanceFromDocs([
        safeU,
        safeA,
        safeW,
        safeLw,
        safeAuthU,
        safeAuthA,
        safeAuthW,
        safeAuthLw,
        safeEmailLw,
      ]);
      // Avoid flashing 0 while sibling wallet/account snapshots are still in flight
      if (!blockResolution.isBlocked && maxBal === 0 && receivedBalSources.size < expectedBalSourcesCount) {
        return;
      }
      // If all loaded docs are from local cache and still show 0, verify once against server before committing 0
      if (!blockResolution.isBlocked && maxBal === 0 && (uFromCache || aFromCache || wFromCache) && !serverZeroRefreshDone) {
        if (!serverZeroRefreshInFlight) {
          serverZeroRefreshInFlight = true;
          void Promise.allSettled([
            getDocFromServer(doc(db, 'userWallets', targetUid)),
            getDocFromServer(doc(db, 'users', targetUid)),
            getDocFromServer(doc(db, 'userAccounts', targetUid)),
          ]).then(([sW, sU, sA]) => {
            serverZeroRefreshInFlight = false;
            serverZeroRefreshDone = true;
            if (cancelled) return;
            if (sW.status === 'fulfilled') {
              wFromCache = false;
              wRaw = sW.value.exists() ? (sW.value.data() as Record<string, unknown>) : null;
            }
            if (sU.status === 'fulfilled') {
              uFromCache = false;
              uRaw = sU.value.exists() ? (sU.value.data() as Record<string, unknown>) : null;
            }
            if (sA.status === 'fulfilled') {
              aFromCache = false;
              aRaw = sA.value.exists() ? (sA.value.data() as Record<string, unknown>) : null;
            }
            emitCanonical();
          });
        }
        return;
      }

      const stored = storage.getUser();
      const backendSess = storage.getBackendAuthSession();
      const matchingBackend =
        backendSess &&
        (!expectedEmailLower ||
          !backendSess.email ||
          backendSess.email.trim().toLowerCase() === expectedEmailLower)
          ? backendSess
          : null;
      const matchingStored =
        stored &&
        (!expectedEmailLower ||
          !stored.identifier ||
          stored.identifier.trim().toLowerCase() === expectedEmailLower)
          ? stored
          : null;
      const bestEmail = safeStr(
        firebaseUser?.email ||
          safeU?.email ||
          safeA?.email ||
          safeW?.userEmail ||
          safeLw?.userEmail ||
          safeEmailLw?.userEmail ||
          safeAuthU?.email ||
          safeAuthA?.email ||
          safeAuthW?.userEmail ||
          matchingBackend?.email ||
          matchingStored?.identifier
      )
        .trim()
        .toLowerCase();

      if (blockResolution.isBlocked) {
        setClientBlockedState({
          uid: targetUid,
          email: bestEmail || expectedEmailLower,
          linkedUids: authUidNow && authUidNow !== targetUid ? [targetUid, authUidNow] : [targetUid],
          blocked: true,
          persist: true,
        });
      } else if (accountPairs.length > 0 && (!allAccDocsFromCache || serverBlockRefreshDone)) {
        setClientBlockedState({
          uid: targetUid,
          email: bestEmail || expectedEmailLower,
          linkedUids: authUidNow && authUidNow !== targetUid ? [targetUid, authUidNow] : [targetUid],
          blocked: false,
          persist: true,
        });
      }

      const bestName = resolveBestRealUserName(
        [
          safeU?.name,
          safeA?.name,
          safeW?.userName,
          safeAuthU?.name,
          safeAuthA?.name,
          fbDisplayNameRef.current,
          matchingBackend?.name,
        ],
        bestEmail
      );
      const bestRole = pickHighestAuthorityRole(
        readActiveAdminRole(adminRoleRaw),
        readActiveAdminRole(authAdminRoleRaw),
        readActiveAdminRole(emailAdminRoleRaw),
        safeStr(safeU?.role),
        safeStr(safeA?.role),
        safeStr(safeAuthU?.role),
        safeStr(safeAuthA?.role),
        safeU?.isOwner === true || safeA?.isOwner === true ? 'owner' : undefined,
        safeU?.isAdmin === true || safeA?.isAdmin === true ? 'admin' : undefined,
        safeStr(matchingBackend?.role)
      );
      const bestPhoto = safeStr(safeU?.photoURL || safeAuthU?.photoURL || fbPhotoUrlRef.current) || undefined;

      const referredBy = safeStr(safeU?.referredBy || safeA?.referredBy || safeW?.referredBy) || undefined;
      const referredByUid =
        safeStr(safeU?.referredByUid || safeA?.referredByUid || safeW?.referredByUid) || undefined;
      const referrerUid =
        safeStr(safeU?.referrerUid || safeA?.referrerUid || safeW?.referrerUid) || undefined;
      const referrerCode =
        safeStr(safeU?.referrerCode || safeA?.referrerCode || safeW?.referrerCode) || undefined;
      const referralCode =
        safeStr(safeU?.referralCode || safeA?.referralCode || safeW?.referralCode) ||
        `BOSS-${targetUid.slice(-6).toUpperCase()}`;

      setCanonicalUser(() => ({
        uid: targetUid,
        name: bestName,
        email: bestEmail,
        walletBalance: maxBal,
        balancePKR: maxBal,
        isVerified: !blockResolution.isBlocked,
        isBlocked: blockResolution.isBlocked,
        isSuspended: blockResolution.isBlocked,
        role: bestRole,
        photoURL: bestPhoto,
        referredBy,
        referredByUid,
        referrerUid,
        referrerCode,
        referralCode,
      }));
    };

    void (async () => {
      if (!auth.currentUser) {
        await ensureFirebaseAuth().catch(() => null);
      }
      if (cancelled || !auth.currentUser) return;

      const authUid = auth.currentUser?.uid;
      const authEmailLower = (
        firebaseUser?.email ||
        auth.currentUser?.email ||
        (!auth.currentUser && !firebaseUser?.uid
          ? storage.getBackendAuthSession()?.email || storage.getUser()?.identifier
          : '') ||
        ''
      )
        .trim()
        .toLowerCase();
      expectedBalSourcesCount =
        4 +
        (authUid && authUid !== targetUid ? 4 : 0) +
        (authEmailLower && authEmailLower !== targetUid && authEmailLower !== authUid ? 1 : 0);

      unsubs.push(
        subscribeSharedDoc(
          'users',
          targetUid,
          (snap) => {
            hasAnySnapshot = true;
            receivedBalSources.add('u');
            uFromCache = snap.metadata.fromCache;
            uRaw = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
            emitCanonical();
          },
          () => {
            receivedBalSources.add('u');
            uFromCache = false;
            emitCanonical();
          }
        )
      );
      unsubs.push(
        subscribeSharedDoc(
          'userAccounts',
          targetUid,
          (snap) => {
            hasAnySnapshot = true;
            receivedBalSources.add('a');
            aFromCache = snap.metadata.fromCache;
            aRaw = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
            emitCanonical();
          },
          () => {
            receivedBalSources.add('a');
            aFromCache = false;
            emitCanonical();
          }
        )
      );
      unsubs.push(
        subscribeSharedDoc(
          'userWallets',
          targetUid,
          (snap) => {
            hasAnySnapshot = true;
            receivedBalSources.add('w');
            wFromCache = snap.metadata.fromCache;
            wRaw = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
            emitCanonical();
          },
          () => {
            receivedBalSources.add('w');
            wFromCache = false;
            emitCanonical();
          }
        )
      );
      unsubs.push(
        subscribeSharedDoc(
          'wallets',
          targetUid,
          (snap) => {
            hasAnySnapshot = true;
            receivedBalSources.add('lw');
            lwRaw = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
            emitCanonical();
          },
          () => {
            receivedBalSources.add('lw');
            emitCanonical();
          }
        )
      );
      unsubs.push(
        subscribeSharedDoc(
          'adminRoles',
          targetUid,
          (snap) => {
            adminRoleRaw = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
            emitCanonical();
          },
          () => {}
        )
      );
      if (authUid && authUid !== targetUid) {
        unsubs.push(
          subscribeSharedDoc(
            'users',
            authUid,
            (snap) => {
              hasAnySnapshot = true;
              receivedBalSources.add('auth_u');
              authUFromCache = snap.metadata.fromCache;
              if (!snap.metadata.fromCache) {
                serverBlockRefreshDone = false;
              }
              authURaw = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
              emitCanonical();
            },
            () => {
              receivedBalSources.add('auth_u');
              authUFromCache = false;
              emitCanonical();
            }
          ),
          subscribeSharedDoc(
            'userAccounts',
            authUid,
            (snap) => {
              hasAnySnapshot = true;
              receivedBalSources.add('auth_a');
              authAFromCache = snap.metadata.fromCache;
              if (!snap.metadata.fromCache) {
                serverBlockRefreshDone = false;
              }
              authARaw = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
              emitCanonical();
            },
            () => {
              receivedBalSources.add('auth_a');
              authAFromCache = false;
              emitCanonical();
            }
          ),
          subscribeSharedDoc(
            'userWallets',
            authUid,
            (snap) => {
              hasAnySnapshot = true;
              receivedBalSources.add('auth_w');
              authWRaw = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
              emitCanonical();
            },
            () => {
              receivedBalSources.add('auth_w');
              emitCanonical();
            }
          ),
          subscribeSharedDoc(
            'wallets',
            authUid,
            (snap) => {
              hasAnySnapshot = true;
              receivedBalSources.add('auth_lw');
              authLwRaw = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
              emitCanonical();
            },
            () => {
              receivedBalSources.add('auth_lw');
              emitCanonical();
            }
          ),
          subscribeSharedDoc(
            'adminRoles',
            authUid,
            (snap) => {
              authAdminRoleRaw = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
              emitCanonical();
            },
            () => {}
          )
        );
      }
      if (authEmailLower && authEmailLower !== targetUid && authEmailLower !== authUid) {
        unsubs.push(
          subscribeSharedDoc(
            'wallets',
            authEmailLower,
            (snap) => {
              hasAnySnapshot = true;
              receivedBalSources.add('email_lw');
              emailLwRaw = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
              emitCanonical();
            },
            () => {
              receivedBalSources.add('email_lw');
              emitCanonical();
            }
          ),
          subscribeSharedDoc(
            'adminRoles',
            authEmailLower,
            (snap) => {
              emailAdminRoleRaw = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
              emitCanonical();
            },
            () => {}
          )
        );
      }
    })();

    return () => {
      cancelled = true;
      if (serverBlockTimer) {
        clearTimeout(serverBlockTimer);
        serverBlockTimer = null;
      }
      unsubs.forEach((u) => u());
    };
  }, [targetCanonicalUid, firebaseUser?.uid, firebaseUser?.email, isAuthLoading]);

  // Secondary 1-click Google One-Tap (gsi/client) on Web & Electron over HTTPS when signed out
  useEffect(() => {
    if (
      isAuthLoading ||
      firebaseUser ||
      isCapacitorNativeAndroid() ||
      typeof window === 'undefined' ||
      window.location.protocol !== 'https:'
    ) {
      return;
    }

    let cancelled = false;
    const win = window as ElectronRuntimeWindow;

    const initOneTap = () => {
      if (cancelled) return;
      const gsi = win.google?.accounts?.id;
      if (!gsi) return;
      try {
        gsi.initialize({
          client_id: GOOGLE_WEB_CLIENT_ID,
          auto_select: false,
          cancel_on_tap_outside: true,
          use_fedcm_for_prompt: false,
          callback: (response: { credential?: string }) => {
            const idToken = response?.credential;
            if (!idToken || cancelled) return;
            void (async () => {
              try {
                await authPersistenceReady;
                await setPersistence(auth, browserLocalPersistence).catch(() => {});
                const credential = GoogleAuthProvider.credential(idToken);
                const cred = await signInWithCredential(auth, credential);
                if (isVerifiedFirebaseUser(cred.user) && !cancelled) {
                  setFirebaseUser(cred.user);
                  const canonical = await syncFirebaseUserToFirestore(cred.user, {
                    forceFullSync: true,
                  });
                  if (!cancelled) setResolvedCanonicalUid(canonical || cred.user.uid);
                }
              } catch (err) {
                if (!cancelled) {
                  console.warn(
                    'Google One-Tap sign-in notice:',
                    err instanceof Error ? err.message : String(err)
                  );
                }
              }
            })();
          },
        });
      } catch {
        // Non-fatal if One-Tap is unavailable in this environment
      }
    };

    if (win.google?.accounts?.id) {
      initOneTap();
    } else {
      const existingScript = document.querySelector<HTMLScriptElement>(
        'script[src^="https://accounts.google.com/gsi/client"]'
      );
      if (existingScript) {
        existingScript.addEventListener('load', initOneTap, { once: true });
      } else {
        const script = document.createElement('script');
        script.src = 'https://accounts.google.com/gsi/client';
        script.async = true;
        script.defer = true;
        script.onload = initOneTap;
        script.onerror = () => {};
        document.head.appendChild(script);
      }
    }

    return () => {
      cancelled = true;
      try {
        win.google?.accounts?.id?.cancel();
      } catch {
        // Ignore cleanup errors
      }
    };
  }, [firebaseUser, isAuthLoading]);

  const signInWithGooglePopup = useCallback(async (loginHint?: string): Promise<UserCredential> => {
    setAuthRedirectError(null);
    await authPersistenceReady;
    await setPersistence(auth, browserLocalPersistence).catch(() => {});
    const cleanHint = (loginHint || '').trim().toLowerCase();
    const activeProvider = (() => {
      const p = new GoogleAuthProvider();
      p.addScope('email');
      p.addScope('profile');
      if (cleanHint && cleanHint.includes('@')) {
        p.setCustomParameters({ login_hint: cleanHint });
      } else {
        p.setCustomParameters({ prompt: 'select_account' });
      }
      return p;
    })();
    void googleProvider;

    // 1. Native Android APK (Capacitor): Native 1-Tap Android Account Picker -> Firebase signInWithCredential
    if (isCapacitorNativeAndroid()) {
      await ensureNativeGoogleAuthInitialized();
      const googleUser = await GoogleAuth.signIn();
      const idToken = googleUser?.authentication?.idToken;
      if (!idToken) {
        throw new Error('Google account se ID token nahi mila. Dobara try karein.');
      }
      const credential = GoogleAuthProvider.credential(idToken);
      const cred = await signInWithCredential(auth, credential);
      if (isVerifiedFirebaseUser(cred.user)) {
        setFirebaseUser(cred.user);
        const canonical = await syncFirebaseUserToFirestore(cred.user, {
          email: googleUser?.email || null,
          name: googleUser?.name || googleUser?.givenName || null,
          forceFullSync: true,
        });
        setResolvedCanonicalUid(canonical || cred.user.uid);
      }
      return cred;
    }

    // 2. Windows Electron .exe: Try OAuth popup inside shared persist:bosssocial window,
    // with automatic fallback to redirect flow if popup is blocked or unsupported.
    if (isElectronDesktop()) {
      try {
        const cred = await signInWithPopup(auth, activeProvider);
        if (isVerifiedFirebaseUser(cred.user)) {
          setFirebaseUser(cred.user);
          const canonical = await syncFirebaseUserToFirestore(cred.user, {
            forceFullSync: true,
          });
          setResolvedCanonicalUid(canonical || cred.user.uid);
        }
        return cred;
      } catch (popupErr) {
        const code =
          typeof popupErr === 'object' && popupErr !== null && 'code' in popupErr
            ? String((popupErr as { code?: unknown }).code || '')
            : '';
        // If user explicitly closed the popup, do not hijack with redirect
        if (code === 'auth/popup-closed-by-user') {
          throw popupErr;
        }
        const shouldFallbackToRedirect =
          code === 'auth/popup-blocked' ||
          code === 'auth/operation-not-supported-in-this-environment' ||
          code === 'auth/cancelled-popup-request' ||
          code === 'auth/web-storage-unsupported' ||
          isFileOrCustomSchemeWrapper();

        if (!shouldFallbackToRedirect) {
          throw popupErr;
        }

        await signInWithRedirect(auth, activeProvider);
        return new Promise(() => {});
      }
    }

    // 3. Local file:// or custom scheme wrapper: Redirect flow
    if (isFileOrCustomSchemeWrapper()) {
      try {
        const redirectRes = await getRedirectResult(auth);
        if (redirectRes?.user) {
          if (isVerifiedFirebaseUser(redirectRes.user)) {
            setFirebaseUser(redirectRes.user);
            const canonical = await syncFirebaseUserToFirestore(redirectRes.user, {
              forceFullSync: true,
            });
            setResolvedCanonicalUid(canonical || redirectRes.user.uid);
          }
          return redirectRes;
        }
      } catch {
        // Proceed with fresh redirect sign-in if no pending redirect credential
      }
      await signInWithRedirect(auth, activeProvider);
      return new Promise(() => {});
    }

    // 4. Standard Web: Popup flow
    const cred = await signInWithPopup(auth, activeProvider);
    if (isVerifiedFirebaseUser(cred.user)) {
      setFirebaseUser(cred.user);
      const canonical = await syncFirebaseUserToFirestore(cred.user, {
        forceFullSync: true,
      });
      setResolvedCanonicalUid(canonical || cred.user.uid);
    }
    return cred;
  }, []);

  const signOutFirebase = useCallback(async () => {
    resetUserAccountsPermissionCache();
    clearSharedDocCache();
    clearCachedCanonicalSync();
    clearCanonicalSessionMapping();
    setResolvedCanonicalUid(null);
    setCanonicalUser(null);
    setAuthRedirectError(null);
    try {
      if (isCapacitorNativeAndroid()) {
        await GoogleAuth.signOut().catch(() => {});
      }
      await signOut(auth);
    } finally {
      setFirebaseUser(null);
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      firebaseUser,
      resolvedCanonicalUid,
      canonicalUser,
      setCanonicalUser,
      ensureAnonymousAuth,
      isAuthLoading,
      authRedirectError,
      clearAuthRedirectError,
      signInWithGooglePopup,
      signOutFirebase,
      syncUserSessionPresence,
    }),
    [
      firebaseUser,
      resolvedCanonicalUid,
      canonicalUser,
      setCanonicalUser,
      ensureAnonymousAuth,
      isAuthLoading,
      authRedirectError,
      clearAuthRedirectError,
      signInWithGooglePopup,
      signOutFirebase,
      syncUserSessionPresence,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
