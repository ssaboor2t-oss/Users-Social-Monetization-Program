import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  Briefcase,
  CheckCircle2,
  Fingerprint,
  Headphones,
  Info,
  Loader2,
  Lock,
  Megaphone,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from './context/AuthContext';
import {
  AuthType,
  BackendAuthSession,
  KycRegistrationData,
  UserProfile,
} from './types/models';
import { formatPkr } from './utils/crypto';
import * as storage from './utils/storage';
import * as adminApi from './services/adminApi';
import * as fsService from './services/firestoreService';
import { useEarnDashboard } from './hooks/useEarnDashboard';
import { useClientCampaigns } from './hooks/useClientCampaigns';
import { AuthScreen } from './components/AuthScreen';
import { EarnDashboard } from './components/EarnDashboard';
import { CreateCampaignScreen } from './components/CreateCampaignScreen';
import { SupportHubScreen } from './components/SupportHubScreen';
import { SecurityLockModal } from './components/SecurityLockModal';

type AppTab = 'EARN' | 'PROMOTE' | 'SUPPORT';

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

  const { firebaseUser, isAuthLoading, signInWithGooglePopup, signOutFirebase } = useAuth();
  const [backendSession, setBackendSession] = useState<BackendAuthSession | null>(() => {
    const saved = storage.getBackendAuthSession();
    if (saved) {
      adminApi.setApiBearerToken(saved.token);
    }
    return saved;
  });
  const [guestProfile, setGuestProfile] = useState<UserProfile | null>(() => {
    const saved = storage.getUser();
    return saved && saved.authType === AuthType.GUEST ? saved : null;
  });

  const initialUid =
    firebaseUser?.uid ||
    backendSession?.ownerUid ||
    backendSession?.userId ||
    guestProfile?.userId ||
    null;

  const [isSessionUnlocked, setIsSessionUnlocked] = useState<boolean>(() => {
    if (!initialUid) return false;
    return !storage.isQuickLockConfigured(initialUid);
  });

  const [pendingKycData, setPendingKycData] = useState<KycRegistrationData | null>(null);
  const [currentTab, setCurrentTab] = useState<AppTab>('EARN');
  const [showSecurityModal, setShowSecurityModal] = useState(false);
  const [showInfoModal, setShowInfoModal] = useState(false);
  const [uiToast, setUiToast] = useState<string | null>(null);

  // Unlock app cleanly once persisted Firebase Auth session restores
  useEffect(() => {
    if (firebaseUser) {
      setGuestProfile(null);
      setIsSessionUnlocked(true);
    }
  }, [firebaseUser]);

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
          const resolvedUid = u.ownerUid || u.userId;
          const refreshed: BackendAuthSession = {
            token: savedToken,
            userId: u.userId || resolvedUid,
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
          if (!isAuthLoading && !firebaseUser) {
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
    if (firebaseUser) {
      const uid = firebaseUser.uid;
      const savedKyc = storage.getUserKycProfile(uid);
      return {
        uid,
        userId: backendSession?.userId || uid,
        email: firebaseUser.email || backendSession?.email || '',
        displayName:
          savedKyc?.fullName ||
          firebaseUser.displayName ||
          backendSession?.name ||
          firebaseUser.email?.split('@')[0] ||
          'Boss Member',
        bearerToken: backendSession?.token || storage.getSavedTokenForUid(uid),
        isFirebaseUser: true,
        isDemoGuest: false,
      };
    }
    if (backendSession) {
      const uid = backendSession.ownerUid || backendSession.userId;
      const savedKyc = storage.getUserKycProfile(uid);
      return {
        uid,
        userId: backendSession.userId || uid,
        email: backendSession.email,
        displayName:
          savedKyc?.fullName ||
          backendSession.name ||
          backendSession.email.split('@')[0] ||
          'Boss Member',
        bearerToken: backendSession.token,
        isFirebaseUser: false,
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
    return null;
  }, [firebaseUser, backendSession, guestProfile]);

  useEffect(() => {
    adminApi.setApiBearerToken(activeSession?.bearerToken || null);
  }, [activeSession?.bearerToken]);

  const lastSyncedAccountUidRef = useRef<string | null>(null);

  // Sync Firebase user profile & pending KYC to Firestore once per uid
  useEffect(() => {
    if (!activeSession || !activeSession.isFirebaseUser) {
      lastSyncedAccountUidRef.current = null;
      return;
    }
    if (lastSyncedAccountUidRef.current !== activeSession.uid) {
      lastSyncedAccountUidRef.current = activeSession.uid;
      void fsService.upsertUserAccount({
        email: activeSession.email,
        name: activeSession.displayName,
        accountType: 'both',
        authProvider: 'google',
      });
    }

    if (pendingKycData) {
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
  }, [activeSession, pendingKycData, deviceId]);

  const showToast = (msg: string) => {
    setUiToast(msg);
  };

  useEffect(() => {
    if (!uiToast) return;
    const t = window.setTimeout(() => setUiToast(null), 4000);
    return () => window.clearTimeout(t);
  }, [uiToast]);

  // Hooks (passing null userId when guest/demo or unauthenticated)
  const effectiveUserId = activeSession && !activeSession.isDemoGuest ? activeSession.userId : null;

  const earn = useEarnDashboard({
    userId: effectiveUserId,
    userName: activeSession?.displayName ?? null,
    userEmail: activeSession?.email ?? null,
    deviceId,
    isFirebaseUser: Boolean(activeSession?.isFirebaseUser),
  });

  const promote = useClientCampaigns({
    userId: effectiveUserId,
    userName: activeSession?.displayName ?? null,
    userEmail: activeSession?.email ?? null,
    deviceId,
    isFirebaseUser: Boolean(activeSession?.isFirebaseUser),
  });

  const {
    syncWithClientCampaigns,
    toastMessage: earnToastMessage,
    clearToast: clearEarnToast,
  } = earn;
  useEffect(() => {
    syncWithClientCampaigns(promote.campaigns);
  }, [promote.campaigns, syncWithClientCampaigns]);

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

  // Offer quick-lock setup once after first real login
  useEffect(() => {
    if (
      activeSession &&
      !activeSession.isDemoGuest &&
      isSessionUnlocked &&
      !storage.isQuickLockConfigured(activeSession.uid) &&
      !storage.hasShownSecurityPrompt(activeSession.uid)
    ) {
      storage.markSecurityPromptShown(activeSession.uid);
      setShowSecurityModal(true);
    }
  }, [activeSession, isSessionUnlocked]);

  const handleSignOut = async () => {
    adminApi.setApiBearerToken(null);
    storage.clearBackendAuthSession();
    storage.clearUser();
    setBackendSession(null);
    setGuestProfile(null);
    setIsSessionUnlocked(false);
    try {
      await signOutFirebase();
    } catch {
      // ignore if not signed into firebase
    }
  };

  const handleLinkGoogle = async () => {
    try {
      const cred = await signInWithGooglePopup();
      if (cred.user) {
        const fbUser = cred.user;
        try {
          const idToken = await fbUser.getIdToken();
          const apiAuth = await adminApi.verifyGoogleSignIn({
            idToken,
            email: fbUser.email || activeSession?.email || '',
            name: fbUser.displayName || activeSession?.displayName || 'Boss Member',
            firebaseUid: fbUser.uid,
            photoUrl: fbUser.photoURL,
            emailVerified: fbUser.emailVerified,
          });
          if (apiAuth.token) {
            const syncedSession: BackendAuthSession = {
              token: apiAuth.token,
              userId: apiAuth.user?.userId || fbUser.uid,
              ownerUid: apiAuth.user?.ownerUid || fbUser.uid,
              email: fbUser.email || activeSession?.email || '',
              name: fbUser.displayName || activeSession?.displayName || 'Boss Member',
              role: apiAuth.user?.role || 'member',
              emailVerified: fbUser.emailVerified,
            };
            adminApi.setApiBearerToken(apiAuth.token);
            storage.saveBackendAuthSession(syncedSession);
            setBackendSession(syncedSession);
          }
        } catch {
          // Optional backend sync; Firebase Auth still succeeds
        }
        setGuestProfile(null);
        showToast(`Google Cloud Sync enabled for ${fbUser.email || activeSession?.email}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Sign-In failed';
      if (msg.includes('auth/unauthorized-domain') && typeof window !== 'undefined') {
        showToast(
          `Add "${window.location.hostname}" to Firebase Console -> Authentication -> Authorized domains (gen-lang-client-0326984109).`
        );
      } else {
        showToast(msg);
      }
    }
  };

  if (isAuthLoading) {
    return (
      <div className="min-h-[100dvh] w-full bg-[#020617] text-slate-100 flex flex-col items-center justify-center p-6 gap-4">
        <div className="w-16 h-16 rounded-2xl bg-[#0F172A] border border-emerald-400/50 flex items-center justify-center p-2 shadow-xl">
          <img
            src="/boss_social_logo.png"
            alt="Boss Social Logo"
            className="w-full h-full object-contain rounded-xl"
          />
        </div>
        <div className="flex items-center gap-2.5 text-sm font-bold text-emerald-400">
          <Loader2 className="w-5 h-5 animate-spin" />
          <span>Session Restore Ho Raha Hai...</span>
        </div>
      </div>
    );
  }

  if (!activeSession || !isSessionUnlocked) {
    return (
      <AuthScreen
        lockedUid={activeSession?.uid ?? null}
        lockedName={activeSession?.displayName ?? null}
        lockedEmail={activeSession?.email ?? null}
        onGoogleFirebaseSuccess={({ uid, name, email, kycData }) => {
          if (email) storage.mapEmailToUid(email, uid);
          if (kycData) {
            setPendingKycData(kycData);
          }
          const savedBackend = storage.getBackendAuthSession();
          if (savedBackend && (savedBackend.ownerUid === uid || savedBackend.userId === uid)) {
            setBackendSession(savedBackend);
          }
          storage.saveUser({
            userId: uid,
            name,
            identifier: email,
            authType: AuthType.GOOGLE,
            joinedTimestampMillis: Date.now(),
            referralCode: `BOSS-${uid.slice(-6).toUpperCase()}`,
            isPhoneVerified: true,
            isGoogleVerified: true,
          });
          setGuestProfile(null);
          setIsSessionUnlocked(true);
          if (kycData) {
            showToast(`ID Created & Gmail Verified! Welcome ${name}`);
          }
        }}
        onBackendAuthSuccess={async ({
          session,
          password,
          enableFingerprint,
          kycProfile,
          isNewAccount,
        }) => {
          const uid = session.ownerUid || session.userId;
          adminApi.setApiBearerToken(session.token);
          storage.saveBackendAuthSession(session);
          if (password) {
            await storage.saveSecurityPassword(uid, password);
            storage.markSecurityPromptShown(uid);
          }
          if (enableFingerprint) {
            storage.setFingerprintEnabled(uid, true);
            storage.markSecurityPromptShown(uid);
          }
          if (kycProfile) {
            storage.saveUserKycProfile(uid, kycProfile);
          }
          storage.saveUser({
            userId: session.userId || uid,
            name: session.name,
            identifier: session.email,
            authType: AuthType.GOOGLE,
            joinedTimestampMillis: Date.now(),
            referralCode: `BOSS-${uid.slice(-6).toUpperCase()}`,
            isPhoneVerified: Boolean(kycProfile?.phoneNumber),
            isGoogleVerified: session.emailVerified,
          });
          setBackendSession(session);
          setGuestProfile(null);
          setIsSessionUnlocked(true);
          if (isNewAccount) {
            showToast(`ID Created & Gmail Verified! Welcome ${session.name}`);
          }
        }}
        onQuickUnlock={() => {
          setIsSessionUnlocked(true);
        }}
        onSwitchAccount={() => {
          void handleSignOut();
        }}
        onDemoGuestLogin={(profile) => {
          const demo: UserProfile = profile || {
            userId: 'guest_preview_125',
            name: 'Demo Earner',
            identifier: 'guest@bosssocial.pk',
            authType: AuthType.GUEST,
            joinedTimestampMillis: Date.now(),
            referralCode: 'BOSS-SABOOR10',
            isPhoneVerified: false,
            isGoogleVerified: false,
          };
          storage.saveUser(demo);
          setGuestProfile(demo);
          setIsSessionUnlocked(true);
          showToast('Demo Preview active with Rs. 125 starting wallet!');
        }}
      />
    );
  }

  const savedKyc = storage.getUserKycProfile(activeSession.uid);
  const hasQuickLock = storage.isQuickLockConfigured(activeSession.uid);
  const isSuspended = earn.walletState.isSuspended || promote.isSuspended;

  return (
    <div className="min-h-[100dvh] w-full bg-[#020617] text-slate-50 flex flex-col">
      {/* Top Sticky App Header */}
      <header className="sticky top-0 z-30 bg-[#0F172A]/95 backdrop-blur-md border-b border-[#334155]">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 py-2.5 sm:py-3 flex items-center justify-between gap-2 sm:gap-3">
          {/* Brand + Active Subtitle */}
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <img
              src="/boss_social_logo.png"
              alt="Boss Social Logo"
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl border border-emerald-400/45 object-cover shrink-0 bg-[#1E293B]"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 sm:gap-2">
                <h1 className="text-sm sm:text-lg font-extrabold text-white tracking-tight truncate">
                  Boss Social
                </h1>
                <span className="px-1.5 py-0.5 rounded bg-emerald-400/15 border border-emerald-400/45 text-emerald-400 text-[9px] font-black tracking-wide shrink-0">
                  MASTER V2
                </span>
              </div>
              <p className="text-[11px] text-slate-400 truncate">
                {activeSession.email || activeSession.displayName}
              </p>
            </div>
          </div>

          {/* Right Header Controls */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setCurrentTab('EARN');
                earn.openWithdrawalSheet();
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1E293B] hover:bg-[#273549] border border-emerald-400/45 px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-extrabold text-emerald-400 tabular-nums transition-colors cursor-pointer"
              title="Open PKR Withdrawal"
            >
              <Wallet className="w-3.5 h-3.5 shrink-0" />
              <span>{formatPkr(earn.walletState.balancePkr)}</span>
            </button>

            {!activeSession.isDemoGuest && (
              <button
                type="button"
                onClick={() => setShowSecurityModal(true)}
                className="p-2 rounded-xl bg-[#1E293B] hover:bg-[#273549] border border-[#334155] text-emerald-400 transition-colors cursor-pointer"
                title="Password & Quick Lock Settings"
                aria-label="Password & Quick Lock Settings"
              >
                <Fingerprint className="w-4 h-4" />
              </button>
            )}

            {hasQuickLock && (
              <button
                type="button"
                onClick={() => setIsSessionUnlocked(false)}
                className="p-2 rounded-xl bg-[#1E293B] hover:bg-[#273549] border border-[#334155] text-amber-400 transition-colors cursor-pointer"
                title="Lock App"
                aria-label="Lock App"
              >
                <Lock className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowInfoModal(true)}
              className="p-2 rounded-xl bg-[#1E293B] hover:bg-[#273549] border border-[#334155] text-slate-300 transition-colors cursor-pointer"
              title="Master Plan V2 Overview"
              aria-label="Master Plan V2 Overview"
            >
              <Info className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Desktop & Mobile Top Segmented Tab Navigation */}
        <nav className="max-w-7xl mx-auto px-3 sm:px-6 pb-2.5 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setCurrentTab('EARN')}
            className={`flex-1 sm:flex-initial sm:min-w-[145px] flex items-center justify-center gap-1.5 sm:gap-2 rounded-xl px-2.5 sm:px-4 py-2 text-xs font-extrabold transition-colors cursor-pointer ${
              currentTab === 'EARN'
                ? 'bg-emerald-400 text-[#020617]'
                : 'bg-[#1E293B] text-slate-300 hover:text-white border border-[#334155]'
            }`}
          >
            <Briefcase className="w-4 h-4 shrink-0" />
            <span className="truncate">Earn Tasks</span>
          </button>

          <button
            type="button"
            onClick={() => setCurrentTab('PROMOTE')}
            className={`flex-1 sm:flex-initial sm:min-w-[145px] flex items-center justify-center gap-1.5 sm:gap-2 rounded-xl px-2.5 sm:px-4 py-2 text-xs font-extrabold transition-colors cursor-pointer ${
              currentTab === 'PROMOTE'
                ? 'bg-emerald-400 text-[#020617]'
                : 'bg-[#1E293B] text-slate-300 hover:text-white border border-[#334155]'
            }`}
          >
            <Megaphone className="w-4 h-4 shrink-0" />
            <span className="truncate">Promote</span>
          </button>

          <button
            type="button"
            onClick={() => setCurrentTab('SUPPORT')}
            className={`flex-1 sm:flex-initial sm:min-w-[145px] flex items-center justify-center gap-1.5 sm:gap-2 rounded-xl px-2.5 sm:px-4 py-2 text-xs font-extrabold transition-colors cursor-pointer ${
              currentTab === 'SUPPORT'
                ? 'bg-emerald-400 text-[#020617]'
                : 'bg-[#1E293B] text-slate-300 hover:text-white border border-[#334155]'
            }`}
          >
            <Headphones className="w-4 h-4 shrink-0" />
            <span className="truncate">Support</span>
          </button>
        </nav>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-4 pb-10">
        {/* Suspended Warning Banner */}
        {isSuspended && (
          <div className="rounded-2xl bg-red-500/15 border border-red-400/60 p-4 flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-extrabold text-red-300">Account Suspended</p>
              <p className="text-xs text-red-200 mt-0.5">
                Tasks, campaigns aur payouts temporarily block hain. Support se rabta karein:{' '}
                {earn.supportInfo.whatsapp} ({earn.supportInfo.email})
              </p>
            </div>
          </div>
        )}

        {/* Optional Google Cloud Sync Link Banner for OTP / Guest Users */}
        {!activeSession.isFirebaseUser && (
          <div className="rounded-2xl bg-[#0F172A] border border-amber-400/45 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-200">
              {activeSession.isDemoGuest
                ? 'Demo Guest Preview active — Link Google or create a Verified ID to save real PKR earnings & campaigns.'
                : 'Direct Firestore cloud backup ke liye Google account link karein (Optional).'}
            </p>
            <button
              type="button"
              onClick={() => void handleLinkGoogle()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#020617] font-extrabold text-xs px-3 py-1.5 transition-colors cursor-pointer"
            >
              <BadgeCheck className="w-3.5 h-3.5" />
              <span>Link Google</span>
            </button>
          </div>
        )}

        {currentTab === 'EARN' && (
          <EarnDashboard
            tasks={earn.tasks}
            activeBannerAds={earn.activeBannerAds}
            selectedCategory={earn.selectedCategory}
            onSelectCategory={earn.setSelectedCategory}
            walletState={earn.walletState}
            activeTask={earn.activeTask}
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
            onInitiateWithdrawal={earn.initiateWithdrawal}
            onNavigateToPromote={() => setCurrentTab('PROMOTE')}
            onDemoSimulateReferral={earn.demoSimulateQualifiedReferral}
            onDemoAddFunds={earn.demoAddFunds}
            onDemoReset={earn.demoResetAll}
            onDemoFastForward={earn.demoFastForwardTimer}
            onNotify={showToast}
          />
        )}

        {currentTab === 'PROMOTE' && (
          <CreateCampaignScreen
            campaigns={promote.campaigns}
            selectedPlatformGroup={promote.selectedPlatformGroup}
            onSelectPlatformGroup={promote.setSelectedPlatformGroup}
            selectedType={promote.selectedType}
            onSelectType={promote.selectCampaignType}
            resolvePlan={promote.resolvePlan}
            activePlanConfig={promote.activePlanConfig}
            targetUrl={promote.targetUrl}
            onTargetUrlChange={promote.setTargetUrl}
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
            showPaymentDialog={promote.showPaymentDialog}
            onOpenPaymentModal={promote.openPaymentModal}
            onClosePaymentModal={promote.closePaymentModal}
            onSubmitOrder={promote.submitCampaignOrder}
            autoApprovalState={promote.autoApprovalState}
            onSimulateAutoApproval={promote.simulateAutoApproval}
            onDismissAutoApproval={promote.dismissAutoApprovalDialog}
            isSuspended={promote.isSuspended}
            onNotify={showToast}
          />
        )}

        {currentTab === 'SUPPORT' && (
          <SupportHubScreen
            supportInfo={earn.supportInfo}
            userId={activeSession.userId}
            userName={activeSession.displayName}
            userEmail={activeSession.email}
            kycProfile={savedKyc}
            isGoogleCloudVerified={activeSession.isFirebaseUser}
            hasQuickLockConfigured={hasQuickLock}
            onOpenSecurityLock={() => setShowSecurityModal(true)}
            onLockSession={hasQuickLock ? () => setIsSessionUnlocked(false) : undefined}
            onLinkGoogle={!activeSession.isFirebaseUser ? () => void handleLinkGoogle() : undefined}
            onSignOut={() => void handleSignOut()}
            onNotify={showToast}
          />
        )}
      </main>

      {/* Security Lock Modal */}
      {showSecurityModal && (
        <SecurityLockModal
          userId={activeSession.uid}
          userEmail={activeSession.email || activeSession.displayName}
          onClose={() => setShowSecurityModal(false)}
          onSaved={(msg) => showToast(msg)}
        />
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
                  Boss Social • Master Plan V2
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
              <li>• <strong className="text-white">Promote Panel:</strong> All 20 organic services across 10 categories with live admin rates, dynamic tax, and optional Rs. 150 Boost Campaign Ad.</li>
              <li>• <strong className="text-white">Earner Wallet:</strong> Kam az kam Rs. 200 ka campaign purchase &amp; Admin approval pehle withdraw ko hamesha ke liye unlock karta hai; phir minimum Rs. 100 balance par 24H timer ke sath withdraw kar sakte hain.</li>
              <li>• <strong className="text-white">Earner Payouts:</strong> Har clip par minimum Rs. 1.00 aur har task ka exact 50% share.</li>
              <li>• <strong className="text-white">Anti-Fraud:</strong> 1 User = 1 Task, Web Crypto SHA-256 duplicate screenshot blocker, video skip/mute timer reset, and Rs. 50 unfollow fine.</li>
              <li>• <strong className="text-white">Locked Accounts (Syed Saboor Nawab):</strong> Easypaisa 03105524225 • Bank Islami 300800600380016 • Bank Alfalah PK63ALFH0977001008094809.</li>
              <li>• <strong className="text-white">Support:</strong> WhatsApp {earn.supportInfo.whatsapp} • {earn.supportInfo.email}</li>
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

      {/* Unified Toast Banner */}
      {uiToast && (
        <div className="fixed bottom-4 left-3 right-3 sm:left-auto sm:bottom-5 sm:right-5 z-50 sm:max-w-sm rounded-xl bg-[#0F172A] border border-emerald-400/60 px-4 py-3 shadow-2xl flex items-center gap-2.5 text-xs font-semibold text-white">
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
