import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  BadgeCheck,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/useAuth';
import { KycRegistrationData, ReleaseLinksConfig } from '../types/models';
import * as storage from '../utils/storage';
import * as adminApi from '../services/adminApi';
import {
  clearCanonicalSessionMapping,
  getPersistedBlockedLockForAccount,
  resolveBestRealUserName,
  setCanonicalSessionMapping,
  setClientBlockedState,
  syncAndMergeCanonicalUserAccount,
} from '../services/firestoreService';
import { clearSharedDocCache } from '../utils/sharedDocSnapshot';
import { ensureFirebaseAuth } from '../firebase';
import { NativeAppDownloads } from './NativeAppDownloads';

interface AuthScreenProps {
  lockedName?: string | null;
  lockedEmail?: string | null;
  deviceId?: string;
  onQuickResumeSavedAccount?: () => Promise<boolean> | boolean;
  onGoogleFirebaseSuccess: (params: {
    uid: string;
    name: string;
    email: string;
    photoUrl?: string;
    kycData?: KycRegistrationData | null;
    balancePKR?: number;
    role?: string;
  }) => void;
  blockedNotice?: string | null;
  releaseLinks?: ReleaseLinksConfig;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  lockedName,
  lockedEmail,
  deviceId,
  onQuickResumeSavedAccount,
  onGoogleFirebaseSuccess,
  blockedNotice,
  releaseLinks,
}) => {
  const {
    firebaseUser,
    signInWithGooglePopup,
    signOutFirebase,
    syncUserSessionPresence,
    setCanonicalUser,
    authRedirectError,
    clearAuthRedirectError,
    clearAuthBlockedNotice,
  } = useAuth();

  const [isSigningIn, setIsSigningIn] = useState(false);
  const [busyLabel, setBusyLabel] = useState('Please wait...');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  // Automatically capture and persist referral code from URL in background
  const [pendingReferralCode] = useState<string | null>(() => {
    const captured = storage.captureReferralCodeFromUrl() || storage.getPendingReferralCode();
    if (captured) {
      storage.savePendingReferralCode(captured);
    }
    return captured;
  });

  const savedGoogleAcc = storage.getLastSavedGoogleAccount();
  const displayLockedName = lockedName || savedGoogleAcc?.name || null;
  const displayLockedEmail = lockedEmail || savedGoogleAcc?.email || null;
  const displayLockedPhotoUrl = firebaseUser?.photoURL || savedGoogleAcc?.photoUrl || null;
  const persistedBlockLock = getPersistedBlockedLockForAccount(
    savedGoogleAcc?.uid,
    displayLockedEmail
  );
  const effectiveBlockedNotice = blockedNotice || persistedBlockLock?.reason || null;
  const isSavedAccountConnected = Boolean(
    !effectiveBlockedNotice &&
      firebaseUser &&
      !firebaseUser.isAnonymous &&
      (firebaseUser.emailVerified ||
        firebaseUser.providerData?.some((p) => p?.providerId === 'google.com')) &&
      (!displayLockedEmail ||
        (firebaseUser.email || '').trim().toLowerCase() === displayLockedEmail.trim().toLowerCase())
  );

  useEffect(() => {
    if (!authRedirectError) return;
    if (authRedirectError.includes('auth/unauthorized-domain')) {
      const host = typeof window !== 'undefined' ? window.location.hostname : '';
      setErrorMessage(
        `Google Sign-In blocked (auth/unauthorized-domain). Firebase Console mein yeh domain add karein: ${host}`
      );
    } else {
      setErrorMessage(authRedirectError);
    }
    clearAuthRedirectError();
  }, [authRedirectError, clearAuthRedirectError]);

  const handleGoogleSignIn = async (loginHint?: string) => {
    setErrorMessage(null);
    setInfoMessage(null);
    setIsSigningIn(true);
    setBusyLabel('Connecting with Google...');
    try {
      const priorSession = storage.getBackendAuthSession();
      const result = await signInWithGooglePopup(loginHint);
      const fbUser = result.user;
      const providerEmail =
        fbUser.providerData?.find((p) => typeof p?.email === 'string' && p.email.trim())?.email || '';
      const resolvedEmail = (fbUser.email || providerEmail || '').trim().toLowerCase();
      const priorEmail = (priorSession?.email || savedGoogleAcc?.email || '').trim().toLowerCase();
      const isSwitchingAccount = Boolean(priorEmail && resolvedEmail && priorEmail !== resolvedEmail);
      if (isSwitchingAccount) {
        clearSharedDocCache();
        clearCanonicalSessionMapping();
        storage.clearBackendAuthSession();
        storage.clearUser();
        try {
          window.sessionStorage.clear();
        } catch {
          // ignore
        }
      }
      const isSameEmailPrior = Boolean(
        priorSession?.email && resolvedEmail && priorSession.email.trim().toLowerCase() === resolvedEmail
      );
      const rawShadowUid =
        isSameEmailPrior && priorSession?.ownerUid && priorSession.ownerUid !== fbUser.uid
          ? priorSession.ownerUid
          : resolvedEmail
            ? storage.findUidByEmail(resolvedEmail)
            : null;
      const previousShadowUid =
        rawShadowUid && !rawShadowUid.includes('@') ? rawShadowUid : null;

      const hintName = resolveBestRealUserName(
        [
          priorSession &&
          priorSession.email &&
          resolvedEmail &&
          priorSession.email.toLowerCase() === resolvedEmail
            ? priorSession.name
            : null,
          fbUser.displayName,
        ],
        resolvedEmail
      );

      const mergeRes = await syncAndMergeCanonicalUserAccount({
        fbUser: {
          uid: fbUser.uid,
          email: resolvedEmail || fbUser.email,
          displayName: fbUser.displayName,
          photoURL: fbUser.photoURL,
          emailVerified: fbUser.emailVerified,
        },
        hintName,
        previousShadowUid,
        platform: adminApi.detectClientPlatform(),
        deviceId,
        authProvider: 'google',
      });

      if (mergeRes.isBlocked) {
        const msg =
          'Admin ne aapka account temporarily block/suspend kar diya hai. Support se rabta karein.';
        setClientBlockedState({
          uid: mergeRes.uid || fbUser.uid,
          email: mergeRes.email || resolvedEmail,
          linkedUids: mergeRes.linkedUids,
          blocked: true,
          persist: true,
          reason: msg,
        });
        await signOutFirebase().catch(() => {});
        setIsSigningIn(false);
        setErrorMessage(msg);
        return;
      }

      const canonicalUid = mergeRes.uid || fbUser.uid;
      const finalName = mergeRes.name || hintName;
      const finalEmail = mergeRes.email || resolvedEmail;
      setClientBlockedState({
        uid: canonicalUid,
        email: finalEmail,
        linkedUids: mergeRes.linkedUids || [canonicalUid, fbUser.uid],
        blocked: false,
        persist: true,
      });
      clearAuthBlockedNotice();
      setCanonicalSessionMapping(
        canonicalUid,
        mergeRes.linkedUids || [canonicalUid, fbUser.uid],
        finalEmail
      );

      if (finalEmail) {
        storage.mapEmailToUid(finalEmail, canonicalUid);
      }

      storage.saveLastSavedGoogleAccount({
        uid: canonicalUid,
        name: finalName,
        email: finalEmail,
        photoUrl: fbUser.photoURL || undefined,
      });

      let finalUid = canonicalUid;
      let finalRole = mergeRes.role || 'user';
      try {
        const idToken = await fbUser.getIdToken();
        const apiAuth = await adminApi.verifyGoogleSignIn({
          idToken,
          email: finalEmail,
          name: finalName,
          firebaseUid: fbUser.uid,
          photoUrl: fbUser.photoURL,
          emailVerified: fbUser.emailVerified,
          referredByCode: pendingReferralCode,
          previousShadowUid: previousShadowUid || (fbUser.uid !== canonicalUid ? fbUser.uid : null),
          deviceId,
        });
        const authoritativeUid = apiAuth.user?.ownerUid || apiAuth.user?.userId || canonicalUid;
        finalUid = authoritativeUid;
        finalRole = apiAuth.user?.role || mergeRes.role || 'user';
        setCanonicalSessionMapping(
          finalUid,
          Array.from(new Set([...(mergeRes.linkedUids || []), finalUid, canonicalUid, fbUser.uid])),
          finalEmail
        );
        if (finalEmail) {
          storage.mapEmailToUid(finalEmail, finalUid);
        }
        storage.saveLastSavedGoogleAccount({
          uid: finalUid,
          name: finalName,
          email: finalEmail,
          photoUrl: fbUser.photoURL || undefined,
        });
        if (apiAuth.token) {
          adminApi.setApiBearerToken(apiAuth.token);
          storage.saveBackendAuthSession({
            token: apiAuth.token,
            userId: finalUid,
            ownerUid: finalUid,
            email: finalEmail,
            name: finalName,
            role: finalRole,
            emailVerified: fbUser.emailVerified,
          });
        }
      } catch (verifyErr) {
        const vMsg = verifyErr instanceof Error ? verifyErr.message : '';
        if (vMsg.toLowerCase().includes('block/suspend')) {
          setClientBlockedState({
            uid: canonicalUid || fbUser.uid,
            email: finalEmail,
            blocked: true,
            persist: true,
            reason: vMsg,
          });
          await signOutFirebase().catch(() => {});
          setIsSigningIn(false);
          setErrorMessage(vMsg);
          return;
        }
      }

      void syncUserSessionPresence({
        uid: finalUid,
        email: finalEmail,
        name: finalName,
        photoURL: fbUser.photoURL || '',
        authMethod: 'google',
      });

      setCanonicalUser({
        uid: finalUid,
        name: finalName,
        email: finalEmail,
        walletBalance: mergeRes.walletBalancePKR || 0,
        balancePKR: mergeRes.walletBalancePKR || 0,
        isVerified: true,
        role: finalRole,
        photoURL: fbUser.photoURL || undefined,
      });

      setIsSigningIn(false);
      onGoogleFirebaseSuccess({
        uid: finalUid,
        name: finalName,
        email: finalEmail,
        photoUrl: fbUser.photoURL || undefined,
        balancePKR: mergeRes.walletBalancePKR || 0,
        role: finalRole,
      });
    } catch (err) {
      setIsSigningIn(false);
      const errObj = err as { message?: string; code?: string | number } | null;
      const rawMsg = err instanceof Error ? err.message : errObj?.message || String(err || '');
      if (rawMsg.includes('auth/unauthorized-domain')) {
        const host = typeof window !== 'undefined' ? window.location.hostname : '';
        setErrorMessage(`Google Sign-In blocked (auth/unauthorized-domain). Add domain to Firebase Console: ${host}`);
      } else if (rawMsg.includes('auth/popup-blocked')) {
        setErrorMessage('Browser popup blocked. Please allow popups for Google Sign-In.');
      } else {
        setErrorMessage(rawMsg || 'Google Sign-In failed.');
      }
    }
  };

  const handleSavedAccountTap = async () => {
    if (isSigningIn) return;
    setErrorMessage(null);
    setInfoMessage(null);

    if (!effectiveBlockedNotice && onQuickResumeSavedAccount) {
      setIsSigningIn(true);
      setBusyLabel('Opening your account...');
      if (isSavedAccountConnected) {
        const resumed = await onQuickResumeSavedAccount();
        if (resumed) {
          setIsSigningIn(false);
          return;
        }
        if (getPersistedBlockedLockForAccount(savedGoogleAcc?.uid, displayLockedEmail)) {
          setIsSigningIn(false);
          return;
        }
      }
      const restoredFb = await ensureFirebaseAuth().catch(() => null);
      const targetEmail = (displayLockedEmail || '').trim().toLowerCase();
      const restoredEmail = (restoredFb?.email || '').trim().toLowerCase();
      const isRestoredVerified =
        Boolean(restoredFb) &&
        !restoredFb?.isAnonymous &&
        Boolean(
          restoredFb?.emailVerified ||
            restoredFb?.providerData?.some((p) => p?.providerId === 'google.com')
        );
      if (
        restoredFb &&
        isRestoredVerified &&
        (!targetEmail || restoredEmail === targetEmail) &&
        (await onQuickResumeSavedAccount())
      ) {
        setIsSigningIn(false);
        return;
      }
      setIsSigningIn(false);
      if (getPersistedBlockedLockForAccount(savedGoogleAcc?.uid, displayLockedEmail)) {
        return;
      }
    }

    await handleGoogleSignIn(displayLockedEmail || undefined);
  };

  return (
    <div className="min-h-[100dvh] w-full bg-gradient-to-b from-[#020617] via-[#0F172A] to-[#020617] text-slate-100 flex items-center justify-center px-3 sm:px-6 py-3 sm:py-6">
      <div className="w-full max-w-sm space-y-3">
        {/* Brand Header */}
        <div className="flex flex-col items-center text-center space-y-2">
          <div className="w-14 h-14 rounded-2xl bg-[#0F172A] border border-emerald-400/70 shadow-lg shadow-emerald-500/20 flex items-center justify-center overflow-hidden p-1.5">
            <img
              src="/boss_social_logo.png"
              alt="Boss Social Logo"
              className="w-full h-full object-contain rounded-xl"
            />
          </div>
          <div>
            <h1 className="text-xl font-extrabold tracking-tight text-white">Boss Social</h1>
            <p className="text-xs font-semibold text-emerald-400">
              Client &amp; Earner Portal • PKR Cloud Wallet
            </p>
          </div>
        </div>

        {/* Blocked Notice */}
        {effectiveBlockedNotice && (
          <div className="rounded-xl bg-red-950/90 border border-red-400 p-3 text-xs font-semibold text-red-100 flex items-start gap-2 shadow-lg">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-extrabold text-red-200 uppercase tracking-wide text-[11px]">
                Account Blocked by Admin
              </p>
              <p>{effectiveBlockedNotice}</p>
            </div>
          </div>
        )}

        {/* Saved Google Account Card if returning — instant 1-tap login when already connected */}
        {(displayLockedEmail || displayLockedName) && (
          <button
            type="button"
            disabled={isSigningIn}
            onClick={() => void handleSavedAccountTap()}
            className="w-full text-left rounded-xl bg-[#1E293B] hover:bg-[#253349] active:scale-[0.99] disabled:opacity-60 border border-emerald-400/50 hover:border-emerald-400 px-3.5 py-3 flex items-center justify-between gap-2.5 shadow-md transition cursor-pointer"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {displayLockedPhotoUrl ? (
                <img
                  src={displayLockedPhotoUrl}
                  alt={displayLockedName || 'Account'}
                  referrerPolicy="no-referrer"
                  className="w-8 h-8 rounded-lg object-cover border border-emerald-400/40 shrink-0 bg-[#0B1221]"
                />
              ) : (
                <div className="w-8 h-8 rounded-lg bg-emerald-400/15 border border-emerald-400/40 flex items-center justify-center text-emerald-300 font-extrabold text-xs shrink-0">
                  {(displayLockedName || 'B').charAt(0).toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-white truncate">
                  {displayLockedName || 'Welcome Back'}
                </p>
                <p className="text-[11px] text-slate-400 truncate">{displayLockedEmail}</p>
              </div>
            </div>
            <span className="text-[10px] font-bold text-emerald-300 bg-emerald-500/15 border border-emerald-400/40 px-2.5 py-1 rounded-full shrink-0">
              {isSigningIn
                ? 'Opening...'
                : isSavedAccountConnected
                  ? 'Connected • Login'
                  : 'Tap to Login'}
            </span>
          </button>
        )}

        {/* Invited by Referral Link Badge */}
        {pendingReferralCode && (
          <div className="rounded-xl bg-emerald-400/15 border border-emerald-400/50 px-3 py-2.5 flex items-center justify-between text-xs shadow-md">
            <span className="text-emerald-200 font-bold flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-emerald-400" />
              Invited by Referral Link:
            </span>
            <span className="font-mono font-extrabold text-emerald-300 uppercase bg-[#020617]/50 px-2 py-0.5 rounded border border-emerald-400/30">
              {pendingReferralCode}
            </span>
          </div>
        )}

        {/* Main Google-Only Card */}
        <div className="rounded-2xl bg-[#0F172A] border border-[#334155] p-4 sm:p-5 shadow-2xl space-y-3.5">
          <div className="text-center space-y-1">
            <h2 className="text-sm font-extrabold text-white">Secure Cloud Login</h2>
            <p className="text-[11px] text-slate-400">
              Continue with Gmail for instant verified access &amp; PKR Cloud Wallet sync.
            </p>
          </div>

          {infoMessage && (
            <div className="rounded-xl bg-emerald-400/15 border border-emerald-400/60 p-2.5 text-xs font-semibold text-emerald-300">
              {infoMessage}
            </div>
          )}

          {errorMessage && (
            <div className="rounded-xl bg-red-950/90 border border-red-400 p-2.5 text-xs font-semibold text-red-100 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Primary Continue with Gmail Button */}
          <button
            type="button"
            disabled={isSigningIn}
            onClick={() => void handleGoogleSignIn()}
            className="w-full h-12 rounded-xl bg-gradient-to-r from-emerald-500 to-emerald-400 hover:from-emerald-400 hover:to-emerald-300 disabled:opacity-60 text-[#020617] font-extrabold text-sm flex items-center justify-center gap-2.5 shadow-lg shadow-emerald-500/25 transition cursor-pointer"
          >
            <BadgeCheck className="w-5 h-5" />
            {isSigningIn ? busyLabel : 'Continue with Gmail'}
          </button>
        </div>

        {/* Native App Downloads & PWA Install */}
        <NativeAppDownloads
          releaseLinks={releaseLinks}
          variant="auth"
          onNotify={(msg) => setInfoMessage(msg)}
        />

        <p className="text-center text-[10px] text-slate-400">
          Boss Social Cloud Sync • Support: <span className="text-slate-300">ssaboor2t@gmail.com</span>
        </p>
      </div>
    </div>
  );
};

export default AuthScreen;
