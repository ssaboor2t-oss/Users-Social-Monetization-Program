import React, { Suspense, lazy, useMemo, useState } from 'react';
import { openExternalCampaignUrl } from '../utils/externalLinks';
import { normalizeExternalUrl } from '../utils/videoLinks';
import {
  ArrowDownToLine,
  BadgeCheck,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Flame,
  Gift,
  History,
  Layers,
  Link2,
  Lock,
  MapPin,
  MessageCircle,
  BellRing,
  PlayCircle,
  Plus,
  Search,
  ShieldCheck,
  SkipForward,
  Sparkles,
  Star,
  ThumbsUp,
  Ticket,
  Tv,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import {
  computeGoldenCardStatus,
  DAILY_LIMIT_GROUP_META,
  DailyLimitGroup,
  DEFAULT_GOLDEN_CARD_CONFIG,
  EarningTask,
  getQualifiedBuyersCount,
  GoldenCardConfig,
  isWalletWithdrawUnlocked,
  MASTER_MIN_WITHDRAWAL_PKR,
  PAYMENT_METHOD_META,
  PaymentMethod,
  SponsoredBannerAd,
  TASK_CATEGORY_META,
  TaskCategory,
  UserWalletState,
  WalletDeposit,
  WITHDRAWAL_LOCK_NOTICE_UR,
  WITHDRAWAL_STATUS_TITLE,
  WithdrawalStatus,
} from '../types/models';
import { RomanUrduGuideCard } from './RomanUrduGuideCard';
import { VipGoldenCard } from './VipGoldenCard';
import { resolveEffectiveTaskCategory } from '../utils/autoCategory';
import {
  formatCountdownHhMmSs,
  formatPkr,
  formatPkrFixed,
  roundPkr,
  safeNum,
} from '../utils/crypto';

const TaskActiveModal = lazy(() =>
  import('./TaskActiveModal').then((m) => ({ default: m.TaskActiveModal }))
);
const WithdrawalModal = lazy(() =>
  import('./WithdrawalModal').then((m) => ({ default: m.WithdrawalModal }))
);

const ModalSuspenseFallback: React.FC = () => (
  <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
    <div className="w-9 h-9 rounded-full border-2 border-emerald-400 border-t-transparent animate-spin" />
  </div>
);

export type EarnSectionMode = 'EARN' | 'TEAM' | 'WALLET';

interface EarnDashboardProps {
  sectionMode?: EarnSectionMode;
  tasks: EarningTask[];
  activeBannerAds?: SponsoredBannerAd[];
  selectedCategory: TaskCategory;
  onSelectCategory: (cat: TaskCategory) => void;
  walletState: UserWalletState;
  activeTask: EarningTask | null;
  pricingMap?: Record<
    string,
    {
      id: string;
      platform?: string;
      earnerRewardPKR?: number;
      userRewardPKR?: number;
      rewardPKR?: number;
      userSharePKR?: number;
      ratePerActionPKR?: number;
    }
  >;
  hasLaunchedExternalLink: boolean;
  onMarkExternalLinkOpened: () => void;
  verificationError: string | null;
  onClearVerificationError: () => void;
  showWithdrawalDialog: boolean;
  onCloseWithdrawalDialog: () => void;
  onStartTask: (task: EarningTask) => void;
  onCancelTask: () => void;
  onVerifyAndCompleteTask: (
    task: EarningTask,
    options?: {
      isInstalledOnDevice?: boolean;
      screenshotHash?: string;
      screenshotBase64?: string;
      autoDecision?: 'auto_approved' | 'pending_approval';
      autoVerified?: boolean;
      flagReason?: string;
      ocrConfidence?: number;
      ocrSummary?: string;
    }
  ) => Promise<boolean>;
  onApplyUnfollowPenalty: (taskTitle?: string) => void;
  onOpenWithdrawalSheet: () => void;
  onOpenDepositModal?: () => void;
  walletDeposits?: WalletDeposit[];
  voucherMaxDiscountPct?: number;
  promo10kBonusEnabled?: boolean;
  promo10kThresholdPKR?: number;
  promo10kRewardPKR?: number;
  promo10kExpiresAt?: string;
  isStaffOrPartner?: boolean;
  referralSignupBonusPKR?: number;
  normalTaskRefPercent?: number;
  adminTaskRefPercent?: number;
  normalCampaignRefPercent?: number;
  adminCampaignRefPercent?: number;
  normalAuctionRefPercent?: number;
  adminAuctionRefPercent?: number;
  normalEscrowRefPercent?: number;
  adminEscrowRefPercent?: number;
  goldenCardConfig?: GoldenCardConfig;
  onInitiateWithdrawal: (
    amount: number,
    method: PaymentMethod,
    accountNumber: string,
    accountTitle: string,
    bankName?: string
  ) => Promise<void>;
  onNavigateToPromote?: () => void;
  onNotify: (msg: string) => void;
  autoPlayNext?: boolean;
  onToggleAutoPlay?: (next: boolean) => void;
  onSkipTask?: (currentTaskId?: string) => void;
}

const CategoryIcon: React.FC<{ category: TaskCategory; className?: string }> = ({
  category,
  className = 'w-4 h-4',
}) => {
  switch (category) {
    case TaskCategory.YOUTUBE_VIDEO:
    case TaskCategory.YOUTUBE_SUBSCRIBE:
      return <PlayCircle className={className} />;
    case TaskCategory.TIKTOK:
      return <Tv className={className} />;
    case TaskCategory.INSTAGRAM:
    case TaskCategory.FACEBOOK:
      return <ThumbsUp className={className} />;
    case TaskCategory.GOOGLE_MAPS:
      return <MapPin className={className} />;
    case TaskCategory.GOOGLE_CTR:
      return <Search className={className} />;
    case TaskCategory.WHATSAPP:
      return <BellRing className={className} />;
    case TaskCategory.TRUSTPILOT:
      return <Star className={className} />;
    case TaskCategory.PLAY_STORE_TESTER:
    case TaskCategory.APP_DOWNLOAD:
      return <Download className={className} />;
    default:
      return <Layers className={className} />;
  }
};

const LIVE_PAYOUT_TICKER_ITEMS = [
  'Ali R. ne Rs. 1,250 Easypaisa se withdraw kiya',
  'Sara K. ne Rs. 200 package se account unlock kiya',
  'Hamza M. ne Rs. 850 JazzCash receive kiya',
  'Ayesha T. ne Rs. 2,400 Bank Alfalah withdraw kiya',
  'Usman F. ne Rs. 620 Bank Islami payout receive kiya',
  'Bilal S. ne Rs. 450 Easypaisa instant withdraw kiya',
];

function getPlatformBadgeClass(category: TaskCategory): {
  badgeClass: string;
  dotClass: string;
  label: string;
} {
  switch (category) {
    case TaskCategory.YOUTUBE_VIDEO:
    case TaskCategory.YOUTUBE_SUBSCRIBE:
      return {
        badgeClass: 'bg-red-500/15 text-red-300 border border-red-500/45',
        dotClass: 'bg-red-500',
        label: TASK_CATEGORY_META[category].titleEn,
      };
    case TaskCategory.TIKTOK:
      return {
        badgeClass: 'bg-cyan-950/90 text-cyan-300 border border-cyan-400/50',
        dotClass: 'bg-cyan-400',
        label: TASK_CATEGORY_META[category].titleEn,
      };
    case TaskCategory.INSTAGRAM:
      return {
        badgeClass: 'bg-gradient-to-r from-pink-500/20 to-purple-500/20 text-pink-300 border border-pink-400/45',
        dotClass: 'bg-pink-400',
        label: TASK_CATEGORY_META[category].titleEn,
      };
    case TaskCategory.FACEBOOK:
      return {
        badgeClass: 'bg-blue-500/15 text-blue-300 border border-blue-500/45',
        dotClass: 'bg-blue-500',
        label: TASK_CATEGORY_META[category].titleEn,
      };
    case TaskCategory.WHATSAPP:
      return {
        badgeClass: 'bg-[#25D366]/15 text-[#4ADE80] border border-[#25D366]/45',
        dotClass: 'bg-[#25D366]',
        label: TASK_CATEGORY_META[category].titleEn,
      };
    case TaskCategory.PLAY_STORE_TESTER:
    case TaskCategory.APP_DOWNLOAD:
      return {
        badgeClass: 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/40',
        dotClass: 'bg-emerald-400',
        label: TASK_CATEGORY_META[category].titleEn,
      };
    case TaskCategory.GOOGLE_MAPS:
      return {
        badgeClass: 'bg-lime-500/15 text-lime-300 border border-lime-400/40',
        dotClass: 'bg-lime-400',
        label: TASK_CATEGORY_META[category].titleEn,
      };
    case TaskCategory.GOOGLE_CTR:
      return {
        badgeClass: 'bg-sky-500/15 text-sky-300 border border-sky-400/40',
        dotClass: 'bg-sky-400',
        label: TASK_CATEGORY_META[category].titleEn,
      };
    case TaskCategory.TRUSTPILOT:
      return {
        badgeClass: 'bg-[#00B67A]/15 text-[#00B67A] border border-[#00B67A]/45',
        dotClass: 'bg-[#00B67A]',
        label: TASK_CATEGORY_META[category].titleEn,
      };
    default:
      return {
        badgeClass: 'bg-slate-700/40 text-slate-200 border border-slate-600/50',
        dotClass: 'bg-slate-400',
        label: TASK_CATEGORY_META[category].titleEn,
      };
  }
}

export const EarnDashboard: React.FC<EarnDashboardProps> = React.memo(({
  sectionMode = 'EARN',
  tasks,
  activeBannerAds = [],
  selectedCategory,
  onSelectCategory,
  walletState,
  activeTask,
  pricingMap,
  hasLaunchedExternalLink,
  onMarkExternalLinkOpened,
  verificationError,
  onClearVerificationError,
  showWithdrawalDialog,
  onCloseWithdrawalDialog,
  onStartTask,
  onCancelTask,
  onVerifyAndCompleteTask,
  onApplyUnfollowPenalty,
  onOpenWithdrawalSheet,
  onOpenDepositModal,
  walletDeposits = [],
  voucherMaxDiscountPct = 30,
  promo10kBonusEnabled = true,
  promo10kThresholdPKR = 10000,
  promo10kRewardPKR = 500,
  promo10kExpiresAt = '2027-02-07T23:59:59Z',
  isStaffOrPartner = false,
  referralSignupBonusPKR = 10,
  normalTaskRefPercent = 10,
  adminTaskRefPercent = 10,
  normalCampaignRefPercent = 10,
  adminCampaignRefPercent = 15,
  normalAuctionRefPercent = 10,
  adminAuctionRefPercent = 15,
  normalEscrowRefPercent = 0,
  adminEscrowRefPercent = 5,
  goldenCardConfig = DEFAULT_GOLDEN_CARD_CONFIG,
  onInitiateWithdrawal,
  onNavigateToPromote,
  onNotify,
  autoPlayNext = true,
  onToggleAutoPlay,
  onSkipTask,
}) => {
  const activeTaskRate = isStaffOrPartner ? adminTaskRefPercent : normalTaskRefPercent;
  const activeCampaignRate = isStaffOrPartner ? adminCampaignRefPercent : normalCampaignRefPercent;
  const activeAuctionRate = isStaffOrPartner ? adminAuctionRefPercent : normalAuctionRefPercent;
  const activeEscrowRate = isStaffOrPartner ? adminEscrowRefPercent : normalEscrowRefPercent;

  const [limitsExpanded, setLimitsExpanded] = useState(false);
  const [showAllQueuedTasks, setShowAllQueuedTasks] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [showLockTooltip, setShowLockTooltip] = useState(false);

  const goldenCardStatus = useMemo(
    () =>
      computeGoldenCardStatus(
        {
          referredUsersCount:
            walletState.referralStatus.referredUsersCount ??
            walletState.referralStatus.totalInvited,
          referredBuyersCount: walletState.referralStatus.referredBuyersCount ?? 0,
          goldenCardTier: walletState.referralStatus.goldenCardTier,
          goldenCardDiscountPct: walletState.referralStatus.goldenCardDiscountPct,
          goldenCardShoppingLimitPKR: walletState.referralStatus.goldenCardShoppingLimitPKR,
          goldenCardUsedShoppingPKR: walletState.referralStatus.goldenCardUsedShoppingPKR,
          goldenCardActive: walletState.referralStatus.goldenCardActive,
        },
        goldenCardConfig
      ),
    [walletState.referralStatus, goldenCardConfig]
  );

  const filteredTasks = useMemo(() => {
    if (selectedCategory === TaskCategory.ALL) return tasks;
    return tasks.filter((t) => resolveEffectiveTaskCategory(t) === selectedCategory);
  }, [tasks, selectedCategory]);

  const activeQueueIndex = useMemo(() => {
    if (!activeTask || filteredTasks.length === 0) return 1;
    const idx = filteredTasks.findIndex((t) => t.id === activeTask.id);
    return idx >= 0 ? idx + 1 : 1;
  }, [activeTask, filteredTasks]);

  const totalReferralsCount = walletState.referralStatus.totalInvited || 0;
  const qualifiedBuyersCount = getQualifiedBuyersCount(walletState);
  const isWithdrawalUnlocked = isWalletWithdrawUnlocked(walletState);
  const referralProgressPct = Math.min(100, Math.round((totalReferralsCount / 20) * 100));
  const buyersProgressPct = Math.min(100, Math.round((qualifiedBuyersCount / 3) * 100));

  const referralCode = walletState.referralStatus.referralCode || 'BOSS-EARNER';
  const shareOrigin = typeof window !== 'undefined' ? window.location.origin : 'https://bosssocial.pk';
  const referralLink = `${shareOrigin}/?ref=${referralCode}`;
  const whatsappShareText = `Boss Social par real PKR kamayein aur apna channel ya business grow karein! Mere referral link se join karein (Code: ${referralCode}): ${referralLink}`;
  const whatsappShareUrl = `https://wa.me/?text=${encodeURIComponent(whatsappShareText)}`;

  const handleCopyReferral = () => {
    void navigator.clipboard?.writeText(referralCode)?.catch?.(() => {});
    setCopiedCode(true);
    onNotify(`Referral Code copied: ${referralCode}`);
    window.setTimeout(() => setCopiedCode(false), 1800);
  };

  const handleCopyReferralLink = () => {
    void navigator.clipboard?.writeText(referralLink)?.catch?.(() => {});
    setCopiedLink(true);
    onNotify(`Referral Link copied! Doston ke sath share karein.`);
    window.setTimeout(() => setCopiedLink(false), 1800);
  };

  return (
    <div className="space-y-2">
      {sectionMode === 'EARN' && (
        <RomanUrduGuideCard
          sectionTitle="Earn Tasks"
          subtitle="1-click mein task karein aur real PKR kamayein"
          steps={[
            {
              title: 'Start Task Dabayein',
              detail: 'Current Task card par green "Start Task & Earn" button click karein ya "Skip Task" se agla task dekhein.',
            },
            {
              title: 'Video Dekhein / Follow Karein',
              detail: 'Diye gaye link par ja kar video poori dekhein ya channel follow/subscribe karein aur screenshot lein.',
            },
            {
              title: 'Proof Submit Karein',
              detail: 'Screenshot upload kar ke Submit karein — verify hote hi PKR aap ke Wallet mein add ho jayenge.',
            },
          ]}
          tip="Auto-Play Next Task on rakhein taa ke ek task khatam hote hi agla task khud open ho jaye."
        />
      )}

      {sectionMode === 'WALLET' && (
        <RomanUrduGuideCard
          sectionTitle="Wallet & Withdraw"
          subtitle="Apni kamai EasyPaisa, JazzCash ya Bank mein mangwayein"
          steps={[
            {
              title: 'Balance Check Karein',
              detail: 'Available PKR balance aur Pending earnings upar VIP Wallet card mein live nazar aati hain.',
            },
            {
              title: 'Withdraw Request Bhejein',
              detail: 'Withdraw unlock hone ke baad EasyPaisa, JazzCash, SadaPay, NayaPay ya Bank details darj karein.',
            },
            {
              title: '24 Hours Mein Payout',
              detail: 'Har withdrawal request 24 ghanton ke andar verify ho kar aap ke account mein transfer ho jati hai.',
            },
          ]}
          tip="Account number aur account title bilkul theek likhein taa ke payment delay na ho."
        />
      )}

      {/* 1. VIP Wallet Hero Card & Trust Strip (Shown on EARN & WALLET tabs) */}
      {(sectionMode === 'EARN' || sectionMode === 'WALLET') && (
        <>
          <section className="relative rounded-xl bg-gradient-to-br from-[#064E3B] via-[#0B172A] to-[#020617] border border-emerald-400/35 p-2.5 shadow-lg">
            <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-xl">
              <div className="absolute -top-20 -right-20 w-44 h-44 rounded-full bg-emerald-400/15 blur-3xl" />
              <div className="absolute -bottom-16 -left-16 w-36 h-36 rounded-full bg-amber-400/10 blur-3xl" />
            </div>

            <div className="relative flex flex-col gap-2">
              {/* Row 1: Title & Unlock Status */}
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-emerald-300">
                  <Wallet className="w-3 h-3 shrink-0" />
                  VIP PKR Wallet
                </span>
                {isWithdrawalUnlocked ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-400/20 border border-emerald-400/50 text-[9px] font-extrabold text-emerald-200">
                    <BadgeCheck className="w-2.5 h-2.5" />
                    WITHDRAW UNLOCKED
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-400/15 border border-amber-400/45 text-[9px] font-extrabold text-amber-300">
                    <Lock className="w-2.5 h-2.5" />
                    WITHDRAW LOCKED
                  </span>
                )}
              </div>

              {/* Row 2: Balance + Side-by-Side Action Buttons */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-baseline gap-1.5 flex-nowrap overflow-x-auto">
                    <span className="text-xl sm:text-2xl font-black font-mono text-white tracking-tight tabular-nums whitespace-nowrap shrink-0">
                      {formatPkrFixed(walletState.balancePkr)}
                    </span>
                    {walletState.pendingEarningsPkr > 0 && (
                      <span className="text-[10px] font-bold text-amber-300 tabular-nums whitespace-nowrap shrink-0">
                        +{formatPkr(walletState.pendingEarningsPkr)} pending
                      </span>
                    )}
                  </div>
                  <p className="text-[10px] text-slate-300/90 mt-0.5 flex items-center gap-x-1 whitespace-nowrap overflow-x-auto leading-tight">
                    <span className="whitespace-nowrap">
                      Lifetime:{' '}
                      <span className="text-white font-bold font-mono tabular-nums">
                        {formatPkrFixed(walletState.totalLifetimeEarnedPkr)}
                      </span>
                    </span>
                    <span aria-hidden="true" className="text-slate-500">•</span>
                    <span className="whitespace-nowrap">
                      Tasks:{' '}
                      <span className="text-emerald-300 font-bold tabular-nums">
                        {walletState.completedTasksCount}
                      </span>
                    </span>
                    {walletState.unfollowPenaltyCount > 0 && (
                      <>
                        <span aria-hidden="true" className="text-slate-500">•</span>
                        <span className="whitespace-nowrap">
                          Fines:{' '}
                          <span className="text-red-400 font-bold tabular-nums">
                            {walletState.unfollowPenaltyCount} ({formatPkr(walletState.totalFinesDeductedPkr)})
                          </span>
                        </span>
                      </>
                    )}
                  </p>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {onOpenDepositModal && (
                    <button
                      type="button"
                      onClick={onOpenDepositModal}
                      disabled={walletState.isSuspended}
                      className="flex-1 sm:flex-initial py-1.5 px-2.5 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-[#020617] font-black text-xs inline-flex items-center justify-center gap-1 shadow-sm shadow-amber-500/20 transition cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5 shrink-0" />
                      <span>Add Funds</span>
                    </button>
                  )}

                  <div
                    className="relative flex-1 sm:flex-initial"
                    onMouseEnter={() => {
                      if (!isWithdrawalUnlocked) setShowLockTooltip(true);
                    }}
                    onMouseLeave={() => setShowLockTooltip(false)}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (walletState.isSuspended) return;
                        if (!isWithdrawalUnlocked) {
                          setShowLockTooltip((prev) => !prev);
                          return;
                        }
                        onOpenWithdrawalSheet();
                      }}
                      disabled={walletState.isSuspended}
                      aria-disabled={!isWithdrawalUnlocked || walletState.isSuspended}
                      className={`w-full py-1.5 px-2.5 rounded-lg font-extrabold text-xs flex items-center justify-center gap-1 transition shrink-0 whitespace-nowrap ${
                        !isWithdrawalUnlocked || walletState.isSuspended
                          ? 'bg-[#0F172A]/85 border border-amber-400/45 text-amber-300 opacity-95 cursor-pointer'
                          : walletState.balancePkr >= MASTER_MIN_WITHDRAWAL_PKR
                            ? 'bg-gradient-to-r from-emerald-400 to-[#10B981] hover:from-emerald-300 hover:to-emerald-400 text-[#020617] shadow-sm shadow-emerald-500/25 cursor-pointer'
                            : 'bg-white/10 hover:bg-white/15 border border-white/20 text-white cursor-pointer'
                      }`}
                    >
                      {isWithdrawalUnlocked ? (
                        <ArrowDownToLine className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Lock className="w-3 h-3 text-amber-400 shrink-0" />
                      )}
                      <span>
                        {isWithdrawalUnlocked
                          ? 'Withdraw'
                          : walletState.isWithdrawLockedByAdmin
                            ? 'Withdraw Locked'
                            : 'Locked'}
                      </span>
                    </button>

                    {!isWithdrawalUnlocked && showLockTooltip && (
                      <div
                        role="tooltip"
                        className={`absolute right-0 top-full mt-1.5 z-40 w-max max-w-[260px] rounded-lg border px-2.5 py-2 text-[11px] leading-snug shadow-xl break-words whitespace-normal ${
                          walletState.isWithdrawLockedByAdmin
                            ? 'border-red-400/60 bg-[#0B1221] text-red-100'
                            : 'border-amber-400/50 bg-[#0B1221] text-amber-100'
                        }`}
                      >
                        {walletState.isWithdrawLockedByAdmin
                          ? 'WITHDRAW LOCKED: Admin ne aapka withdraw lock kiya hai. Dubara unlock karne ke liye nayi Rs. 200+ campaign/package khareedein ya 20 referrals + 3 active buyers complete karein.'
                          : WITHDRAWAL_LOCK_NOTICE_UR}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Row 3: Dual Unlock Card (Rs. 200+ Package OR 20 Referrals + 3 Buyers) */}
              <div className="pt-1.5 border-t border-white/[0.08] space-y-1.5">
                {isWithdrawalUnlocked ? (
                  <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-emerald-400/15 border border-emerald-400/35 text-[10px] font-bold text-emerald-200 leading-snug">
                    <BadgeCheck className="w-3 h-3 text-emerald-400 shrink-0" />
                    Dual Unlock Active • Withdraw Ready
                  </span>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div
                        className={`inline-flex flex-wrap items-center gap-1 px-2 py-1 rounded-lg border text-[10px] font-semibold leading-snug ${
                          walletState.isWithdrawLockedByAdmin
                            ? 'bg-red-500/15 border-red-400/45 text-red-100'
                            : 'bg-amber-400/10 border-amber-400/30 text-amber-100'
                        }`}
                      >
                        <Lock
                          className={`w-2.5 h-2.5 shrink-0 ${
                            walletState.isWithdrawLockedByAdmin ? 'text-red-400' : 'text-amber-400'
                          }`}
                        />
                        <span
                          className={`font-extrabold ${
                            walletState.isWithdrawLockedByAdmin ? 'text-red-300' : 'text-amber-300'
                          }`}
                        >
                          {walletState.isWithdrawLockedByAdmin ? 'WITHDRAW LOCKED • Re-unlock:' : 'Unlock:'}
                        </span>
                        <span>Rs. 200+ Pack</span>
                        <span className="text-slate-400 font-bold">OR</span>
                        <span>
                          {Math.min(20, totalReferralsCount)}/20 Friends • {Math.min(3, qualifiedBuyersCount)}/3 Buyers
                        </span>
                      </div>
                      {onNavigateToPromote && (
                        <button
                          type="button"
                          onClick={onNavigateToPromote}
                          className="py-1.5 px-2.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#020617] font-extrabold text-xs transition shrink-0 whitespace-nowrap cursor-pointer"
                        >
                          {walletState.isWithdrawLockedByAdmin
                            ? 'Re-unlock via Rs. 200+ Pack'
                            : 'Unlock via Rs. 200+ Pack'}
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-0.5">
                        <div className="flex justify-between text-[10px] text-slate-300 font-mono">
                          <span>Friends</span>
                          <span className="text-emerald-300 font-bold">{totalReferralsCount}/20</span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-[#020617] border border-white/10 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-emerald-400 transition-all duration-300"
                            style={{ width: `${referralProgressPct}%` }}
                          />
                        </div>
                      </div>
                      <div className="space-y-0.5">
                        <div className="flex justify-between text-[10px] text-slate-300 font-mono">
                          <span>Rs.200+ Buyers</span>
                          <span className="text-amber-300 font-bold">{qualifiedBuyersCount}/3</span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-[#020617] border border-white/10 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-amber-400 transition-all duration-300"
                            style={{ width: `${buyersProgressPct}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          </section>

          {/* Trust Strip & Live Scrolling Withdrawal Ticker */}
          <section className="space-y-1.5 sm:space-y-2">
            <div className="rounded-xl sm:rounded-2xl bg-[#0B1221]/90 border border-white/[0.08] px-3 py-2 flex items-center justify-center gap-2 text-center shadow-sm">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              <p className="text-[11px] sm:text-xs font-semibold text-slate-200 leading-snug">
                Instant Payouts via{' '}
                <span className="text-emerald-400 font-bold">Easypaisa</span>
                {' • '}
                <span className="text-amber-300 font-bold">JazzCash</span>
                {' • '}
                <span className="text-teal-300 font-bold">SadaPay</span>
                {' • '}
                <span className="text-orange-300 font-bold">NayaPay</span>
                {' • '}
                <span className="text-cyan-300 font-bold">All Pakistani Banks</span>
              </p>
            </div>

            <div className="rounded-xl bg-[#070D19] border border-emerald-500/20 py-1.5 px-3 overflow-hidden">
              <div className="animate-ticker gap-8 text-[11px] font-medium text-slate-300">
                {[...LIVE_PAYOUT_TICKER_ITEMS, ...LIVE_PAYOUT_TICKER_ITEMS].map((item, idx) => (
                  <span key={idx} className="inline-flex items-center gap-2 whitespace-nowrap shrink-0">
                    <span className="text-emerald-400 font-bold">✓</span>
                    <span>{item}</span>
                  </span>
                ))}
              </div>
            </div>
          </section>

          {/* 1b. 2-Month Special Offer Banner: Single Lump-Sum Rs. 10,000+ Withdrawal = Rs. 500 Extra Bonus */}
          {(() => {
            const expMs = Date.parse(promo10kExpiresAt);
            const active =
              promo10kBonusEnabled &&
              !walletState.promo10kBonusClaimed &&
              promo10kRewardPKR > 0 &&
              (!Number.isFinite(expMs) || expMs > Date.now());
            if (!active) return null;
            const heldPct = Math.min(
              100,
              Math.round((walletState.balancePkr / Math.max(1, promo10kThresholdPKR)) * 100)
            );
            const qualified = walletState.balancePkr >= promo10kThresholdPKR;
            return (
              <section className="rounded-xl bg-gradient-to-r from-amber-500/15 via-[#17130A] to-emerald-500/15 border border-amber-300/45 p-2.5 shadow-md space-y-1.5">
                <div className="flex flex-wrap items-start justify-between gap-1.5">
                  <p className="text-[11px] text-amber-100 leading-snug flex-1 min-w-[200px]">
                    <strong className="text-amber-200">🎁 Special Offer:</strong> Ek hi baar mein{' '}
                    <strong className="text-white">{formatPkr(promo10kThresholdPKR)}</strong> ka withdrawal
                    lagayein aur{' '}
                    <strong className="text-emerald-300">{formatPkr(promo10kRewardPKR)}</strong> Extra
                    Bonus payein! <span className="text-amber-200/80">(Till 7 Feb 2027)</span>
                  </p>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10px] font-black font-mono tabular-nums shrink-0 border ${
                      qualified
                        ? 'bg-emerald-400 text-[#020617] border-emerald-300'
                        : 'bg-black/35 text-amber-200 border-amber-400/35'
                    }`}
                  >
                    {qualified
                      ? `✓ READY (+${formatPkr(promo10kRewardPKR)})`
                      : `${formatPkr(Math.floor(walletState.balancePkr))} / ${formatPkr(promo10kThresholdPKR)}`}
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-black/45 overflow-hidden border border-amber-400/20">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-amber-400 via-yellow-300 to-emerald-400 transition-all duration-500"
                    style={{ width: `${heldPct}%` }}
                  />
                </div>
              </section>
            );
          })()}

          {/* 1c. Separate Non-Withdrawable Return Voucher Credit Card (Wallet Tab) */}
          {sectionMode === 'WALLET' && (
            <section className="rounded-xl bg-gradient-to-r from-purple-950/55 via-[#131024] to-[#0B1221] border border-purple-400/40 p-2.5 shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="space-y-0.5 min-w-0">
                <p className="text-[11px] font-extrabold uppercase tracking-wide text-purple-300 flex items-center gap-1.5 leading-snug">
                  <Ticket className="w-3.5 h-3.5 shrink-0" />
                  Return Voucher: {formatPkr(walletState.returnVoucherBalancePKR || 0)} (Non-Withdrawable)
                </p>
                <p className="text-[11px] text-slate-300 leading-snug">
                  <strong className="text-white">Win Gifts (Boli)</strong> mein na jeetne par 100% bid fee
                  Return Voucher mein milti hai — Promote par{' '}
                  <strong className="text-purple-200">up to {voucherMaxDiscountPct}% OFF</strong> use karein.
                </p>
              </div>
              {onNavigateToPromote && (walletState.returnVoucherBalancePKR || 0) > 0 && (
                <button
                  type="button"
                  onClick={onNavigateToPromote}
                  className="py-1.5 px-2.5 rounded-lg bg-purple-400 hover:bg-purple-300 text-[#020617] text-xs font-black shrink-0 cursor-pointer whitespace-nowrap"
                >
                  Use at Checkout →
                </button>
              )}
            </section>
          )}

          {/* 1d. Recent Wallet Deposits (walletDeposits) on Wallet Tab */}
          {sectionMode === 'WALLET' && walletDeposits.length > 0 && (
            <section className="rounded-xl bg-[#0B1221]/95 border border-white/[0.08] p-2.5 space-y-2 shadow-md">
              <h3 className="text-xs font-bold text-white flex items-center gap-1.5">
                <Plus className="w-3.5 h-3.5 text-amber-300" />
                Wallet Top-Up Requests ({walletDeposits.length})
              </h3>
              <div className="space-y-2 max-h-52 overflow-y-auto pr-0.5">
                {walletDeposits.map((dep) => (
                  <div
                    key={dep.id}
                    className="rounded-xl bg-[#020617] border border-white/[0.07] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-white truncate">
                        {dep.paymentMethod} • TID: <span className="font-mono text-slate-200">{dep.transactionId}</span>
                      </p>
                      <p className="text-[10px] text-slate-400">
                        {new Date(dep.createdAtMillis).toLocaleString()}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono font-extrabold text-emerald-400">
                        +{formatPkr(dep.amountPKR)}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-black border ${
                          dep.status === 'APPROVED'
                            ? 'bg-emerald-400/15 text-emerald-300 border-emerald-400/40'
                            : dep.status === 'REJECTED'
                              ? 'bg-red-500/15 text-red-300 border-red-400/40'
                              : 'bg-amber-400/15 text-amber-300 border-amber-400/40'
                        }`}
                      >
                        {dep.status}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* 2. Live 24-Hour Withdrawal Processing Banner */}
          {walletState.pendingWithdrawal && (
            <section className="rounded-xl bg-[#0B1221] border border-amber-400/50 p-2.5 shadow-md space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-amber-400/15 border border-amber-400/40 flex items-center justify-center text-amber-400 shrink-0">
                    <Clock className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-extrabold text-white">
                      Withdrawal Pending (24H Verification)
                    </h3>
                    <p className="text-xs text-slate-400">
                      {walletState.pendingWithdrawal.bankName ||
                        PAYMENT_METHOD_META[walletState.pendingWithdrawal.method].displayName}{' '}
                      • {walletState.pendingWithdrawal.accountNumber} ({walletState.pendingWithdrawal.accountTitle})
                    </p>
                  </div>
                </div>
                <div className="text-right">
                  <p className="text-base font-extrabold font-mono text-amber-400 tabular-nums">
                    {formatPkrFixed(walletState.pendingWithdrawal.amountPkr)}
                  </p>
                  <p className="text-xs font-mono font-bold text-emerald-400 tabular-nums">
                    {formatCountdownHhMmSs(walletState.pendingWithdrawal.remainingSeconds)} left
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.08]">
                <span className="text-[11px] text-slate-400">
                  {walletState.pendingWithdrawal.transactionRef
                    ? `Ref: ${walletState.pendingWithdrawal.transactionRef}`
                    : 'Anti-fraud audit & Easypaisa/Bank dispatch in progress'}
                </span>
                <span className="text-[11px] font-bold text-emerald-300">
                  24H Reverse Timer Active
                </span>
              </div>
            </section>
          )}
        </>
      )}

      {/* 3. Referrals Guide, VIP Golden Card & Referral Tracker (Shown on TEAM tab) */}
      {sectionMode === 'TEAM' && (
        <>
          <RomanUrduGuideCard
            sectionTitle="Referrals & VIP Golden Card"
            subtitle={`Doston ko invite karein, Rs. ${referralSignupBonusPKR} join bonus aur ${activeCampaignRate}% tak commission payein`}
            steps={[
              {
                title: 'Referral Link Share Karein',
                detail: 'Apna unique link Copy karein ya WhatsApp button se doston aur groups mein share karein.',
              },
              {
                title: `Bonus & ${activeCampaignRate}% Commission`,
                detail: `Har active dost par Rs. ${referralSignupBonusPKR} bonus aur un ki earning par live commission milta hai.`,
              },
              {
                title: 'VIP Golden Card Unlock',
                detail: `${goldenCardConfig.tier5MinReferredUsers} Users + ${goldenCardConfig.tier5MinReferredBuyers} Buyers par ${goldenCardConfig.tier5DiscountPercent}% OFF (Rs. ${Math.round(goldenCardConfig.tier5ShoppingLimitPKR).toLocaleString()} tak) aur ${goldenCardConfig.tier8MinReferredUsers} Users + ${goldenCardConfig.tier8MinReferredBuyers} Buyers par ${goldenCardConfig.tier8DiscountPercent}% OFF (Rs. ${Math.round(goldenCardConfig.tier8ShoppingLimitPKR).toLocaleString()} tak)${goldenCardConfig.enabled ? '.' : ' — filhal Admin settings se paused hai.'}`,
              },
            ]}
            tip="Sirf wohi buyers count hote hain jinka kam az kam 1 paid order Admin approve kar chuka ho."
          />

          <VipGoldenCard
            status={goldenCardStatus}
            config={goldenCardConfig}
            referralCode={referralCode}
            onUseDiscount={onNavigateToPromote}
          />

        <section className="rounded-xl bg-[#0B1221]/95 border border-white/[0.08] p-2.5 space-y-2.5 shadow-lg">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-emerald-400/15 border border-emerald-400/40 flex items-center justify-center text-emerald-400 shrink-0">
              <Users className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h3 className="text-sm font-bold text-white leading-snug">
                  Referral Bonus (Rs. {referralSignupBonusPKR} Join + {activeCampaignRate}% Max Lifetime)
                </h3>
                <span className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded border ${
                  isStaffOrPartner
                    ? 'bg-amber-400/15 border-amber-400/40 text-amber-300'
                    : 'bg-emerald-400/15 border-emerald-400/40 text-emerald-300'
                }`}>
                  {isStaffOrPartner ? 'Admin/Partner Tier' : 'Normal Tier'}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 leading-snug">
                {isStaffOrPartner
                  ? 'Admin/Partner Rates: 15% Ads & Auction • 10% Tasks • 5% Escrow (Buyer Ref)'
                  : 'Normal Rates: 10% Tasks, Cash Ads & Auction • 0% Escrow'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleCopyReferral}
            title="Copy Referral Code"
            className="py-1.5 px-2.5 rounded-lg bg-[#1E293B] border border-[#334155] hover:border-emerald-400/60 text-xs font-mono font-bold text-emerald-400 flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            {copiedCode ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
            {referralCode}
          </button>
        </div>

        {/* Live Rates Breakdown Chips */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
          <div className="rounded-lg bg-[#020617] border border-[#334155]/60 p-1.5 text-center">
            <span className="text-[9px] text-slate-400 uppercase font-bold block">Tasks</span>
            <span className="text-xs font-extrabold text-emerald-400 font-mono">{activeTaskRate}%</span>
          </div>
          <div className="rounded-lg bg-[#020617] border border-[#334155]/60 p-1.5 text-center">
            <span className="text-[9px] text-slate-400 uppercase font-bold block">Ads (Cash)</span>
            <span className="text-xs font-extrabold text-emerald-400 font-mono">{activeCampaignRate}%</span>
          </div>
          <div className="rounded-lg bg-[#020617] border border-[#334155]/60 p-1.5 text-center">
            <span className="text-[9px] text-slate-400 uppercase font-bold block">Ads (Voucher)</span>
            <span className="text-xs font-extrabold text-slate-400 font-mono">0%</span>
          </div>
          <div className="rounded-lg bg-[#020617] border border-[#334155]/60 p-1.5 text-center">
            <span className="text-[9px] text-slate-400 uppercase font-bold block">Auctions</span>
            <span className="text-xs font-extrabold text-emerald-400 font-mono">{activeAuctionRate}%</span>
          </div>
          <div className="rounded-lg bg-[#020617] border border-[#334155]/60 p-1.5 text-center col-span-2 sm:col-span-1">
            <span className="text-[9px] text-slate-400 uppercase font-bold block">Escrow (Buyer)</span>
            <span className={`text-xs font-extrabold font-mono ${activeEscrowRate > 0 ? 'text-amber-400' : 'text-slate-400'}`}>
              {activeEscrowRate}%
            </span>
          </div>
        </div>

        {/* Unique Shareable Referral Link + Copy Link & WhatsApp Share */}
        <div className="rounded-xl bg-[#020617] border border-[#334155]/90 p-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="text-[11px] font-bold text-slate-300 flex items-center gap-1">
              <Link2 className="w-3 h-3 text-emerald-400" />
              Your Referral Link
            </span>
            <span className="text-[10px] font-semibold text-emerald-400">
              Code: <span className="font-mono font-extrabold">{referralCode}</span>
            </span>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-1.5">
            <div className="flex-1 min-w-0 rounded-lg bg-[#0F172A] border border-[#334155] px-2.5 py-1.5 text-[11px] font-mono text-slate-200 truncate select-all">
              {referralLink}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleCopyReferralLink}
                className="flex-1 sm:flex-initial py-1.5 px-2.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-[#020617] text-xs font-extrabold flex items-center justify-center gap-1 transition cursor-pointer whitespace-nowrap"
              >
                {copiedLink ? <Check className="w-3.5 h-3.5 shrink-0" /> : <Copy className="w-3.5 h-3.5 shrink-0" />}
                {copiedLink ? 'Copied!' : 'Copy Link'}
              </button>
              <a
                href={whatsappShareUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => {
                  e.preventDefault();
                  void openExternalCampaignUrl(whatsappShareUrl);
                }}
                className="flex-1 sm:flex-initial py-1.5 px-2.5 rounded-lg bg-[#25D366]/20 hover:bg-[#25D366]/30 border border-[#25D366]/60 text-[#4ADE80] text-xs font-extrabold flex items-center justify-center gap-1 transition whitespace-nowrap"
              >
                <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                Share on WhatsApp
              </a>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-center">
          <div className="rounded-xl bg-[#020617] border border-[#334155]/70 p-2">
            <p className="text-[10px] text-slate-400 uppercase font-bold">Invited</p>
            <p className="text-sm font-extrabold text-white font-mono tabular-nums">
              {walletState.referralStatus.totalInvited}
            </p>
          </div>
          <div className="rounded-xl bg-[#020617] border border-[#334155]/70 p-2">
            <p className="text-[10px] text-slate-400 uppercase font-bold">Qualified (10+)</p>
            <p className="text-sm font-extrabold text-emerald-400 font-mono tabular-nums">
              {walletState.referralStatus.qualifiedReferees}
            </p>
          </div>
          <div className="rounded-xl bg-[#020617] border border-[#334155]/70 p-2">
            <p className="text-[10px] text-slate-400 uppercase font-bold">Join Bonus</p>
            <p className="text-sm font-extrabold text-amber-400 font-mono tabular-nums">
              {formatPkr(walletState.referralStatus.joiningBonusUnlockedPkr)}
            </p>
          </div>
          <div className="rounded-xl bg-[#020617] border border-[#334155]/70 p-2">
            <p className="text-[10px] text-slate-400 uppercase font-bold">{activeCampaignRate}% Comm.</p>
            <p className="text-sm font-extrabold text-emerald-400 font-mono tabular-nums">
              {formatPkr(walletState.referralStatus.lifetimeCommissionPkr)}
            </p>
          </div>
        </div>

        {/* My Team / Invited Friends Live List */}
        <div className="rounded-xl bg-[#020617] border border-[#334155]/80 p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-extrabold text-white flex items-center gap-1.5">
              <UserCheck className="w-4 h-4 text-emerald-400" />
              My Team / Invited Friends ({walletState.referralStatus.invitedFriends.length})
            </h4>
            <span className="text-[10px] font-semibold text-slate-400">
              Live {activeCampaignRate}% Commission Tracker
            </span>
          </div>

          {walletState.referralStatus.invitedFriends.length === 0 ? (
            <p className="text-[11px] text-slate-400 py-2 text-center">
              Abhi tak koi dost invite nahi hua. Upar diya gaya referral link Copy ya WhatsApp par share karein!
            </p>
          ) : (
            <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
              {walletState.referralStatus.invitedFriends.map((friend) => (
                <div
                  key={friend.id}
                  className="rounded-lg bg-[#0F172A] border border-[#334155]/75 px-3 py-2 flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-7 h-7 rounded-lg bg-emerald-400/15 border border-emerald-400/40 flex items-center justify-center text-emerald-300 text-xs font-extrabold shrink-0">
                      {friend.name.charAt(0).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-bold text-white truncate">
                          {friend.name}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] font-extrabold uppercase ${
                            friend.status === 'qualified'
                              ? 'bg-emerald-400/20 text-emerald-300 border border-emerald-400/40'
                              : friend.isActive
                                ? 'bg-cyan-400/15 text-cyan-300 border border-cyan-400/35'
                                : 'bg-amber-400/15 text-amber-300 border border-amber-400/35'
                          }`}
                        >
                          {friend.status === 'qualified'
                            ? 'Active • Qualified'
                            : friend.isActive
                              ? 'Active'
                              : 'Pending'}
                        </span>
                      </div>
                      <p className="text-[10px] text-slate-400">
                        {friend.approvedTasksCount} tasks completed
                      </p>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <p className="text-xs font-extrabold font-mono text-emerald-400 tabular-nums">
                      +{formatPkrFixed(friend.referralBonusEarnedPKR)}
                    </p>
                    <p className="text-[9px] text-slate-400">Commission Earned</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Collapsible 13-Category Daily Limits Tracker */}
        <div className="pt-1">
          <button
            type="button"
            onClick={() => setLimitsExpanded((v) => !v)}
            className="w-full flex items-center justify-between px-3 py-2 rounded-xl bg-[#1E293B] border border-[#334155] hover:border-slate-500 text-xs font-bold text-slate-200 cursor-pointer"
          >
            <span>
              Daily Tasks Limits (13 Categories • PKT Midnight Reset • Today:{' '}
              {typeof walletState.todayCompletedTasks === 'number'
                ? walletState.todayCompletedTasks
                : typeof walletState.todayCompletedTasks === 'object' && walletState.todayCompletedTasks !== null
                  ? Object.values(walletState.todayCompletedTasks as Record<string, unknown>).reduce<number>(
                      (sum, val) => sum + safeNum(val, 0),
                      0
                    )
                  : safeNum(walletState.todayCompletedTasks, 0)}
              )
            </span>
            {limitsExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>

          {limitsExpanded && (
            <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {Object.values(DailyLimitGroup).map((group) => {
                const used = walletState.dailyTaskCounts[group] ?? 0;
                const max = walletState.dailyLimitMaxMap[group];
                const share = walletState.dailyRewardMap[group];
                const maxEarn = roundPkr(max * share);
                const full = used >= max;
                return (
                  <div
                    key={group}
                    className={`rounded-xl border p-2.5 text-xs ${
                      full
                        ? 'bg-red-950/30 border-red-400/50'
                        : 'bg-[#020617] border-[#334155]/70'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-white truncate">
                        {DAILY_LIMIT_GROUP_META[group].label}
                      </span>
                      <span
                        className={`font-mono font-extrabold tabular-nums ${
                          full ? 'text-red-400' : 'text-emerald-400'
                        }`}
                      >
                        {used}/{max}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                      {formatPkr(share)}/task • Max {formatPkr(maxEarn)}/day
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        </section>
        </>
      )}

      {/* Sponsored Banner Ads Strip & Task Feed (Shown on EARN tab) */}
      {sectionMode === 'EARN' && (
        <>
          {activeBannerAds.length > 0 && (
            <section className="rounded-2xl bg-[#0B1221]/95 border border-cyan-400/35 p-3.5 space-y-2.5 shadow-lg">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold uppercase tracking-wide text-cyan-300 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  Sponsored Banner Ads ({activeBannerAds.length})
                </span>
                <span className="text-[10px] font-semibold text-slate-400">Featured 7-Day Placements</span>
              </div>
              <div data-drag-scroll="x" className="flex items-stretch gap-2.5 overflow-x-auto pb-1">
                {activeBannerAds.map((ad) => {
                  const safeAdUrl = normalizeExternalUrl(ad.targetUrl);
                  if (!safeAdUrl) return null;
                  return (
                  <a
                    key={ad.id}
                    href={safeAdUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => {
                      e.preventDefault();
                      void openExternalCampaignUrl(safeAdUrl);
                    }}
                    className="shrink-0 min-w-[230px] max-w-[280px] rounded-xl bg-[#020617]/90 border border-cyan-400/30 hover:border-cyan-300 p-3 flex items-center justify-between gap-2 transition"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-white truncate">{ad.title}</p>
                      <p className="text-[10px] text-slate-400 truncate mt-0.5">{ad.sponsorName}</p>
                    </div>
                    <ExternalLink className="w-4 h-4 text-cyan-300 shrink-0" />
                  </a>
                  );
                })}
              </div>
            </section>
          )}

          {/* 4. Task Category Filter Strip + Auto-Play Queue Controls */}
          <section className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-extrabold text-white flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-emerald-400" />
                  Live Earning Tasks ({filteredTasks.length})
                </h2>
                {filteredTasks.length > 0 && (
                  <span className="px-2.5 py-0.5 rounded-lg bg-cyan-400/15 border border-cyan-400/35 text-[11px] font-extrabold text-cyan-300 tabular-nums">
                    Task 1 of {filteredTasks.length} Remaining
                  </span>
                )}
              </div>

              {onToggleAutoPlay && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoPlayNext}
                  onClick={() => onToggleAutoPlay(!autoPlayNext)}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#0B1221] border border-white/[0.1] hover:border-emerald-400/40 px-3 py-1.5 cursor-pointer transition"
                >
                  <span className="text-[11px] font-bold text-slate-200">
                    Auto-Play Next Task
                  </span>
                  <span
                    className={`w-9 h-5 rounded-full p-0.5 transition-colors flex items-center ${
                      autoPlayNext ? 'bg-emerald-400 justify-end' : 'bg-slate-700 justify-start'
                    }`}
                  >
                    <span className="w-4 h-4 rounded-full bg-[#020617] shadow" />
                  </span>
                </button>
              )}
            </div>

            <div data-drag-scroll="x" className="flex items-center gap-1.5 overflow-x-auto pb-1 select-none">
              {Object.values(TaskCategory).map((cat) => {
                const meta = TASK_CATEGORY_META[cat];
                const active = selectedCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => onSelectCategory(cat)}
                    className={`shrink-0 px-2.5 py-1.5 rounded-lg border text-left transition cursor-pointer flex items-center gap-1.5 ${
                      active
                        ? 'bg-emerald-400 text-[#020617] border-emerald-400 font-extrabold shadow-sm shadow-emerald-500/20'
                        : 'bg-[#0B1221] text-slate-200 border-white/[0.08] hover:border-emerald-400/40'
                    }`}
                  >
                    <CategoryIcon
                      category={cat}
                      className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[#020617]' : 'text-emerald-400'}`}
                    />
                    <div className="leading-tight">
                      <div className="text-[11px] font-bold whitespace-nowrap">{meta.titleEn}</div>
                      <div
                        className={`text-[9px] whitespace-nowrap ${
                          active ? 'text-[#020617]/80 font-semibold' : 'text-slate-400'
                        }`}
                      >
                        {meta.titleUr}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 4b. Focus Task Queue Banner OR Strict 'Wait for new task' Empty State */}
          {filteredTasks.length === 0 ? (
            <section className="rounded-xl bg-[#0B1221]/95 border border-white/[0.08] p-4 text-center space-y-1.5 shadow-md">
              <div className="w-9 h-9 rounded-xl bg-[#1E293B] border border-white/[0.08] flex items-center justify-center mx-auto text-slate-400">
                <Clock className="w-4 h-4" />
              </div>
              <h3 className="text-sm font-bold text-white">Wait for new task</h3>
              <p className="text-[11px] leading-snug text-slate-400 max-w-md mx-auto">
                Abhi is category mein koi active task available nahi hai. Naye advertiser tasks live hote hi yahan show honge.
              </p>
            </section>
          ) : (
            (() => {
              const focusTask = filteredTasks[0];
              const focusUsed = walletState.dailyTaskCounts[focusTask.dailyLimitGroup] ?? 0;
              const focusMax = Math.max(
                1,
                focusTask.dailyLimitOverride ??
                  walletState.dailyLimitMaxMap[focusTask.dailyLimitGroup] ??
                  10
              );
              const focusLimitReached = focusUsed >= focusMax;
              const focusBadge = getPlatformBadgeClass(focusTask.category);
              return (
                <section className="relative overflow-hidden rounded-xl bg-gradient-to-br from-[#064E3B]/70 via-[#0B172A] to-[#020617] border border-emerald-400/50 p-2.5 shadow-lg space-y-2">
                  <div className="pointer-events-none absolute -top-16 -right-16 w-40 h-40 rounded-full bg-emerald-400/15 blur-3xl" />
                  <div className="relative flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="px-2 py-0.5 rounded-md bg-emerald-400/20 border border-emerald-400/45 text-[9px] font-extrabold text-emerald-200 uppercase tracking-wide">
                          Task 1/{filteredTasks.length}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[9px] font-extrabold uppercase ${focusBadge.badgeClass}`}
                        >
                          {focusBadge.label}
                        </span>
                        {focusTask.isBoostedCampaign && (
                          <span className="px-1.5 py-0.5 rounded-md bg-amber-400/20 text-amber-300 border border-amber-400/45 text-[9px] font-extrabold inline-flex items-center gap-0.5">
                            <Flame className="w-2.5 h-2.5" />
                            BOOSTED
                          </span>
                        )}
                      </div>
                      <h3 className="text-sm font-bold text-white leading-snug">
                        {focusTask.title}
                      </h3>
                      <p className="text-[11px] text-slate-300 leading-snug line-clamp-1">
                        {focusTask.description}
                      </p>
                    </div>

                    <div className="shrink-0 rounded-lg bg-black/35 border border-emerald-400/30 px-2.5 py-1.5 flex sm:flex-col items-center sm:items-end justify-between gap-2 sm:gap-0">
                      <p className="text-sm sm:text-base font-black font-mono text-emerald-400 tabular-nums whitespace-nowrap">
                        +{formatPkrFixed(focusTask.rewardPkr)}
                      </p>
                      <p className="text-[10px] text-slate-400 font-mono tabular-nums whitespace-nowrap">
                        Limit: {focusUsed}/{focusMax}
                      </p>
                    </div>
                  </div>

                  <div className="relative flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={focusLimitReached}
                      onClick={() => onStartTask(focusTask)}
                      className={`flex-1 py-2 px-3 rounded-lg text-xs font-black inline-flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap ${
                        focusLimitReached
                          ? 'bg-[#1E293B] text-slate-500 cursor-not-allowed'
                          : 'bg-emerald-400 hover:bg-emerald-300 text-[#020617] shadow-sm shadow-emerald-500/25'
                      }`}
                    >
                      <PlayCircle className="w-4 h-4 shrink-0" />
                      <span className="truncate">
                        {focusLimitReached
                          ? `Limit Reached (${focusUsed}/${focusMax})`
                          : `Start & Earn ${formatPkrFixed(focusTask.rewardPkr)}`}
                      </span>
                    </button>
                    {filteredTasks.length > 1 && onSkipTask && (
                      <button
                        type="button"
                        onClick={() => onSkipTask(focusTask.id)}
                        className="py-2 px-2.5 rounded-lg bg-[#1E293B] hover:bg-[#273549] border border-[#334155] text-cyan-300 text-xs font-extrabold inline-flex items-center justify-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
                      >
                        <span>Skip</span>
                        <SkipForward className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </section>
              );
            })()
          )}

          {/* 5. Collapsible Queue Toggle + High-Contrast Platform Task Cards Grid */}
          {filteredTasks.length > 1 && (
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setShowAllQueuedTasks((prev) => !prev)}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0B1221] hover:bg-[#131C31] border border-white/[0.1] px-2.5 py-1.5 text-xs font-bold text-slate-200 transition cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5 text-emerald-400" />
                <span>
                  {showAllQueuedTasks
                    ? `Hide Queued Tasks (${filteredTasks.length})`
                    : `Show All ${filteredTasks.length} Queued Tasks`}
                </span>
                {showAllQueuedTasks ? (
                  <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                )}
              </button>
            </div>
          )}

          {filteredTasks.length > 0 && showAllQueuedTasks && (
            <section className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2">
              {filteredTasks.map((task) => {
                const used = walletState.dailyTaskCounts[task.dailyLimitGroup] ?? 0;
                const max = Math.max(
                  1,
                  task.dailyLimitOverride ??
                    walletState.dailyLimitMaxMap[task.dailyLimitGroup] ??
                    10
                );
                const limitReached = used >= max;
                const platformBadge = getPlatformBadgeClass(task.category);
                const pct = Math.min(100, Math.max(0, (used / max) * 100));

                return (
                  <div
                    key={task.id}
                    className={`rounded-xl bg-[#0B1221]/95 border p-2 flex flex-col justify-between space-y-1 transition duration-200 shadow-sm hover:border-emerald-400/45 min-w-0 ${
                      task.isBoostedCampaign
                        ? 'border-amber-400/65 shadow-amber-500/10'
                        : 'border-white/[0.08]'
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      {/* Compact Top Badges: Platform + Reward */}
                      <div className="flex items-center justify-between gap-1 min-w-0">
                        <div className="flex items-center gap-1 min-w-0">
                          <span
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-tight truncate ${platformBadge.badgeClass}`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${platformBadge.dotClass}`} />
                            <span className="truncate">{platformBadge.label}</span>
                          </span>
                          {task.isBoostedCampaign && (
                            <span
                              title="Boosted"
                              className="p-0.5 rounded bg-amber-400/20 text-amber-300 border border-amber-400/45 shrink-0"
                            >
                              <Flame className="w-2.5 h-2.5" />
                            </span>
                          )}
                          {task.isGiftCampaign && (
                            <span
                              title="Free Gift"
                              className="p-0.5 rounded bg-purple-400/20 text-purple-300 border border-purple-400/40 shrink-0"
                            >
                              <Gift className="w-2.5 h-2.5" />
                            </span>
                          )}
                        </div>

                        <span className="inline-flex items-center rounded-md px-1.5 py-0.5 bg-gradient-to-r from-emerald-400 to-[#10B981] text-[#020617] text-[10px] font-extrabold font-mono tabular-nums whitespace-nowrap shrink-0">
                          +{formatPkrFixed(task.rewardPkr)}
                        </span>
                      </div>

                      {/* Single-line Clamped Title & Subtitle */}
                      <div className="min-w-0">
                        <h3 className="text-xs font-bold text-white leading-tight truncate">
                          {task.title}
                        </h3>
                        <p className="text-[10px] text-slate-400 leading-tight truncate mt-0.5">
                          {task.description}
                        </p>
                      </div>
                    </div>

                    {/* Full-Width Compact Action Button */}
                    <div className="pt-1">
                      {task.isCompleted ? (
                        <span className="w-full py-1.5 px-2 rounded-lg bg-emerald-400/15 border border-emerald-400/40 text-emerald-400 text-[11px] font-bold flex items-center justify-center gap-1 whitespace-nowrap">
                          <CheckCircle2 className="w-3 h-3 shrink-0" />
                          Completed
                        </span>
                      ) : task.isPendingVerification ? (
                        <span className="w-full py-1.5 px-2 rounded-lg bg-amber-400/15 border border-amber-400/40 text-amber-300 text-[11px] font-bold flex items-center justify-center gap-1 whitespace-nowrap">
                          <Clock className="w-3 h-3 shrink-0" />
                          In Review
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={limitReached}
                          onClick={() => onStartTask(task)}
                          className={`w-full py-1.5 px-2 rounded-lg text-[11px] font-bold transition cursor-pointer whitespace-nowrap truncate ${
                            limitReached
                              ? 'bg-[#1E293B] text-slate-500 cursor-not-allowed'
                              : 'bg-emerald-400 hover:bg-emerald-300 text-[#020617] shadow-sm shadow-emerald-500/20'
                          }`}
                        >
                          {limitReached ? `Limit ${used}/${max}` : 'Start Task'}
                        </button>
                      )}
                    </div>

                    {/* Sleek Thin Daily Progress Bar */}
                    <div className="pt-1 space-y-0.5">
                      <div className="flex items-center justify-between text-[9px] leading-none">
                        <span className="text-slate-400 font-medium">Daily:</span>
                        <span className="font-mono font-bold text-emerald-400 tabular-nums">
                          {used}/{max}
                        </span>
                      </div>
                      <div className="h-1 w-full rounded-full bg-[#1E293B] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#10B981] transition-all duration-300"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </section>
          )}
        </>
      )}

      {/* 6. Withdrawal History Section (Shown on WALLET tab) */}
      {sectionMode === 'WALLET' && walletState.withdrawalHistory.length > 0 && (
        <section className="rounded-3xl bg-[#0B1221]/95 border border-white/[0.08] p-4 sm:p-5 space-y-3 shadow-xl">
          <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
            <History className="w-4 h-4 text-emerald-400" />
            Withdrawal History ({walletState.withdrawalHistory.length})
          </h3>
          <div className="space-y-2">
            {walletState.withdrawalHistory.map((w) => {
              const isProcessing = w.status === WithdrawalStatus.PROCESSING;
              const isPaid = w.status === WithdrawalStatus.APPROVED;
              return (
                <div
                  key={w.id}
                  className="rounded-2xl bg-[#020617]/80 border border-white/[0.07] p-3.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-xs font-extrabold text-white truncate">
                        {w.bankName || PAYMENT_METHOD_META[w.method].displayName} • {w.accountNumber}
                      </p>
                      {isProcessing && (
                        <span className="px-2 py-0.5 rounded bg-amber-400/15 border border-amber-400/40 text-amber-300 text-[9px] font-black flex items-center gap-1">
                          <Clock className="w-3 h-3 animate-spin" />
                          PENDING • 24H TIMER
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {w.accountTitle} •{' '}
                      <span
                        className={`font-medium ${
                          isPaid
                            ? 'text-emerald-400'
                            : isProcessing
                              ? 'text-amber-300'
                              : 'text-red-400'
                        }`}
                      >
                        {isPaid
                          ? 'Paid / Completed'
                          : isProcessing
                            ? w.userNotice || WITHDRAWAL_STATUS_TITLE[w.status]
                            : 'Rejected (Balance Refunded)'}
                      </span>
                    </p>
                    {!isProcessing && !isPaid && w.rejectionReason && (
                      <p className="text-[11px] text-red-300/90 bg-red-500/10 border border-red-500/25 rounded-lg px-2.5 py-1 mt-1.5">
                        Reason: {w.rejectionReason}
                      </p>
                    )}
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-sm font-extrabold font-mono text-white tabular-nums">
                      {formatPkrFixed(w.amountPkr)}
                    </p>
                    {isProcessing ? (
                      <p className="text-xs font-mono font-bold text-amber-400 tabular-nums mt-0.5">
                        ⏱️ {formatCountdownHhMmSs(w.remainingSeconds)} left
                      </p>
                    ) : (
                      <span
                        className={`inline-block mt-0.5 px-2.5 py-0.5 rounded text-[10px] font-extrabold ${
                          isPaid
                            ? 'bg-emerald-400/20 text-emerald-400 border border-emerald-400/40'
                            : 'bg-red-400/20 text-red-400 border border-red-400/40'
                        }`}
                      >
                        {isPaid ? 'Paid / Completed' : 'Rejected (Balance Refunded)'}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Active Task Execution & Anti-Fraud Verification Modal */}
      {activeTask && tasks.length > 0 && (
        <Suspense fallback={<ModalSuspenseFallback />}>
          <TaskActiveModal
            key={activeTask.id}
            task={activeTask}
            pricingMap={pricingMap}
            hasLaunchedExternalLink={hasLaunchedExternalLink}
            verificationError={verificationError}
            onMarkExternalLinkOpened={onMarkExternalLinkOpened}
            onClearVerificationError={onClearVerificationError}
            onCancel={onCancelTask}
            onComplete={onVerifyAndCompleteTask}
            onTriggerUnfollowPenalty={() => onApplyUnfollowPenalty(activeTask.title)}
            queuePosition={activeQueueIndex}
            queueTotal={filteredTasks.length}
            onSkip={onSkipTask ? () => onSkipTask(activeTask.id) : undefined}
          />
        </Suspense>
      )}

      {/* Withdrawal Request Modal */}
      {showWithdrawalDialog && (
        <Suspense fallback={<ModalSuspenseFallback />}>
          <WithdrawalModal
            availableBalance={walletState.balancePkr}
            returnVoucherBalancePKR={walletState.returnVoucherBalancePKR}
            promo10kBonusEnabled={promo10kBonusEnabled}
            promo10kThresholdPKR={promo10kThresholdPKR}
            promo10kRewardPKR={promo10kRewardPKR}
            promo10kExpiresAt={promo10kExpiresAt}
            promo10kBonusClaimed={walletState.promo10kBonusClaimed}
            onDismiss={onCloseWithdrawalDialog}
            onConfirmWithdrawal={onInitiateWithdrawal}
          />
        </Suspense>
      )}
    </div>
  );
});
