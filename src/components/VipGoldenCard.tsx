import React from 'react';
import { Award, CheckCircle2, Crown, Lock, Sparkles, ShoppingBag, Users } from 'lucide-react';
import type { GoldenCardStatus } from '../types/models';

interface VipGoldenCardProps {
  status: GoldenCardStatus;
  memberName?: string;
  referralCode?: string;
  onUseDiscount?: () => void;
}

export const VipGoldenCard: React.FC<VipGoldenCardProps> = ({
  status,
  memberName,
  referralCode,
  onUseDiscount,
}) => {
  const isVip = status.tier === 'VIP_GOLD_8';
  const isGold = status.tier === 'GOLD_5';
  const isUnlocked = isGold || isVip;

  // Progress targets
  const targetUsers = isGold ? 100 : isVip ? 100 : 50;
  const targetBuyers = isGold ? 30 : isVip ? 30 : 10;

  const userPct = Math.min(100, Math.round((status.referredUsersCount / targetUsers) * 100));
  const buyerPct = Math.min(100, Math.round((status.referredBuyersCount / targetBuyers) * 100));

  const quotaPct =
    status.shoppingLimitPKR > 0
      ? Math.min(100, Math.round((status.remainingQuotaPKR / status.shoppingLimitPKR) * 100))
      : 0;

  return (
    <div
      className={`relative overflow-hidden rounded-3xl border p-5 sm:p-6 shadow-2xl transition-all ${
        isVip
          ? 'border-amber-300/70 bg-gradient-to-br from-[#3b2906] via-[#785310] to-[#261a04] shadow-amber-500/25'
          : isGold
          ? 'border-amber-400/55 bg-gradient-to-br from-[#2d2107] via-[#5c400e] to-[#1e1505] shadow-amber-500/15'
          : 'border-amber-500/25 bg-gradient-to-br from-[#171923] via-[#211d15] to-[#11131b]'
      }`}
    >
      {/* Animated shimmer glow accents */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute -right-14 -top-14 h-48 w-48 rounded-full blur-3xl ${
          isUnlocked ? 'bg-amber-300/30 animate-pulse' : 'bg-amber-500/10'
        }`}
      />
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute -bottom-16 -left-12 h-44 w-44 rounded-full blur-3xl ${
          isVip ? 'bg-yellow-200/25 animate-pulse' : 'bg-amber-500/10'
        }`}
      />

      <div className="relative z-10 space-y-5">
        {/* Card Header */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={`flex h-12 w-12 items-center justify-center rounded-2xl border shadow-inner ${
                isVip
                  ? 'border-yellow-200/70 bg-gradient-to-br from-yellow-200 via-amber-400 to-yellow-600 text-amber-950'
                  : isGold
                  ? 'border-amber-300/60 bg-gradient-to-br from-amber-300 via-amber-500 to-amber-700 text-amber-950'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
              }`}
            >
              {isVip ? (
                <Crown className="h-6 w-6" />
              ) : isGold ? (
                <Award className="h-6 w-6" />
              ) : (
                <Lock className="h-5 w-5" />
              )}
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-amber-200/80">
                Boss Social Referral Privilege
              </p>
              <h3 className="text-lg sm:text-xl font-black tracking-tight text-white">
                {isVip
                  ? 'VIP Golden Card'
                  : isGold
                  ? 'Golden Card'
                  : 'VIP Golden Card (Locked)'}
              </h3>
              {(memberName || referralCode) && (
                <p className="text-xs text-amber-100/70">
                  {memberName ? memberName : 'Member'}
                  {referralCode ? ` • ID: ${referralCode}` : ''}
                </p>
              )}
            </div>
          </div>

          <div
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-1.5 text-xs font-extrabold tracking-wide ${
              isUnlocked
                ? 'border-yellow-200/70 bg-gradient-to-r from-amber-300 to-yellow-200 text-amber-950 shadow-lg shadow-amber-500/20'
                : 'border-amber-400/30 bg-black/40 text-amber-200'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            {isVip ? '8% OFF ACTIVE' : isGold ? '5% OFF ACTIVE' : 'UP TO 8% OFF'}
          </div>
        </div>

        {/* Active Quota Bar (when unlocked) */}
        {isUnlocked ? (
          <div className="rounded-2xl border border-amber-200/25 bg-black/30 p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-amber-100 flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-emerald-300" />
                Active Shopping Discount ({status.discountPct}% OFF)
              </span>
              <span className="font-extrabold text-amber-200">
                Remaining Quota: Rs. {Math.round(status.remainingQuotaPKR).toLocaleString()} / Rs.{' '}
                {status.shoppingLimitPKR.toLocaleString()}
              </span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-black/50 border border-amber-200/15">
              <div
                className="h-full rounded-full bg-gradient-to-r from-amber-300 via-yellow-200 to-emerald-300 transition-all duration-500"
                style={{ width: `${quotaPct}%` }}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-100/75">
              <span>Used: Rs. {Math.round(status.usedShoppingPKR).toLocaleString()}</span>
              {onUseDiscount && status.remainingQuotaPKR > 0 && (
                <button
                  type="button"
                  onClick={onUseDiscount}
                  className="font-bold text-amber-200 underline underline-offset-2 hover:text-white"
                >
                  Promote mein discount use karein →
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="grid gap-2.5 sm:grid-cols-2">
            <div className="rounded-xl border border-amber-400/25 bg-black/30 px-3.5 py-2.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
                Tier 1 • Golden Card
              </p>
              <p className="mt-0.5 text-sm font-extrabold text-white">5% OFF (Rs. 50,000 tak)</p>
              <p className="text-[11px] text-slate-300">50 Users + 10 Paid Buyers</p>
            </div>
            <div className="rounded-xl border border-yellow-300/30 bg-amber-500/[0.08] px-3.5 py-2.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-yellow-200">
                Tier 2 • VIP Golden Card
              </p>
              <p className="mt-0.5 text-sm font-extrabold text-white">8% OFF (Rs. 100,000 tak)</p>
              <p className="text-[11px] text-slate-300">100 Users + 30 Paid Buyers</p>
            </div>
          </div>
        )}

        {/* Milestone Progress Bars */}
        <div className="space-y-3 rounded-2xl border border-white/10 bg-black/25 p-3.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-amber-100">
              {isVip
                ? 'Maximum VIP Milestone Completed!'
                : isGold
                ? 'Next Upgrade: VIP Golden Card (8% OFF up to Rs. 100,000)'
                : 'Unlock Golden Card (5% OFF up to Rs. 50,000)'}
            </span>
            <span className="text-[11px] text-amber-200/80">
              {isVip ? '100% Unlocked' : `${targetUsers} Users & ${targetBuyers} Buyers`}
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 text-slate-200">
                  <Users className="h-3.5 w-3.5 text-amber-300" />
                  Referred Users
                </span>
                <span className="font-bold text-white">
                  {status.referredUsersCount}/{targetUsers}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-amber-500 to-yellow-300 transition-all duration-500"
                  style={{ width: `${userPct}%` }}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 text-slate-200">
                  <ShoppingBag className="h-3.5 w-3.5 text-emerald-300" />
                  Verified Buyers
                </span>
                <span className="font-bold text-white">
                  {status.referredBuyersCount}/{targetBuyers}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-300 transition-all duration-500"
                  style={{ width: `${buyerPct}%` }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Short Roman Urdu Guide */}
        <p className="text-[11px] leading-relaxed text-amber-100/80">
          <strong className="text-amber-200">Roman Urdu Guide:</strong> Jab aap ke referral link se{' '}
          <strong className="text-white">50 users</strong> join karein aur un mein se{' '}
          <strong className="text-white">10 users</strong> kam az kam 1 approved paid order karein,
          to aap ka <strong className="text-amber-200">Golden Card (5% OFF, Rs. 50,000 tak)</strong>{' '}
          automatically unlock ho jata hai. <strong className="text-white">100 users aur 30 buyers</strong>{' '}
          par <strong className="text-yellow-200">VIP Golden Card (8% OFF, Rs. 100,000 tak)</strong>{' '}
          milta hai jo Promote checkout par khud-ba-khud lag jata hai.
        </p>
      </div>
    </div>
  );
};
