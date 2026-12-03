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
  signInWithGooglePopup: () => Promise<UserCredential>;
  signOutFirebase: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;

    void authPersistenceReady.finally(() => {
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
    await authPersistenceReady;
    await setPersistence(auth, browserLocalPersistence).catch(() => {});
    const isElectronOrMobileWrapper =
      typeof navigator !== 'undefined' &&
      (navigator.userAgent.includes('Electron') ||
        window.location.protocol === 'file:' ||
        window.location.hostname === 'appassets.androidplatform.net');

    if (isElectronOrMobileWrapper) {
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
        // Fallback to initiating redirect if no pending result
      }
      await signInWithRedirect(auth, googleProvider);
      // Wait for redirect reload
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
      signInWithGooglePopup,
      signOutFirebase,
    }),
    [firebaseUser, isAuthLoading, signInWithGooglePopup, signOutFirebase]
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
