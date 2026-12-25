import { createContext, useContext, type Dispatch, type SetStateAction } from 'react';
import { User as FirebaseUser, UserCredential } from 'firebase/auth';

export type LoginAuthMethod =
  | 'google'
  | 'password'
  | 'otp'
  | 'biometric'
  | 'quick_pin'
  | 'session_restore';

export interface CanonicalUserAccount {
  uid: string;
  name: string;
  email: string;
  walletBalance: number;
  balancePKR: number;
  isVerified: boolean;
  isBlocked?: boolean;
  isSuspended?: boolean;
  forceLogoutTriggered?: boolean;
  freeMonetizationEnabled?: boolean;
  freePackageLimit?: number;
  freeMonetizationUpdatedMs?: number;
  withdrawUnlocked?: boolean;
  unlockUpdatedMs?: number;
  goldenCardTier?: 'NONE' | 'GOLD_5' | 'VIP_GOLD_8';
  goldenCardDiscountPct?: number;
  goldenCardShoppingLimitPKR?: number;
  goldenCardUsedShoppingPKR?: number;
  goldenCardActive?: boolean;
  goldenCardExpiresAtMs?: number;
  goldenCardValidFromMs?: number;
  goldenCardStatus?: string;
  goldenCardExpired?: boolean;
  goldenCardUpdatedMs?: number;
  role?: string;
  photoURL?: string;
  referredBy?: string;
  referredByUid?: string;
  referrerUid?: string;
  referrerCode?: string;
  referralCode?: string;
}

export interface AuthContextValue {
  firebaseUser: FirebaseUser | null;
  resolvedCanonicalUid: string | null;
  canonicalUser: CanonicalUserAccount | null;
  setCanonicalUser: Dispatch<SetStateAction<CanonicalUserAccount | null>>;
  ensureAnonymousAuth: () => Promise<FirebaseUser | null>;
  isAuthLoading: boolean;
  authRedirectError: string | null;
  clearAuthRedirectError: () => void;
  authBlockedNotice: string | null;
  clearAuthBlockedNotice: () => void;
  signInWithGooglePopup: (loginHint?: string) => Promise<UserCredential>;
  signOutFirebase: () => Promise<void>;
  syncUserSessionPresence: (params: {
    uid?: string;
    email?: string;
    name?: string;
    photoURL?: string;
    authMethod: LoginAuthMethod;
  }) => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
