import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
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
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { auth, authPersistenceReady, db, googleProvider } from '../firebase';
import { resetUserAccountsPermissionCache, upsertUserAccount } from '../services/firestoreService';
import * as adminApi from '../services/adminApi';
import * as storage from '../utils/storage';

const GOOGLE_WEB_CLIENT_ID =
  '677915322754-eck6f84simtgq6dokvq1r4lqdnh83tq7.apps.googleusercontent.com';

export type LoginAuthMethod =
  | 'google'
  | 'password'
  | 'otp'
  | 'biometric'
  | 'quick_pin'
  | 'session_restore';

interface AuthContextValue {
  firebaseUser: FirebaseUser | null;
  isAuthLoading: boolean;
  authRedirectError: string | null;
  clearAuthRedirectError: () => void;
  signInWithGooglePopup: () => Promise<UserCredential>;
  signOutFirebase: () => Promise<void>;
  syncUserSessionPresence: (params: {
    uid?: string;
    email?: string;
    name?: string;
    photoURL?: string;
    authMethod: LoginAuthMethod;
  }) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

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
const inFlightUserDocSync = new Map<string, Promise<void>>();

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

async function syncFirebaseUserToFirestore(fbUser: FirebaseUser): Promise<void> {
  if (!fbUser || !fbUser.emailVerified) return;
  const uid = fbUser.uid;
  const existingPromise = inFlightUserDocSync.get(uid);
  if (existingPromise) {
    return existingPromise;
  }

  const syncTask = (async () => {
    const deviceId = storage.getOrCreateDeviceId();
    const platform = getRuntimePlatform();
    const cleanEmail = (fbUser.email || '').trim().toLowerCase() || 'user@gmail.com';
    const resolvedName = (
      fbUser.displayName ||
      cleanEmail.split('@')[0] ||
      'Boss Member'
    )
      .trim()
      .slice(0, 120);
    const photoURL = (fbUser.photoURL || '').trim().slice(0, 1000);

    // 1. Resolve existing matching document across users / userAccounts by email if present
    let resolvedTargetUid = uid;
    try {
      const emailQ = query(collection(db, 'users'), where('email', '==', cleanEmail), limit(1));
      const emailSnap = await getDocs(emailQ);
      if (!emailSnap.empty) {
        resolvedTargetUid = emailSnap.docs[0].id;
      } else {
        const accEmailQ = query(collection(db, 'userAccounts'), where('email', '==', cleanEmail), limit(1));
        const accEmailSnap = await getDocs(accEmailQ);
        if (!accEmailSnap.empty) {
          resolvedTargetUid = accEmailSnap.docs[0].id;
        }
      }
    } catch {
      // fallback to current uid
    }

    const payload = {
      uid: resolvedTargetUid,
      userId: resolvedTargetUid,
      ownerUid: resolvedTargetUid,
      email: cleanEmail,
      name: resolvedName,
      photoURL,
      role: 'user',
      status: 'active',
      platform,
      deviceId,
      isOnline: true,
      accountType: 'both',
      authProvider: 'google',
      emailVerified: true,
      lastLoginAt: serverTimestamp(),
      lastActiveAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    try {
      // Sync to users/{resolvedTargetUid}
      const userRef = doc(db, 'users', resolvedTargetUid);
      const userSnap = await getDoc(userRef);
      if (!userSnap.exists()) {
        await setDoc(userRef, payload, { merge: true });
      } else {
        await setDoc(
          userRef,
          {
            lastLoginAt: serverTimestamp(),
            lastActiveAt: serverTimestamp(),
            isOnline: true,
            platform,
            deviceId,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }
    } catch (err) {
      console.warn('Firestore users sync notice:', err instanceof Error ? err.message : String(err));
    }

    try {
      // Sync to userAccounts/{resolvedTargetUid}
      const accRef = doc(db, 'userAccounts', resolvedTargetUid);
      const accSnap = await getDoc(accRef);
      if (!accSnap.exists()) {
        await setDoc(accRef, payload, { merge: true });
      } else {
        await setDoc(
          accRef,
          {
            lastLoginAt: serverTimestamp(),
            lastActiveAt: serverTimestamp(),
            isOnline: true,
            platform,
            deviceId,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }
    } catch (err) {
      console.warn('Firestore userAccounts sync notice:', err instanceof Error ? err.message : String(err));
    }

    // Also invoke upsertUserAccount for backup helper sync
    await upsertUserAccount({
      email: cleanEmail,
      name: resolvedName,
      accountType: 'both',
      authProvider: 'google',
    }).catch(() => {});
  })().finally(() => {
    inFlightUserDocSync.delete(uid);
  });

  inFlightUserDocSync.set(uid, syncTask);
  return syncTask;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [authRedirectError, setAuthRedirectError] = useState<string | null>(null);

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
      if (currentFb && currentFb.emailVerified) {
        await syncFirebaseUserToFirestore(currentFb);
      }
      const deviceId = storage.getOrCreateDeviceId();
      await adminApi.syncAdminUserPresence({
        uid: params.uid || currentFb?.uid || '',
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
            if (redirectRes.user.email) {
              storage.mapEmailToUid(redirectRes.user.email, redirectRes.user.uid);
            }
            void syncFirebaseUserToFirestore(redirectRes.user);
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
          if (verified?.email) {
            storage.mapEmailToUid(verified.email, verified.uid);
          }
          if (verified) {
            void syncFirebaseUserToFirestore(verified);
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
                  if (cred.user.email) {
                    storage.mapEmailToUid(cred.user.email, cred.user.uid);
                  }
                  await syncFirebaseUserToFirestore(cred.user);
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

  const signInWithGooglePopup = useCallback(async (): Promise<UserCredential> => {
    setAuthRedirectError(null);
    await authPersistenceReady;
    await setPersistence(auth, browserLocalPersistence).catch(() => {});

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
        if (cred.user.email) {
          storage.mapEmailToUid(cred.user.email, cred.user.uid);
        }
        await syncFirebaseUserToFirestore(cred.user);
      }
      return cred;
    }

    // 2. Windows Electron .exe: Try OAuth popup inside shared persist:bosssocial window,
    // with automatic fallback to redirect flow if popup is blocked or unsupported.
    if (isElectronDesktop()) {
      try {
        const cred = await signInWithPopup(auth, googleProvider);
        if (cred.user?.emailVerified) {
          setFirebaseUser(cred.user);
          if (cred.user.email) {
            storage.mapEmailToUid(cred.user.email, cred.user.uid);
          }
          await syncFirebaseUserToFirestore(cred.user);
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

        await signInWithRedirect(auth, googleProvider);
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
            if (redirectRes.user.email) {
              storage.mapEmailToUid(redirectRes.user.email, redirectRes.user.uid);
            }
            await syncFirebaseUserToFirestore(redirectRes.user);
          }
          return redirectRes;
        }
      } catch {
        // Proceed with fresh redirect sign-in if no pending redirect credential
      }
      await signInWithRedirect(auth, googleProvider);
      return new Promise(() => {});
    }

    // 4. Standard Web: Popup flow
    const cred = await signInWithPopup(auth, googleProvider);
    if (cred.user?.emailVerified) {
      setFirebaseUser(cred.user);
      if (cred.user.email) {
        storage.mapEmailToUid(cred.user.email, cred.user.uid);
      }
      await syncFirebaseUserToFirestore(cred.user);
    }
    return cred;
  }, []);

  const signOutFirebase = useCallback(async () => {
    resetUserAccountsPermissionCache();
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
      isAuthLoading,
      authRedirectError,
      clearAuthRedirectError,
      signInWithGooglePopup,
      signOutFirebase,
      syncUserSessionPresence,
    }),
    [
      firebaseUser,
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

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
