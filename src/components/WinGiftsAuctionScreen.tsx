import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Clock,
  Crown,
  Flame,
  Gavel,
  Gift,
  Loader2,
  Plus,
  Sparkles,
  Ticket,
  Trophy,
  Wallet,
} from 'lucide-react';
import {
  AUCTION_MODE_META,
  AuctionBid,
  AuctionItem,
  AuctionMode,
} from '../types/models';
import {
  observeLiveAuctions,
  observeUserAuctionBids,
  placeAuctionBid,
} from '../services/auctionService';
import { formatPkr, formatPkrFixed } from '../utils/crypto';
import { RomanUrduGuideCard } from './RomanUrduGuideCard';

export interface WinGiftsAuctionScreenProps {
  currentUid: string;
  currentUserName: string;
  currentUserEmail: string;
  isFirebaseUser: boolean;
  isSuspended: boolean;
  walletBalancePkr: number;
  returnVoucherBalancePkr: number;
  voucherMaxDiscountPct: number;
  onOpenAddFunds: () => void;
  onNavigateToPromote: () => void;
  onNotify: (msg: string) => void;
}

type FilterTab = 'ALL' | AuctionMode | 'MY_BIDS';

function formatRemainingTime(endsAtMillis: number | undefined, nowMs: number): {
  text: string;
  isFinalMinute: boolean;
  isExpired: boolean;
} {
  if (!endsAtMillis) {
    return { text: 'Count-Based', isFinalMinute: false, isExpired: false };
  }
  const diff = Math.max(0, Math.floor((endsAtMillis - nowMs) / 1000));
  if (diff <= 0) {
    return { text: 'Ended', isFinalMinute: false, isExpired: true };
  }
  const days = Math.floor(diff / 86400);
  const hours = Math.floor((diff % 86400) / 3600);
  const mins = Math.floor((diff % 3600) / 60);
  const secs = diff % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  const text =
    days > 0 ? `${days}d ${pad(hours)}h ${pad(mins)}m ${pad(secs)}s` : `${pad(hours)}:${pad(mins)}:${pad(secs)}`;
  return { text, isFinalMinute: diff <= 60, isExpired: false };
}

export const WinGiftsAuctionScreen: React.FC<WinGiftsAuctionScreenProps> = ({
  currentUid,
  currentUserName,
  currentUserEmail,
  isFirebaseUser,
  isSuspended,
  walletBalancePkr,
  returnVoucherBalancePkr,
  voucherMaxDiscountPct,
  onOpenAddFunds,
  onNavigateToPromote,
  onNotify,
}) => {
  const [auctions, setAuctions] = useState<AuctionItem[]>([]);
  const [myBids, setMyBids] = useState<AuctionBid[]>([]);
  const [filterTab, setFilterTab] = useState<FilterTab>('ALL');
  const [bidInputs, setBidInputs] = useState<Record<string, string>>({});
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [lowBalanceAuctionId, setLowBalanceAuctionId] = useState<string | null>(null);
  const [cardErrors, setCardErrors] = useState<Record<string, string>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const unsubAuctions = observeLiveAuctions(setAuctions);
    const unsubBids =
      isFirebaseUser && currentUid
        ? observeUserAuctionBids(currentUid, setMyBids)
        : () => {};
    return () => {
      unsubAuctions();
      unsubBids();
    };
  }, [currentUid, isFirebaseUser]);

  const enteredAuctionIds = useMemo(
    () => new Set(myBids.map((b) => b.auctionId)),
    [myBids]
  );

  const visibleAuctions = useMemo(() => {
    if (filterTab === 'MY_BIDS') return [];
    const list =
      filterTab === 'ALL' ? auctions : auctions.filter((a) => a.mode === filterTab);
    return [...list].sort((a, b) => {
      const rank = (s: AuctionItem['status']) =>
        s === 'LIVE' ? 0 : s === 'UPCOMING' ? 1 : 2;
      return rank(a.status) - rank(b.status) || b.createdAtMillis - a.createdAtMillis;
    });
  }, [auctions, filterTab]);

  const handleIntegerInputChange = (auctionId: string, raw: string) => {
    // Strip ALL non-digit characters (blocks ".", ",", "-", "e", spaces)
    const digitsOnly = raw.replace(/[^0-9]/g, '');
    setBidInputs((prev) => ({ ...prev, [auctionId]: digitsOnly }));
    setCardErrors((prev) => ({ ...prev, [auctionId]: '' }));
    setLowBalanceAuctionId(null);
  };

  const handlePlaceBid = async (auction: AuctionItem) => {
    setCardErrors((prev) => ({ ...prev, [auction.id]: '' }));
    setLowBalanceAuctionId(null);

    if (isSuspended) {
      onNotify('Account suspended: Official WhatsApp Support se rabta karein.');
      return;
    }
    if (!isFirebaseUser) {
      setCardErrors((prev) => ({
        ...prev,
        [auction.id]: 'Bid lagane ke liye verified Google account se sign in karein.',
      }));
      return;
    }

    const rawVal = (bidInputs[auction.id] || '').trim();
    if (!rawVal || !/^\d+$/.test(rawVal)) {
      setCardErrors((prev) => ({
        ...prev,
        [auction.id]: `Sirf poora number (${auction.minBidNumber} se ${auction.maxBidNumber}) likhein — point allowed nahi hai.`,
      }));
      return;
    }
    const parsedBid = Number(rawVal);
    if (!Number.isInteger(parsedBid) || parsedBid < auction.minBidNumber || parsedBid > auction.maxBidNumber) {
      setCardErrors((prev) => ({
        ...prev,
        [auction.id]: `Bid number ${auction.minBidNumber} se ${auction.maxBidNumber} ke darmiyan hona chahiye.`,
      }));
      return;
    }

    const hasAlreadyEntered = enteredAuctionIds.has(auction.id);
    const totalFee =
      auction.bidFeePKR + (!hasAlreadyEntered && auction.entryFeePKR > 0 ? auction.entryFeePKR : 0);

    if (walletBalancePkr + 0.001 < totalFee) {
      setLowBalanceAuctionId(auction.id);
      return;
    }

    setSubmittingId(auction.id);
    try {
      const res = await placeAuctionBid({
        auction,
        bidAmount: parsedBid,
        hasAlreadyEntered,
        userName: currentUserName,
        userEmail: currentUserEmail,
      });
      setBidInputs((prev) => ({ ...prev, [auction.id]: '' }));
      onNotify(
        res.extendedBy60s
          ? `✅ Bid #${parsedBid} placed! Rs. ${res.deductedPKR} deducted & Sniper Timer +1 min extended!`
          : `✅ Bid #${parsedBid} placed successfully! Rs. ${res.deductedPKR} Wallet se deduct hua.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bid submit nahi ho saki.';
      if (msg.startsWith('INSUFFICIENT_BALANCE:')) {
        setLowBalanceAuctionId(auction.id);
      } else {
        setCardErrors((prev) => ({ ...prev, [auction.id]: msg }));
      }
    } finally {
      setSubmittingId(null);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Collapsible Roman Urdu Guide */}
      <RomanUrduGuideCard
        sectionTitle="Win Gifts (Boli) — 3-Mode Live Auctions"
        subtitle="Rs. 0 Entry Fee, poora number (1–500) boli, aur 100% Return Voucher har mode mein!"
        steps={[
          {
            title: 'Mode 1: Reverse Unique (Rs. 100/bid)',
            detail:
              'Target bids poori hone par close hoti hai. Sab se chhota UNIQUE (akela) poora number jeet jata hai!',
          },
          {
            title: 'Mode 2: 2H Sniper (Rs. 50/bid)',
            detail:
              'Chhotay prizes ke liye 2 ghante ka timer — aakhri 60 seconds mein bid par timer +1 minute barh jata hai.',
          },
          {
            title: 'Mode 3: Weekly Mega (Rs. 200/bid)',
            detail:
              '7 din ka grand prize timer + bid cap. Har non-winning bid ka 100% fee Return Voucher mein wapas milta hai!',
          },
        ]}
        tip={`Return Voucher balance non-withdrawable hai, lekin Promote checkout par aap up to ${voucherMaxDiscountPct}% tak instant discount le sakte hain!`}
      />

      {/* Hero + Live Wallet & Return Voucher Strip */}
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#3b2906]/70 via-[#0B1221] to-[#020617] border border-amber-400/35 p-5 shadow-xl space-y-4">
        <div className="pointer-events-none absolute -top-20 -right-20 w-56 h-56 rounded-full bg-amber-400/15 blur-3xl" />
        <div className="relative flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1.5">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-400/15 border border-amber-400/45 text-amber-200 text-[11px] font-extrabold">
              <Gift className="w-3.5 h-3.5" />
              RS. 0 FREE ENTRY • 3-MODE LIVE AUCTIONS
            </span>
            <h2 className="text-lg sm:text-2xl font-black text-white flex items-center gap-2">
              <Gavel className="w-5 h-5 text-amber-300 shrink-0" />
              Win Gifts (Boli)
            </h2>
            <p className="text-xs text-slate-300 max-w-2xl leading-relaxed">
              Apne <strong className="text-white">Boss Social Wallet</strong> se live boli lagayein.{' '}
              <strong className="text-emerald-300">Zero Loss Guarantee:</strong> Teeno modes mein jo
              users nahi jeette un ki 100% bid fees{' '}
              <strong className="text-amber-200">Return Voucher Credit</strong> mein wapas milti hai!
            </p>
          </div>

          <button
            type="button"
            onClick={onOpenAddFunds}
            className="h-11 px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-[#020617] text-xs font-black inline-flex items-center justify-center gap-1.5 shadow-lg shadow-emerald-500/20 cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
            + Add Funds to Wallet
          </button>
        </div>

        {/* Dual Balance Strip: Cash Wallet vs Non-Withdrawable Return Voucher */}
        <div className="relative grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-white/[0.08]">
          <div className="rounded-2xl bg-black/35 border border-emerald-400/30 px-4 py-3 flex items-center justify-between gap-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-300 flex items-center gap-1">
                <Wallet className="w-3.5 h-3.5" /> Boss Social Wallet (For Bids)
              </p>
              <p className="text-lg sm:text-xl font-black font-mono text-white tabular-nums mt-0.5">
                {formatPkrFixed(walletBalancePkr)}
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenAddFunds}
              className="px-3 py-1.5 rounded-lg bg-emerald-400/15 hover:bg-emerald-400/25 border border-emerald-400/40 text-emerald-200 text-[11px] font-extrabold cursor-pointer"
            >
              Top-Up
            </button>
          </div>

          <div className="rounded-2xl bg-black/35 border border-purple-400/35 px-4 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-wider text-purple-300 flex items-center gap-1">
                <Ticket className="w-3.5 h-3.5" /> Return Voucher Credit
              </p>
              <p className="text-lg sm:text-xl font-black font-mono text-purple-200 tabular-nums mt-0.5">
                {formatPkr(returnVoucherBalancePkr)}
              </p>
              <p className="text-[10px] text-slate-400 truncate">
                Shopping Discount Only — Non-Withdrawable (up to {voucherMaxDiscountPct}% off)
              </p>
            </div>
            {returnVoucherBalancePkr > 0 && (
              <button
                type="button"
                onClick={onNavigateToPromote}
                className="px-3 py-1.5 rounded-lg bg-purple-400/20 hover:bg-purple-400/30 border border-purple-300/45 text-purple-100 text-[11px] font-extrabold cursor-pointer shrink-0"
              >
                Use →
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Mode Filter Tabs */}
      <div data-drag-scroll="x" className="flex items-center gap-2 overflow-x-auto pb-1 select-none">
        {(
          [
            { id: 'ALL' as const, label: `All Modes (${auctions.length})` },
            {
              id: 'REVERSE_COUNT' as const,
              label: `Reverse Unique • Rs. 100 (${auctions.filter((a) => a.mode === 'REVERSE_COUNT').length})`,
            },
            {
              id: 'SNIPER_2H' as const,
              label: `2H Sniper • Rs. 50 (${auctions.filter((a) => a.mode === 'SNIPER_2H').length})`,
            },
            {
              id: 'WEEKLY_MEGA' as const,
              label: `Weekly Mega • Rs. 200 (${auctions.filter((a) => a.mode === 'WEEKLY_MEGA').length})`,
            },
            { id: 'MY_BIDS' as const, label: `My Bids (${myBids.length})` },
          ] as const
        ).map((tab) => {
          const active = filterTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterTab(tab.id)}
              className={`shrink-0 min-h-[40px] px-3.5 py-2 rounded-xl border text-xs font-extrabold whitespace-nowrap transition cursor-pointer ${
                active
                  ? 'bg-amber-400 text-[#020617] border-amber-300 shadow-md shadow-amber-500/20'
                  : 'bg-[#0B1221] text-slate-300 border-white/[0.08] hover:border-amber-400/40'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* MY BIDS VIEW */}
      {filterTab === 'MY_BIDS' ? (
        <section className="rounded-3xl bg-[#0B1221] border border-white/[0.08] p-5 space-y-3 shadow-xl">
          <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
            <Trophy className="w-4 h-4 text-amber-300" />
            My Placed Bids ({myBids.length})
          </h3>
          {myBids.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">
              Aap ne abhi tak koi bid nahi lagayi. Kisi bhi LIVE auction par apna lucky poora number
              (1 se 500) lagayein!
            </p>
          ) : (
            <div className="space-y-2">
              {myBids.map((bid) => {
                const modeMeta = AUCTION_MODE_META[bid.mode];
                return (
                  <div
                    key={bid.id}
                    className="rounded-2xl bg-[#020617] border border-white/[0.08] p-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md border ${modeMeta.badgeClass}`}
                        >
                          {modeMeta.shortLabel}
                        </span>
                        <span
                          className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md border ${
                            bid.status === 'WON'
                              ? 'bg-emerald-400/20 text-emerald-300 border-emerald-400/45'
                              : bid.status === 'LOST_REFUNDED_VOUCHER'
                                ? 'bg-purple-400/20 text-purple-200 border-purple-400/45'
                                : 'bg-cyan-400/15 text-cyan-200 border-cyan-400/35'
                          }`}
                        >
                          {bid.status === 'WON'
                            ? '🏆 WINNER!'
                            : bid.status === 'LOST_REFUNDED_VOUCHER'
                              ? '🎟️ 100% Voucher Returned'
                              : 'LIVE BID'}
                        </span>
                      </div>
                      <p className="text-xs font-extrabold text-white truncate">
                        {bid.auctionTitle}
                      </p>
                      <p className="text-[10px] text-slate-400">
                        {new Date(bid.createdAtMillis).toLocaleString()}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-xs text-slate-400">Your Number</p>
                      <p className="text-xl font-black font-mono text-amber-300 tabular-nums">
                        #{bid.bidAmount}
                      </p>
                      <p className="text-[10px] text-slate-400 font-mono">
                        Fee: {formatPkr(bid.bidFeePKR)}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : visibleAuctions.length === 0 ? (
        <section className="rounded-3xl bg-[#0B1221] border border-white/[0.08] p-8 text-center space-y-3 shadow-xl">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-400/15 border border-amber-400/35 text-amber-300">
            <Gift className="w-6 h-6" />
          </div>
          <h3 className="text-base font-extrabold text-white">No Live Auctions Right Now</h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
            Admin ki taraf se nayi gift auction publish hote hi yahan real-time show ho jayegi. Tab
            tak apna Wallet top-up rakh sakte hain!
          </p>
          <button
            type="button"
            onClick={onOpenAddFunds}
            className="px-4 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-[#020617] text-xs font-extrabold cursor-pointer"
          >
            + Add Funds to Wallet
          </button>
        </section>
      ) : (
        <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {visibleAuctions.map((auction) => {
            const meta = AUCTION_MODE_META[auction.mode];
            const timer = formatRemainingTime(auction.endsAtMillis, nowMs);
            const countPct = auction.targetBidCount
              ? Math.min(100, Math.round((auction.totalBids / auction.targetBidCount) * 100))
              : 0;
            const isClosed =
              auction.status !== 'LIVE' ||
              timer.isExpired ||
              (auction.targetBidCount ? auction.totalBids >= auction.targetBidCount : false);
            const hasEntered = enteredAuctionIds.has(auction.id);
            const userAuctionBidsCount = myBids.filter((b) => b.auctionId === auction.id).length;
            const bidVal = bidInputs[auction.id] ?? '';
            const cardErr = cardErrors[auction.id];
            const showLowBal = lowBalanceAuctionId === auction.id;
            const totalFeeNow =
              auction.bidFeePKR + (!hasEntered && auction.entryFeePKR > 0 ? auction.entryFeePKR : 0);

            return (
              <div
                key={auction.id}
                className={`rounded-3xl bg-[#0B1221] border overflow-hidden flex flex-col justify-between shadow-xl transition ${
                  auction.status === 'LIVE' && !isClosed
                    ? timer.isFinalMinute && auction.mode === 'SNIPER_2H'
                      ? 'border-red-400/75 shadow-red-500/20'
                      : 'border-amber-400/35 hover:border-amber-300/70'
                    : 'border-white/[0.08] opacity-85'
                }`}
              >
                <div>
                  {auction.imageUrl ? (
                    <div className="relative h-44 w-full bg-[#020617] border-b border-white/[0.06] overflow-hidden">
                      <img
                        src={auction.imageUrl}
                        alt={auction.title}
                        className="w-full h-full object-cover"
                      />
                      <span
                        className={`absolute top-2.5 left-2.5 text-[10px] font-extrabold px-2 py-0.5 rounded-md border backdrop-blur-md ${meta.badgeClass}`}
                      >
                        {meta.shortLabel}
                      </span>
                      <span className="absolute top-2.5 right-2.5 text-[10px] font-extrabold px-2 py-0.5 rounded-md bg-emerald-950/90 text-emerald-300 border border-emerald-400/45">
                        {auction.entryFeePKR > 0
                          ? `Entry ${formatPkr(auction.entryFeePKR)}`
                          : 'Rs. 0 FREE ENTRY'}
                      </span>
                    </div>
                  ) : (
                    <div className="relative h-28 w-full bg-gradient-to-br from-amber-500/15 via-[#0F172A] to-[#020617] border-b border-white/[0.06] flex items-center justify-center">
                      {auction.mode === 'WEEKLY_MEGA' ? (
                        <Crown className="w-10 h-10 text-purple-300/80" />
                      ) : auction.mode === 'SNIPER_2H' ? (
                        <Flame className="w-10 h-10 text-amber-300/80" />
                      ) : (
                        <Gift className="w-10 h-10 text-cyan-300/80" />
                      )}
                      <span
                        className={`absolute top-2.5 left-2.5 text-[10px] font-extrabold px-2 py-0.5 rounded-md border ${meta.badgeClass}`}
                      >
                        {meta.shortLabel}
                      </span>
                      <span className="absolute top-2.5 right-2.5 text-[10px] font-extrabold px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-400/40">
                        {auction.entryFeePKR > 0
                          ? `Entry ${formatPkr(auction.entryFeePKR)}`
                          : 'Rs. 0 FREE ENTRY'}
                      </span>
                    </div>
                  )}

                  <div className="p-4 space-y-3">
                    <div>
                      <h3 className="text-sm sm:text-base font-black text-white leading-snug">
                        {auction.title}
                      </h3>
                      {auction.description && (
                        <p className="text-[11px] text-slate-300/90 mt-1 line-clamp-2 leading-relaxed">
                          {auction.description}
                        </p>
                      )}
                      <p className="text-[10px] text-amber-200/85 mt-1 leading-relaxed">
                        {meta.ruleRomanUrdu}
                      </p>
                    </div>

                    {/* Key Metrics Grid */}
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="rounded-xl bg-[#020617] border border-white/[0.07] p-2.5">
                        <p className="text-[10px] text-slate-400">Prize Value</p>
                        <p className="font-mono font-extrabold text-amber-300 tabular-nums">
                          {auction.prizeValuePKR > 0
                            ? formatPkr(auction.prizeValuePKR)
                            : auction.prizeName}
                        </p>
                      </div>
                      <div className="rounded-xl bg-[#020617] border border-white/[0.07] p-2.5">
                        <p className="text-[10px] text-slate-400">Bid Fee (Wallet)</p>
                        <p className="font-mono font-extrabold text-emerald-400 tabular-nums">
                          {formatPkr(auction.bidFeePKR)} / bid
                        </p>
                      </div>
                    </div>

                    {/* Live Countdown Timer (SNIPER_2H & WEEKLY_MEGA or any with endsAt) */}
                    {auction.endsAtMillis && (
                      <div
                        className={`rounded-xl border px-3 py-2 flex items-center justify-between text-xs ${
                          timer.isFinalMinute && auction.mode === 'SNIPER_2H'
                            ? 'bg-red-500/15 border-red-400/55 text-red-200 animate-pulse'
                            : 'bg-[#020617] border-white/[0.08] text-slate-200'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold">
                          <Clock className="w-3.5 h-3.5 text-amber-300" />
                          {timer.isFinalMinute && auction.mode === 'SNIPER_2H'
                            ? '⚡ Anti-Snipe (+1m on bid!)'
                            : 'Time Left'}
                        </span>
                        <span className="font-mono font-black tabular-nums text-white">
                          {timer.text}
                        </span>
                      </div>
                    )}

                    {/* Bid Count Progress Bar (REVERSE_COUNT & WEEKLY_MEGA) */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                        <span className="text-slate-400">
                          Total Bids:{' '}
                          <strong className="text-white">{auction.totalBids.toLocaleString()}</strong>
                          {auction.targetBidCount
                            ? ` / ${auction.targetBidCount.toLocaleString()}`
                            : ''}
                        </span>
                        {userAuctionBidsCount > 0 && (
                          <span className="text-emerald-300 font-bold">
                            Your Bids: {userAuctionBidsCount}
                          </span>
                        )}
                      </div>
                      {auction.targetBidCount && (
                        <div className="h-2 rounded-full bg-[#1E293B] overflow-hidden border border-white/10">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-amber-400 to-emerald-400 transition-all"
                            style={{ width: `${countPct}%` }}
                          />
                        </div>
                      )}
                    </div>

                    {/* Universal Return Voucher Pill */}
                    <div className="rounded-lg bg-purple-500/10 border border-purple-400/30 px-2.5 py-1.5 text-[10px] font-semibold text-purple-200 flex items-center gap-1.5">
                      <Sparkles className="w-3 h-3 text-purple-300 shrink-0" />
                      <span>100% Bid Fee Return Voucher on non-winning bids (Shopping Credit)</span>
                    </div>
                  </div>
                </div>

                {/* Bid Controls Footer */}
                <div className="p-4 pt-3 border-t border-white/[0.08] bg-[#070D19]/75 space-y-2.5">
                  {auction.status === 'ENDED' && auction.winnerName ? (
                    <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/40 p-3 text-center">
                      <p className="text-[10px] font-extrabold uppercase text-emerald-300">
                        🏆 Winner Announced
                      </p>
                      <p className="text-sm font-black text-white mt-0.5">
                        {auction.winnerName}
                        {auction.winningBidAmount ? ` • #${auction.winningBidAmount}` : ''}
                      </p>
                    </div>
                  ) : isClosed ? (
                    <div className="rounded-xl bg-white/[0.04] border border-white/10 p-2.5 text-center text-xs font-bold text-slate-400">
                      {auction.status === 'UPCOMING' ? 'Starting Soon' : 'Auction Closed — Calculating Winner'}
                    </div>
                  ) : (
                    <>
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            value={bidVal}
                            onKeyDown={(e) => {
                              if (e.key === '.' || e.key === ',' || e.key === '-' || e.key === 'e' || e.key === 'E') {
                                e.preventDefault();
                              }
                            }}
                            onChange={(e) => handleIntegerInputChange(auction.id, e.target.value)}
                            placeholder={`${auction.minBidNumber} – ${auction.maxBidNumber}`}
                            aria-label={`Whole number bid between ${auction.minBidNumber} and ${auction.maxBidNumber}`}
                            className="w-28 sm:w-32 h-11 px-3 rounded-xl bg-[#020617] border border-[#334155] focus:border-amber-400 outline-none text-sm font-mono font-black text-white text-center"
                          />
                          <button
                            type="button"
                            disabled={submittingId === auction.id}
                            onClick={() => void handlePlaceBid(auction)}
                            className="flex-1 h-11 rounded-xl bg-gradient-to-r from-amber-400 to-yellow-300 hover:opacity-95 disabled:opacity-60 text-[#020617] text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            {submittingId === auction.id ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Gavel className="w-4 h-4" />
                            )}
                            <span>
                              {submittingId === auction.id
                                ? 'Placing...'
                                : `Place Bid (${formatPkr(totalFeeNow)})`}
                            </span>
                          </button>
                        </div>
                        <p className="text-[10px] text-amber-200/85 leading-snug">
                          ⚠️ Sirf poora number ({auction.minBidNumber} se {auction.maxBidNumber} ke
                          darmiyan) likhein — point (jaise 5.3) allowed nahi hai.
                        </p>
                      </div>

                      {showLowBal && (
                        <div className="rounded-xl bg-amber-500/15 border border-amber-400/50 p-2.5 space-y-2 text-[11px] text-amber-100">
                          <p className="flex items-start gap-1.5 font-semibold">
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-300 shrink-0 mt-0.5" />
                            <span>
                              Wallet balance kam hai! Required: {formatPkr(totalFeeNow)}, Available:{' '}
                              {formatPkr(walletBalancePkr)}.
                            </span>
                          </p>
                          <button
                            type="button"
                            onClick={onOpenAddFunds}
                            className="w-full py-2 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-[#020617] text-xs font-black cursor-pointer"
                          >
                            + Add Funds to Wallet
                          </button>
                        </div>
                      )}

                      {cardErr && (
                        <p className="text-[11px] font-semibold text-red-400">{cardErr}</p>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
};
