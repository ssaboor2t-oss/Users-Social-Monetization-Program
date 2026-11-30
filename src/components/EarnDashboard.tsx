import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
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
  ImagePlus,
  Layers,
  Link2,
  Lock,
  MapPin,
  MessageCircle,
  BellRing,
  PlayCircle,
  Plus,
  RotateCcw,
  Search,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  ThumbsUp,
  Tv,
  UserCheck,
  Users,
  Volume2,
  VolumeX,
  Wallet,
  X,
} from 'lucide-react';
import {
  DAILY_LIMIT_GROUP_META,
  DailyLimitGroup,
  EarningTask,
  MASTER_MIN_WITHDRAWAL_PKR,
  PAYMENT_METHOD_META,
  PaymentMethod,
  SponsoredBannerAd,
  TASK_CATEGORY_META,
  TaskCategory,
  UserWalletState,
  WITHDRAWAL_LOCK_NOTICE_UR,
  WITHDRAWAL_STATUS_TITLE,
  WithdrawalStatus,
} from '../types/models';
import {
  fileToCompressedDataUrl,
  formatCountdownHhMmSs,
  formatPkr,
  formatPkrFixed,
  formatSecondsMmSs,
  roundPkr,
  safeNum,
  sha256File,
  sha256String,
} from '../utils/crypto';

interface EarnDashboardProps {
  tasks: EarningTask[];
  activeBannerAds?: SponsoredBannerAd[];
  selectedCategory: TaskCategory;
  onSelectCategory: (cat: TaskCategory) => void;
  walletState: UserWalletState;
  activeTask: EarningTask | null;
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
    options?: { isInstalledOnDevice?: boolean; screenshotHash?: string; screenshotBase64?: string }
  ) => Promise<boolean>;
  onApplyUnfollowPenalty: (taskTitle?: string) => void;
  onOpenWithdrawalSheet: () => void;
  onInitiateWithdrawal: (
    amount: number,
    method: PaymentMethod,
    accountNumber: string,
    accountTitle: string
  ) => Promise<void>;
  onNavigateToPromote?: () => void;
  onDemoSimulateReferral: () => void;
  onDemoAddFunds: (amount: number) => void;
  onDemoReset: () => void;
  onDemoFastForward: () => void;
  onNotify: (msg: string) => void;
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
    case TaskCategory.PLAY_STORE_TESTER:
    case TaskCategory.APP_DOWNLOAD:
      return <Download className={className} />;
    default:
      return <Layers className={className} />;
  }
};

export const EarnDashboard: React.FC<EarnDashboardProps> = ({
  tasks,
  activeBannerAds = [],
  selectedCategory,
  onSelectCategory,
  walletState,
  activeTask,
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
  onInitiateWithdrawal,
  onNavigateToPromote,
  onDemoSimulateReferral,
  onDemoAddFunds,
  onDemoReset,
  onDemoFastForward,
  onNotify,
}) => {
  const [limitsExpanded, setLimitsExpanded] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const filteredTasks = useMemo(() => {
    const list =
      selectedCategory === TaskCategory.ALL
        ? tasks
        : tasks.filter((t) => t.category === selectedCategory);
    return [...list].sort((a, b) => Number(b.isBoostedCampaign) - Number(a.isBoostedCampaign));
  }, [tasks, selectedCategory]);

  const progressRatio = Math.min(1, Math.max(0, walletState.balancePkr / MASTER_MIN_WITHDRAWAL_PKR));
  const remainingToWithdraw = Math.max(0, MASTER_MIN_WITHDRAWAL_PKR - walletState.balancePkr);
  const isWithdrawalUnlocked = walletState.hasPurchasedMin200Package === true;

  const referralCode = walletState.referralStatus.referralCode || 'BOSS-EARNER';
  const shareOrigin = typeof window !== 'undefined' ? window.location.origin : 'https://bosssocial.pk';
  const referralLink = `${shareOrigin}/?ref=${referralCode}`;
  const whatsappShareText = `Boss Social par real PKR kamayein aur apna channel ya business grow karein! Mere referral link se join karein (Code: ${referralCode}): ${referralLink}`;
  const whatsappShareUrl = `https://wa.me/?text=${encodeURIComponent(whatsappShareText)}`;

  const handleCopyReferral = () => {
    void navigator.clipboard?.writeText(referralCode);
    setCopiedCode(true);
    onNotify(`Referral Code copied: ${referralCode}`);
    window.setTimeout(() => setCopiedCode(false), 1800);
  };

  const handleCopyReferralLink = () => {
    void navigator.clipboard?.writeText(referralLink);
    setCopiedLink(true);
    onNotify(`Referral Link copied! Doston ke sath share karein.`);
    window.setTimeout(() => setCopiedLink(false), 1800);
  };

  return (
    <div className="space-y-4">
      {/* 1. Wallet Header Card */}
      <section className="rounded-2xl bg-gradient-to-br from-[#0F172A] via-[#0F172A] to-[#1E293B] border border-[#334155] p-4 sm:p-5 shadow-xl">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-400">
              <Wallet className="w-4 h-4 shrink-0" />
              <span>Available PKR Wallet</span>
              {isWithdrawalUnlocked ? (
                <span className="px-2 py-0.5 rounded bg-emerald-400/15 border border-emerald-400/40 text-[10px] font-extrabold text-emerald-300">
                  WITHDRAW UNLOCKED
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded bg-amber-400/15 border border-amber-400/40 text-[10px] font-extrabold text-amber-300">
                  FIRST WITHDRAW LOCKED
                </span>
              )}
            </div>
            <div className="mt-1 flex flex-wrap items-baseline gap-2">
              <span className="text-3xl sm:text-4xl font-extrabold font-mono text-white tabular-nums">
                {formatPkrFixed(walletState.balancePkr)}
              </span>
              {walletState.pendingEarningsPkr > 0 && (
                <span className="text-xs font-semibold text-amber-400">
                  +{formatPkr(walletState.pendingEarningsPkr)} pending
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-400 leading-relaxed">
              Lifetime Earned:{' '}
              <span className="text-slate-200 font-semibold font-mono tabular-nums">
                {formatPkrFixed(walletState.totalLifetimeEarnedPkr)}
              </span>{' '}
              • Completed:{' '}
              <span className="text-emerald-400 font-bold tabular-nums">
                {walletState.completedTasksCount}
              </span>
              {walletState.unfollowPenaltyCount > 0 && (
                <>
                  {' '}
                  • Fines:{' '}
                  <span className="text-red-400 font-bold tabular-nums">
                    {walletState.unfollowPenaltyCount} ({formatPkr(walletState.totalFinesDeductedPkr)})
                  </span>
                </>
              )}
            </p>
          </div>

          <button
            type="button"
            onClick={onOpenWithdrawalSheet}
            disabled={walletState.isSuspended || !isWithdrawalUnlocked}
            title={isWithdrawalUnlocked ? 'Open PKR Withdrawal' : WITHDRAWAL_LOCK_NOTICE_UR}
            className={`w-full sm:w-auto justify-center px-4 py-3 rounded-xl font-extrabold text-xs sm:text-sm flex items-center gap-2 transition shrink-0 ${
              !isWithdrawalUnlocked || walletState.isSuspended
                ? 'bg-[#1E293B] border border-amber-400/40 text-amber-300/80 opacity-85 cursor-not-allowed'
                : walletState.balancePkr >= MASTER_MIN_WITHDRAWAL_PKR
                  ? 'bg-emerald-400 hover:bg-emerald-300 text-[#020617] shadow-lg shadow-emerald-500/20 cursor-pointer'
                  : 'bg-[#1E293B] border border-[#334155] text-slate-300 hover:border-slate-500 cursor-pointer'
            }`}
          >
            {isWithdrawalUnlocked ? (
              <ArrowDownToLine className="w-4 h-4" />
            ) : (
              <Lock className="w-4 h-4 text-amber-400" />
            )}
            {isWithdrawalUnlocked ? 'Withdraw Now' : 'Withdraw Locked'}
          </button>
        </div>

        {/* Strict First Withdrawal Lock Banner (Requires Rs. 200+ Approved Package) */}
        {!isWithdrawalUnlocked && (
          <div className="mt-4 rounded-xl bg-amber-400/10 border border-amber-400/50 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Lock className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <p className="text-xs text-amber-100 leading-relaxed font-medium">
                {WITHDRAWAL_LOCK_NOTICE_UR}
              </p>
            </div>
            {onNavigateToPromote && (
              <button
                type="button"
                onClick={onNavigateToPromote}
                className="shrink-0 px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#020617] font-extrabold text-xs transition cursor-pointer"
              >
                Buy Rs. 200+ Package
              </button>
            )}
          </div>
        )}

        {/* Min Rs. 100 Withdrawal Progress */}
        <div className="mt-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs gap-2">
            <span className="text-slate-300 font-medium">
              {!isWithdrawalUnlocked
                ? `Min Balance Goal: ${formatPkrFixed(walletState.balancePkr)} / Rs. 100.00 (Unlocks permanently after Rs. 200+ package approval)`
                : remainingToWithdraw <= 0
                  ? '✅ Account Unlocked & Minimum Rs. 100 ready! Apply anytime with 24H timer.'
                  : `✅ Account Unlocked! Earn ${formatPkrFixed(remainingToWithdraw)} more to reach Rs. 100 minimum withdrawal.`}
            </span>
            <span className="font-mono font-bold text-emerald-400 tabular-nums shrink-0">
              {Math.round(progressRatio * 100)}%
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-[#020617] overflow-hidden border border-[#334155]/60">
            <div
              className="h-full bg-gradient-to-r from-emerald-500 to-emerald-300 transition-all duration-300"
              style={{ width: `${progressRatio * 100}%` }}
            />
          </div>
        </div>
      </section>

      {/* 2. Live 24-Hour Withdrawal Processing Banner */}
      {walletState.pendingWithdrawal && (
        <section className="rounded-2xl bg-[#0F172A] border border-amber-400/60 p-4 shadow-lg space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-amber-400/15 border border-amber-400/40 flex items-center justify-center text-amber-400">
                <Clock className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-white">
                  Withdrawal Pending (24H Verification)
                </h3>
                <p className="text-xs text-slate-400">
                  {PAYMENT_METHOD_META[walletState.pendingWithdrawal.method].displayName} •{' '}
                  {walletState.pendingWithdrawal.accountNumber} ({walletState.pendingWithdrawal.accountTitle})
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

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#334155]">
            <span className="text-[11px] text-slate-400">
              {walletState.pendingWithdrawal.transactionRef
                ? `Ref: ${walletState.pendingWithdrawal.transactionRef}`
                : 'Anti-fraud audit & Easypaisa/Bank dispatch in progress'}
            </span>
            <button
              type="button"
              onClick={onDemoFastForward}
              className="px-3 py-1.5 rounded-lg bg-amber-400/15 border border-amber-400/50 text-amber-300 hover:bg-amber-400/25 text-xs font-bold transition cursor-pointer"
            >
              Fast-Forward 24H (Demo Complete)
            </button>
          </div>
        </section>
      )}

      {/* 3. Referral & Collapsible 13-Category Daily Limits Card */}
      <section className="rounded-2xl bg-[#0F172A] border border-[#334155] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-400/15 border border-emerald-400/40 flex items-center justify-center text-emerald-400">
              <Users className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-white">
                Optional Referral Bonus (Rs. 10 + 10% Lifetime)
              </h3>
              <p className="text-[11px] text-slate-400">
                Rs. 200+ package approve hone ke baad Rs. 100 par withdraw open hai — refer optional extra income ke liye hai
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopyReferral}
              title="Copy Referral Code"
              className="px-3 py-1.5 rounded-lg bg-[#1E293B] border border-[#334155] hover:border-emerald-400/60 text-xs font-mono font-bold text-emerald-400 flex items-center gap-1.5 cursor-pointer"
            >
              {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {referralCode}
            </button>
            <button
              type="button"
              onClick={onDemoSimulateReferral}
              className="px-2.5 py-1.5 rounded-lg bg-emerald-400/15 border border-emerald-400/40 text-emerald-300 hover:bg-emerald-400/25 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
            >
              <Share2 className="w-3 h-3" />
              Test +Rs.30
            </button>
          </div>
        </div>

        {/* Unique Shareable Referral Link + Copy Link & WhatsApp Share */}
        <div className="rounded-xl bg-[#020617] border border-[#334155]/90 p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-slate-300 flex items-center gap-1.5">
              <Link2 className="w-3.5 h-3.5 text-emerald-400" />
              Your Unique Referral Link
            </span>
            <span className="text-[10px] font-semibold text-emerald-400">
              Code: <span className="font-mono font-extrabold">{referralCode}</span>
            </span>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <div className="flex-1 min-w-0 rounded-lg bg-[#0F172A] border border-[#334155] px-3 py-2 text-[11px] font-mono text-slate-200 truncate select-all">
              {referralLink}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopyReferralLink}
                className="flex-1 sm:flex-initial px-3.5 py-2 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-[#020617] text-xs font-extrabold flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedLink ? 'Copied!' : 'Copy Link'}
              </button>
              <a
                href={whatsappShareUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 sm:flex-initial px-3.5 py-2 rounded-lg bg-[#25D366]/20 hover:bg-[#25D366]/30 border border-[#25D366]/60 text-[#4ADE80] text-xs font-extrabold flex items-center justify-center gap-1.5 transition"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                Share on WhatsApp
              </a>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
          <div className="rounded-xl bg-[#020617] border border-[#334155]/70 p-2.5">
            <p className="text-[10px] text-slate-400 uppercase font-bold">Invited</p>
            <p className="text-sm font-extrabold text-white font-mono tabular-nums mt-0.5">
              {walletState.referralStatus.totalInvited}
            </p>
          </div>
          <div className="rounded-xl bg-[#020617] border border-[#334155]/70 p-2.5">
            <p className="text-[10px] text-slate-400 uppercase font-bold">Qualified (10+)</p>
            <p className="text-sm font-extrabold text-emerald-400 font-mono tabular-nums mt-0.5">
              {walletState.referralStatus.qualifiedReferees}
            </p>
          </div>
          <div className="rounded-xl bg-[#020617] border border-[#334155]/70 p-2.5">
            <p className="text-[10px] text-slate-400 uppercase font-bold">Join Bonus</p>
            <p className="text-sm font-extrabold text-amber-400 font-mono tabular-nums mt-0.5">
              {formatPkr(walletState.referralStatus.joiningBonusUnlockedPkr)}
            </p>
          </div>
          <div className="rounded-xl bg-[#020617] border border-[#334155]/70 p-2.5">
            <p className="text-[10px] text-slate-400 uppercase font-bold">10% Commission</p>
            <p className="text-sm font-extrabold text-emerald-400 font-mono tabular-nums mt-0.5">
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
              Live 10% Commission Tracker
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

      {/* Sponsored Banner Ads Strip (Static Banner Ad 7D campaigns) */}
      {activeBannerAds.length > 0 && (
        <section className="rounded-2xl bg-[#0F172A] border border-cyan-400/40 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase tracking-wide text-cyan-300 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" />
              Sponsored Banner Ads ({activeBannerAds.length})
            </span>
            <span className="text-[10px] font-semibold text-slate-400">Featured 7-Day Placements</span>
          </div>
          <div data-drag-scroll="x" className="flex items-stretch gap-2.5 overflow-x-auto pb-1">
            {activeBannerAds.map((ad) => (
              <a
                key={ad.id}
                href={ad.targetUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="shrink-0 min-w-[230px] max-w-[280px] rounded-xl bg-[#020617] border border-cyan-400/35 hover:border-cyan-300 p-3 flex items-center justify-between gap-2 transition"
              >
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-white truncate">{ad.title}</p>
                  <p className="text-[10px] text-slate-400 truncate mt-0.5">{ad.sponsorName}</p>
                </div>
                <ExternalLink className="w-4 h-4 text-cyan-300 shrink-0" />
              </a>
            ))}
          </div>
        </section>
      )}

      {/* 4. Task Category Filter Strip */}
      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-extrabold text-white flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-emerald-400" />
            Live Earning Tasks ({filteredTasks.length})
          </h2>
          <span className="text-[11px] text-slate-400">Min Rs. 1.00 / Clip • 50% Exact Share</span>
        </div>

        <div data-drag-scroll="x" className="flex items-center gap-2 overflow-x-auto pb-1 select-none">
          {Object.values(TaskCategory).map((cat) => {
            const meta = TASK_CATEGORY_META[cat];
            const active = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => onSelectCategory(cat)}
                className={`shrink-0 px-3 py-2 rounded-xl border text-left transition cursor-pointer flex items-center gap-2 ${
                  active
                    ? 'bg-emerald-400 text-[#020617] border-emerald-400 font-extrabold'
                    : 'bg-[#0F172A] text-slate-200 border-[#334155] hover:border-slate-500'
                }`}
              >
                <CategoryIcon
                  category={cat}
                  className={`w-4 h-4 ${active ? 'text-[#020617]' : 'text-emerald-400'}`}
                />
                <div className="leading-tight">
                  <div className="text-xs font-bold whitespace-nowrap">{meta.titleEn}</div>
                  <div
                    className={`text-[10px] whitespace-nowrap ${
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

      {/* 5. Task Cards Grid */}
      <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {filteredTasks.map((task) => {
          const used = walletState.dailyTaskCounts[task.dailyLimitGroup] ?? 0;
          const max = walletState.dailyLimitMaxMap[task.dailyLimitGroup];
          const limitReached = used >= max;
          const catMeta = TASK_CATEGORY_META[task.category];

          return (
            <div
              key={task.id}
              className={`rounded-2xl bg-[#0F172A] border p-4 flex flex-col justify-between gap-3 transition ${
                task.isBoostedCampaign
                  ? 'border-amber-400/70 shadow-lg shadow-amber-500/5'
                  : 'border-[#334155]'
              }`}
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className="px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase"
                      style={{
                        backgroundColor: `${catMeta.brandColor}22`,
                        color: catMeta.brandColor,
                      }}
                    >
                      {catMeta.titleEn}
                    </span>
                    {task.isBoostedCampaign && (
                      <span className="px-2 py-0.5 rounded-md bg-amber-400/20 text-amber-300 border border-amber-400/40 text-[10px] font-extrabold flex items-center gap-1">
                        <Flame className="w-3 h-3" />
                        BOOSTED AD
                      </span>
                    )}
                    {task.isGiftCampaign && (
                      <span className="px-2 py-0.5 rounded-md bg-purple-400/20 text-purple-300 border border-purple-400/40 text-[10px] font-extrabold flex items-center gap-1">
                        <Gift className="w-3 h-3" />
                        FREE GIFT
                      </span>
                    )}
                    {task.targetUrls && task.targetUrls.length > 1 && (
                      <span className="px-2 py-0.5 rounded-md bg-cyan-400/15 text-cyan-300 border border-cyan-400/35 text-[10px] font-extrabold">
                        {task.targetUrls.length} Rotating Clips
                      </span>
                    )}
                  </div>
                  <span className="text-base font-extrabold font-mono text-emerald-400 tabular-nums shrink-0">
                    +{formatPkr(task.rewardPkr)}
                  </span>
                </div>

                <div>
                  <h3 className="text-sm font-extrabold text-white leading-snug">{task.title}</h3>
                  <p className="text-xs text-slate-400 mt-1 line-clamp-2">{task.description}</p>
                </div>
              </div>

              <div className="pt-2 border-t border-[#334155]/80 flex items-center justify-between gap-2">
                <div className="text-[11px] text-slate-400">
                  <span className="text-slate-300 font-semibold">{task.sponsorName}</span>
                  {task.payoutBreakdownNote && (
                    <div className="text-[10px] text-slate-500">{task.payoutBreakdownNote}</div>
                  )}
                </div>

                {task.isCompleted ? (
                  <span className="px-3 py-1.5 rounded-xl bg-emerald-400/15 border border-emerald-400/40 text-emerald-400 text-xs font-extrabold flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Completed
                  </span>
                ) : task.isPendingVerification ? (
                  <span className="px-3 py-1.5 rounded-xl bg-amber-400/15 border border-amber-400/40 text-amber-300 text-xs font-extrabold flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5" />
                    In Review
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={limitReached}
                    onClick={() => onStartTask(task)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition cursor-pointer ${
                      limitReached
                        ? 'bg-[#1E293B] text-slate-500 cursor-not-allowed'
                        : 'bg-emerald-400 hover:bg-emerald-300 text-[#020617]'
                    }`}
                  >
                    {limitReached ? `Limit ${used}/${max}` : 'Start Task'}
                  </button>
                )}
              </div>

              {/* 1. Daily Task Green Progress Bar */}
              <div className="pt-2 border-t border-[#334155]/60 space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-400 font-medium">Daily Progress:</span>
                  <span className="font-mono font-bold text-emerald-400 tabular-nums">
                    {used}/{max} ({Math.min(100, Math.round((used / Math.max(1, max)) * 100))}%)
                  </span>
                </div>
                <div className="h-[6px] w-full rounded-full bg-[#020617] overflow-hidden border border-[#334155]/60">
                  <div
                    className="h-full bg-[#10B981] transition-all duration-300"
                    style={{ width: `${Math.min(100, Math.max(0, (used / Math.max(1, max)) * 100))}%` }}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </section>

      {/* 6. Withdrawal History Section */}
      {walletState.withdrawalHistory.length > 0 && (
        <section className="rounded-2xl bg-[#0F172A] border border-[#334155] p-4 space-y-3">
          <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
            <History className="w-4 h-4 text-emerald-400" />
            Payout History ({walletState.withdrawalHistory.length})
          </h3>
          <div className="space-y-2">
            {walletState.withdrawalHistory.map((w) => {
              const isProcessing =
                w.status === WithdrawalStatus.PROCESSING ||
                (w.status === WithdrawalStatus.APPROVED && w.remainingSeconds > 0);
              return (
                <div
                  key={w.id}
                  className="rounded-xl bg-[#020617] border border-[#334155]/80 p-3.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-xs font-extrabold text-white truncate">
                        {PAYMENT_METHOD_META[w.method].displayName} • {w.accountNumber}
                      </p>
                      {isProcessing && (
                        <span className="px-2 py-0.5 rounded bg-amber-400/15 border border-amber-400/40 text-amber-300 text-[9px] font-black flex items-center gap-1">
                          <Clock className="w-3 h-3 animate-spin" />
                          24H TIMER
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {w.accountTitle} •{' '}
                      <span className="text-emerald-400 font-medium">
                        {w.userNotice || WITHDRAWAL_STATUS_TITLE[w.status]}
                      </span>
                    </p>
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
                          w.status === WithdrawalStatus.APPROVED
                            ? 'bg-emerald-400/20 text-emerald-400 border border-emerald-400/40'
                            : 'bg-red-400/20 text-red-400 border border-red-400/40'
                        }`}
                      >
                        {w.status === WithdrawalStatus.APPROVED ? 'Paid' : 'Rejected'}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 7. Quick Test Controls Bar */}
      <section className="rounded-2xl bg-[#0F172A] border border-[#334155] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-slate-400">Quick Test Controls:</span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onDemoAddFunds(10)}
            className="px-3 py-1.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-[#020617] text-xs font-extrabold flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            +Rs. 10
          </button>
          <button
            type="button"
            onClick={onDemoReset}
            className="px-3 py-1.5 rounded-lg border border-[#334155] hover:border-slate-500 text-slate-200 text-xs font-semibold flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>
        </div>
      </section>

      {/* Active Task Execution & Anti-Fraud Verification Modal */}
      {activeTask && (
        <TaskActiveModal
          task={activeTask}
          hasLaunchedExternalLink={hasLaunchedExternalLink}
          verificationError={verificationError}
          onMarkExternalLinkOpened={onMarkExternalLinkOpened}
          onClearVerificationError={onClearVerificationError}
          onCancel={onCancelTask}
          onComplete={onVerifyAndCompleteTask}
          onTriggerUnfollowPenalty={() => onApplyUnfollowPenalty(activeTask.title)}
        />
      )}

      {/* Withdrawal Request Modal */}
      {showWithdrawalDialog && (
        <WithdrawalModal
          availableBalance={walletState.balancePkr}
          onDismiss={onCloseWithdrawalDialog}
          onConfirmWithdrawal={onInitiateWithdrawal}
        />
      )}
    </div>
  );
};

/* =================== TASK ACTIVE MODAL =================== */

interface TaskActiveModalProps {
  task: EarningTask;
  hasLaunchedExternalLink: boolean;
  verificationError: string | null;
  onMarkExternalLinkOpened: () => void;
  onClearVerificationError: () => void;
  onCancel: () => void;
  onComplete: (
    task: EarningTask,
    options?: { isInstalledOnDevice?: boolean; screenshotHash?: string; screenshotBase64?: string }
  ) => Promise<boolean>;
  onTriggerUnfollowPenalty: () => void;
}

const TaskActiveModal: React.FC<TaskActiveModalProps> = ({
  task,
  hasLaunchedExternalLink,
  verificationError,
  onMarkExternalLinkOpened,
  onClearVerificationError,
  onCancel,
  onComplete,
  onTriggerUnfollowPenalty,
}) => {
  const [remainingSeconds, setRemainingSeconds] = useState(task.isVideoTask ? task.durationSeconds : 0);
  const [isMuted, setIsMuted] = useState(false);
  const [antiFraudWarning, setAntiFraudWarning] = useState<string | null>(null);
  const [proofBase64, setProofBase64] = useState<string | null>(null);
  const [proofHash, setProofHash] = useState<string | null>(null);
  const [proofLabel, setProofLabel] = useState<string | null>(null);
  const [appInstalledConfirmed, setAppInstalledConfirmed] = useState(
    task.category !== TaskCategory.APP_DOWNLOAD && task.category !== TaskCategory.PLAY_STORE_TESTER
  );
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!task.isVideoTask || !hasLaunchedExternalLink || isMuted || remainingSeconds <= 0) return;
    const id = window.setInterval(() => {
      setRemainingSeconds((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [task.isVideoTask, hasLaunchedExternalLink, isMuted, remainingSeconds]);

  const handleMuteToggle = (muted: boolean) => {
    setIsMuted(muted);
    if (muted && task.isVideoTask) {
      setRemainingSeconds(task.durationSeconds);
      setAntiFraudWarning('⚠️ Audio Mute Detected! Anti-fraud timer reset to full duration.');
    } else {
      setAntiFraudWarning(null);
    }
  };

  const handleSimulateSkip = () => {
    setRemainingSeconds(task.durationSeconds);
    setAntiFraudWarning('⚠️ Video Skip / Seek Detected! Watch full duration continuously.');
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    onClearVerificationError();
    try {
      const [hash, dataUrl] = await Promise.all([sha256File(file), fileToCompressedDataUrl(file)]);
      setProofHash(hash);
      setProofBase64(dataUrl);
      setProofLabel(`${file.name} (SHA-256: ${hash.slice(0, 10)}...)`);
    } catch {
      setAntiFraudWarning('Image load karne mein masla aaya. Dubara select karein.');
    }
  };

  const handleGenerateOriginalProof = async () => {
    onClearVerificationError();
    const uniqueToken = `PROOF_${task.id}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const hash = await sha256String(uniqueToken);
    setProofHash(hash);
    setProofBase64('data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/BossSocialOriginalProof');
    setProofLabel(`Original Proof Attached (SHA-256: ${hash.slice(0, 10)}...)`);
  };

  const canVerify =
    hasLaunchedExternalLink &&
    Boolean(proofHash) &&
    (!task.isVideoTask || remainingSeconds === 0) &&
    !submitting;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
      <div className="w-full max-w-lg rounded-2xl bg-[#0F172A] border border-emerald-400/50 shadow-2xl overflow-hidden max-h-[90dvh] flex flex-col">
        <div className="px-5 py-3.5 border-b border-[#334155] flex items-center justify-between">
          <div className="min-w-0">
            <p className="text-[11px] font-extrabold uppercase text-emerald-400">
              {TASK_CATEGORY_META[task.category].titleEn} • +{formatPkr(task.rewardPkr)}
            </p>
            <h3 className="text-sm font-extrabold text-white truncate">{task.title}</h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="text-slate-400 hover:text-white p-1 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          <p className="text-xs text-slate-300 leading-relaxed">{task.description}</p>

          {/* Step 1: External Task URL */}
          <div className="rounded-xl bg-[#020617] border border-[#334155] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-white">
                Step 1: Open Target Link
                {task.targetUrls && task.targetUrls.length > 1
                  ? ` (Random Pick from ${task.targetUrls.length})`
                  : ''}
              </span>
              {hasLaunchedExternalLink && (
                <span className="text-[11px] font-bold text-emerald-400 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Opened
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400 truncate font-mono">{task.targetUrl}</p>
            <a
              href={task.targetUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={onMarkExternalLinkOpened}
              className="w-full h-10 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-[#020617] font-extrabold text-xs flex items-center justify-center gap-2 transition"
            >
              <ExternalLink className="w-4 h-4" />
              Open Target Page / Video
            </a>
          </div>

          {/* Step 2 (Video Watch Timer + Anti-Fraud Controls) */}
          {task.isVideoTask && (
            <div className="rounded-xl bg-[#1E293B] border border-[#334155] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold text-white">
                  Step 2: Watch Timer ({task.durationSeconds}s)
                </span>
                <span className="text-sm font-mono font-extrabold text-amber-400 tabular-nums">
                  {formatSecondsMmSs(remainingSeconds)}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleMuteToggle(!isMuted)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border flex items-center gap-1 cursor-pointer ${
                    isMuted
                      ? 'bg-red-950/60 border-red-400 text-red-300'
                      : 'bg-[#020617] border-[#334155] text-slate-200'
                  }`}
                >
                  {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                  {isMuted ? 'Muted (Timer Paused)' : 'Volume ON'}
                </button>
                <button
                  type="button"
                  onClick={handleSimulateSkip}
                  className="px-2.5 py-1.5 rounded-lg bg-[#020617] border border-[#334155] text-[11px] font-bold text-slate-300 hover:text-white cursor-pointer"
                >
                  Test Skip Reset
                </button>
                {hasLaunchedExternalLink && remainingSeconds > 0 && (
                  <button
                    type="button"
                    onClick={() => setRemainingSeconds(0)}
                    className="px-2.5 py-1.5 rounded-lg bg-emerald-400/15 border border-emerald-400/50 text-emerald-300 text-[11px] font-bold cursor-pointer"
                  >
                    Demo Fast-Finish
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Step 2b (App Download / Play Store Tester Confirmation) */}
          {(task.category === TaskCategory.APP_DOWNLOAD ||
            task.category === TaskCategory.PLAY_STORE_TESTER) && (
            <label className="rounded-xl bg-[#1E293B] border border-[#334155] p-3 flex items-center justify-between gap-3 cursor-pointer">
              <div className="flex items-center gap-2.5">
                <Smartphone className="w-5 h-5 text-emerald-400 shrink-0" />
                <div>
                  <p className="text-xs font-bold text-white">App Installed &amp; Opened</p>
                  <p className="text-[11px] text-slate-400 font-mono">
                    {task.packageName || 'Play Store Package'}
                  </p>
                </div>
              </div>
              <input
                type="checkbox"
                checked={appInstalledConfirmed}
                onChange={(e) => setAppInstalledConfirmed(e.target.checked)}
                className="w-4 h-4 accent-emerald-400"
              />
            </label>
          )}

          {/* Unfollow Rs. 50 Fine Notice */}
          {task.isFollowOrSubscribeTask && (
            <div className="rounded-xl bg-amber-400/10 border border-amber-400/40 p-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-start gap-2 flex-1 min-w-[200px]">
                <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <p className="text-[11px] text-amber-200 leading-snug">
                  Anti-Fraud Policy: Later unfollowing or unsubscribing deducts{' '}
                  <strong className="text-white">Rs. 50.00</strong> fine automatically.
                </p>
              </div>
              <button
                type="button"
                onClick={onTriggerUnfollowPenalty}
                className="px-2.5 py-1 rounded-lg bg-red-500/20 border border-red-400/50 text-red-300 text-[10px] font-bold cursor-pointer"
              >
                Test -Rs.50 Fine
              </button>
            </div>
          )}

          {/* Step 3: SHA-256 Screenshot Proof Attachment */}
          <div className="rounded-xl bg-[#020617] border border-[#334155] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold text-white">
                Screenshot Proof (SHA-256 Duplicate Guard)
              </span>
              {proofHash && <BadgeCheck className="w-4 h-4 text-emerald-400" />}
            </div>

            {proofLabel && (
              <p className="text-[11px] font-mono text-emerald-400 bg-emerald-400/10 border border-emerald-400/30 rounded-lg px-2.5 py-1.5 truncate">
                {proofLabel}
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="h-10 rounded-xl bg-[#1E293B] border border-[#334155] hover:border-emerald-400/60 text-xs font-bold text-white flex items-center justify-center gap-2 cursor-pointer">
                <ImagePlus className="w-4 h-4 text-emerald-400" />
                Upload Screenshot
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => void handleFileChange(e)}
                  className="hidden"
                />
              </label>
              <button
                type="button"
                onClick={() => void handleGenerateOriginalProof()}
                className="h-10 rounded-xl border border-emerald-400/50 text-emerald-300 hover:bg-emerald-400/10 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" />
                Quick Original Proof
              </button>
            </div>
          </div>

          {(antiFraudWarning || verificationError) && (
            <div className="rounded-xl bg-red-950/90 border border-red-400 p-3 text-xs font-semibold text-red-100 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{verificationError || antiFraudWarning}</span>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-[#334155] flex items-center gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="flex-1 h-11 rounded-xl border border-[#334155] text-slate-300 hover:text-white text-xs font-bold cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!canVerify}
            onClick={() => {
              setSubmitting(true);
              void onComplete(task, {
                isInstalledOnDevice: appInstalledConfirmed,
                screenshotHash: proofHash || undefined,
                screenshotBase64: proofBase64 || undefined,
              }).finally(() => setSubmitting(false));
            }}
            className="flex-[2] h-11 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:bg-[#1E293B] disabled:text-slate-500 text-[#020617] text-xs font-extrabold transition cursor-pointer"
          >
            {submitting ? 'Verifying SHA-256...' : `Verify & Claim ${formatPkr(task.rewardPkr)}`}
          </button>
        </div>
      </div>
    </div>
  );
};

/* =================== WITHDRAWAL MODAL =================== */

interface WithdrawalModalProps {
  availableBalance: number;
  onDismiss: () => void;
  onConfirmWithdrawal: (
    amount: number,
    method: PaymentMethod,
    accountNumber: string,
    accountTitle: string
  ) => Promise<void>;
}

const WithdrawalModal: React.FC<WithdrawalModalProps> = ({
  availableBalance,
  onDismiss,
  onConfirmWithdrawal,
}) => {
  const [selectedMethod, setSelectedMethod] = useState<PaymentMethod>(PaymentMethod.EASYPAISA);
  const [amountInput, setAmountInput] = useState(() =>
    String(Math.floor(Math.min(availableBalance, Math.max(MASTER_MIN_WITHDRAWAL_PKR, availableBalance))))
  );
  const [accountNumber, setAccountNumber] = useState('');
  const [accountTitle, setAccountTitle] = useState('');
  const [errorText, setErrorText] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const quickAmounts = [100, 250, 500].filter((a) => a <= availableBalance);

  const handleSubmit = async () => {
    const amount = parseFloat(amountInput);
    if (Number.isNaN(amount) || amount < MASTER_MIN_WITHDRAWAL_PKR) {
      setErrorText('Minimum withdrawal Rs. 100 PKR hai.');
      return;
    }
    if (amount > availableBalance) {
      setErrorText('Wallet mein kaafi balance nahi hai.');
      return;
    }
    if (!accountNumber.trim() || accountNumber.trim().length < 4) {
      setErrorText('Sahi Account / Wallet Number darj karein.');
      return;
    }
    if (!accountTitle.trim() || accountTitle.trim().length < 2) {
      setErrorText('Sahi Account Title darj karein.');
      return;
    }
    setSubmitting(true);
    await onConfirmWithdrawal(amount, selectedMethod, accountNumber, accountTitle);
    setSubmitting(false);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
      <div className="w-full max-w-md rounded-2xl bg-[#0F172A] border border-emerald-400/50 shadow-2xl overflow-hidden max-h-[90dvh] flex flex-col">
        <div className="px-5 py-3.5 border-b border-[#334155] flex items-center justify-between">
          <div>
            <h3 className="text-base font-extrabold text-white">Withdraw PKR</h3>
            <p className="text-[11px] text-emerald-400 font-semibold">
              Available: {formatPkrFixed(availableBalance)} • Min Rs. 100
            </p>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            className="text-slate-400 hover:text-white p-1 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          <div>
            <label className="block text-xs font-bold text-slate-300 mb-1.5">
              Select Payout Gateway
            </label>
            <div className="grid grid-cols-2 gap-2">
              {Object.values(PaymentMethod).map((method) => {
                const meta = PAYMENT_METHOD_META[method];
                const active = selectedMethod === method;
                return (
                  <button
                    key={method}
                    type="button"
                    onClick={() => setSelectedMethod(method)}
                    className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                      active
                        ? 'bg-emerald-400/15 border-emerald-400 text-white'
                        : 'bg-[#020617] border-[#334155] text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    <p className="text-xs font-extrabold">{meta.displayName}</p>
                    <p className="text-[10px] text-slate-400 mt-0.5">{meta.subtitle}</p>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-300 mb-1.5">
              Amount (PKR)
            </label>
            <input
              type="number"
              min={MASTER_MIN_WITHDRAWAL_PKR}
              max={availableBalance}
              value={amountInput}
              onChange={(e) => {
                setAmountInput(e.target.value);
                setErrorText(null);
              }}
              className="w-full h-11 px-3.5 rounded-xl bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-sm font-mono font-bold text-white"
            />
            <div className="flex flex-wrap gap-1.5 mt-2">
              {quickAmounts.map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setAmountInput(String(amt))}
                  className="px-2.5 py-1 rounded-lg bg-[#1E293B] border border-[#334155] text-[11px] font-mono font-bold text-emerald-400 hover:border-emerald-400 cursor-pointer"
                >
                  Rs. {amt}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setAmountInput(String(Math.floor(availableBalance)))}
                className="px-2.5 py-1 rounded-lg bg-[#1E293B] border border-[#334155] text-[11px] font-bold text-amber-400 hover:border-amber-400 cursor-pointer"
              >
                Max ({formatPkr(Math.floor(availableBalance))})
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-300 mb-1">
              Account / IBAN Number *
            </label>
            <input
              type="text"
              value={accountNumber}
              onChange={(e) => {
                setAccountNumber(e.target.value);
                setErrorText(null);
              }}
              placeholder={PAYMENT_METHOD_META[selectedMethod].accountNumberHint}
              className="w-full h-11 px-3.5 rounded-xl bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-sm font-mono text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-300 mb-1">
              Account Title *
            </label>
            <input
              type="text"
              value={accountTitle}
              onChange={(e) => {
                setAccountTitle(e.target.value);
                setErrorText(null);
              }}
              placeholder="e.g. Muhammad Ali"
              className="w-full h-11 px-3.5 rounded-xl bg-[#020617] border border-[#334155] focus:border-emerald-400 outline-none text-sm text-white"
            />
          </div>

          {errorText && <p className="text-xs font-semibold text-red-400">{errorText}</p>}
        </div>

        <div className="px-5 py-3.5 border-t border-[#334155] flex items-center gap-2.5">
          <button
            type="button"
            onClick={onDismiss}
            className="flex-1 h-11 rounded-xl border border-[#334155] text-slate-300 text-xs font-bold cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleSubmit()}
            className="flex-[2] h-11 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-[#020617] text-xs font-extrabold cursor-pointer"
          >
            {submitting ? 'Submitting...' : 'Submit Withdrawal (24H)'}
          </button>
        </div>
      </div>
    </div>
  );
};
