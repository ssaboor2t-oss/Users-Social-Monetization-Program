import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Briefcase,
  CheckCircle2,
  Gift,
  Handshake,
  Megaphone,
  RefreshCw,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from './context/useAuth';
import { auth } from './firebase';
import {
  AuthType,
  BackendAuthSession,
  CampaignStatus,
  computeGoldenCardStatus,
  DEFAULT_RELEASE_LINKS,
  KycRegistrationData,
  ReleaseLinksConfig,
  UserProfile,
  WalletDeposit,
  isWalletWithdrawUnlocked,
} from './types/models';
import { APP_VERSION } from './version';
import { checkForOtaUpdate, initOtaAutoUpdater } from './services/otaService';
import { formatPkr } from './utils/crypto';
import { normalizeExternalUrl } from './utils/videoLinks';
import { computeUserRoleBadge, isStaffRole } from './utils/userRoleBadge';
import * as storage from './utils/storage';
import * as adminApi from './services/adminApi';
import * as fsService from './services/firestoreService';
import {
  clearAuctionObserverCaches,
  observeUserWalletDeposits,
} from './services/auctionService';
import {
  clearEscrowObserverCaches,
  isPresenceWindowActive,
  updateEscrowPresenceHeartbeat,
} from './services/escrowService';
import { useEarnDashboard } from './hooks/useEarnDashboard';
import { useClientCampaigns } from './hooks/useClientCampaigns';
import { useEscrowLiveAlerts } from './hooks/useEscrowLiveAlerts';
import { EarnDashboard } from './components/EarnDashboard';
import { AppUpdateBanner } from './components/AppUpdateBanner';
import { registerNotificationAudioUnlock } from './utils/notificationSound';
import { loadSessionString, saveSessionString } from './utils/draftPersistence';
import { clearSharedDocCache } from './utils/sharedDocSnapshot';

const AuthScreen = lazy(() =>
  import('./components/AuthScreen').then((m) => ({ default: m.AuthScreen }))
);
const CreateCampaignScreen = lazy(() =>
  import('./components/CreateCampaignScreen').then((m) => ({ default: m.CreateCampaignScreen }))
);
const EscrowMarketplaceScreen = lazy(() =>
  import('./components/EscrowMarketplaceScreen').then((m) => ({
    default: m.EscrowMarketplaceScreen,
  }))
);
const SupportHubScreen = lazy(() =>
  import('./components/SupportHubScreen').then((m) => ({ default: m.SupportHubScreen }))
);
const WinGiftsAuctionScreen = lazy(() =>
  import('./components/WinGiftsAuctionScreen').then((m) => ({
    default: m.WinGiftsAuctionScreen,
  }))
);
const WalletDepositModal = lazy(() =>
  import('./components/WalletDepositModal').then((m) => ({ default: m.WalletDepositModal }))
);

const LazyScreenFallback: React.FC<{ fullScreen?: boolean }> = ({ fullScreen = false }) => (
  <div
    className={
      fullScreen
        ? 'min-h-[100dvh] w-full bg-[#020617] flex items-center justify-center p-6'
        : 'rounded-2xl bg-[#0B1221] border border-white/[0.07] p-10 flex items-center justify-center'
    }
  >
    <div className="w-8 h-8 rounded-full border-2 border-emerald-400 border-t-transparent animate-spin" />
  </div>
);

type AppTab =
  | 'EARN'
  | 'PROMOTE'
  | 'AUCTIONS'
  | 'ESCROW'
  | 'TEAM'
  | 'PROFILE'
  | 'WALLET'
  | 'DOWNLOAD'
  | 'RULES'
  | 'SUPPORT';

interface ActiveSession {
  uid: string;
  userId: string;
  email: string;
  displayName: string;
  bearerToken: string | null;
  isFirebaseUser: boolean;
  isDemoGuest: boolean;
}

export const App: React.FC = () => {
  const deviceId = useMemo(() => storage.getOrCreateDeviceId(), []);
  useEffect(() => {
    storage.captureReferralCodeFromUrl();
  }, []);

  const {
    firebaseUser,
    isAuthLoading,
    resolvedCanonicalUid,
    canonicalUser,
    setCanonicalUser,
    authBlockedNotice,
    clearAuthBlockedNotice,
    ensureAnonymousAuth,
    signOutFirebase,
    syncUserSessionPresence,
  } = useAuth();
  const [backendSession, setBackendSession] = useState<BackendAuthSession | null>(() => {
    const saved = storage.getBackendAuthSession();
    if (saved) {
      adminApi.setApiBearerToken(saved.token);
    }
    return saved;
  });

  const backendEmail = backendSession?.email;
  const backendUserId = backendSession?.userId;
  const backendOwnerUid = backendSession?.ownerUid;
  const backendName = backendSession?.name;

  useEffect(() => {
    if (!backendEmail || firebaseUser || isAuthLoading) return;
    const cleanEmail = backendEmail.trim().toLowerCase();
    const mappedUid = storage.findUidByEmail(cleanEmail);
    const hasValidUid = Boolean(
      backendUserId && !backendUserId.includes('@') && !backendUserId.startsWith('guest_')
    );
    let alreadyLoadedInSession = false;
    try {
      alreadyLoadedInSession =
        sessionStorage.getItem(`boss_backend_canon_loaded_v1_${cleanEmail}`) === '1';
    } catch {
      alreadyLoadedInSession = false;
    }
    if (alreadyLoadedInSession || (mappedUid && mappedUid === backendUserId && hasValidUid)) {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        try {
          sessionStorage.setItem(`boss_backend_canon_loaded_v1_${cleanEmail}`, '1');
        } catch {
          // ignore
        }
        if (!auth.currentUser) {
          await ensureAnonymousAuth();
        }
        const profile = await fsService.forceLoadCanonicalAccountByEmail(backendEmail);
        if (cancelled || !profile.uid) return;
        setCanonicalUser(profile);
        if (
          profile.uid !== backendUserId ||
          profile.uid !== backendOwnerUid ||
          (profile.name && profile.name !== backendName)
        ) {
          const current = storage.getBackendAuthSession();
          if (!current) return;
          const updated: BackendAuthSession = {
            ...current,
            userId: profile.uid,
            ownerUid: profile.uid,
            name: profile.name || backendName || current.name,
            role: profile.role || current.role,
          };
          storage.saveBackendAuthSession(updated);
          storage.mapEmailToUid(backendEmail, profile.uid);
          setBackendSession(updated);
        }
      } catch {
        // non-fatal
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    backendEmail,
    backendUserId,
    backendOwnerUid,
    backendName,
    firebaseUser,
    isAuthLoading,
    ensureAnonymousAuth,
    setCanonicalUser,
  ]);
  const [guestProfile, setGuestProfile] = useState<UserProfile | null>(() => {
    const saved = storage.getUser();
    if (saved && saved.authType === AuthType.GUEST) {
      storage.clearUser();
    }
    return null;
  });

  const [cachedGoogleUser, setCachedGoogleUser] = useState<UserProfile | null>(() => {
    const saved = storage.getUser();
    return saved && saved.authType === AuthType.GOOGLE ? saved : null;
  });

  const sanitizeAppUid = (u?: string | null): string | null =>
    u && !u.startsWith('guest_') && !u.includes('@') ? u : null;

  const initialUid =
    sanitizeAppUid(firebaseUser?.uid) ||
    sanitizeAppUid(backendSession?.ownerUid) ||
    sanitizeAppUid(backendSession?.userId) ||
    guestProfile?.userId ||
    sanitizeAppUid(cachedGoogleUser?.userId) ||
    null;

  const initialEmail =
    firebaseUser?.email ||
    backendSession?.email ||
    cachedGoogleUser?.identifier ||
    null;

  const initialPersistedBlockLock = fsService.getPersistedBlockedLockForAccount(
    initialUid,
    initialEmail
  );

  const [isSessionUnlocked, setIsSessionUnlocked] = useState<boolean>(
    () =>
      !storage.isSessionLocked() &&
      Boolean(initialUid) &&
      !initialPersistedBlockLock &&
      !fsService.isCurrentAccountBlocked(initialUid, initialEmail)
  );

  const [pendingKycData, setPendingKycData] = useState<KycRegistrationData | null>(null);
  const [currentTab, setCurrentTab] = useState<AppTab>(() => {
    const saved = loadSessionString('boss_active_tab_v1') as AppTab | null;
    const validTabs: AppTab[] = [
      'EARN',
      'PROMOTE',
      'AUCTIONS',
      'ESCROW',
      'TEAM',
      'PROFILE',
      'WALLET',
      'DOWNLOAD',
      'RULES',
      'SUPPORT',
    ];
    return saved && validTabs.includes(saved) ? saved : 'EARN';
  });
  const [showDepositModal, setShowDepositModal] = useState<boolean>(
    () => loadSessionString('boss_show_deposit_modal_v1') === '1'
  );
  const [userWalletDeposits, setUserWalletDeposits] = useState<WalletDeposit[]>([]);
  const [spentDepositWalletPKR, setSpentDepositWalletPKR] = useState<number>(0);
  const [showInfoModal, setShowInfoModal] = useState(false);
  const [showNewUserReferralModal, setShowNewUserReferralModal] = useState(false);
  const [modalReferralCodeInput, setModalReferralCodeInput] = useState('');

  const [uiToast, setUiToast] = useState<string | null>(null);
  const [adminBlockedNotice, setAdminBlockedNotice] = useState<string | null>(
    () => initialPersistedBlockLock?.reason || null
  );
  const [releaseLinks, setReleaseLinks] = useState<ReleaseLinksConfig>(DEFAULT_RELEASE_LINKS);
  const [isCheckingUpdates, setIsCheckingUpdates] = useState(false);

  // Unlock Web Audio notification tones on first user tap & initialize OTA auto-updater
  useEffect(() => {
    registerNotificationAudioUnlock();
    const unbind = initOtaAutoUpdater(
      (links) => setReleaseLinks(links),
      (msg) => setUiToast(msg)
    );
    return () => unbind();
  }, []);

  useEffect(() => {
    saveSessionString('boss_active_tab_v1', currentTab);
  }, [currentTab]);

  useEffect(() => {
    saveSessionString('boss_show_deposit_modal_v1', showDepositModal ? '1' : null);
  }, [showDepositModal]);

  // Unlock app cleanly once persisted Firebase Auth session restores (unless soft-locked or Admin-blocked)
  useEffect(() => {
    if (firebaseUser) {
      setGuestProfile(null);
      const isKnownBlocked =
        canonicalUser?.isBlocked === true ||
        canonicalUser?.isSuspended === true ||
        fsService.isCurrentAccountBlocked(firebaseUser.uid, firebaseUser.email);
      if (!storage.isSessionLocked() && !isKnownBlocked) {
        setIsSessionUnlocked(true);
      }
    }
  }, [firebaseUser, canonicalUser?.isBlocked, canonicalUser?.isSuspended]);

  // Prevent stranding APK/Web users inside an unauthenticated localStorage-only shell
  // where Firestore Security Rules block Balance, Earn Tasks, and Selling Posts.
  useEffect(() => {
    if (
      !isAuthLoading &&
      isSessionUnlocked &&
      !firebaseUser &&
      !auth.currentUser
    ) {
      storage.setSessionLocked(true);
      setIsSessionUnlocked(false);
      setUiToast('Session verify karne ke liye apna saved Gmail account tap karein.');
    }
  }, [isAuthLoading, isSessionUnlocked, firebaseUser]);

  useEffect(() => {
    const savedToken = backendSession?.token;
    adminApi.setApiBearerToken(savedToken || null);
    if (!savedToken) return;

    let cancelled = false;
    void (async () => {
      try {
        const meRes = await adminApi.fetchAuthMe(savedToken);
        if (cancelled) return;
        if (meRes.success && meRes.user) {
          const u = meRes.user;
          const mappedUid = u.email ? storage.findUidByEmail(u.email) : null;
          const resolvedUid = mappedUid || u.ownerUid || u.userId;
          const refreshed: BackendAuthSession = {
            token: savedToken,
            userId: resolvedUid,
            ownerUid: resolvedUid,
            email: u.email,
            name: u.name || 'Boss Member',
            role: u.role || 'user',
            emailVerified: u.emailVerified,
          };
          storage.saveBackendAuthSession(refreshed);
          setBackendSession(refreshed);
        }
      } catch (err) {
        if (cancelled) return;
        const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
        if (
          msg.includes('401') ||
          msg.includes('expired') ||
          msg.includes('unauthorized') ||
          msg.includes('invalid token')
        ) {
          adminApi.setApiBearerToken(null);
          storage.clearBackendAuthSession();
          setBackendSession(null);
          if (!isAuthLoading && !firebaseUser && !auth.currentUser) {
            setIsSessionUnlocked(false);
          }
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [backendSession?.token, firebaseUser, isAuthLoading]);

  const activeSession: ActiveSession | null = useMemo(() => {
    const cleanUid = (u?: string | null): string | null =>
      u && !u.startsWith('guest_') && !u.includes('@') ? u : null;

    const liveFbUser =
      firebaseUser ||
      (auth.currentUser &&
      !auth.currentUser.isAnonymous &&
      (auth.currentUser.emailVerified ||
        auth.currentUser.providerData?.some((p) => p?.providerId === 'google.com'))
        ? auth.currentUser
        : null);

    if (liveFbUser) {
      const fbEmailLower = (liveFbUser.email || '').trim().toLowerCase();
      const matchingBackend =
        backendSession &&
        (!fbEmailLower ||
          !backendSession.email ||
          backendSession.email.trim().toLowerCase() === fbEmailLower)
          ? backendSession
          : null;
      const uid =
        cleanUid(resolvedCanonicalUid) ||
        cleanUid(fsService.resolveActiveCanonicalUid(liveFbUser.uid)) ||
        liveFbUser.uid;
      const savedKyc =
        storage.getUserKycProfile(uid) ||
        (uid !== liveFbUser.uid ? storage.getUserKycProfile(liveFbUser.uid) : null);
      const safeKyc =
        savedKyc && (!fbEmailLower || !savedKyc.email || savedKyc.email.trim().toLowerCase() === fbEmailLower)
          ? savedKyc
          : null;
      const resolvedEmail = liveFbUser.email || matchingBackend?.email || '';
      const canonMatch =
        canonicalUser &&
        canonicalUser.uid === uid &&
        (!fbEmailLower ||
          !canonicalUser.email ||
          canonicalUser.email.trim().toLowerCase() === fbEmailLower)
          ? canonicalUser
          : null;
      return {
        uid,
        userId: uid,
        email: resolvedEmail,
        displayName: fsService.resolveBestRealUserName(
          [canonMatch?.name, safeKyc?.fullName, liveFbUser.displayName, matchingBackend?.name],
          resolvedEmail
        ),
        bearerToken:
          matchingBackend?.token ||
          storage.getSavedTokenForUid(uid) ||
          (uid !== liveFbUser.uid ? storage.getSavedTokenForUid(liveFbUser.uid) : null),
        isFirebaseUser: true,
        isDemoGuest: false,
      };
    }
    if (backendSession) {
      const canonMatch =
        canonicalUser &&
        canonicalUser.email &&
        backendSession.email &&
        canonicalUser.email.toLowerCase() === backendSession.email.toLowerCase()
          ? canonicalUser
          : null;
      const canonicalMappedUid = backendSession.email
        ? storage.findUidByEmail(backendSession.email)
        : null;
      const rawCandidateUid =
        cleanUid(canonMatch?.uid) ||
        cleanUid(canonicalMappedUid) ||
        cleanUid(backendSession.ownerUid) ||
        cleanUid(backendSession.userId) ||
        cleanUid(auth.currentUser?.uid) ||
        backendSession.ownerUid ||
        backendSession.userId;
      const uid =
        cleanUid(fsService.resolveActiveCanonicalUid(rawCandidateUid)) || rawCandidateUid;
      const savedKyc = storage.getUserKycProfile(uid);
      return {
        uid,
        userId: uid,
        email: canonMatch?.email || backendSession.email,
        displayName: fsService.resolveBestRealUserName(
          [canonMatch?.name, savedKyc?.fullName, backendSession.name],
          canonMatch?.email || backendSession.email
        ),
        bearerToken: backendSession.token,
        isFirebaseUser: Boolean(auth.currentUser && !auth.currentUser.isAnonymous),
        isDemoGuest: false,
      };
    }
    if (guestProfile) {
      return {
        uid: guestProfile.userId,
        userId: guestProfile.userId,
        email: guestProfile.identifier,
        displayName: guestProfile.name,
        bearerToken: null,
        isFirebaseUser: false,
        isDemoGuest: true,
      };
    }
    if (
      (isAuthLoading || isSessionUnlocked) &&
      cachedGoogleUser &&
      !cachedGoogleUser.userId.startsWith('guest_') &&
      !fsService.getPersistedBlockedLockForAccount(
        cachedGoogleUser.userId,
        cachedGoogleUser.identifier
      )
    ) {
      const mappedByEmail = cachedGoogleUser.identifier
        ? storage.findUidByEmail(cachedGoogleUser.identifier)
        : null;
      const rawCachedUid =
        cleanUid(cachedGoogleUser.userId) ||
        cleanUid(mappedByEmail) ||
        cleanUid(canonicalUser?.uid) ||
        cleanUid(auth.currentUser?.uid) ||
        cachedGoogleUser.userId;
      const uid =
        cleanUid(fsService.resolveActiveCanonicalUid(rawCachedUid)) || rawCachedUid;
      const savedKyc = storage.getUserKycProfile(uid);
      const canonMatch = canonicalUser && canonicalUser.uid === uid ? canonicalUser : null;
      return {
        uid,
        userId: uid,
        email: canonMatch?.email || cachedGoogleUser.identifier,
        displayName: fsService.resolveBestRealUserName(
          [canonMatch?.name, savedKyc?.fullName, cachedGoogleUser.name],
          canonMatch?.email || cachedGoogleUser.identifier
        ),
        bearerToken: storage.getSavedTokenForUid(uid),
        isFirebaseUser: Boolean(auth.currentUser && !auth.currentUser.isAnonymous),
        isDemoGuest: false,
      };
    }
    return null;
  }, [firebaseUser, resolvedCanonicalUid, canonicalUser, backendSession, guestProfile, isAuthLoading, isSessionUnlocked, cachedGoogleUser]);

  useEffect(() => {
    adminApi.setApiBearerToken(activeSession?.bearerToken || null);
  }, [activeSession?.bearerToken]);

  const lastSyncedAccountUidRef = useRef<string | null>(null);

  // Sync Firebase user profile, live presence & pending KYC once per browser session (0 reload blind writes)
  useEffect(() => {
    if (!activeSession || activeSession.isDemoGuest || !isSessionUnlocked) {
      lastSyncedAccountUidRef.current = null;
      return;
    }
    if (lastSyncedAccountUidRef.current !== activeSession.uid) {
      lastSyncedAccountUidRef.current = activeSession.uid;
      const syncKey = `boss_session_account_synced_v1_${activeSession.uid}`;
      let alreadySyncedSession = false;
      try {
        alreadySyncedSession = sessionStorage.getItem(syncKey) === '1';
      } catch {
        alreadySyncedSession = false;
      }
      if (!alreadySyncedSession) {
        try {
          sessionStorage.setItem(syncKey, '1');
        } catch {
          // ignore
        }
        if (activeSession.isFirebaseUser) {
          void fsService.upsertUserAccount({
            email: activeSession.email,
            name: activeSession.displayName,
            accountType: 'both',
            authProvider: 'google',
          });
        }
        void syncUserSessionPresence({
          uid: activeSession.uid,
          email: activeSession.email,
          name: activeSession.displayName,
          photoURL: firebaseUser?.photoURL || '',
          authMethod: 'session_restore',
        });
      }
    }

    if (activeSession.isFirebaseUser && pendingKycData) {
      void fsService
        .updateUserKycProfileInFirestore({
          userName: pendingKycData.fullName,
          userEmail: pendingKycData.email,
          address: pendingKycData.address,
          phoneNumber: pendingKycData.phoneNumber,
          cnic: pendingKycData.cnic,
          deviceId,
          referredByCode: storage.getPendingReferralCode(),
        })
        .finally(() => setPendingKycData(null));
    }
  }, [
    activeSession,
    isSessionUnlocked,
    firebaseUser?.photoURL,
    pendingKycData,
    deviceId,
    syncUserSessionPresence,
  ]);

  // Keep userPresence/{authUid} + users/userAccounts lastSeenAt synced only while tab is visible & focused
  useEffect(() => {
    if (!activeSession || activeSession.isDemoGuest || !activeSession.isFirebaseUser || !isSessionUnlocked) {
      return;
    }
    const canonUid = activeSession.uid;
    let intervalId: number | null = null;
    const stopHeartbeatTimer = () => {
      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
    };
    const pingOnline = () => {
      if (!isPresenceWindowActive()) {
        stopHeartbeatTimer();
        return;
      }
      void updateEscrowPresenceHeartbeat(true, canonUid);
    };
    const syncTimerState = (triggerPing: boolean) => {
      if (!isPresenceWindowActive()) {
        stopHeartbeatTimer();
        return;
      }
      if (triggerPing) {
        pingOnline();
      }
      if (intervalId === null) {
        intervalId = window.setInterval(pingOnline, 180_000);
      }
    };
    const handleFocus = () => syncTimerState(true);
    const handleBlur = () => stopHeartbeatTimer();
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncTimerState(true);
      } else {
        stopHeartbeatTimer();
      }
    };
    const markOffline = () => {
      stopHeartbeatTimer();
      void updateEscrowPresenceHeartbeat(false, canonUid);
    };

    syncTimerState(true);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('pagehide', markOffline);
    window.addEventListener('beforeunload', markOffline);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      stopHeartbeatTimer();
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('pagehide', markOffline);
      window.removeEventListener('beforeunload', markOffline);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [activeSession, isSessionUnlocked]);

  const showToast = useCallback((msg: string) => {
    setUiToast(msg);
  }, []);

  useEffect(() => {
    if (!uiToast) return;
    const t = window.setTimeout(() => setUiToast(null), 4000);
    return () => window.clearTimeout(t);
  }, [uiToast]);

  // Hooks (passing null userId when guest/demo, unauthenticated, or locked on AuthScreen)
  const effectiveUserId =
    isSessionUnlocked && activeSession && !activeSession.isDemoGuest
      ? activeSession.userId
      : null;

  const matchedCanonicalUser = useMemo(() => {
    if (!canonicalUser || !activeSession) return null;
    const cEmail = (canonicalUser.email || '').trim().toLowerCase();
    const aEmail = (activeSession.email || '').trim().toLowerCase();
    if (cEmail && aEmail) return cEmail === aEmail ? canonicalUser : null;
    return canonicalUser.uid === activeSession.uid ? canonicalUser : null;
  }, [canonicalUser, activeSession]);

  const earn = useEarnDashboard({
    userId: effectiveUserId,
    userName: activeSession?.displayName ?? null,
    userEmail: activeSession?.email ?? null,
    deviceId,
    isFirebaseUser: Boolean(activeSession?.isFirebaseUser),
    canonicalBalancePkr: matchedCanonicalUser?.balancePKR,
    canonicalAccount: matchedCanonicalUser,
    activeSection:
      currentTab === 'EARN' ||
      currentTab === 'PROMOTE' ||
      currentTab === 'TEAM' ||
      currentTab === 'WALLET'
        ? currentTab
        : 'WALLET_SUPPORT',
  });

  useEffect(() => {
    if (!isSessionUnlocked || !activeSession?.uid) return;
    const dismissed = storage.hasDismissedReferralModal(activeSession.uid);
    const hasRef = storage.getPendingReferralCode();
    const alreadyReferred = Boolean(
      canonicalUser?.referredBy ||
        canonicalUser?.referredByUid ||
        canonicalUser?.referrerUid
    );
    if (!dismissed && !hasRef && !alreadyReferred) {
      const timer = window.setTimeout(() => {
        setShowNewUserReferralModal(true);
      }, 1500);
      return () => window.clearTimeout(timer);
    }
  }, [isSessionUnlocked, activeSession?.uid, canonicalUser]);

  const normalizedSessionEmail = (activeSession?.email || '').trim().toLowerCase();
  const isOwner = useMemo(() => {
    if (!normalizedSessionEmail) return false;
    if (normalizedSessionEmail === 'ssaboor2t@gmail.com') return true;
    return earn.platformSettings.ownerEmails.includes(normalizedSessionEmail);
  }, [normalizedSessionEmail, earn.platformSettings.ownerEmails]);

  const authoritativeRole = isOwner
    ? 'owner'
    : canonicalUser
      ? canonicalUser.role || 'user'
      : earn.userAccountMeta.role || 'user';

  const isAdmin =
    !isOwner &&
    isStaffRole(authoritativeRole, activeSession?.email, earn.platformSettings.ownerEmails);

  const isStaffOrPartner = isOwner || isAdmin;

  const escrowLive = useEscrowLiveAlerts({
    uid: activeSession?.isFirebaseUser ? effectiveUserId : null,
    email: activeSession?.email ?? null,
    enabled: Boolean(
      activeSession &&
        !activeSession.isDemoGuest &&
        activeSession.isFirebaseUser &&
        isSessionUnlocked &&
        !fsService.isCurrentAccountBlocked(activeSession.uid, activeSession.email)
    ),
    isActiveScreen: currentTab === 'ESCROW',
    watchListings: currentTab === 'ESCROW',
    isAdminView: isStaffOrPartner,
    onAlert: showToast,
  });

  const effectiveFreeMonetization = earn.freeMonetizationEnabled || isOwner;

  const goldenCardStatus = useMemo(
    () =>
      computeGoldenCardStatus(
        {
          referredUsersCount:
            earn.walletState.referralStatus.referredUsersCount ??
            earn.walletState.referralStatus.totalInvited,
          referredBuyersCount: earn.walletState.referralStatus.referredBuyersCount ?? 0,
          goldenCardTier: earn.walletState.referralStatus.goldenCardTier,
          goldenCardDiscountPct: earn.walletState.referralStatus.goldenCardDiscountPct,
          goldenCardShoppingLimitPKR: earn.walletState.referralStatus.goldenCardShoppingLimitPKR,
          goldenCardUsedShoppingPKR: earn.walletState.referralStatus.goldenCardUsedShoppingPKR,
          goldenCardActive: earn.walletState.referralStatus.goldenCardActive,
          goldenCardExpiresAtMs: earn.walletState.referralStatus.goldenCardExpiresAtMs,
          goldenCardValidFromMs: earn.walletState.referralStatus.goldenCardValidFromMs,
          goldenCardStatus: earn.walletState.referralStatus.goldenCardStatus,
          goldenCardExpired: earn.walletState.referralStatus.goldenCardExpired,
        },
        earn.platformSettings.goldenCardConfig
      ),
    [earn.walletState.referralStatus, earn.platformSettings.goldenCardConfig]
  );

  const depositBalancePkr = useMemo(() => {
    const rawTotalBal = Math.max(0, earn.walletState.balancePkr);
    if (
      typeof earn.walletState.depositedBalancePKR === 'number' &&
      Number.isFinite(earn.walletState.depositedBalancePKR)
    ) {
      return Math.min(rawTotalBal, Math.max(0, Math.round(earn.walletState.depositedBalancePKR * 100) / 100));
    }
    const approvedDepositsTotal = userWalletDeposits.reduce((sum, dep) => {
      if (dep.status === 'APPROVED' && Number.isFinite(dep.amountPKR) && dep.amountPKR > 0) {
        return sum + dep.amountPKR;
      }
      return sum;
    }, 0);
    const derived = Math.max(0, approvedDepositsTotal - spentDepositWalletPKR);
    return Math.min(rawTotalBal, Math.round(derived * 100) / 100);
  }, [
    earn.walletState.balancePkr,
    earn.walletState.depositedBalancePKR,
    userWalletDeposits,
    spentDepositWalletPKR,
  ]);

  const promote = useClientCampaigns({
    userId: effectiveUserId,
    userName: activeSession?.displayName ?? null,
    userEmail: activeSession?.email ?? null,
    deviceId,
    isFirebaseUser: Boolean(activeSession?.isFirebaseUser),
    isActiveTab: currentTab === 'PROMOTE',
    externalIsSuspended: earn.walletState.isSuspended,
    freeMonetizationEnabled: effectiveFreeMonetization,
    freePackageLimit: isOwner ? undefined : earn.freePackageLimit,
    walletBalancePkr: earn.walletState.balancePkr,
    depositBalancePkr,
    allowEarningsPromotion: earn.platformSettings.allowEarningsPromotion,
    goldenCardStatus,
    goldenCardConfig: earn.platformSettings.goldenCardConfig,
    returnVoucherBalancePkr: earn.walletState.returnVoucherBalancePKR,
    voucherMaxDiscountPct: earn.platformSettings.voucherMaxDiscountPct,
  });

  const hasApprovedPaidCampaign = useMemo(
    () =>
      promote.campaigns.some(
        (c) =>
          !c.isGiftCampaign &&
          c.paymentMethod !== 'FREE_MONETIZATION' &&
          (c.chargedAmountPKR ?? c.totalPricePkr) > 0 &&
          (c.status === CampaignStatus.RUNNING || c.status === CampaignStatus.COMPLETED)
      ),
    [promote.campaigns]
  );

  const effectiveRoleForBadge = authoritativeRole;

  const currentUserRoleBadge = useMemo(
    () =>
      computeUserRoleBadge({
        email: activeSession?.email,
        role: effectiveRoleForBadge,
        isOwner,
        ownerEmails: earn.platformSettings.ownerEmails,
        goldenCardTier: goldenCardStatus.isExpired ? 'NONE' : goldenCardStatus.tier,
        totalSpentPKR: earn.userAccountMeta.totalSpentPKR,
        isBuyer:
          earn.userAccountMeta.isBuyer ||
          earn.walletState.hasPurchasedMin200Package === true,
        hasApprovedPaidPurchase: hasApprovedPaidCampaign,
        completedTasksCount: earn.walletState.completedTasksCount,
      }),
    [
      activeSession?.email,
      effectiveRoleForBadge,
      earn.userAccountMeta.totalSpentPKR,
      earn.userAccountMeta.isBuyer,
      earn.walletState.hasPurchasedMin200Package,
      earn.walletState.completedTasksCount,
      earn.platformSettings.ownerEmails,
      isOwner,
      goldenCardStatus.tier,
      goldenCardStatus.isExpired,
      hasApprovedPaidCampaign,
    ]
  );

  const shouldWatchWalletDeposits =
    currentTab === 'WALLET' || currentTab === 'PROMOTE' || showDepositModal;

  useEffect(() => {
    if (!activeSession?.isFirebaseUser || !effectiveUserId) {
      setUserWalletDeposits([]);
      return;
    }
    if (!shouldWatchWalletDeposits) {
      return;
    }
    return observeUserWalletDeposits(effectiveUserId, setUserWalletDeposits);
  }, [activeSession?.isFirebaseUser, effectiveUserId, shouldWatchWalletDeposits]);

  const {
    syncWithClientCampaigns,
    refreshAllLiveData,
    toastMessage: earnToastMessage,
    clearToast: clearEarnToast,
  } = earn;
  useEffect(() => {
    syncWithClientCampaigns(promote.campaigns, userWalletDeposits);
    const spent = promote.campaigns.reduce((sum, c) => {
      const rawSt = (c.rawStatus || '').toLowerCase();
      if (rawSt === 'rejected' || rawSt === 'cancelled' || rawSt === 'failed') {
        return sum;
      }
      const isDepositSource =
        c.paymentSource === 'WALLET_DEPOSIT' ||
        c.paymentMethod.trim().toLowerCase() === 'deposit wallet';
      if (!isDepositSource) return sum;
      const amt = c.chargedAmountPKR ?? c.totalPricePkr ?? 0;
      return amt > 0 && Number.isFinite(amt) ? sum + amt : sum;
    }, 0);
    setSpentDepositWalletPKR(Math.round(spent * 100) / 100);
  }, [promote.campaigns, userWalletDeposits, syncWithClientCampaigns]);

  // Surface hook toasts through unified toast banner
  useEffect(() => {
    if (earnToastMessage) {
      setUiToast(earnToastMessage);
      clearEarnToast();
    }
  }, [earnToastMessage, clearEarnToast]);

  const {
    toastMessage: promoteToastMessage,
    clearToast: clearPromoteToast,
  } = promote;
  useEffect(() => {
    if (promoteToastMessage) {
      setUiToast(promoteToastMessage);
      clearPromoteToast();
    }
  }, [promoteToastMessage, clearPromoteToast]);

  const handleCheckUpdatesManual = useCallback(async () => {
    setIsCheckingUpdates(true);
    setUiToast('Checking for latest Over-The-Air updates...');
    try {
      // 1. Refresh live earner feed, submissions, referrals & payouts from Firestore
      if (refreshAllLiveData) {
        await refreshAllLiveData();
      }

      // 2. Perform live connectivity check & OTA update check
      const res = await checkForOtaUpdate(true, (links) => setReleaseLinks(links));
      if (res.hasUpdate) {
        setUiToast(res.message || 'New version found! Reloading...');
      } else if (res.message) {
        setUiToast(res.message);
      } else {
        setUiToast('App is up to date & synced!');
      }
    } catch (err) {
      console.warn('[Sync] Manual update check error:', err);
      setUiToast('App is up to date & synced!');
    } finally {
      setIsCheckingUpdates(false);
    }
  }, [refreshAllLiveData]);

  const handleSignOut = useCallback(
    async (options?: { hardDisconnect?: boolean; deleteAccount?: boolean; blockedLock?: boolean }) => {
      const hardDisconnect = Boolean(options?.hardDisconnect);
      const deleteAccount = Boolean(options?.deleteAccount);
      const blockedLock = Boolean(options?.blockedLock);

      if (!hardDisconnect) {
        // Soft lock: keep Gmail / Firebase Auth connected so tapping the saved account card logs straight back in
        storage.setSessionLocked(true);
        setIsSessionUnlocked(false);
        setUiToast('Account locked — Tap your saved account anytime for 1-tap login.');
        return;
      }

      if (activeSession?.isFirebaseUser) {
        void updateEscrowPresenceHeartbeat(false, activeSession.uid);
      }
      clearSharedDocCache();
      clearAuctionObserverCaches();
      clearEscrowObserverCaches();
      fsService.clearCanonicalSessionMapping();
      adminApi.setApiBearerToken(null);
      storage.clearAllClientSessionCaches({ preserveBlockedLock: blockedLock });
      storage.clearBackendAuthSession(deleteAccount || blockedLock);
      storage.clearUser();
      storage.setSessionLocked(blockedLock);
      if (deleteAccount || blockedLock) {
        storage.clearLastSavedGoogleAccount();
      }
      setCanonicalUser(null);
      setBackendSession(null);
      setGuestProfile(null);
      setCachedGoogleUser(null);
      setIsSessionUnlocked(false);
      try {
        await signOutFirebase();
      } catch {
        // ignore if not signed into firebase
      }
    },
    [signOutFirebase, setCanonicalUser, activeSession?.isFirebaseUser, activeSession?.uid]
  );

  const handleQuickResumeSavedAccount = useCallback(async (): Promise<boolean> => {
    const fb = firebaseUser || auth.currentUser;
    const isFbVerified =
      Boolean(fb) &&
      !fb?.isAnonymous &&
      Boolean(
        fb?.emailVerified ||
          fb?.providerData?.some((p) => p?.providerId === 'google.com')
      );
    if (!fb || !isFbVerified) return false;
    const savedAcc = storage.getLastSavedGoogleAccount();
    const fbEmail = (fb.email || '').trim().toLowerCase();
    const savedEmail = (savedAcc?.email || '').trim().toLowerCase();
    if (savedEmail && fbEmail && savedEmail !== fbEmail) {
      return false;
    }

    const targetResumeUid =
      fsService.resolveActiveCanonicalUid(fb.uid) ||
      (savedAcc?.uid && !savedAcc.uid.includes('@') ? savedAcc.uid : fb.uid);

    // Server-first block verification before allowing 1-tap resume from AuthScreen
    try {
      const serverBlockCheck = await fsService.checkAccountBlockStatusForAuth({
        uid: targetResumeUid,
        email: fbEmail || savedEmail,
        preferServer: true,
      });
      if (serverBlockCheck.isBlocked) {
        const msg = `Account Blocked by Admin — Admin ne aapka account temporarily block/suspend kar diya hai. Support se rabta karein: ${earn.supportInfo.whatsapp} (${earn.supportInfo.email})`;
        fsService.setClientBlockedState({
          uid: targetResumeUid,
          email: fbEmail || savedEmail,
          blocked: true,
          persist: true,
          reason: msg,
        });
        setAdminBlockedNotice(msg);
        await handleSignOut({ hardDisconnect: true, blockedLock: true });
        return false;
      }
    } catch {
      if (fsService.isCurrentAccountBlocked(targetResumeUid, fbEmail || savedEmail)) {
        return false;
      }
    }

    setAdminBlockedNotice(null);
    clearAuthBlockedNotice();
    storage.setSessionLocked(false);
    storage.setLastSessionLoginMs(Date.now());
    const savedBackend = storage.getBackendAuthSession();
    if (
      savedBackend &&
      (!savedBackend.email || !fbEmail || savedBackend.email.toLowerCase() === fbEmail)
    ) {
      setBackendSession(savedBackend);
    }
    // Reset per-session sync latch so server account/wallet state always re-hydrates on resume
    try {
      window.sessionStorage.removeItem(`boss_session_account_synced_v1_${targetResumeUid}`);
      window.sessionStorage.removeItem(`boss_wallet_init_v1_${targetResumeUid}`);
      window.sessionStorage.removeItem('boss_social_session_canon_verified_v1');
    } catch {
      // ignore
    }
    lastSyncedAccountUidRef.current = null;
    void syncUserSessionPresence({
      uid: targetResumeUid,
      email: fbEmail,
      name: savedAcc?.name || fb.displayName || undefined,
      photoURL: fb.photoURL || undefined,
      authMethod: 'google',
    });
    setGuestProfile(null);
    setIsSessionUnlocked(true);
    return true;
  }, [firebaseUser, syncUserSessionPresence, clearAuthBlockedNotice, earn.supportInfo.whatsapp, earn.supportInfo.email, handleSignOut]);

  const lastServerVerifyRef = useRef<{ uid: string; ts: number }>({ uid: '', ts: 0 });

  // Server-first verification on App Boot & Page Focus / Visibility / Online (bypasses offline cache via getDocFromServer)
  useEffect(() => {
    if (!isSessionUnlocked || !activeSession || activeSession.isDemoGuest || !activeSession.isFirebaseUser) {
      return;
    }
    let cancelled = false;
    const runServerVerify = (force = false) => {
      if (cancelled || !fsService.isNetworkOnline()) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (
        !force &&
        lastServerVerifyRef.current.uid === activeSession.uid &&
        now - lastServerVerifyRef.current.ts < 120_000
      ) {
        return;
      }
      lastServerVerifyRef.current = { uid: activeSession.uid, ts: now };
      void fsService
        .checkAccountBlockStatusForAuth({
          uid: activeSession.uid,
          email: activeSession.email,
          preferServer: true,
        })
        .then((res) => {
          if (cancelled) return;
          if (res.isBlocked) {
            const msg = `Account Blocked by Admin — Admin ne aapka account temporarily block/suspend kar diya hai. Support se rabta karein: ${earn.supportInfo.whatsapp} (${earn.supportInfo.email})`;
            fsService.setClientBlockedState({
              uid: activeSession.uid,
              email: activeSession.email,
              blocked: true,
              persist: true,
              reason: msg,
            });
            setAdminBlockedNotice(msg);
            setUiToast('Account Blocked by Admin — Logging out immediately.');
            void handleSignOut({ hardDisconnect: true, blockedLock: true });
          } else if (res.forceLogoutTriggered) {
            setUiToast('Session reset by Admin — Dobara login karein.');
            void handleSignOut({ hardDisconnect: true, blockedLock: false });
          }
        })
        .catch(() => {
          // Non-fatal offline check; live observer handles updates once online
        });
    };

    const isFreshUid = lastServerVerifyRef.current.uid !== activeSession.uid;
    runServerVerify(isFreshUid);

    const handleFocusOrOnline = () => runServerVerify(false);
    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        runServerVerify(false);
      }
    };

    window.addEventListener('focus', handleFocusOrOnline);
    window.addEventListener('online', handleFocusOrOnline);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', handleFocusOrOnline);
      window.removeEventListener('online', handleFocusOrOnline);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [
    isSessionUnlocked,
    activeSession,
    earn.supportInfo.whatsapp,
    earn.supportInfo.email,
    handleSignOut,
  ]);

  // Real-time Admin Block / Suspend / forceLogoutAt auto-logout (<1s)
  const isAccountBlocked = Boolean(
    activeSession &&
      !activeSession.isDemoGuest &&
      (canonicalUser?.isBlocked ||
        canonicalUser?.isSuspended ||
        fsService.isCurrentAccountBlocked(activeSession.uid, activeSession.email) ||
        (isSessionUnlocked && (earn.walletState.isSuspended || promote.isSuspended)))
  );
  const isForceLoggedOut = Boolean(
    activeSession &&
      !activeSession.isDemoGuest &&
      canonicalUser?.forceLogoutTriggered === true
  );
  useEffect(() => {
    if (authBlockedNotice) {
      setAdminBlockedNotice(authBlockedNotice);
      setBackendSession(null);
      setCachedGoogleUser(null);
      setGuestProfile(null);
      setIsSessionUnlocked(false);
    }
  }, [authBlockedNotice]);

  useEffect(() => {
    if (isAccountBlocked && activeSession) {
      const msg = `Account Blocked by Admin — Admin ne aapka account temporarily block/suspend kar diya hai. Support se rabta karein: ${earn.supportInfo.whatsapp} (${earn.supportInfo.email})`;
      fsService.setClientBlockedState({
        uid: activeSession.uid,
        email: activeSession.email,
        blocked: true,
        persist: true,
        reason: msg,
      });
      setAdminBlockedNotice(msg);
      setUiToast('Account Blocked by Admin — Logging out immediately.');
      void handleSignOut({ hardDisconnect: true, blockedLock: true });
    } else if (isForceLoggedOut && activeSession) {
      setUiToast('Session reset by Admin — Dobara login karein.');
      void handleSignOut({ hardDisconnect: true, blockedLock: false });
    } else if (
      isSessionUnlocked &&
      activeSession &&
      !activeSession.isDemoGuest &&
      (adminBlockedNotice || authBlockedNotice) &&
      canonicalUser &&
      !canonicalUser.isBlocked &&
      !canonicalUser.isSuspended &&
      !fsService.isCurrentAccountBlocked(activeSession.uid, activeSession.email)
    ) {
      setAdminBlockedNotice(null);
      clearAuthBlockedNotice();
    }
  }, [
    isAccountBlocked,
    isForceLoggedOut,
    isSessionUnlocked,
    activeSession,
    canonicalUser,
    adminBlockedNotice,
    authBlockedNotice,
    clearAuthBlockedNotice,
    earn.supportInfo.whatsapp,
    earn.supportInfo.email,
    handleSignOut,
  ]);

  if (!activeSession || !isSessionUnlocked) {
    return (
      <Suspense fallback={<LazyScreenFallback fullScreen />}>
        <AuthScreen
          lockedName={activeSession?.displayName ?? null}
          lockedEmail={activeSession?.email ?? null}
          deviceId={deviceId}
          blockedNotice={adminBlockedNotice || authBlockedNotice}
          releaseLinks={releaseLinks}
          onQuickResumeSavedAccount={handleQuickResumeSavedAccount}
          onGoogleFirebaseSuccess={({ uid, name, email, photoUrl, kycData, balancePKR, role }) => {
            fsService.setClientBlockedState({
              uid,
              email,
              linkedUids: Array.from(
                new Set([uid, ...(auth.currentUser?.uid ? [auth.currentUser.uid] : [])])
              ),
              blocked: false,
              persist: true,
            });
            setAdminBlockedNotice(null);
            clearAuthBlockedNotice();
            storage.setSessionLocked(false);
            storage.setLastSessionLoginMs(Date.now());
            if (email) storage.mapEmailToUid(email, uid);
            storage.saveLastSavedGoogleAccount({ uid, name, email, photoUrl });
            fsService.setCanonicalSessionMapping(
              uid,
              Array.from(new Set([uid, ...(auth.currentUser?.uid ? [auth.currentUser.uid] : [])])),
              email
            );
            setCanonicalUser((prev) => {
              const prevMatches =
                prev?.uid === uid &&
                (!email || !prev.email || prev.email.trim().toLowerCase() === email.trim().toLowerCase());
              const preservedBal = prevMatches
                ? Math.max(prev.balancePKR || 0, prev.walletBalance || 0)
                : 0;
              const mergedBal = Math.max(preservedBal, balancePKR ?? 0);
              return {
                uid,
                name,
                email,
                walletBalance: mergedBal,
                balancePKR: mergedBal,
                isVerified: true,
                role: role || 'user',
                referralCode: `BOSS-${uid.slice(-6).toUpperCase()}`,
              };
            });
            if (kycData) {
              setPendingKycData(kycData);
            }
            const savedBackend = storage.getBackendAuthSession();
            if (
              savedBackend &&
              (savedBackend.ownerUid === uid || savedBackend.userId === uid) &&
              (!email || !savedBackend.email || savedBackend.email.trim().toLowerCase() === email.trim().toLowerCase())
            ) {
              setBackendSession(savedBackend);
            } else {
              setBackendSession(null);
            }
            const nextUser: UserProfile = {
              userId: uid,
              name,
              identifier: email,
              authType: AuthType.GOOGLE,
              joinedTimestampMillis: Date.now(),
              referralCode: `BOSS-${uid.slice(-6).toUpperCase()}`,
              isPhoneVerified: true,
              isGoogleVerified: true,
            };
            storage.saveUser(nextUser);
            setCachedGoogleUser(nextUser);
            setGuestProfile(null);
            setIsSessionUnlocked(true);
            if (kycData) {
              showToast(`ID Created & Gmail Verified! Welcome ${name}`);
            }
          }}
        />
      </Suspense>
    );
  }

  if (
    !activeSession.isDemoGuest &&
    activeSession.isFirebaseUser &&
    effectiveUserId &&
    earn.isLiveWalletLoading &&
    fsService.isNetworkOnline()
  ) {
    return <LazyScreenFallback fullScreen />;
  }

  const savedKyc = storage.getUserKycProfile(activeSession.uid);
  const isSuspended = earn.walletState.isSuspended || promote.isSuspended;
  const userInitial = (activeSession.displayName || activeSession.email || 'B')
    .trim()
    .charAt(0)
    .toUpperCase();
  const userPhotoUrl = firebaseUser?.photoURL || null;

  const allNavItems: {
    id: AppTab;
    label: string;
    Icon: React.FC<{ className?: string }>;
    keys: string[];
    enabled: boolean;
  }[] = [
    {
      id: 'EARN',
      label: 'Earn Tasks',
      Icon: Briefcase,
      keys: ['earn', 'tasks', 'dailytasks', 'earn_tasks'],
      enabled: earn.platformSettings.featureFlags.dailyTasks !== false,
    },
    {
      id: 'PROMOTE',
      label: 'Promote',
      Icon: Megaphone,
      keys: ['promote', 'packages', 'campaigns'],
      enabled: earn.platformSettings.featureFlags.packages !== false,
    },
    {
      id: 'AUCTIONS',
      label: 'Win Gifts',
      Icon: Gift,
      keys: ['auctions', 'boli', 'win_gifts', 'wingifts', 'gifts'],
      enabled:
        earn.platformSettings.auctionsEnabled !== false &&
        earn.platformSettings.featureFlags.auctions !== false,
    },
    {
      id: 'ESCROW',
      label: 'Buy & Sell',
      Icon: Handshake,
      keys: ['escrow', 'marketplace', 'buy_sell'],
      enabled:
        earn.platformSettings.escrowEnabled !== false &&
        earn.platformSettings.featureFlags.escrow !== false,
    },
    {
      id: 'TEAM',
      label: 'Referrals',
      Icon: Users,
      keys: ['team', 'referrals', 'my_team'],
      enabled: earn.platformSettings.featureFlags.referrals !== false,
    },
  ];

  const hiddenSet = new Set(earn.platformSettings.hiddenSections.map((s) => s.toLowerCase()));
  const navItems = allNavItems.filter((item) => {
    if (isOwner) return true;
    if (!item.enabled) return false;
    if (item.keys.some((k) => hiddenSet.has(k))) return false;
    return true;
  });

  const activeAnnouncement = earn.platformSettings.announcement;
  const announcementStyleClasses =
    activeAnnouncement?.style === 'promo'
      ? 'bg-gradient-to-r from-purple-500/20 via-amber-500/15 to-emerald-500/20 border-amber-400/50 text-amber-100'
      : activeAnnouncement?.style === 'warning'
        ? 'bg-amber-500/15 border-amber-400/55 text-amber-100'
        : activeAnnouncement?.style === 'success'
          ? 'bg-emerald-500/15 border-emerald-400/55 text-emerald-100'
          : 'bg-cyan-500/15 border-cyan-400/50 text-cyan-100';

  return (
    <div className="min-h-[100dvh] w-full bg-[#020617] text-slate-50 flex flex-col">
      {/* Top Mandatory / Available EXE & APK Update Notification Banner + Popup */}
      <AppUpdateBanner releaseLinks={releaseLinks} onNotify={setUiToast} />
      {/* Balanced & Clean Top Fintech Header */}
      <header className="sticky top-0 z-30 min-h-[64px] py-2.5 bg-[#070D19]/90 backdrop-blur-xl border-b border-white/[0.08]">
        <div className="max-w-7xl mx-auto px-2.5 sm:px-6 flex items-center justify-between gap-2 sm:gap-4">
          {/* Left: Gold-Emerald Boss Social App Logo & Full Title */}
          <button
            type="button"
            onClick={() => setCurrentTab('EARN')}
            className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 cursor-pointer shrink-0"
          >
            <div className="w-11 h-11 rounded-xl p-[1.5px] bg-gradient-to-br from-amber-400 via-emerald-400 to-emerald-600 shadow-md shadow-emerald-500/20 shrink-0">
              <img
                src="/boss_social_logo.png"
                alt="Boss Social App Logo"
                className="w-full h-full rounded-[10px] object-cover bg-[#0B1221]"
              />
            </div>
            <span className="text-sm sm:text-base font-extrabold tracking-tight bg-gradient-to-r from-amber-300 via-emerald-300 to-emerald-400 bg-clip-text text-transparent whitespace-nowrap">
              Boss Social App
            </span>
          </button>

          {/* Desktop Navigation Tabs */}
          <nav className="hidden md:flex items-center gap-1.5">
            {navItems.map(({ id, label, Icon }) => {
              const active = currentTab === id;
              const badgeCount = id === 'ESCROW' ? escrowLive.totalAttentionCount : 0;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setCurrentTab(id)}
                  className={`relative inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-emerald-400 text-[#020617] font-extrabold shadow-sm shadow-emerald-500/20'
                      : 'text-slate-300 hover:text-white hover:bg-white/[0.06]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {id === 'ESCROW'
                      ? 'Buy & Sell (Escrow)'
                      : id === 'AUCTIONS'
                        ? 'Win Gifts (Boli)'
                        : label}
                  </span>
                  {badgeCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-red-500 text-white text-[9px] font-black leading-none animate-pulse">
                      {badgeCount > 99 ? '99+' : badgeCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Center Stack: Circular Refresh Button Above Pakistani Rs. 5,000 Note Badge */}
          <div className="flex flex-col items-center justify-center gap-1 shrink-0">
            <button
              type="button"
              disabled={isCheckingUpdates}
              onClick={() => void handleCheckUpdatesManual()}
              className="w-8 h-8 rounded-full p-[1.5px] bg-gradient-to-br from-emerald-400/80 via-teal-400/60 to-amber-400/80 shadow-md hover:scale-105 transition cursor-pointer disabled:opacity-60 shrink-0 flex items-center justify-center"
              title={`OTA Live Sync • Version ${releaseLinks.version || APP_VERSION}`}
              aria-label="Refresh and check for live updates"
            >
              <span className="w-full h-full rounded-full bg-[#0F172A] hover:bg-[#1E293B] flex items-center justify-center transition">
                <RefreshCw
                  className={`w-3.5 h-3.5 text-emerald-300 ${isCheckingUpdates ? 'animate-spin' : ''}`}
                />
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setCurrentTab('WALLET');
                if (isWalletWithdrawUnlocked(earn.walletState)) {
                  earn.openWithdrawalSheet();
                }
              }}
              className="inline-flex items-center justify-center gap-1 rounded-full bg-gradient-to-r from-[#3D0A19] via-[#541024] to-[#340815] hover:from-[#4F0E21] hover:to-[#420B1B] border border-amber-400/55 px-2 py-0.5 text-[11px] font-extrabold font-mono text-amber-200 tabular-nums leading-none shadow-sm shadow-rose-950/60 transition whitespace-nowrap cursor-pointer"
              title="Open Wallet & PKR Balance"
            >
              {/* Authentic Mini Pakistani Rs. 5,000 Maroon & Gold Banknote SVG */}
              <svg
                viewBox="0 0 36 20"
                className="w-6 h-3.5 shrink-0 rounded-[2px] shadow-xs"
                aria-hidden="true"
              >
                <defs>
                  <linearGradient id="pkr5000Grad" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#4A0D1E" />
                    <stop offset="48%" stopColor="#831B36" />
                    <stop offset="100%" stopColor="#5C1226" />
                  </linearGradient>
                  <linearGradient id="pkr5000Gold" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#FEF08A" />
                    <stop offset="50%" stopColor="#F59E0B" />
                    <stop offset="100%" stopColor="#FDE68A" />
                  </linearGradient>
                </defs>
                {/* Maroon/crimson banknote base */}
                <rect x="0.5" y="0.5" width="35" height="19" rx="2" fill="url(#pkr5000Grad)" stroke="#F5D076" strokeWidth="0.9" />
                {/* Subtle inner filigree border */}
                <rect x="2.2" y="2.2" width="31.6" height="15.6" rx="1" fill="none" stroke="#FDE68A" strokeOpacity="0.45" strokeWidth="0.45" />
                {/* Left guilloche pale-gold panel */}
                <rect x="2.8" y="2.8" width="6.2" height="14.4" rx="0.5" fill="#FDE68A" fillOpacity="0.16" />
                {/* Crescent watermark accent */}
                <circle cx="5.9" cy="10" r="2.2" fill="#FDE68A" fillOpacity="0.35" />
                <circle cx="6.7" cy="9.6" r="1.7" fill="#68142A" />
                {/* Vertical metallic gold security thread */}
                <line x1="12.2" y1="1.2" x2="12.2" y2="18.8" stroke="url(#pkr5000Gold)" strokeWidth="0.9" strokeDasharray="2 1" />
                {/* Right portrait vignette silhouette (Quaid-style oval) */}
                <ellipse cx="29.4" cy="10.2" rx="3.4" ry="5.1" fill="#320713" fillOpacity="0.55" stroke="#F5D076" strokeOpacity="0.45" strokeWidth="0.4" />
                <circle cx="29.4" cy="8.1" r="1.45" fill="#FDE68A" fillOpacity="0.7" />
                <path d="M26.9 13.7 C27.2 11.4, 31.6 11.4, 31.9 13.7 Z" fill="#FDE68A" fillOpacity="0.58" />
                {/* Center denomination 5000 in crisp gold */}
                <text
                  x="19.6"
                  y="11.9"
                  textAnchor="middle"
                  fill="#FEF08A"
                  fontSize="5.4"
                  fontWeight="900"
                  fontFamily="ui-monospace, SFMono-Regular, monospace"
                  letterSpacing="-0.3"
                >
                  5000
                </text>
                {/* Tiny corner gold accent bar */}
                <rect x="14.2" y="4.2" width="10.6" height="1" rx="0.5" fill="#FBBF24" fillOpacity="0.7" />
                <rect x="15.4" y="14.6" width="8.2" height="0.85" rx="0.4" fill="#FBBF24" fillOpacity="0.55" />
              </svg>
              <span className="whitespace-nowrap">
                {formatPkr(earn.walletState.balancePkr).replace(/^Rs\.\s*/, 'PKR ')}
              </span>
            </button>
          </div>

          {/* Right Side Stack: Profile Avatar Circle Above Role Badge */}
          <button
            type="button"
            onClick={() => setCurrentTab('PROFILE')}
            title={`${activeSession.displayName} • ${currentUserRoleBadge.label}`}
            aria-label="User Profile"
            className="flex flex-col items-center justify-center gap-1 shrink-0 cursor-pointer group"
          >
            <span className="w-8 h-8 rounded-full p-[1.5px] bg-gradient-to-br from-amber-400 to-emerald-400 shadow-md group-hover:scale-105 transition shrink-0 flex items-center justify-center">
              {userPhotoUrl ? (
                <img
                  src={userPhotoUrl}
                  alt={activeSession.displayName}
                  referrerPolicy="no-referrer"
                  className="w-full h-full rounded-full object-cover bg-[#0B1221]"
                />
              ) : (
                <span className="w-full h-full rounded-full bg-[#0B1221] text-emerald-300 font-extrabold text-xs flex items-center justify-center">
                  {userInitial}
                </span>
              )}
            </span>
            <span
              className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[9px] font-black uppercase leading-none tracking-tight whitespace-nowrap ${currentUserRoleBadge.badgeClass}`}
            >
              {currentUserRoleBadge.key === 'VIP_BUYER' ||
              currentUserRoleBadge.key === 'VIP_BUYER_EARNER'
                ? '💎 VIP BUYER'
                : currentUserRoleBadge.shortLabel}
            </span>
          </button>
        </div>
      </header>

      {/* Compact 5-Tab Top Sub-Menu Strip directly below main header */}
      <div className="bg-[#050A14]/95 border-b border-white/[0.07]">
        <div
          data-drag-scroll="x"
          className="max-w-7xl mx-auto px-2.5 sm:px-6 py-1.5 flex items-center justify-start sm:justify-center gap-1.5 overflow-x-auto select-none"
        >
          {(
            [
              { id: 'PROFILE' as const, label: '👤 Profile' },
              { id: 'WALLET' as const, label: '💳 Wallet' },
              { id: 'DOWNLOAD' as const, label: '📲 App Download' },
              { id: 'RULES' as const, label: '📜 Rules' },
              { id: 'SUPPORT' as const, label: '🎧 Support' },
            ] as const
          ).map((sub) => {
            const active = currentTab === sub.id;
            return (
              <button
                key={sub.id}
                type="button"
                onClick={() => setCurrentTab(sub.id)}
                className={`shrink-0 px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold border transition whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-emerald-400 text-[#020617] border-emerald-300 shadow-sm shadow-emerald-500/20'
                    : 'bg-[#0B1221] text-slate-300 border-white/[0.08] hover:border-emerald-400/40 hover:text-white'
                }`}
              >
                {sub.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 py-3 sm:py-4 space-y-3 pb-24 md:pb-8">
        {/* Live Admin Announcement Banner */}
        {activeAnnouncement && activeAnnouncement.active && activeAnnouncement.message && (
          <div
            className={`rounded-2xl border px-4 py-3 flex items-start gap-3 shadow-lg ${announcementStyleClasses}`}
          >
            <Megaphone className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1">
              {activeAnnouncement.title && (
                <p className="text-xs font-extrabold tracking-tight">{activeAnnouncement.title}</p>
              )}
              <p className="text-xs opacity-95 leading-relaxed">{activeAnnouncement.message}</p>
            </div>
          </div>
        )}

        {/* Suspended Warning Banner */}
        {isSuspended && (
          <div className="rounded-2xl bg-red-500/15 border border-red-400/60 p-4 flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-extrabold text-red-300">Account Suspended</p>
              <p className="text-xs text-red-200 mt-0.5">
                Tasks, campaigns aur payouts temporarily block hain.{' '}
                <a
                  href={normalizeExternalUrl(earn.supportInfo.whatsappUrl) || '#'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline font-bold text-white"
                >
                  Join Official WhatsApp Support
                </a>{' '}
                ({earn.supportInfo.email})
              </p>
            </div>
          </div>
        )}

        {(currentTab === 'EARN' || currentTab === 'TEAM' || currentTab === 'WALLET') && (
          <EarnDashboard
            sectionMode={
              currentTab === 'TEAM'
                ? 'TEAM'
                : currentTab === 'WALLET'
                  ? 'WALLET'
                  : 'EARN'
            }
            tasks={earn.tasks}
            activeBannerAds={earn.activeBannerAds}
            selectedCategory={earn.selectedCategory}
            onSelectCategory={earn.setSelectedCategory}
            walletState={earn.walletState}
            activeTask={earn.activeTask}
            pricingMap={earn.pricingMap}
            hasLaunchedExternalLink={earn.hasLaunchedExternalLink}
            onMarkExternalLinkOpened={() => earn.setHasLaunchedExternalLink(true)}
            verificationError={earn.verificationError}
            onClearVerificationError={() => earn.setVerificationError(null)}
            showWithdrawalDialog={earn.showWithdrawalDialog}
            onCloseWithdrawalDialog={() => earn.setShowWithdrawalDialog(false)}
            onStartTask={earn.startTask}
            onCancelTask={earn.cancelActiveTask}
            onVerifyAndCompleteTask={earn.verifyAndCompleteTask}
            onApplyUnfollowPenalty={earn.applyUnfollowPenalty}
            onOpenWithdrawalSheet={earn.openWithdrawalSheet}
            onOpenDepositModal={() => setShowDepositModal(true)}
            walletDeposits={userWalletDeposits}
            voucherMaxDiscountPct={earn.platformSettings.voucherMaxDiscountPct}
            promo10kBonusEnabled={earn.platformSettings.promo10kBonusEnabled}
            promo10kThresholdPKR={earn.platformSettings.promo10kThresholdPKR}
            promo10kRewardPKR={earn.platformSettings.promo10kRewardPKR}
            promo10kExpiresAt={earn.platformSettings.promo10kExpiresAt}
            isStaffOrPartner={isStaffOrPartner}
            referralSignupBonusPKR={earn.platformSettings.referralSignupBonusPKR}
            normalTaskRefPercent={earn.platformSettings.normalTaskRefPercent}
            adminTaskRefPercent={earn.platformSettings.adminTaskRefPercent}
            normalCampaignRefPercent={earn.platformSettings.normalCampaignRefPercent}
            adminCampaignRefPercent={earn.platformSettings.adminCampaignRefPercent}
            normalAuctionRefPercent={earn.platformSettings.normalAuctionRefPercent}
            adminAuctionRefPercent={earn.platformSettings.adminAuctionRefPercent}
            normalEscrowRefPercent={earn.platformSettings.normalEscrowRefPercent}
            adminEscrowRefPercent={earn.platformSettings.adminEscrowRefPercent}
            goldenCardConfig={earn.platformSettings.goldenCardConfig}
            onInitiateWithdrawal={earn.initiateWithdrawal}
            onNavigateToPromote={() => setCurrentTab('PROMOTE')}
            onNotify={showToast}
            autoPlayNext={earn.autoPlayNext}
            onToggleAutoPlay={earn.setAutoPlayNext}
            onSkipTask={earn.skipToNextTask}
          />
        )}

        {currentTab === 'PROMOTE' && (
          <Suspense fallback={<LazyScreenFallback />}>
            <CreateCampaignScreen
              campaigns={promote.campaigns}
              selectedPlatformGroup={promote.selectedPlatformGroup}
              onSelectPlatformGroup={promote.setSelectedPlatformGroup}
              selectedType={promote.selectedType}
              onSelectType={promote.selectCampaignType}
              watchDurationSeconds={promote.watchDurationSeconds}
              onSelectWatchDuration={promote.selectWatchDuration}
              resolvePlan={promote.resolvePlan}
              activePlanConfig={promote.activePlanConfig}
              targetUrl={promote.targetUrl}
              onTargetUrlChange={promote.setTargetUrl}
              onTargetUrlPaste={promote.handleTargetUrlPaste}
              targetUrls={promote.targetUrls}
              onTargetUrlAtChange={promote.updateTargetUrlAt}
              onAddTargetUrl={promote.addTargetUrlInput}
              onRemoveTargetUrl={promote.removeTargetUrlInput}
              targetCount={promote.targetCount}
              targetCountString={promote.targetCountString}
              onTargetCountStringChange={promote.onTargetCountStringChanged}
              onSliderQuantityChange={promote.onSliderQuantityChanged}
              onAddCountPreset={promote.addCountPreset}
              isBoosted={promote.isBoosted}
              onBoostedChange={promote.setIsBoosted}
              subtotalPrice={promote.subtotalPrice}
              taxPrice={promote.taxPrice}
              boostFee={promote.boostFee}
              totalPrice={promote.totalPrice}
              goldenCardStatus={goldenCardStatus}
              goldenCardConfig={earn.platformSettings.goldenCardConfig}
              goldenCardDiscount={promote.goldenCardDiscount}
              returnVoucherBalancePkr={earn.walletState.returnVoucherBalancePKR}
              voucherMaxDiscountPct={earn.platformSettings.voucherMaxDiscountPct}
              voucherDiscount={promote.voucherDiscount}
              applyReturnVoucher={promote.applyReturnVoucher}
              onToggleReturnVoucher={promote.setApplyReturnVoucher}
              walletBalancePkr={earn.walletState.balancePkr}
              depositBalancePkr={depositBalancePkr}
              allowEarningsPromotion={earn.platformSettings.allowEarningsPromotion}
              showPaymentDialog={promote.showPaymentDialog}
              onOpenPaymentModal={promote.openPaymentModal}
              onClosePaymentModal={promote.closePaymentModal}
              onSubmitOrder={promote.submitCampaignOrder}
              autoApprovalState={promote.autoApprovalState}
              onDismissAutoApproval={promote.dismissAutoApprovalDialog}
              isSuspended={promote.isSuspended}
              gateways={earn.platformSettings.gateways}
              freeMonetizationEnabled={effectiveFreeMonetization}
              freePackageLimit={isOwner ? undefined : earn.freePackageLimit}
              hiddenServices={earn.platformSettings.hiddenServices}
              onNotify={showToast}
            />
          </Suspense>
        )}

        {currentTab === 'AUCTIONS' &&
          (isOwner ||
            (earn.platformSettings.auctionsEnabled !== false &&
              earn.platformSettings.featureFlags.auctions !== false &&
              !hiddenSet.has('auctions') &&
              !hiddenSet.has('boli') &&
              !hiddenSet.has('win_gifts'))) && (
          <Suspense fallback={<LazyScreenFallback />}>
            <WinGiftsAuctionScreen
              currentUid={activeSession.uid}
              currentUserName={activeSession.displayName}
              currentUserEmail={activeSession.email}
              isFirebaseUser={activeSession.isFirebaseUser}
              isSuspended={isSuspended}
              walletBalancePkr={earn.walletState.balancePkr}
              returnVoucherBalancePkr={earn.walletState.returnVoucherBalancePKR}
              voucherMaxDiscountPct={earn.platformSettings.voucherMaxDiscountPct}
              goldenCardStatus={goldenCardStatus}
              goldenCardConfig={earn.platformSettings.goldenCardConfig}
              onOpenAddFunds={() => setShowDepositModal(true)}
              onNavigateToPromote={() => setCurrentTab('PROMOTE')}
              onNotify={showToast}
            />
          </Suspense>
        )}

        {currentTab === 'ESCROW' &&
          (isOwner ||
            (earn.platformSettings.escrowEnabled !== false &&
              earn.platformSettings.featureFlags.escrow !== false &&
              !hiddenSet.has('escrow'))) && (
          <Suspense fallback={<LazyScreenFallback />}>
            <EscrowMarketplaceScreen
              currentUid={activeSession.uid}
              currentUserName={activeSession.displayName}
              currentUserEmail={activeSession.email}
              isFirebaseUser={activeSession.isFirebaseUser}
              isOwner={isOwner}
              isAdmin={isAdmin}
              ownerEmails={earn.platformSettings.ownerEmails}
              currentUserRoleBadge={currentUserRoleBadge}
              isSuspended={isSuspended}
              availableBalancePkr={earn.walletState.balancePkr}
              gateways={earn.platformSettings.gateways}
              buyerFeePct={earn.platformSettings.escrowBuyerFeePct}
              sellerFeePct={earn.platformSettings.escrowSellerFeePct}
              goldenCardStatus={goldenCardStatus}
              goldenCardConfig={earn.platformSettings.goldenCardConfig}
              sharedListings={
                activeSession.isFirebaseUser && isSessionUnlocked
                  ? escrowLive.listings
                  : undefined
              }
              sharedDeals={
                activeSession.isFirebaseUser && isSessionUnlocked
                  ? escrowLive.deals
                  : undefined
              }
              sharedInquiries={
                activeSession.isFirebaseUser && isSessionUnlocked
                  ? escrowLive.inquiries
                  : undefined
              }
              sharedNotifications={
                activeSession.isFirebaseUser && isSessionUnlocked
                  ? escrowLive.notifications
                  : undefined
              }
              seenInquiryAtMap={escrowLive.seenInquiryAtMap}
              clearedInquiryAtMap={escrowLive.clearedInquiryAtMap}
              onMarkInquirySeen={escrowLive.markInquirySeen}
              onClearInquiryChat={escrowLive.clearInquiryChat}
              onMarkDealNotificationsSeen={escrowLive.markDealNotificationsSeenLocal}
              onNotify={showToast}
            />
          </Suspense>
        )}

        {(currentTab === 'PROFILE' ||
          currentTab === 'DOWNLOAD' ||
          currentTab === 'RULES' ||
          currentTab === 'SUPPORT') && (
          <Suspense fallback={<LazyScreenFallback />}>
            <SupportHubScreen
              viewSection={currentTab}
              supportInfo={earn.supportInfo}
              gateways={earn.platformSettings.gateways}
              isOwner={isOwner}
              isAdmin={isAdmin}
              roleBadge={currentUserRoleBadge}
              userId={activeSession.userId}
              userName={activeSession.displayName}
              userEmail={activeSession.email}
              kycProfile={savedKyc}
              isGoogleCloudVerified={activeSession.isFirebaseUser}
              releaseLinks={releaseLinks}
              goldenCardConfig={earn.platformSettings.goldenCardConfig}
              onCheckUpdates={handleCheckUpdatesManual}
              isCheckingUpdates={isCheckingUpdates}
              onSignOut={() => void handleSignOut({ hardDisconnect: false })}
              onDeleteAccount={() =>
                void handleSignOut({ hardDisconnect: true, deleteAccount: true })
              }
              onNotify={showToast}
            />
          </Suspense>
        )}
        {showDepositModal && (
          <Suspense fallback={<LazyScreenFallback />}>
            <WalletDepositModal
              bankDetails={earn.platformSettings.bankDetails}
              gateways={earn.platformSettings.gateways}
              userName={activeSession.displayName}
              userEmail={activeSession.email}
              isFirebaseUser={activeSession.isFirebaseUser}
              onDismiss={() => setShowDepositModal(false)}
              onNotify={showToast}
            />
          </Suspense>
        )}
      </main>

      {/* Mobile-First Fixed Bottom Navigation Bar */}
      <nav
        aria-label="Mobile Primary Navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#070D19]/95 backdrop-blur-xl border-t border-white/[0.09] pb-[env(safe-area-inset-bottom)] shadow-2xl"
      >
        <div className={`grid h-16 px-1 ${navItems.length >= 5 ? 'grid-cols-5' : 'grid-cols-4'}`}>
          {navItems.map(({ id, label, Icon }) => {
            const active = currentTab === id;
            const badgeCount = id === 'ESCROW' ? escrowLive.totalAttentionCount : 0;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setCurrentTab(id)}
                className={`relative min-h-[44px] flex flex-col items-center justify-center gap-1 px-1 transition-colors cursor-pointer ${
                  active ? 'text-emerald-400' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {active && (
                  <span className="absolute top-0 w-8 h-0.5 rounded-full bg-gradient-to-r from-amber-400 to-emerald-400" />
                )}
                {badgeCount > 0 && (
                  <span className="absolute top-1.5 right-3 px-1.5 py-0.5 rounded-full bg-red-500 text-white text-[9px] font-black leading-none animate-pulse">
                    {badgeCount > 99 ? '99+' : badgeCount}
                  </span>
                )}
                <Icon className="w-5 h-5 shrink-0" />
                <span className="text-[10px] font-bold tracking-tight whitespace-nowrap truncate max-w-full">
                  {label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Optional New User Referral Modal */}
      {showNewUserReferralModal && activeSession && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl bg-[#0F172A] border border-emerald-400/50 p-5 shadow-2xl space-y-4 text-slate-100">
            <div className="text-center space-y-1.5">
              <div className="w-12 h-12 rounded-xl bg-emerald-400/10 border border-emerald-400/30 flex items-center justify-center mx-auto text-emerald-400">
                <Users className="w-6 h-6" />
              </div>
              <h3 className="text-base font-extrabold text-white">Have a Referral Code?</h3>
              <p className="text-xs text-slate-400">
                Agar aapko kisi dost ya inviter ne invite kiya hai, toh unka referral code yahan enter karein (optional).
              </p>
            </div>

            <input
              type="text"
              value={modalReferralCodeInput}
              onChange={(e) => setModalReferralCodeInput(e.target.value)}
              placeholder="e.g. BOSS-1234"
              className="w-full h-11 px-3.5 rounded-xl bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-xs font-mono font-extrabold text-emerald-300 uppercase text-center placeholder:text-slate-500"
            />

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  storage.setDismissedReferralModal(activeSession.uid);
                  setShowNewUserReferralModal(false);
                }}
                className="h-10 rounded-xl bg-[#1E293B] hover:bg-[#334155] text-slate-300 font-bold text-xs transition cursor-pointer"
              >
                Skip
              </button>
              <button
                type="button"
                disabled={!modalReferralCodeInput.trim()}
                onClick={async () => {
                  const raw = modalReferralCodeInput.trim();
                  if (!raw || !activeSession?.uid) return;
                  try {
                    const res = await fsService.bindUserReferralInviter({
                      refereeUid: activeSession.uid,
                      refereeName: activeSession.displayName,
                      refereeEmail: activeSession.email,
                      rawReferralCode: raw,
                    });
                    if (res.success) {
                      storage.setDismissedReferralModal(activeSession.uid);
                      setShowNewUserReferralModal(false);
                      showToast(res.message || 'Referral code applied successfully!');
                    } else {
                      showToast(res.message || 'Invalid referral code.');
                    }
                  } catch {
                    showToast('Failed to apply referral code.');
                  }
                }}
                className="h-10 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 text-[#020617] font-extrabold text-xs transition cursor-pointer"
              >
                Apply Code
              </button>
            </div>
          </div>
        </div>
      )}

      {/* App Information Modal */}
      {showInfoModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-[#0F172A] border border-[#334155] p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <img
                  src="/boss_social_logo.png"
                  alt="Boss Social Logo"
                  className="w-8 h-8 rounded-lg border border-emerald-400/40"
                />
                <h2 className="text-base font-extrabold text-white">
                  Boss Social • Master Plan V3 &amp; Anti-Scam Policies
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowInfoModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#1E293B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <ul className="space-y-2 text-xs text-slate-300 leading-relaxed">
              <li>• <strong className="text-white">Zero-Tolerance Policy:</strong> Illegal, hacked, stolen, counterfeit, weapon, drug, or fraudulent items/accounts are strictly prohibited (permanent ban &amp; fund freeze).</li>
              <li>• <strong className="text-white">Promote Panel:</strong> All 21 organic services (including Trustpilot 5-Star Reviews) with live admin rates, dynamic tax, and optional Rs. 150 Boost Ad.</li>
              <li>• <strong className="text-white">Earner Wallet:</strong> Kam az kam Rs. 200 ka campaign purchase &amp; Admin approval pehle withdraw ko hamesha ke liye unlock karta hai; phir minimum Rs. 100 balance par 24H timer ke sath withdraw kar sakte hain.</li>
              <li>• <strong className="text-white">Anti-Fraud:</strong> 1 User = 1 Task, Web Crypto SHA-256 duplicate screenshot blocker, video skip/mute timer reset, and Rs. 50.00 unfollow/unsubscribe fine.</li>
              <li>• <strong className="text-white">Official Receiving Accounts:</strong> Payment screen aur Support Hub mein live Admin-synced bank details check karein.</li>
              <li>• <strong className="text-white">Support:</strong>{' '}
                <a
                  href={normalizeExternalUrl(earn.supportInfo.whatsappUrl) || '#'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-emerald-400 underline font-semibold"
                >
                  Join Official WhatsApp Support
                </a>{' '}
                • {earn.supportInfo.email}
              </li>
            </ul>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setShowInfoModal(false)}
                className="rounded-xl bg-emerald-400 hover:bg-emerald-300 text-[#020617] font-extrabold text-xs px-4 py-2 cursor-pointer"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Unified Toast Banner (offset above mobile bottom nav) */}
      {uiToast && (
        <div className="fixed bottom-20 left-3 right-3 sm:left-auto sm:bottom-20 md:bottom-5 sm:right-5 z-50 sm:max-w-sm rounded-xl bg-[#0B1221] border border-emerald-400/60 px-4 py-3 shadow-2xl flex items-center gap-2.5 text-xs font-semibold text-white">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="flex-1">{uiToast}</span>
          <button
            type="button"
            onClick={() => setUiToast(null)}
            className="text-slate-400 hover:text-white cursor-pointer"
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};

export default App;
