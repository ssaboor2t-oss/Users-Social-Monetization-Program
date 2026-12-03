import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  browserLocalPersistence,
  getRedirectResult,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  User as FirebaseUser,
  UserCredential,
} from 'firebase/auth';
import { auth, authPersistenceReady, googleProvider } from '../firebase';
import { resetUserAccountsPermissionCache } from '../services/firestoreService';
import * as storage from '../utils/storage';

interface AuthContextValue {
  firebaseUser: FirebaseUser | null;
  isAuthLoading: boolean;
  authRedirectError: string | null;
  clearAuthRedirectError: () => void;
  signInWithGooglePopup: () => Promise<UserCredential>;
  signOutFirebase: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function isNativeOrDesktopWrapper(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  if (cap?.isNativePlatform?.()) return true;
  if (typeof navigator !== 'undefined' && navigator.userAgent.includes('Electron')) return true;
  const proto = window.location.protocol;
  const host = window.location.hostname;
  return (
    proto === 'file:' ||
    proto === 'capacitor:' ||
    proto === 'ionic:' ||
    host === 'appassets.androidplatform.net'
  );
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [authRedirectError, setAuthRedirectError] = useState<string | null>(null);

  const clearAuthRedirectError = useCallback(() => {
    setAuthRedirectError(null);
  }, []);

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;

    void authPersistenceReady
      .then(async () => {
        if (!active) return;
        try {
          const redirectRes = await getRedirectResult(auth);
          if (!active) return;
          if (redirectRes?.user && redirectRes.user.emailVerified) {
            setFirebaseUser(redirectRes.user);
            if (redirectRes.user.email) {
              storage.mapEmailToUid(redirectRes.user.email, redirectRes.user.uid);
            }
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

  const signInWithGooglePopup = useCallback(async (): Promise<UserCredential> => {
    setAuthRedirectError(null);
    await authPersistenceReady;
    await setPersistence(auth, browserLocalPersistence).catch(() => {});

    if (isNativeOrDesktopWrapper()) {
      try {
        const redirectRes = await getRedirectResult(auth);
        if (redirectRes?.user) {
          if (redirectRes.user.emailVerified) {
            setFirebaseUser(redirectRes.user);
            if (redirectRes.user.email) {
              storage.mapEmailToUid(redirectRes.user.email, redirectRes.user.uid);
            }
          }
          return redirectRes;
        }
      } catch {
        // Proceed with fresh redirect sign-in if no pending redirect credential
      }
      await signInWithRedirect(auth, googleProvider);
      return new Promise(() => {});
    }

    const cred = await signInWithPopup(auth, googleProvider);
    if (cred.user?.emailVerified) {
      setFirebaseUser(cred.user);
      if (cred.user.email) {
        storage.mapEmailToUid(cred.user.email, cred.user.uid);
      }
    }
    return cred;
  }, []);

  const signOutFirebase = useCallback(async () => {
    resetUserAccountsPermissionCache();
    setAuthRedirectError(null);
    try {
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
    }),
    [
      firebaseUser,
      isAuthLoading,
      authRedirectError,
      clearAuthRedirectError,
      signInWithGooglePopup,
      signOutFirebase,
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
