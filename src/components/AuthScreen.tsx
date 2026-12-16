import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  BadgeCheck,
  Fingerprint,
  KeyRound,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/useAuth';
import { auth } from '../firebase';
import { BackendAuthSession, KycRegistrationData, ReleaseLinksConfig } from '../types/models';
import * as storage from '../utils/storage';
import * as adminApi from '../services/adminApi';
import { sha256String } from '../utils/crypto';
import {
  resolveBestRealUserName,
  setCanonicalSessionMapping,
  syncAndMergeCanonicalUserAccount,
} from '../services/firestoreService';
import { NativeAppDownloads } from './NativeAppDownloads';

interface AuthScreenProps {
  lockedUid?: string | null;
  lockedName?: string | null;
  lockedEmail?: string | null;
  deviceId?: string;
  onGoogleFirebaseSuccess: (params: {
    uid: string;
    name: string;
    email: string;
    kycData?: KycRegistrationData | null;
  }) => void;
  onBackendAuthSuccess?: (params: {
    session: BackendAuthSession;
    password?: string;
    quickPin?: string;
    enableFingerprint?: boolean;
    kycProfile?: KycRegistrationData;
    isNewAccount?: boolean;
  }) => void;
  onSwitchAccount?: () => void;
  blockedNotice?: string | null;
  releaseLinks?: ReleaseLinksConfig;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  lockedUid,
  lockedName,
  lockedEmail,
  deviceId,
  onGoogleFirebaseSuccess,
  blockedNotice,
  releaseLinks,
}) => {
  const {
    signInWithGooglePopup,
    signOutFirebase,
    syncUserSessionPresence,
    setCanonicalUser,
    ensureAnonymousAuth,
    authRedirectError,
    clearAuthRedirectError,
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

  const [showQuickPinBox, setShowQuickPinBox] = useState(false);
  const [quickPinInput, setQuickPinInput] = useState('');
  const [bioSupport, setBioSupport] = useState<storage.BiometricSupportStatus | null>(null);

  const savedGoogleAcc = storage.getLastSavedGoogleAccount();
  const targetUid =
    lockedUid ||
    savedGoogleAcc?.uid ||
    (lockedEmail ? storage.findUidByEmail(lockedEmail.toLowerCase()) : null) ||
    (storage.getLastRegisteredEmail() ? storage.findUidByEmail(storage.getLastRegisteredEmail()!) : null);

  const displayLockedName = lockedName || savedGoogleAcc?.name || null;
  const displayLockedEmail = lockedEmail || savedGoogleAcc?.email || null;

  const hasSavedCredential = Boolean(
    targetUid &&
      (storage.hasQuickPin(targetUid) ||
        storage.isFingerprintEnabled(targetUid) ||
        storage.getWebAuthnCredentialId(targetUid))
  );

  useEffect(() => {
    let active = true;
    void storage.checkPlatformBiometricSupport().then((status) => {
      if (active) setBioSupport(status);
    });
    return () => {
      active = false;
    };
  }, []);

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

  const handleGoogleSignIn = async () => {
    setErrorMessage(null);
    setInfoMessage(null);
    setIsSigningIn(true);
    setBusyLabel('Connecting with Google...');
    try {
      const priorSession = storage.getBackendAuthSession();
      const result = await signInWithGooglePopup();
      const fbUser = result.user;
      const resolvedEmail = (fbUser.email || '').trim().toLowerCase();
      const previousShadowUid =
        (priorSession?.ownerUid && priorSession.ownerUid !== fbUser.uid
          ? priorSession.ownerUid
          : null) ||
        (resolvedEmail ? storage.findUidByEmail(resolvedEmail) : null);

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
        fbUser,
        hintName,
        previousShadowUid,
        platform: adminApi.detectClientPlatform(),
        deviceId,
        authProvider: 'google',
      });

      if (mergeRes.isBlocked) {
        await signOutFirebase().catch(() => {});
        setIsSigningIn(false);
        setErrorMessage(
          'Admin ne aapka account temporarily block/suspend kar diya hai. Support se rabta karein.'
        );
        return;
      }

      const canonicalUid = mergeRes.uid || fbUser.uid;
      setCanonicalSessionMapping(canonicalUid, mergeRes.linkedUids || [canonicalUid, fbUser.uid]);
      const finalName = mergeRes.name || hintName;
      const finalEmail = mergeRes.email || resolvedEmail;

      if (finalEmail) {
        storage.mapEmailToUid(finalEmail, canonicalUid);
        const emailShadowUid = `usr_${(await sha256String(finalEmail)).slice(0, 20)}`;
        storage.syncBiometricAndSecurityCredentials(canonicalUid, emailShadowUid);
      }
      if (fbUser.uid !== canonicalUid) {
        storage.syncBiometricAndSecurityCredentials(canonicalUid, fbUser.uid);
      }

      storage.saveLastSavedGoogleAccount({
        uid: canonicalUid,
        name: finalName,
        email: finalEmail,
        photoUrl: fbUser.photoURL || undefined,
      });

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
        setCanonicalSessionMapping(
          authoritativeUid,
          Array.from(new Set([...(mergeRes.linkedUids || []), authoritativeUid, fbUser.uid]))
        );
        if (apiAuth.token) {
          adminApi.setApiBearerToken(apiAuth.token);
          storage.saveBackendAuthSession({
            token: apiAuth.token,
            userId: authoritativeUid,
            ownerUid: authoritativeUid,
            email: finalEmail,
            name: finalName,
            role: apiAuth.user?.role || mergeRes.role || 'member',
            emailVerified: fbUser.emailVerified,
          });
        }
      } catch (verifyErr) {
        const vMsg = verifyErr instanceof Error ? verifyErr.message : '';
        if (vMsg.toLowerCase().includes('block/suspend')) {
          await signOutFirebase().catch(() => {});
          setIsSigningIn(false);
          setErrorMessage(vMsg);
          return;
        }
      }

      void syncUserSessionPresence({
        uid: canonicalUid,
        email: finalEmail,
        name: finalName,
        photoURL: fbUser.photoURL || '',
        authMethod: 'google',
      });

      setCanonicalUser({
        uid: canonicalUid,
        name: finalName,
        email: finalEmail,
        walletBalance: mergeRes.walletBalancePKR || 0,
        balancePKR: mergeRes.walletBalancePKR || 0,
        isVerified: true,
        role: mergeRes.role || 'user',
        photoURL: fbUser.photoURL || undefined,
      });

      setIsSigningIn(false);
      onGoogleFirebaseSuccess({
        uid: canonicalUid,
        name: finalName,
        email: finalEmail,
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

  const handleFingerprintOrPinUnlock = async () => {
    setErrorMessage(null);
    setInfoMessage(null);

    const savedAcc = storage.getLastSavedGoogleAccount();
    const effectiveUid = lockedUid || savedAcc?.uid || auth.currentUser?.uid || targetUid;
    const effectiveEmail = (lockedEmail || savedAcc?.email || auth.currentUser?.email || '').trim().toLowerCase();
    const effectiveName = lockedName || savedAcc?.name || auth.currentUser?.displayName || 'Verified User';

    if (!effectiveUid) {
      setErrorMessage('Please Sign in with Gmail first. Fingerprint/PIN unlock requires a previous login.');
      return;
    }

    const fpEnabled = storage.isFingerprintEnabled(effectiveUid);
    const hasPin = storage.hasQuickPin(effectiveUid);

    if (!fpEnabled && !hasPin) {
      setErrorMessage('No PIN or Fingerprint set for this session. Please sign in with Gmail or set PIN in settings.');
      return;
    }

    const support = bioSupport ?? (await storage.checkPlatformBiometricSupport());
    setBioSupport(support);

    const completeUnlock = async () => {
      if (!auth.currentUser) {
        try {
          await ensureAnonymousAuth();
        } catch {
          // non-fatal
        }
      }
      onGoogleFirebaseSuccess({
        uid: effectiveUid,
        name: effectiveName,
        email: effectiveEmail,
      });
    };

    if (support.isNativeBiometric && support.available) {
      setIsSigningIn(true);
      setBusyLabel('Touch Fingerprint Sensor...');
      const bioRes = await storage.verifyPlatformBiometric(effectiveUid);
      setIsSigningIn(false);

      if (bioRes.verified) {
        await completeUnlock();
        return;
      }

      if (hasPin) {
        setShowQuickPinBox(true);
        setInfoMessage('Fingerprint verification failed. Please enter your 4-Digit Quick PIN below.');
        return;
      }

      setErrorMessage('Biometric verification failed. Please sign in with Gmail.');
      return;
    }

    if (hasPin) {
      setShowQuickPinBox(true);
      setInfoMessage('Enter your 4-Digit Quick PIN to unlock.');
      return;
    }

    await completeUnlock();
  };

  const handleVerifyQuickPinUnlock = async () => {
    setErrorMessage(null);
    const cleanPin = quickPinInput.replace(/\D/g, '');
    const savedAcc = storage.getLastSavedGoogleAccount();
    const effectiveUid = lockedUid || savedAcc?.uid || auth.currentUser?.uid || targetUid;
    const effectiveEmail = (lockedEmail || savedAcc?.email || auth.currentUser?.email || '').trim().toLowerCase();
    const effectiveName = lockedName || savedAcc?.name || auth.currentUser?.displayName || 'Verified User';

    if (!effectiveUid || cleanPin.length !== 4) {
      setErrorMessage('Enter valid 4-Digit Quick PIN.');
      return;
    }
    const ok = await storage.verifyQuickPin(effectiveUid, cleanPin, deviceId);
    if (!ok) {
      setErrorMessage('Incorrect 4-Digit Quick PIN.');
      return;
    }
    setShowQuickPinBox(false);
    setQuickPinInput('');
    if (!auth.currentUser) {
      try {
        await ensureAnonymousAuth();
      } catch {
        // non-fatal
      }
    }
    onGoogleFirebaseSuccess({
      uid: effectiveUid,
      name: effectiveName,
      email: effectiveEmail,
    });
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
        {blockedNotice && (
          <div className="rounded-xl bg-red-950/90 border border-red-400 p-3 text-xs font-semibold text-red-100 flex items-start gap-2 shadow-lg">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span>{blockedNotice}</span>
          </div>
        )}

        {/* Saved Google Account Card if returning */}
        {(displayLockedEmail || displayLockedName) && (
          <div className="rounded-xl bg-[#1E293B] border border-emerald-400/40 px-3.5 py-3 flex items-center justify-between gap-2.5 shadow-md">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-emerald-400/15 border border-emerald-400/40 flex items-center justify-center text-emerald-300 font-extrabold text-xs shrink-0">
                {(displayLockedName || 'B').charAt(0).toUpperCase()}
              </div>
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-white truncate">
                  {displayLockedName || 'Welcome Back'}
                </p>
                <p className="text-[11px] text-slate-400 truncate">{displayLockedEmail}</p>
              </div>
            </div>
            <span className="text-[10px] font-bold text-emerald-300 bg-emerald-500/10 border border-emerald-400/30 px-2 py-0.5 rounded-full shrink-0">
              Saved Account
            </span>
          </div>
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

          {/* Biometric / Fingerprint / Quick PIN Lock Button - Shown ONLY if saved credential exists on this device */}
          {hasSavedCredential && (
            <button
              type="button"
              disabled={isSigningIn}
              onClick={() => void handleFingerprintOrPinUnlock()}
              className="w-full h-10 rounded-xl border border-amber-400/70 text-amber-400 hover:bg-amber-400/10 font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer"
            >
              <Fingerprint className="w-4 h-4" />
              Unlock with Fingerprint / PIN
            </button>
          )}

          {/* Quick PIN Input Box if triggered */}
          {showQuickPinBox && (
            <div className="rounded-xl bg-[#1E293B] border border-amber-400/60 p-3 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-extrabold text-amber-300 flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5" />
                  4-Digit Quick PIN Unlock
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setShowQuickPinBox(false);
                    setQuickPinInput('');
                  }}
                  className="text-xs text-slate-400 hover:text-white cursor-pointer"
                >
                  Close
                </button>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  value={quickPinInput}
                  onChange={(e) => {
                    setQuickPinInput(e.target.value.replace(/\D/g, '').slice(0, 4));
                    setErrorMessage(null);
                  }}
                  placeholder="Enter 4-Digit PIN"
                  className="flex-1 h-10 px-3 rounded-lg bg-[#020617] border border-[#334155] focus:border-amber-400 outline-none text-xs font-mono tracking-widest text-white text-center"
                />
                <button
                  type="button"
                  disabled={isSigningIn || quickPinInput.length !== 4}
                  onClick={() => void handleVerifyQuickPinUnlock()}
                  className="h-10 px-4 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-[#020617] font-extrabold text-xs transition cursor-pointer shrink-0"
                >
                  Unlock
                </button>
              </div>
            </div>
          )}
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
