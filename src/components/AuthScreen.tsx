import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  BadgeCheck,
  CheckCircle2,
  Eye,
  EyeOff,
  Fingerprint,
  Hash,
  Home,
  IdCard,
  KeyRound,
  Lock,
  Mail,
  MailCheck,
  Phone,
  ShieldCheck,
  User,
  UserPlus,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/useAuth';
import { auth } from '../firebase';
import { BackendAuthSession, KycRegistrationData, ReleaseLinksConfig } from '../types/models';
import { formatCnicIfPossible, formatSecondsMmSs, sha256String } from '../utils/crypto';
import * as storage from '../utils/storage';
import * as adminApi from '../services/adminApi';
import { encodeBase64Json } from '../services/adminApi';
import {
  CanonicalSyncAndMergeResult,
  checkAccountBlockStatusForAuth,
  clearCanonicalSessionMapping,
  forceLoadCanonicalAccountByEmail,
  resolveBestRealUserName,
  resolveHighestValueCanonicalAccount,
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
    quickPin?: string;
  }) => void;
  onBackendAuthSuccess: (params: {
    session: BackendAuthSession;
    password?: string;
    quickPin?: string;
    enableFingerprint?: boolean;
    kycProfile?: KycRegistrationData;
    isNewAccount?: boolean;
  }) => void;
  onSwitchAccount: () => void;
  blockedNotice?: string | null;
  releaseLinks?: ReleaseLinksConfig;
}

type AuthTab = 'LOGIN' | 'CREATE_ID';
type LoginMethod = 'PASSWORD' | 'OTP';

export const AuthScreen: React.FC<AuthScreenProps> = ({
  lockedUid,
  lockedName,
  lockedEmail,
  deviceId,
  onGoogleFirebaseSuccess,
  onBackendAuthSuccess,
  onSwitchAccount,
  blockedNotice,
  releaseLinks,
}) => {
  const {
    signInWithGooglePopup,
    signOutFirebase,
    syncUserSessionPresence,
    ensureAnonymousAuth,
    setCanonicalUser,
    authRedirectError,
    clearAuthRedirectError,
  } = useAuth();
  const [selectedTab, setSelectedTab] = useState<AuthTab>('LOGIN');
  const [loginMethod, setLoginMethod] = useState<LoginMethod>('PASSWORD');

  const [loginEmail, setLoginEmail] = useState(
    () => lockedEmail || storage.getLastRegisteredEmail()
  );
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [loginOtpCode, setLoginOtpCode] = useState('');
  const [loginChallengeToken, setLoginChallengeToken] = useState<string | null>(null);
  const [loginOtpCountdown, setLoginOtpCountdown] = useState(0);

  const [showQuickPinBox, setShowQuickPinBox] = useState(false);
  const [quickPinTargetUid, setQuickPinTargetUid] = useState<string | null>(null);
  const [quickPinInput, setQuickPinInput] = useState('');
  const [bioSupport, setBioSupport] = useState<storage.BiometricSupportStatus | null>(null);

  const [createName, setCreateName] = useState('');
  const [createAddress, setCreateAddress] = useState('');
  const [createPhone, setCreatePhone] = useState('');
  const [createCnic, setCreateCnic] = useState('');
  const [createEmail, setCreateEmail] = useState('');
  const [createPassword, setCreatePassword] = useState('');
  const [createConfirmPassword, setCreateConfirmPassword] = useState('');
  const [createQuickPin, setCreateQuickPin] = useState('');
  const [showCreatePassword, setShowCreatePassword] = useState(false);
  const [enableFingerprint, setEnableFingerprint] = useState(
    () => !storage.isNativeCapacitorApp()
  );
  const [createOtpCode, setCreateOtpCode] = useState('');
  const [createChallengeToken, setCreateChallengeToken] = useState<string | null>(null);
  const [createOtpCountdown, setCreateOtpCountdown] = useState(0);

  const [isSigningIn, setIsSigningIn] = useState(false);
  const [busyLabel, setBusyLabel] = useState('Please wait...');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [pendingReferralCode, setPendingReferralCode] = useState<string | null>(
    () => storage.captureReferralCodeFromUrl() || storage.getPendingReferralCode()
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
        `Google Sign-In blocked (auth/unauthorized-domain). Firebase Console (gen-lang-client-0326984109 → Authentication → Settings → Authorized domains) mein yeh domain add karein: ${host}`
      );
    } else {
      setErrorMessage(authRedirectError);
    }
    clearAuthRedirectError();
  }, [authRedirectError, clearAuthRedirectError]);

  useEffect(() => {
    if (loginOtpCountdown <= 0) return;
    const t = window.setTimeout(() => setLoginOtpCountdown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [loginOtpCountdown]);

  useEffect(() => {
    if (createOtpCountdown <= 0) return;
    const t = window.setTimeout(() => setCreateOtpCountdown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [createOtpCountdown]);

  const validateCreateIdForm = (): string | null => {
    if (createName.trim().length < 2) return 'Apna mukammal naam (Full Name) darj karein.';
    if (createAddress.trim().length < 5) return 'Apna mukammal Address darj karein.';
    const phoneDigits = createPhone.replace(/\D/g, '');
    if (phoneDigits.length < 10 || phoneDigits.length > 13) {
      return 'Sahi Phone Number darj karein (e.g. 03001234567).';
    }
    const cnicDigits = createCnic.replace(/\D/g, '');
    if (cnicDigits.length !== 13) {
      return '13-digit CNIC number darj karein (e.g. 35202-1234567-1).';
    }
    const cleanEmail = createEmail.trim();
    if (!cleanEmail.includes('@') || !cleanEmail.includes('.') || cleanEmail.length < 6) {
      return 'Sahi Gmail / Email address darj karein.';
    }
    if (createPassword.trim().length < 6) {
      return 'Password kam az kam 6 characters ka set karein.';
    }
    if (createPassword.trim() !== createConfirmPassword.trim()) {
      return 'Password aur Confirm Password match nahi kar rahe.';
    }
    const cleanPin = createQuickPin.replace(/\D/g, '');
    if (cleanPin.length > 0 && cleanPin.length !== 4) {
      return '4-Digit Quick PIN poora 4 numbers ka hona chahiye (ya khali chhorein).';
    }
    return null;
  };

  const handleGoogleSignIn = async (kycIfValid: KycRegistrationData | null = null) => {
    setErrorMessage(null);
    setInfoMessage(null);
    setIsSigningIn(true);
    setBusyLabel('Connecting with Google...');
    try {
      const priorSession = storage.getBackendAuthSession();
      const result = await signInWithGooglePopup();
      const fbUser = result.user;
      const resolvedEmail = (fbUser.email || kycIfValid?.email || '').trim().toLowerCase();
      const previousShadowUid =
        (priorSession?.ownerUid && priorSession.ownerUid !== fbUser.uid
          ? priorSession.ownerUid
          : null) ||
        (resolvedEmail ? storage.findUidByEmail(resolvedEmail) : null);

      const hintName = resolveBestRealUserName(
        [
          kycIfValid?.fullName,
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

      if (kycIfValid) {
        storage.saveUserKycProfile(fbUser.uid, { ...kycIfValid, email: resolvedEmail });
        if (kycIfValid.password.length >= 4) {
          await storage.saveSecurityPassword(fbUser.uid, kycIfValid.password);
        }
        storage.setFingerprintEnabled(fbUser.uid, kycIfValid.enableFingerprint);
      }

      const mergeRes = await syncAndMergeCanonicalUserAccount({
        fbUser,
        hintName,
        hintPhone: kycIfValid?.phoneNumber,
        hintAddress: kycIfValid?.address,
        hintCnic: kycIfValid?.cnic,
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
      if (previousShadowUid && previousShadowUid !== canonicalUid) {
        storage.syncBiometricAndSecurityCredentials(canonicalUid, previousShadowUid);
      }

      // Admin backend verification + live Firestore/Admin user presence sync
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
        // Fallback smoothly to Firebase Auth session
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
        kycData: kycIfValid,
      });
    } catch (err) {
      setIsSigningIn(false);
      const errObj = err as { message?: string; code?: string | number; errorMessage?: string } | null;
      const rawMsg =
        err instanceof Error
          ? err.message
          : errObj?.message || errObj?.errorMessage || String(err || 'Google Sign-In failed.');
      const codeStr = errObj?.code != null ? String(errObj.code) : '';
      if (rawMsg.includes('auth/unauthorized-domain')) {
        const host = typeof window !== 'undefined' ? window.location.hostname : '';
        setErrorMessage(
          `Google Sign-In blocked (auth/unauthorized-domain). Firebase Console (gen-lang-client-0326984109 → Authentication → Settings → Authorized domains) mein yeh domain add karein: ${host}`
        );
      } else if (rawMsg.includes('auth/popup-blocked')) {
        setErrorMessage('Browser ne Google popup block kar diya hai. Popup allow karein ya Password/OTP login use karein.');
      } else if (
        rawMsg.includes('auth/popup-closed-by-user') ||
        rawMsg.includes('12501') ||
        codeStr === '12501' ||
        rawMsg.toLowerCase().includes('user canceled')
      ) {
        setErrorMessage('Google Sign-In cancel kar diya gaya.');
      } else if (rawMsg.includes('Something went wrong') && (codeStr === '10' || rawMsg.includes('10'))) {
        setErrorMessage(
          'Android Google Sign-In SHA-1 mismatch (Error 10): GitHub Build log se release.keystore ka SHA-1 Firebase Console mein add karein.'
        );
      } else {
        setErrorMessage(rawMsg);
      }
    }
  };

  const handlePasswordLogin = async () => {
    setErrorMessage(null);
    setInfoMessage(null);
    const cleanEmail = loginEmail.trim().toLowerCase();
    const pwd = loginPassword;
    if (!cleanEmail.includes('@') || pwd.length < 4) {
      setErrorMessage('Sahi Gmail aur Password enter karein.');
      return;
    }

    const emailShadowUid = `usr_${(await sha256String(cleanEmail)).slice(0, 20)}`;
    const candidateUid = lockedUid || storage.findUidByEmail(cleanEmail) || emailShadowUid;

    if (storage.hasSecurityPassword(candidateUid)) {
      const matchesLocked = await storage.verifySecurityPassword(candidateUid, pwd);
      const emailOk = !lockedEmail || lockedEmail.toLowerCase() === cleanEmail;
      if (matchesLocked && emailOk) {
        const restored = await restoreSavedSessionForUid(candidateUid, 'biometric');
        if (restored) return;
      }
    }

    setIsSigningIn(true);
    setBusyLabel('Verifying Password...');
    try {
      // Clear stale localStorage user/wallet cache & ensure Firebase Auth before Firestore queries
      storage.clearUser();
      clearCanonicalSessionMapping();
      if (!auth.currentUser) {
        await ensureAnonymousAuth();
      }

      const authResp = await adminApi.loginWithPassword(cleanEmail, pwd, deviceId);
      if (authResp.user && authResp.token) {
        const canonicalProfile = await forceLoadCanonicalAccountByEmail(cleanEmail).catch(() => null);
        const resolvedUid =
          canonicalProfile?.uid || authResp.user.ownerUid || authResp.user.userId;
        const linkedList = Array.from(
          new Set([
            resolvedUid,
            authResp.user.userId,
            emailShadowUid,
            ...(canonicalProfile?.linkedUids || []),
          ])
        );
        setCanonicalSessionMapping(resolvedUid, linkedList);
        const savedKyc =
          storage.getUserKycProfile(resolvedUid) || storage.getUserKycProfile(emailShadowUid);
        const bestName = resolveBestRealUserName(
          [canonicalProfile?.name, savedKyc?.fullName, authResp.user.name],
          canonicalProfile?.email || authResp.user.email || cleanEmail
        );
        const finalEmail = canonicalProfile?.email || authResp.user.email || cleanEmail;
        const finalRole = canonicalProfile?.role || authResp.user.role || 'member';
        const finalBal = canonicalProfile?.balancePKR ?? 0;

        storage.mapEmailToUid(finalEmail, resolvedUid);
        storage.syncBiometricAndSecurityCredentials(resolvedUid, emailShadowUid);
        if (candidateUid && candidateUid !== resolvedUid) {
          storage.syncBiometricAndSecurityCredentials(resolvedUid, candidateUid);
        }
        if (authResp.user.userId && authResp.user.userId !== resolvedUid) {
          storage.syncBiometricAndSecurityCredentials(resolvedUid, authResp.user.userId);
        }
        await storage.saveSecurityPassword(resolvedUid, pwd);

        const resolvedCanonObj = {
          uid: resolvedUid,
          name: bestName,
          email: finalEmail,
          walletBalance: finalBal,
          balancePKR: finalBal,
          isVerified: true,
          role: finalRole,
        };
        setCanonicalUser(resolvedCanonObj);

        const syncedSession: BackendAuthSession = {
          token: authResp.token,
          userId: resolvedUid,
          ownerUid: resolvedUid,
          email: finalEmail,
          name: bestName,
          role: finalRole,
          emailVerified: true,
        };

        void syncUserSessionPresence({
          uid: resolvedUid,
          email: finalEmail,
          name: bestName,
          authMethod: 'password',
        });
        setIsSigningIn(false);
        onBackendAuthSuccess({
          session: syncedSession,
          password: pwd,
          isNewAccount: false,
        });
      } else {
        setIsSigningIn(false);
      }
    } catch (err) {
      setIsSigningIn(false);
      setErrorMessage(err instanceof Error ? err.message : 'Email ya password ghalat hai.');
    }
  };

  const handleSendLoginOtp = async () => {
    setErrorMessage(null);
    setInfoMessage(null);
    const cleanEmail = loginEmail.trim();
    if (!cleanEmail.includes('@') || !cleanEmail.includes('.')) {
      setErrorMessage('Apna valid Gmail / Email address darj karein.');
      return;
    }
    setIsSigningIn(true);
    setBusyLabel('Sending 6-Digit OTP...');
    try {
      const res = await adminApi.sendEmailOtp(cleanEmail, 'login');
      setIsSigningIn(false);
      setLoginChallengeToken(res.challengeToken || null);
      setLoginOtpCountdown(Math.max(60, res.expiresInSeconds || 600));
      setInfoMessage(res.message || `6-digit OTP ${cleanEmail} par bhej diya gaya hai.`);
    } catch (err) {
      setIsSigningIn(false);
      setErrorMessage(err instanceof Error ? err.message : 'OTP bhejne mein masla aaya.');
    }
  };

  const handleVerifyLoginOtp = async () => {
    setErrorMessage(null);
    if (loginOtpCode.trim().length !== 6 || !loginChallengeToken) {
      setErrorMessage('6-digit OTP darj karein.');
      return;
    }
    setIsSigningIn(true);
    setBusyLabel('Verifying OTP...');
    try {
      storage.clearUser();
      clearCanonicalSessionMapping();
      if (!auth.currentUser) {
        await ensureAnonymousAuth();
      }

      const cleanEmail = loginEmail.trim().toLowerCase();
      const res = await adminApi.verifyEmailOtp({
        email: loginEmail.trim(),
        otp: loginOtpCode.trim(),
        challengeToken: loginChallengeToken,
        mode: 'login',
        referredByCode: pendingReferralCode,
      });
      if (res.user && res.token) {
        setLoginChallengeToken(null);
        setLoginOtpCode('');
        const canonicalProfile = await forceLoadCanonicalAccountByEmail(cleanEmail).catch(() => null);
        const resolvedUid = canonicalProfile?.uid || res.user.ownerUid || res.user.userId;
        const emailShadowUid = `usr_${(await sha256String(cleanEmail)).slice(0, 20)}`;
        const linkedList = Array.from(
          new Set([
            resolvedUid,
            res.user.userId,
            emailShadowUid,
            ...(canonicalProfile?.linkedUids || []),
          ])
        );
        setCanonicalSessionMapping(resolvedUid, linkedList);
        const savedKyc =
          storage.getUserKycProfile(resolvedUid) || storage.getUserKycProfile(emailShadowUid);
        const bestName = resolveBestRealUserName(
          [canonicalProfile?.name, savedKyc?.fullName, res.user.name],
          canonicalProfile?.email || res.user.email || cleanEmail
        );
        const finalEmail = canonicalProfile?.email || res.user.email || cleanEmail;
        const finalRole = canonicalProfile?.role || res.user.role || 'member';
        const finalBal = canonicalProfile?.balancePKR ?? 0;

        storage.mapEmailToUid(finalEmail, resolvedUid);
        storage.syncBiometricAndSecurityCredentials(resolvedUid, emailShadowUid);
        if (res.user.userId && res.user.userId !== resolvedUid) {
          storage.syncBiometricAndSecurityCredentials(resolvedUid, res.user.userId);
        }

        setCanonicalUser({
          uid: resolvedUid,
          name: bestName,
          email: finalEmail,
          walletBalance: finalBal,
          balancePKR: finalBal,
          isVerified: true,
          role: finalRole,
        });

        void syncUserSessionPresence({
          uid: resolvedUid,
          email: finalEmail,
          name: bestName,
          authMethod: 'otp',
        });
        setIsSigningIn(false);
        onBackendAuthSuccess({
          session: {
            token: res.token,
            userId: resolvedUid,
            ownerUid: resolvedUid,
            email: finalEmail,
            name: bestName,
            role: finalRole,
            emailVerified: true,
          },
          isNewAccount: Boolean(res.isNewAccount),
        });
      } else {
        setIsSigningIn(false);
      }
    } catch (err) {
      setIsSigningIn(false);
      setErrorMessage(err instanceof Error ? err.message : 'OTP ghalat ya expire ho chuka hai.');
    }
  };

  const restoreSavedSessionForUid = async (
    targetUid: string,
    unlockMethod: 'biometric' | 'quick_pin' = 'biometric'
  ): Promise<boolean> => {
    setErrorMessage(null);
    setInfoMessage(null);
    setIsSigningIn(true);
    setBusyLabel(
      unlockMethod === 'quick_pin'
        ? 'Verifying Quick PIN & Syncing Account...'
        : 'Verifying Biometrics & Syncing Account...'
    );

    try {
      storage.clearUser();
      if (!auth.currentUser) {
        await ensureAnonymousAuth();
      }
      const priorSession = storage.getBackendAuthSession();
      const cleanEmail = (
        lockedEmail ||
        loginEmail.trim() ||
        priorSession?.email ||
        storage.getLastRegisteredEmail() ||
        ''
      )
        .trim()
        .toLowerCase();

      const shadowUid = cleanEmail ? `usr_${(await sha256String(cleanEmail)).slice(0, 20)}` : null;
      const mappedUid = cleanEmail ? storage.findUidByEmail(cleanEmail) : null;
      const priorUid = priorSession?.ownerUid || priorSession?.userId;

      // Authoritative Highest-Value Canonical UID resolution across users/userAccounts/wallets
      let canonicalUid = targetUid;
      if (
        auth.currentUser &&
        !auth.currentUser.isAnonymous &&
        auth.currentUser.email &&
        cleanEmail &&
        auth.currentUser.email.toLowerCase() === cleanEmail
      ) {
        canonicalUid = auth.currentUser.uid;
      } else if (mappedUid && !mappedUid.startsWith('usr_')) {
        canonicalUid = mappedUid;
      } else if (priorUid && !priorUid.startsWith('usr_')) {
        canonicalUid = priorUid;
      } else if (targetUid && !targetUid.startsWith('usr_')) {
        canonicalUid = targetUid;
      } else if (mappedUid) {
        canonicalUid = mappedUid;
      }

      const savedKycInitial =
        storage.getUserKycProfile(canonicalUid) ||
        (targetUid !== canonicalUid ? storage.getUserKycProfile(targetUid) : null);

      const resolution = await resolveHighestValueCanonicalAccount({
        authUid: auth.currentUser?.uid || canonicalUid,
        email: cleanEmail || undefined,
        phone: savedKycInitial?.phoneNumber,
        extraCandidateUids: [canonicalUid, targetUid, mappedUid, priorUid, shadowUid],
      }).catch(() => null);

      if (resolution?.canonicalUid) {
        canonicalUid = resolution.canonicalUid;
      }

      // Check block state with server confirmation
      if (resolution?.isBlocked) {
        setIsSigningIn(false);
        setErrorMessage(
          'Admin ne aapka account temporarily block/suspend kar diya hai. Support se rabta karein.'
        );
        return false;
      }

      const blockCheck = await checkAccountBlockStatusForAuth({
        uid: canonicalUid,
        email: cleanEmail || undefined,
      });
      if (blockCheck.isBlocked) {
        setIsSigningIn(false);
        setErrorMessage(
          'Admin ne aapka account temporarily block/suspend kar diya hai. Support se rabta karein.'
        );
        return false;
      }

      const savedKyc =
        storage.getUserKycProfile(canonicalUid) ||
        (targetUid !== canonicalUid ? storage.getUserKycProfile(targetUid) : null);

      const hintName = resolveBestRealUserName(
        [
          resolution?.bestName,
          savedKyc?.fullName,
          lockedName,
          priorSession &&
          priorSession.email &&
          cleanEmail &&
          priorSession.email.toLowerCase() === cleanEmail
            ? priorSession.name
            : null,
          auth.currentUser?.displayName,
        ],
        cleanEmail
      );

      // Perform canonical account sync & shadow wallet merge
      const userToSync =
        auth.currentUser && auth.currentUser.uid === canonicalUid
          ? auth.currentUser
          : {
              uid: canonicalUid,
              email: cleanEmail || undefined,
              displayName: hintName,
              emailVerified: true,
            };

      const mergeRes = await syncAndMergeCanonicalUserAccount({
        fbUser: userToSync,
        hintName,
        hintPhone: resolution?.bestPhone || savedKyc?.phoneNumber,
        hintAddress: savedKyc?.address,
        hintCnic: savedKyc?.cnic,
        previousShadowUid: targetUid !== canonicalUid ? targetUid : shadowUid,
        platform: adminApi.detectClientPlatform(),
        deviceId,
        authProvider: unlockMethod,
      }).catch((syncErr) => {
        console.warn('Biometric canonical merge fallback:', syncErr);
        return {
          uid: canonicalUid,
          email: cleanEmail,
          name: hintName,
          phone: savedKyc?.phoneNumber || '',
          walletBalancePKR: 0,
          isBlocked: false,
          mergedShadowCount: 0,
          linkedUids: resolution?.allLinkedUids || [canonicalUid],
        } as CanonicalSyncAndMergeResult;
      });

      if (mergeRes.isBlocked) {
        setIsSigningIn(false);
        setErrorMessage(
          'Admin ne aapka account temporarily block/suspend kar diya hai. Support se rabta karein.'
        );
        return false;
      }

      const canonicalProfile = cleanEmail
        ? await forceLoadCanonicalAccountByEmail(cleanEmail).catch(() => null)
        : null;

      canonicalUid = canonicalProfile?.uid || mergeRes.uid || canonicalUid;
      const linkedList = Array.from(
        new Set(
          [
            ...(canonicalProfile?.linkedUids || []),
            ...(mergeRes.linkedUids || []),
            canonicalUid,
            targetUid,
            mappedUid,
            priorUid,
            shadowUid,
            ...(auth.currentUser && !auth.currentUser.isAnonymous ? [auth.currentUser.uid] : []),
          ].filter((id): id is string => Boolean(id))
        )
      );
      setCanonicalSessionMapping(canonicalUid, linkedList);

      // Synchronize all biometric/PIN/security credentials across canonical, target, and shadow UIDs
      for (const id of linkedList) {
        if (id !== canonicalUid) {
          storage.syncBiometricAndSecurityCredentials(canonicalUid, id);
        }
      }
      if (cleanEmail) {
        storage.mapEmailToUid(cleanEmail, canonicalUid);
      }

      const finalName = resolveBestRealUserName(
        [canonicalProfile?.name, mergeRes.name, hintName],
        cleanEmail
      );
      const finalEmail = canonicalProfile?.email || mergeRes.email || cleanEmail;
      const finalRole = canonicalProfile?.role || mergeRes.role || resolution?.role || priorSession?.role || 'member';
      const finalBal = Math.max(
        canonicalProfile?.balancePKR ?? 0,
        mergeRes.walletBalancePKR || 0,
        resolution?.bestBalancePKR || 0
      );

      setCanonicalUser({
        uid: canonicalUid,
        name: finalName,
        email: finalEmail,
        walletBalance: finalBal,
        balancePKR: finalBal,
        isVerified: true,
        role: finalRole,
      });

      const existingToken =
        storage.getSavedTokenForUid(canonicalUid) ||
        (targetUid !== canonicalUid ? storage.getSavedTokenForUid(targetUid) : null) ||
        priorSession?.token ||
        null;

      const savedToken =
        !existingToken || existingToken.startsWith('local_session:')
          ? `local_session:${encodeBase64Json({
              user: {
                userId: canonicalUid,
                ownerUid: canonicalUid,
                email: finalEmail,
                name: finalName,
                role: finalRole,
                emailVerified: true,
              },
              exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
            })}`
          : existingToken;

      const restoredSession: BackendAuthSession = {
        token: savedToken,
        userId: canonicalUid,
        ownerUid: canonicalUid,
        email: finalEmail,
        name: finalName,
        role: finalRole,
        emailVerified: true,
      };

      adminApi.setApiBearerToken(savedToken);
      storage.saveBackendAuthSession(restoredSession);

      void syncUserSessionPresence({
        uid: canonicalUid,
        email: finalEmail,
        name: finalName,
        authMethod: unlockMethod,
      });

      setIsSigningIn(false);
      onBackendAuthSuccess({
        session: restoredSession,
        isNewAccount: false,
      });
      return true;
    } catch (err) {
      setIsSigningIn(false);
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Unlock session restore fail ho gaya. Password ya Google se login karein.'
      );
      return false;
    }
  };

  const handleVerifyQuickPinUnlock = async () => {
    setErrorMessage(null);
    const cleanPin = quickPinInput.replace(/\D/g, '');
    const cleanEmail = (loginEmail.trim() || storage.getLastRegisteredEmail()).toLowerCase();
    const shadowUid = cleanEmail ? `usr_${(await sha256String(cleanEmail)).slice(0, 20)}` : null;
    const mappedUid = cleanEmail ? storage.findUidByEmail(cleanEmail) : null;
    const targetUid =
      quickPinTargetUid ||
      lockedUid ||
      mappedUid ||
      shadowUid;
    if (!targetUid || cleanPin.length !== 4) {
      setErrorMessage('Apna 4-Digit Quick PIN darj karein.');
      return;
    }
    if (shadowUid && targetUid !== shadowUid) {
      storage.syncBiometricAndSecurityCredentials(targetUid, shadowUid);
    }
    const ok = await storage.verifyQuickPin(targetUid, cleanPin, deviceId);
    if (!ok) {
      setErrorMessage('4-Digit Quick PIN ghalat hai. Dobara check karein.');
      return;
    }
    setShowQuickPinBox(false);
    setQuickPinInput('');
    const restored = await restoreSavedSessionForUid(targetUid, 'quick_pin');
    if (!restored && !errorMessage) {
      setInfoMessage('PIN verified! Ab Password, OTP, ya Google se session refresh karein.');
    }
  };

  const handleToggleCreateFingerprint = async (nextVal: boolean) => {
    setErrorMessage(null);
    setInfoMessage(null);
    if (!nextVal) {
      setEnableFingerprint(false);
      return;
    }

    const support = bioSupport ?? (await storage.checkPlatformBiometricSupport());
    setBioSupport(support);

    if (support.isNativeBiometric && support.available) {
      setIsSigningIn(true);
      setBusyLabel('Touch Fingerprint Sensor...');
      const enrollRes = await storage.enrollPlatformBiometric(
        createEmail.trim() || 'pending_member',
        createEmail.trim() || 'Boss Social Member'
      );
      setIsSigningIn(false);
      if (enrollRes.ok) {
        setEnableFingerprint(true);
        setInfoMessage(enrollRes.message);
      } else {
        setEnableFingerprint(false);
        setErrorMessage(enrollRes.message);
      }
      return;
    }

    setEnableFingerprint(true);
    if (!support.available) {
      setInfoMessage(
        `${support.reason} Neeche backup ke liye 4-Digit Quick PIN bhi set kar sakte hain.`
      );
    }
  };

  const handleFingerprintLogin = async () => {
    setErrorMessage(null);
    setInfoMessage(null);
    const cleanEmail = (loginEmail.trim() || storage.getLastRegisteredEmail()).toLowerCase();
    const shadowUid = cleanEmail ? `usr_${(await sha256String(cleanEmail)).slice(0, 20)}` : null;
    const mappedUid = cleanEmail ? storage.findUidByEmail(cleanEmail) : null;
    const targetUid = lockedUid || mappedUid || shadowUid;
    if (targetUid && shadowUid && targetUid !== shadowUid) {
      storage.syncBiometricAndSecurityCredentials(targetUid, shadowUid);
    }
    const hasPin = Boolean(targetUid && storage.hasQuickPin(targetUid));
    const fpEnabled = Boolean(targetUid && storage.isFingerprintEnabled(targetUid));

    if (!targetUid || (!fpEnabled && !hasPin)) {
      setErrorMessage(
        "Fingerprint / Quick PIN use karne ke liye pehle 'Create ID' mein Quick Unlock ON karein (ya login ke baad Settings -> Security Lock se 4-Digit Quick PIN / Fingerprint set karein)."
      );
      return;
    }

    const support = await storage.checkPlatformBiometricSupport();
    setBioSupport(support);

    // 1. Native Android Fingerprint Sensor OR Web Passkey Verification
    const canVerifyNative = support.isNativeBiometric && support.available;
    const canVerifyWebAuthn =
      !support.isNativeBiometric &&
      support.available &&
      Boolean(storage.getWebAuthnCredentialId(targetUid));

    if (canVerifyNative || canVerifyWebAuthn) {
      setIsSigningIn(true);
      setBusyLabel(
        canVerifyNative ? 'Touch Fingerprint Sensor...' : 'Checking Device Biometrics...'
      );
      const bioRes = await storage.verifyPlatformBiometric(targetUid);
      setIsSigningIn(false);

      if (bioRes.verified) {
        const restored = await restoreSavedSessionForUid(targetUid, 'biometric');
        if (!restored) {
          void handleGoogleSignIn();
        }
        return;
      }

      if (hasPin) {
        setQuickPinTargetUid(targetUid);
        setQuickPinInput('');
        setShowQuickPinBox(true);
        setInfoMessage(`${bioRes.message} Neeche apna 4-Digit Quick PIN darj karein.`);
        return;
      }

      setErrorMessage(
        `${bioRes.message} Password, 6-Digit Email OTP, ya Google Sign-In use karein.`
      );
      return;
    }

    if (hasPin) {
      setQuickPinTargetUid(targetUid);
      setQuickPinInput('');
      setShowQuickPinBox(true);
      setInfoMessage(
        support.available
          ? 'Is account ka 4-Digit Quick PIN darj kar ke instant unlock karein.'
          : support.reason
      );
      return;
    }

    const restored = await restoreSavedSessionForUid(targetUid, 'biometric');
    if (!restored) {
      setErrorMessage(
        `${support.reason} Agli baar ke liye Password, 6-Digit OTP, ya Google Sign-In use karein.`
      );
    }
  };

  const handleCreateSendOtp = async () => {
    setErrorMessage(null);
    setInfoMessage(null);
    const validationErr = validateCreateIdForm();
    if (validationErr) {
      setErrorMessage(validationErr);
      return;
    }
    setIsSigningIn(true);
    setBusyLabel('Sending 6-Digit Gmail OTP...');
    try {
      const res = await adminApi.sendEmailOtp(createEmail.trim(), 'register', createName.trim());
      setIsSigningIn(false);
      setCreateChallengeToken(res.challengeToken || null);
      setCreateOtpCountdown(Math.max(60, res.expiresInSeconds || 600));
      setInfoMessage(res.message || '6-digit OTP aapki Gmail par bhej diya gaya hai.');
    } catch (err) {
      setIsSigningIn(false);
      setErrorMessage(err instanceof Error ? err.message : 'Gmail par OTP bhejne mein masla aaya.');
    }
  };

  const handleCreateVerifyOtp = async () => {
    setErrorMessage(null);
    if (createOtpCode.trim().length !== 6 || !createChallengeToken) {
      setErrorMessage('6-digit Gmail OTP enter karein.');
      return;
    }
    const cleanEmail = createEmail.trim();
    const cleanName = createName.trim();
    const cleanPwd = createPassword.trim();
    const formattedCnic = formatCnicIfPossible(createCnic);

    setIsSigningIn(true);
    setBusyLabel('Verifying OTP & Creating ID...');
    try {
      storage.clearUser();
      clearCanonicalSessionMapping();
      if (!auth.currentUser) {
        await ensureAnonymousAuth();
      }
      const res = await adminApi.verifyEmailOtp({
        email: cleanEmail,
        otp: createOtpCode.trim(),
        challengeToken: createChallengeToken,
        mode: 'register',
        name: cleanName,
        password: cleanPwd,
        referredByCode: pendingReferralCode,
      });
      if (res.user && res.token) {
        setCreateChallengeToken(null);
        setCreateOtpCode('');
        const cleanPin = createQuickPin.replace(/\D/g, '');
        const normEmail = (res.user.email || cleanEmail).trim().toLowerCase();
        const canonicalProfile = normEmail
          ? await forceLoadCanonicalAccountByEmail(normEmail).catch(() => null)
          : null;
        const resolvedUid = canonicalProfile?.uid || res.user.ownerUid || res.user.userId;
        const resolvedName = resolveBestRealUserName(
          [canonicalProfile?.name, res.user.name, cleanName],
          normEmail
        );
        const resolvedRole = canonicalProfile?.role || res.user.role || 'member';
        const resolvedBal = canonicalProfile?.balancePKR ?? 0;
        const emailShadowUid = normEmail ? `usr_${(await sha256String(normEmail)).slice(0, 20)}` : null;
        setCanonicalSessionMapping(
          resolvedUid,
          [
            resolvedUid,
            res.user.userId,
            emailShadowUid,
            ...(canonicalProfile?.linkedUids || []),
          ].filter((x): x is string => Boolean(x))
        );
        if (normEmail) {
          storage.mapEmailToUid(normEmail, resolvedUid);
        }
        if (emailShadowUid && emailShadowUid !== resolvedUid) {
          storage.syncBiometricAndSecurityCredentials(resolvedUid, emailShadowUid);
        }
        if (res.user.userId && res.user.userId !== resolvedUid) {
          storage.syncBiometricAndSecurityCredentials(resolvedUid, res.user.userId);
        }
        setCanonicalUser({
          uid: resolvedUid,
          name: resolvedName,
          email: normEmail,
          walletBalance: resolvedBal,
          balancePKR: resolvedBal,
          isVerified: true,
          role: resolvedRole,
        });
        void syncUserSessionPresence({
          uid: resolvedUid,
          email: normEmail,
          name: resolvedName,
          authMethod: 'otp',
        });
        setIsSigningIn(false);
        onBackendAuthSuccess({
          session: {
            token: res.token,
            userId: resolvedUid,
            ownerUid: resolvedUid,
            email: normEmail,
            name: resolvedName,
            role: resolvedRole,
            emailVerified: true,
          },
          password: cleanPwd,
          quickPin: cleanPin.length === 4 ? cleanPin : undefined,
          enableFingerprint,
          kycProfile: {
            fullName: cleanName,
            address: createAddress.trim(),
            phoneNumber: createPhone.trim(),
            cnic: formattedCnic,
            email: cleanEmail,
            password: cleanPwd,
            enableFingerprint,
          },
          isNewAccount: true,
        });
      } else {
        setIsSigningIn(false);
      }
    } catch (err) {
      setIsSigningIn(false);
      setErrorMessage(err instanceof Error ? err.message : 'OTP ghalat ya expire ho chuka hai.');
    }
  };

  const formEditable = !createChallengeToken;

  return (
    <div className="min-h-[100dvh] w-full bg-gradient-to-b from-[#020617] via-[#0F172A] to-[#020617] text-slate-100 flex items-center justify-center px-3 sm:px-6 py-2.5 sm:py-4">
      <div className="w-full max-w-md space-y-2.5">
        {/* Official Boss Social Brand Header */}
        <div className="flex items-center justify-center gap-3 text-left sm:flex-col sm:text-center sm:gap-1">
          <div className="w-11 h-11 sm:w-14 sm:h-14 rounded-xl bg-[#0F172A] border border-emerald-400/70 shadow-lg shadow-emerald-500/10 flex items-center justify-center overflow-hidden p-1 shrink-0">
            <img
              src="/boss_social_logo.png"
              alt="Boss Social Logo"
              className="w-full h-full object-contain rounded-lg"
            />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl font-extrabold tracking-tight text-white leading-tight">
              Boss Social
            </h1>
            <p className="text-[11px] font-semibold text-emerald-400 leading-tight">
              Client &amp; Earner Portal • PKR Cloud Wallet
            </p>
          </div>
        </div>

        {/* Real-time Admin Block / Suspension Notice */}
        {blockedNotice && (
          <div className="rounded-xl bg-red-950/90 border border-red-400 p-2.5 text-xs font-semibold text-red-100 flex items-start gap-2 shadow-lg">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span>{blockedNotice}</span>
          </div>
        )}

        {/* Detected Referral Code Banner */}
        <div className="rounded-xl bg-emerald-400/15 border border-emerald-400/50 px-3 py-2 space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-emerald-200 font-semibold flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-emerald-400" />
              Referral / Invite Code:
            </span>
            <input
              type="text"
              value={pendingReferralCode || ''}
              onChange={(e) => {
                const updated = storage.savePendingReferralCode(e.target.value);
                setPendingReferralCode(updated);
              }}
              placeholder="Optional (e.g. BOSS-1234)"
              className="w-32 h-7 px-2 rounded bg-[#020617] border border-emerald-400/40 focus:border-emerald-400 outline-none text-xs font-mono font-extrabold text-emerald-300 placeholder:text-slate-500 uppercase"
            />
          </div>
        </div>

        {/* Main Auth Card */}
        <div className="rounded-2xl bg-[#0F172A] border border-[#334155] p-3 sm:p-4 shadow-2xl">
          {/* Segmented Top Switch: Login | Create ID */}
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-[#020617] border border-[#334155] p-1">
            <button
              type="button"
              onClick={() => {
                setSelectedTab('LOGIN');
                setErrorMessage(null);
                setInfoMessage(null);
              }}
              className={`h-9 rounded-lg text-xs font-extrabold flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap ${
                selectedTab === 'LOGIN'
                  ? 'bg-emerald-400 text-[#020617]'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Lock className="w-3.5 h-3.5" />
              Login
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedTab('CREATE_ID');
                setErrorMessage(null);
                setInfoMessage(null);
              }}
              className={`h-9 rounded-lg text-xs font-extrabold flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap ${
                selectedTab === 'CREATE_ID'
                  ? 'bg-emerald-400 text-[#020617]'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              Create ID
            </button>
          </div>

          <div className="mt-2.5">
            {selectedTab === 'LOGIN' ? (
              <div className="space-y-2">
                {lockedUid && (
                  <div className="rounded-xl bg-[#1E293B] border border-emerald-400/40 px-2.5 py-2 flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-white truncate">
                        Welcome back, {lockedName || 'Boss Member'}
                      </p>
                      <p className="text-[10px] text-slate-400 truncate">{lockedEmail}</p>
                    </div>
                  </div>
                )}

                <div className="text-center">
                  <h2 className="text-sm font-extrabold text-white">Login to Boss Social</h2>
                  <p className="text-[11px] text-slate-400">
                    Password, 6-Digit Email OTP, Fingerprint, ya Google se sign in karein.
                  </p>
                </div>

                {/* Login Method Toggle */}
                <div className="grid grid-cols-2 gap-1 rounded-xl bg-[#020617] border border-[#334155] p-1">
                  <button
                    type="button"
                    onClick={() => {
                      setLoginMethod('PASSWORD');
                      setErrorMessage(null);
                      setInfoMessage(null);
                    }}
                    className={`h-8 rounded-lg text-[11px] font-bold transition cursor-pointer whitespace-nowrap ${
                      loginMethod === 'PASSWORD'
                        ? 'bg-emerald-400/20 text-emerald-400 border border-emerald-400/60'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Password Login
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLoginMethod('OTP');
                      setErrorMessage(null);
                      setInfoMessage(null);
                    }}
                    className={`h-8 rounded-lg text-[11px] font-bold transition cursor-pointer whitespace-nowrap ${
                      loginMethod === 'OTP'
                        ? 'bg-emerald-400/20 text-emerald-400 border border-emerald-400/60'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    6-Digit Gmail OTP
                  </button>
                </div>

                {/* Email Input */}
                <div className="relative">
                  <Mail className="w-4 h-4 text-emerald-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    aria-label="Gmail / Email Address"
                    value={loginEmail}
                    onChange={(e) => {
                      setLoginEmail(e.target.value);
                      setErrorMessage(null);
                    }}
                    disabled={loginMethod === 'OTP' && Boolean(loginChallengeToken)}
                    placeholder="Gmail / Email (yourname@gmail.com)"
                    className="w-full h-10 pl-9 pr-3 rounded-xl bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-xs text-white placeholder:text-slate-500 disabled:opacity-60"
                  />
                </div>

                {loginMethod === 'PASSWORD' ? (
                  <div className="relative">
                    <Lock className="w-4 h-4 text-emerald-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showLoginPassword ? 'text' : 'password'}
                      aria-label="Account Password"
                      value={loginPassword}
                      onChange={(e) => {
                        setLoginPassword(e.target.value);
                        setErrorMessage(null);
                      }}
                      placeholder="Account Password"
                      className="w-full h-10 pl-9 pr-10 rounded-xl bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-xs text-white placeholder:text-slate-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginPassword((s) => !s)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                    >
                      {showLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                ) : (
                  loginChallengeToken && (
                    <div className="rounded-xl bg-[#1E293B] border border-emerald-400/50 p-2.5 space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-emerald-400 font-bold flex items-center gap-1.5">
                          <MailCheck className="w-3.5 h-3.5" />
                          OTP Sent
                        </span>
                        <span className="font-mono text-amber-400 font-bold tabular-nums">
                          {formatSecondsMmSs(loginOtpCountdown)}
                        </span>
                      </div>
                      <div className="relative">
                        <Hash className="w-4 h-4 text-emerald-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={6}
                          value={loginOtpCode}
                          onChange={(e) => {
                            setLoginOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                            setErrorMessage(null);
                          }}
                          placeholder="Enter 6-Digit OTP (e.g. 123456)"
                          className="w-full h-10 pl-9 pr-3 rounded-xl bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-xs font-mono tracking-widest text-white"
                        />
                      </div>
                    </div>
                  )
                )}

                {infoMessage && (
                  <div className="rounded-xl bg-emerald-400/15 border border-emerald-400/60 p-2 text-[11px] font-semibold text-emerald-300">
                    {infoMessage}
                  </div>
                )}

                {errorMessage && (
                  <div className="rounded-xl bg-red-950/90 border border-red-400 p-2 text-[11px] font-semibold text-red-100 space-y-1.5">
                    <div className="flex items-start gap-2">
                      <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0 mt-0.5" />
                      <span>{errorMessage}</span>
                    </div>
                    {errorMessage.includes('auth/unauthorized-domain') && typeof window !== 'undefined' && (
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(window.location.hostname);
                          setInfoMessage(`Domain copied: ${window.location.hostname}`);
                        }}
                        className="ml-5 rounded-lg bg-red-400/20 hover:bg-red-400/30 border border-red-300/40 px-2 py-0.5 text-[10px] font-bold text-white cursor-pointer"
                      >
                        Copy Domain ({window.location.hostname})
                      </button>
                    )}
                  </div>
                )}

                {loginMethod === 'PASSWORD' ? (
                  <button
                    type="button"
                    disabled={isSigningIn}
                    onClick={() => void handlePasswordLogin()}
                    className="w-full h-10 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-60 text-[#020617] font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 transition cursor-pointer"
                  >
                    <Lock className="w-4 h-4" />
                    {isSigningIn ? busyLabel : 'Login with Password'}
                  </button>
                ) : !loginChallengeToken ? (
                  <button
                    type="button"
                    disabled={isSigningIn}
                    onClick={() => void handleSendLoginOtp()}
                    className="w-full h-10 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-60 text-[#020617] font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 transition cursor-pointer"
                  >
                    <MailCheck className="w-4 h-4" />
                    {isSigningIn ? busyLabel : 'Send 6-Digit Gmail OTP'}
                  </button>
                ) : (
                  <div className="space-y-1.5">
                    <button
                      type="button"
                      disabled={isSigningIn}
                      onClick={() => void handleVerifyLoginOtp()}
                      className="w-full h-10 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-60 text-[#020617] font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 transition cursor-pointer"
                    >
                      <ShieldCheck className="w-4 h-4" />
                      {isSigningIn ? busyLabel : 'Verify OTP & Login'}
                    </button>
                    <div className="flex items-center justify-between text-[11px] px-1">
                      <button
                        type="button"
                        onClick={() => {
                          setLoginChallengeToken(null);
                          setLoginOtpCode('');
                          setInfoMessage(null);
                        }}
                        className="text-slate-400 hover:text-white cursor-pointer"
                      >
                        Change Email
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSendLoginOtp()}
                        className="text-emerald-400 font-bold hover:text-emerald-300 cursor-pointer"
                      >
                        Resend OTP
                      </button>
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  disabled={isSigningIn}
                  onClick={() => void handleFingerprintLogin()}
                  className="w-full h-9 rounded-xl border border-amber-400/70 text-amber-400 hover:bg-amber-400/10 font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer"
                >
                  <Fingerprint className="w-4 h-4" />
                  {bioSupport?.isNativeBiometric && bioSupport.available
                    ? 'Login with Fingerprint Sensor'
                    : bioSupport?.available === false
                      ? 'Unlock with 4-Digit Quick PIN / Biometric'
                      : 'Login with Fingerprint / Passkey'}
                </button>

                {showQuickPinBox && (
                  <div className="rounded-xl bg-[#1E293B] border border-amber-400/60 p-2.5 space-y-1.5">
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
                        className="text-[11px] text-slate-400 hover:text-white cursor-pointer"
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
                        className="flex-1 h-9 px-3 rounded-lg bg-[#020617] border border-[#334155] focus:border-amber-400 outline-none text-xs font-mono tracking-widest text-white"
                      />
                      <button
                        type="button"
                        disabled={isSigningIn || quickPinInput.length !== 4}
                        onClick={() => void handleVerifyQuickPinUnlock()}
                        className="h-9 px-3.5 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-[#020617] font-extrabold text-xs transition cursor-pointer shrink-0"
                      >
                        Unlock
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-2.5">
                  <div className="h-px flex-1 bg-[#334155]" />
                  <span className="text-[10px] font-bold text-slate-400">OR</span>
                  <div className="h-px flex-1 bg-[#334155]" />
                </div>

                <button
                  type="button"
                  disabled={isSigningIn}
                  onClick={() => void handleGoogleSignIn(null)}
                  className="w-full h-11 rounded-xl bg-gradient-to-r from-emerald-500 to-emerald-400 hover:from-emerald-400 hover:to-emerald-300 text-[#020617] font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20 transition cursor-pointer"
                >
                  <BadgeCheck className="w-4 h-4 sm:w-5 sm:h-5" />
                  Sign in with Google (Instant Sync &amp; Backup)
                </button>

                {/* Native Android .APK & Windows .EXE Download + 1-Tap PWA */}
                <NativeAppDownloads
                  releaseLinks={releaseLinks}
                  variant="auth"
                  onNotify={(msg) => setInfoMessage(msg)}
                />

                {lockedUid && (
                  <button
                    type="button"
                    onClick={() => {
                      setLoginPassword('');
                      onSwitchAccount();
                    }}
                    className="w-full text-center text-[11px] font-semibold text-slate-400 hover:text-white cursor-pointer"
                  >
                    Sign Out / Switch Account
                  </button>
                )}
              </div>
            ) : (
              /* CREATE ID TAB (KYC + Password + 6-Digit Gmail OTP + Optional Google) */
              <div className="space-y-2">
                <div className="text-center">
                  <h2 className="text-sm font-extrabold text-white">Create Client &amp; Earner ID</h2>
                  <p className="text-[10px] text-slate-400">
                    Details aur password bharein, phir Gmail OTP verify kar ke account banayein.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="relative">
                    <User className="w-3.5 h-3.5 text-emerald-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      disabled={!formEditable}
                      value={createName}
                      onChange={(e) => {
                        setCreateName(e.target.value);
                        setErrorMessage(null);
                      }}
                      placeholder="Full Name * (e.g. Muhammad Ali)"
                      className="w-full h-9 pl-8 pr-2.5 rounded-xl bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-xs text-white placeholder:text-slate-500 disabled:opacity-60"
                    />
                  </div>

                  <div className="relative">
                    <Home className="w-3.5 h-3.5 text-emerald-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      disabled={!formEditable}
                      value={createAddress}
                      onChange={(e) => {
                        setCreateAddress(e.target.value);
                        setErrorMessage(null);
                      }}
                      placeholder="Address * (House, Street, City)"
                      className="w-full h-9 pl-8 pr-2.5 rounded-xl bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-xs text-white placeholder:text-slate-500 disabled:opacity-60"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    <div className="relative">
                      <Phone className="w-3.5 h-3.5 text-emerald-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="tel"
                        disabled={!formEditable}
                        value={createPhone}
                        onChange={(e) => {
                          setCreatePhone(e.target.value.replace(/[^\d+]/g, '').slice(0, 14));
                          setErrorMessage(null);
                        }}
                        placeholder="Phone * (0300...)"
                        className="w-full h-9 pl-8 pr-2 rounded-xl bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-xs text-white placeholder:text-slate-500 disabled:opacity-60"
                      />
                    </div>
                    <div className="relative">
                      <IdCard className="w-3.5 h-3.5 text-emerald-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        disabled={!formEditable}
                        value={createCnic}
                        onChange={(e) => {
                          setCreateCnic(e.target.value.replace(/[^\d-]/g, '').slice(0, 15));
                          setErrorMessage(null);
                        }}
                        placeholder="CNIC * (35202-...)"
                        className="w-full h-9 pl-8 pr-2 rounded-xl bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-xs text-white placeholder:text-slate-500 disabled:opacity-60"
                      />
                    </div>
                  </div>

                  <div className="relative">
                    <Mail className="w-3.5 h-3.5 text-emerald-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="email"
                      disabled={!formEditable}
                      value={createEmail}
                      onChange={(e) => {
                        setCreateEmail(e.target.value);
                        setErrorMessage(null);
                      }}
                      placeholder="Gmail / Email Address *"
                      className="w-full h-9 pl-8 pr-2.5 rounded-xl bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-xs text-white placeholder:text-slate-500 disabled:opacity-60"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    <div className="relative">
                      <Lock className="w-3.5 h-3.5 text-emerald-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type={showCreatePassword ? 'text' : 'password'}
                        disabled={!formEditable}
                        value={createPassword}
                        onChange={(e) => {
                          setCreatePassword(e.target.value);
                          setErrorMessage(null);
                        }}
                        placeholder="Password (6+)"
                        className="w-full h-9 pl-8 pr-7 rounded-xl bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-xs text-white placeholder:text-slate-500 disabled:opacity-60"
                      />
                      <button
                        type="button"
                        onClick={() => setShowCreatePassword((s) => !s)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                      >
                        {showCreatePassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                    <div className="relative">
                      <Lock className="w-3.5 h-3.5 text-amber-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type={showCreatePassword ? 'text' : 'password'}
                        disabled={!formEditable}
                        value={createConfirmPassword}
                        onChange={(e) => {
                          setCreateConfirmPassword(e.target.value);
                          setErrorMessage(null);
                        }}
                        placeholder="Confirm *"
                        className="w-full h-9 pl-8 pr-2 rounded-xl bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-xs text-white placeholder:text-slate-500 disabled:opacity-60"
                      />
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#1E293B] border border-[#334155] px-2.5 py-2 space-y-1.5">
                    <label className="flex items-center justify-between gap-2 cursor-pointer">
                      <div className="flex items-center gap-2 min-w-0">
                        <Fingerprint className="w-4 h-4 text-emerald-400 shrink-0" />
                        <p className="text-[11px] font-bold text-white truncate">
                          Fingerprint / Quick Unlock &amp; 4-Digit PIN
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        disabled={isSigningIn}
                        checked={enableFingerprint}
                        onChange={(e) => void handleToggleCreateFingerprint(e.target.checked)}
                        className="w-4 h-4 accent-emerald-400 cursor-pointer shrink-0"
                      />
                    </label>
                    <div className="relative">
                      <KeyRound className="w-3.5 h-3.5 text-amber-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="password"
                        inputMode="numeric"
                        maxLength={4}
                        disabled={!formEditable}
                        value={createQuickPin}
                        onChange={(e) => {
                          setCreateQuickPin(e.target.value.replace(/\D/g, '').slice(0, 4));
                          setErrorMessage(null);
                        }}
                        placeholder="Optional 4-Digit Quick PIN (e.g. 2580)"
                        className="w-full h-8 pl-8 pr-2.5 rounded-lg bg-[#020617] border border-[#334155] focus:border-amber-400 outline-none text-xs font-mono text-white placeholder:text-slate-500 disabled:opacity-60"
                      />
                    </div>
                  </div>
                </div>

                {createChallengeToken && (
                  <div className="rounded-xl bg-[#1E293B] border border-emerald-400/60 p-2.5 space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-emerald-400 font-bold flex items-center gap-1.5">
                        <MailCheck className="w-3.5 h-3.5" />
                        Gmail OTP Sent ({createEmail.trim()})
                      </span>
                      <span className="font-mono text-amber-400 font-bold tabular-nums">
                        {formatSecondsMmSs(createOtpCountdown)}
                      </span>
                    </div>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={createOtpCode}
                      onChange={(e) => {
                        setCreateOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                        setErrorMessage(null);
                      }}
                      placeholder="Enter 6-Digit Gmail OTP *"
                      className="w-full h-9 px-3 rounded-xl bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-xs font-mono tracking-widest text-white"
                    />
                  </div>
                )}

                {infoMessage && (
                  <div className="rounded-xl bg-emerald-400/15 border border-emerald-400/60 p-2 text-[11px] font-semibold text-emerald-300">
                    {infoMessage}
                  </div>
                )}

                {errorMessage && (
                  <div className="rounded-xl bg-red-950/90 border border-red-400 p-2 text-[11px] font-semibold text-red-100 flex items-start gap-2">
                    <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0 mt-0.5" />
                    <span>{errorMessage}</span>
                  </div>
                )}

                {!createChallengeToken ? (
                  <button
                    type="button"
                    disabled={isSigningIn}
                    onClick={() => void handleCreateSendOtp()}
                    className="w-full h-10 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-60 text-[#020617] font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 transition cursor-pointer"
                  >
                    <MailCheck className="w-4 h-4" />
                    {isSigningIn ? busyLabel : 'Send 6-Digit Gmail OTP'}
                  </button>
                ) : (
                  <div className="space-y-1.5">
                    <button
                      type="button"
                      disabled={isSigningIn}
                      onClick={() => void handleCreateVerifyOtp()}
                      className="w-full h-10 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-60 text-[#020617] font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 transition cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      {isSigningIn ? busyLabel : 'Verify OTP & Create ID'}
                    </button>
                    <div className="flex items-center justify-between text-[11px] px-1">
                      <button
                        type="button"
                        onClick={() => {
                          setCreateChallengeToken(null);
                          setCreateOtpCode('');
                        }}
                        className="text-slate-400 hover:text-white cursor-pointer"
                      >
                        Edit Details
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCreateSendOtp()}
                        className="text-emerald-400 font-bold hover:text-emerald-300 cursor-pointer"
                      >
                        Resend OTP
                      </button>
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  disabled={isSigningIn}
                  onClick={() => {
                    const optionalKyc: KycRegistrationData | null =
                      createName.trim() && createEmail.includes('@')
                        ? {
                            fullName: createName.trim(),
                            address: createAddress.trim(),
                            phoneNumber: createPhone.trim(),
                            cnic: formatCnicIfPossible(createCnic),
                            email: createEmail.trim(),
                            password: createPassword.trim(),
                            enableFingerprint,
                          }
                        : null;
                    void handleGoogleSignIn(optionalKyc);
                  }}
                  className="w-full h-9 rounded-xl bg-[#1E293B] border border-[#334155] hover:border-emerald-400/60 text-white font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer"
                >
                  <BadgeCheck className="w-4 h-4 text-emerald-400" />
                  1-Click Google Auto-Verify
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <p className="text-center text-[10px] text-slate-400">
          Boss Social Cloud Sync • Support: <span className="text-slate-300">ssaboor2t@gmail.com</span>
        </p>
      </div>
    </div>
  );
};

export default AuthScreen;


