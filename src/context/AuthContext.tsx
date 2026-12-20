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
import { auth, authPersistenceReady, ensureFirebaseAuth, googleProvider } from '../firebase';
import { subscribeSharedDoc } from '../utils/sharedDocSnapshot';
import {
  clearCanonicalSessionMapping,
  resetUserAccountsPermissionCache,
  resolveActiveCanonicalUid,
  resolveAuthoritativeBalanceFromDocs,
  resolveBestRealUserName,
  setCanonicalSessionMapping,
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
const inFlightUserDocSync = new Map<string, Promise<string>>();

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

async function syncFirebaseUserToFirestore(fbUser: FirebaseUser): Promise<string> {
  if (!fbUser || !fbUser.emailVerified) return fbUser?.uid || '';
  const uid = fbUser.uid;
  const existingPromise = inFlightUserDocSync.get(uid);
  if (existingPromise) {
    return existingPromise;
  }

  const syncTask = (async (): Promise<string> => {
    const deviceId = storage.getOrCreateDeviceId();
    const platform = getRuntimePlatform();
    const priorSession = storage.getBackendAuthSession();
    const rawShadowUid =
      priorSession?.ownerUid && priorSession.ownerUid !== uid
        ? priorSession.ownerUid
        : priorSession?.userId && priorSession.userId !== uid
          ? priorSession.userId
          : null;
    const previousShadowUid =
      rawShadowUid && !rawShadowUid.includes('@') ? rawShadowUid : null;

    try {
      const mergeRes = await syncAndMergeCanonicalUserAccount({
        fbUser,
        hintName:
          priorSession &&
          priorSession.email &&
          fbUser.email &&
          priorSession.email.toLowerCase() === fbUser.email.toLowerCase()
            ? priorSession.name
            : null,
        previousShadowUid,
        platform,
        deviceId,
        authProvider: 'google',
      });
      const canonicalUid = mergeRes.uid || uid;
      setCanonicalSessionMapping(canonicalUid, mergeRes.linkedUids || [canonicalUid, uid]);
      if (mergeRes.email) {
        storage.mapEmailToUid(mergeRes.email, canonicalUid);
      }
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
  const [canonicalUser, setCanonicalUser] = useState<CanonicalUserAccount | null>(() => {
    const stored = storage.getUser();
    if (stored && stored.userId && !stored.userId.includes('@')) {
      return {
        uid: stored.userId,
        name: stored.name,
        email: stored.identifier,
        walletBalance: 0,
        balancePKR: 0,
        isVerified: true,
      };
    }
    return null;
  });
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
      if (currentFb && currentFb.emailVerified) {
        resolvedUid = await syncFirebaseUserToFirestore(currentFb);
        if (resolvedUid && !resolvedUid.includes('@')) setResolvedCanonicalUid(resolvedUid);
      } else if (params.uid && !params.uid.startsWith('guest_') && !params.uid.includes('@')) {
        setResolvedCanonicalUid(params.uid);
      }
      const deviceId = storage.getOrCreateDeviceId();
      await adminApi.syncAdminUserPresence({
        uid: resolvedUid || params.uid || '',
        email: params.email || currentFb?.email || '',
        name: params.name || currentFb?.displayName || undefined,
        photoURL: params.photoURL || currentFb?.photoURL || undefined,
        platform: getRuntimePlatform(),
        deviceId,
        authMethod: params.authMethod,
      });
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
          if (redirectRes?.user && redirectRes.user.emailVerified) {
            setFirebaseUser(redirectRes.user);
            const canonical = await syncFirebaseUserToFirestore(redirectRes.user);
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
          const verified = fb && fb.emailVerified ? fb : null;
          setFirebaseUser(verified);
          if (verified) {
            void syncFirebaseUserToFirestore(verified).then((canonical) => {
              if (active) setResolvedCanonicalUid(canonical || verified.uid);
            });
          } else {
            const sanitizeUid = (candidate?: string | null): string | null =>
              candidate && !candidate.startsWith('guest_') && !candidate.includes('@')
                ? candidate
                : null;
            const canonical = sanitizeUid(resolveActiveCanonicalUid());
            const stored = storage.getBackendAuthSession();
            const storedUser = storage.getUser();
            const fallbackUid =
              canonical ||
              sanitizeUid(stored?.ownerUid) ||
              sanitizeUid(stored?.userId) ||
              sanitizeUid(storedUser?.userId) ||
              null;
            if (fallbackUid) {
              setResolvedCanonicalUid(fallbackUid);
            } else {
              setResolvedCanonicalUid(null);
            }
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
    let hasAnySnapshot = false;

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

    const emitCanonical = () => {
      if (cancelled || !hasAnySnapshot) return;
      if (!uRaw && !aRaw && !wRaw && !lwRaw && !authURaw && !authARaw && !authWRaw && !authLwRaw && !emailLwRaw) return;
      const { balancePKR: maxBal } = resolveAuthoritativeBalanceFromDocs([
        uRaw,
        aRaw,
        wRaw,
        lwRaw,
        authURaw,
        authARaw,
        authWRaw,
        authLwRaw,
        emailLwRaw,
      ]);

      const stored = storage.getUser();
      const backendSess = storage.getBackendAuthSession();
      const bestEmail = safeStr(
        uRaw?.email ||
          aRaw?.email ||
          wRaw?.userEmail ||
          lwRaw?.userEmail ||
          emailLwRaw?.userEmail ||
          authURaw?.email ||
          authARaw?.email ||
          authWRaw?.userEmail ||
          firebaseUser?.email ||
          backendSess?.email ||
          stored?.identifier
      )
        .trim()
        .toLowerCase();
      const bestName = resolveBestRealUserName(
        [
          uRaw?.name,
          aRaw?.name,
          wRaw?.userName,
          authURaw?.name,
          authARaw?.name,
          firebaseUser?.displayName,
          backendSess?.name,
        ],
        bestEmail
      );
      const bestRole = pickHighestAuthorityRole(
        readActiveAdminRole(adminRoleRaw),
        readActiveAdminRole(authAdminRoleRaw),
        readActiveAdminRole(emailAdminRoleRaw),
        safeStr(uRaw?.role),
        safeStr(aRaw?.role),
        safeStr(authURaw?.role),
        safeStr(authARaw?.role),
        uRaw?.isOwner === true || aRaw?.isOwner === true ? 'owner' : undefined,
        uRaw?.isAdmin === true || aRaw?.isAdmin === true ? 'admin' : undefined,
        safeStr(backendSess?.role)
      );
      const bestPhoto = safeStr(uRaw?.photoURL || authURaw?.photoURL || firebaseUser?.photoURL) || undefined;

      const referredBy = safeStr(uRaw?.referredBy || aRaw?.referredBy || wRaw?.referredBy) || undefined;
      const referredByUid =
        safeStr(uRaw?.referredByUid || aRaw?.referredByUid || wRaw?.referredByUid) || undefined;
      const referrerUid =
        safeStr(uRaw?.referrerUid || aRaw?.referrerUid || wRaw?.referrerUid) || undefined;
      const referrerCode =
        safeStr(uRaw?.referrerCode || aRaw?.referrerCode || wRaw?.referrerCode) || undefined;
      const referralCode =
        safeStr(uRaw?.referralCode || aRaw?.referralCode || wRaw?.referralCode) ||
        `BOSS-${targetUid.slice(-6).toUpperCase()}`;

      setCanonicalUser(() => ({
        uid: targetUid,
        name: bestName,
        email: bestEmail,
        walletBalance: maxBal,
        balancePKR: maxBal,
        isVerified: true,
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

      unsubs.push(
        subscribeSharedDoc(
          'users',
          targetUid,
          (snap) => {
            hasAnySnapshot = true;
            uRaw = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
            emitCanonical();
          },
          () => {}
        )
      );
      unsubs.push(
        subscribeSharedDoc(
          'userAccounts',
          targetUid,
          (snap) => {
            hasAnySnapshot = true;
            aRaw = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
            emitCanonical();
          },
          () => {}
        )
      );
      unsubs.push(
        subscribeSharedDoc(
          'userWallets',
          targetUid,
          (snap) => {
            hasAnySnapshot = true;
            wRaw = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
            emitCanonical();
          },
          () => {}
        )
      );
      unsubs.push(
        subscribeSharedDoc(
          'wallets',
          targetUid,
          (snap) => {
            hasAnySnapshot = true;
            lwRaw = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
            emitCanonical();
          },
          () => {}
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
      const authUid = auth.currentUser?.uid;
      if (authUid && authUid !== targetUid) {
        unsubs.push(
          subscribeSharedDoc(
            'users',
            authUid,
            (snap) => {
              hasAnySnapshot = true;
              authURaw = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
              emitCanonical();
            },
            () => {}
          ),
          subscribeSharedDoc(
            'userAccounts',
            authUid,
            (snap) => {
              hasAnySnapshot = true;
              authARaw = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
              emitCanonical();
            },
            () => {}
          ),
          subscribeSharedDoc(
            'userWallets',
            authUid,
            (snap) => {
              hasAnySnapshot = true;
              authWRaw = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
              emitCanonical();
            },
            () => {}
          ),
          subscribeSharedDoc(
            'wallets',
            authUid,
            (snap) => {
              hasAnySnapshot = true;
              authLwRaw = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
              emitCanonical();
            },
            () => {}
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
      const authEmailLower = (
        auth.currentUser?.email ||
        firebaseUser?.email ||
        storage.getBackendAuthSession()?.email ||
        storage.getUser()?.identifier ||
        ''
      )
        .trim()
        .toLowerCase();
      if (authEmailLower && authEmailLower !== targetUid && authEmailLower !== authUid) {
        unsubs.push(
          subscribeSharedDoc(
            'wallets',
            authEmailLower,
            (snap) => {
              hasAnySnapshot = true;
              emailLwRaw = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
              emitCanonical();
            },
            () => {}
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
      unsubs.forEach((u) => u());
    };
  }, [targetCanonicalUid, firebaseUser?.uid, firebaseUser?.email, firebaseUser?.displayName, firebaseUser?.photoURL, isAuthLoading]);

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
                if (cred.user?.emailVerified && !cancelled) {
                  setFirebaseUser(cred.user);
                  const canonical = await syncFirebaseUserToFirestore(cred.user);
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
      if (!cleanHint || !cleanHint.includes('@')) return googleProvider;
      const p = new GoogleAuthProvider();
      p.addScope('email');
      p.addScope('profile');
      p.setCustomParameters({ login_hint: cleanHint });
      return p;
    })();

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
      if (cred.user?.emailVerified) {
        setFirebaseUser(cred.user);
        const canonical = await syncFirebaseUserToFirestore(cred.user);
        setResolvedCanonicalUid(canonical || cred.user.uid);
      }
      return cred;
    }

    // 2. Windows Electron .exe: Try OAuth popup inside shared persist:bosssocial window,
    // with automatic fallback to redirect flow if popup is blocked or unsupported.
    if (isElectronDesktop()) {
      try {
        const cred = await signInWithPopup(auth, activeProvider);
        if (cred.user?.emailVerified) {
          setFirebaseUser(cred.user);
          const canonical = await syncFirebaseUserToFirestore(cred.user);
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
          if (redirectRes.user.emailVerified) {
            setFirebaseUser(redirectRes.user);
            const canonical = await syncFirebaseUserToFirestore(redirectRes.user);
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
    if (cred.user?.emailVerified) {
      setFirebaseUser(cred.user);
      const canonical = await syncFirebaseUserToFirestore(cred.user);
      setResolvedCanonicalUid(canonical || cred.user.uid);
    }
    return cred;
  }, []);

  const signOutFirebase = useCallback(async () => {
    resetUserAccountsPermissionCache();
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
