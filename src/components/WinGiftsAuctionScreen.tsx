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
  submitAuctionWinnerClaim,
} from '../services/auctionService';
import { formatPkr, formatPkrFixed } from '../utils/crypto';
import { RomanUrduGuideCard } from './RomanUrduGuideCard';

const WinnerPrizeClaimForm: React.FC<{
  auction: AuctionItem;
  defaultName: string;
  onSubmitted: () => void;
}> = ({ auction, defaultName, onSubmitted }) => {
  const [name, setName] = useState(defaultName);
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (auction.winnerClaimDetails?.phone) {
    return (
      <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/50 p-2.5 space-y-1 text-left text-[11px]">
        <p className="font-black text-emerald-300">🎉 Prize Claim Submitted! (24h–48h Delivery)</p>
        <p className="text-slate-200">
          <strong className="text-white">{auction.winnerClaimDetails.name}</strong> •{' '}
          <span className="font-mono">{auction.winnerClaimDetails.phone}</span>
        </p>
        <p className="text-slate-300 text-[10px]">{auction.winnerClaimDetails.address}</p>
      </div>
    );
  }

  const handleSubmit = async () => {
    setSaving(true);
    setErr(null);
    try {
      await submitAuctionWinnerClaim({
        auctionId: auction.id,
        name,
        phone,
        address,
      });
      onSubmitted();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Claim submit nahi ho saka.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-xl bg-gradient-to-br from-emerald-500/20 via-[#0B1221] to-[#020617] border border-emerald-400/60 p-2.5 space-y-2 text-left">
      <div>
        <p className="text-xs font-black text-emerald-300">🎉 Prize Claim Form — Mubarak Ho!</p>
        <p className="text-[10px] text-slate-200">
          Aap jeet gaye hain! 24h–48h mein prize delivery ke liye apni details submit karein:
        </p>
      </div>
      <input
        type="text"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Poora Naam (Full Name) *"
        className="w-full h-8 px-2.5 rounded-lg bg-[#020617] border border-emerald-400/40 text-white text-xs outline-none focus:border-emerald-400"
      />
      <input
        type="tel"
        value={phone}
        onChange={(e) => setPhone(e.target.value)}
        placeholder="WhatsApp / Mobile Number (0300-1234567) *"
        className="w-full h-8 px-2.5 rounded-lg bg-[#020617] border border-emerald-400/40 text-white text-xs outline-none focus:border-emerald-400"
      />
      <textarea
        rows={2}
        value={address}
        onChange={(e) => setAddress(e.target.value)}
        placeholder="City aur Mukammal Address *"
        className="w-full p-2 rounded-lg bg-[#020617] border border-emerald-400/40 text-white text-xs outline-none focus:border-emerald-400 resize-none"
      />
      {err && <p className="text-[10px] text-red-300 font-semibold">{err}</p>}
      <button
        type="button"
        disabled={saving}
        onClick={() => void handleSubmit()}
        className="w-full py-2 px-3 rounded-lg bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 text-[#020617] text-xs font-black cursor-pointer"
      >
        {saving ? 'Submitting...' : '🎉 Submit Prize Claim Details'}
      </button>
    </div>
  );
};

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
    <div className="space-y-2">
      {/* Simple User-Friendly Roman Urdu Guide */}
      <RomanUrduGuideCard
        sectionTitle="Win Gifts (Boli) — Asaan Guide"
        subtitle="Rs. 0 entry fee • 1–500 poora number • Sab se chhota unique number jeetta hai!"
        steps={[
          {
            title: '3 Aasaan Categories (Rs. 0 Entry)',
            detail: 'Chota Inam Rs. 50/bid • Normal Inam Rs. 100/bid • Bara Inam Rs. 200/bid. Jitni marzi multiple bids lagayein!',
          },
          {
            title: 'Lowest Unique Bid Wins (1–500)',
            detail: 'Sirf poora number (1 se 500) chunein. Sab se chhota akela (unique) number lagane wala user winner hota hai.',
          },
          {
            title: '24h–48h Delivery & Return Voucher',
            detail: 'Winner ko 24–48 ghante mein prize deliver hota hai. Na jeetne walon ko 100% bid fee Return Voucher mein wapas milti hai!',
          },
        ]}
        tip={`Return Voucher balance shopping discount ke liye hai (non-withdrawable — Promote par up to ${voucherMaxDiscountPct}% OFF).`}
      />

      {/* Compact Hero + Live Wallet & Return Voucher Strip */}
      <section className="relative overflow-hidden rounded-xl bg-gradient-to-br from-[#3b2906]/70 via-[#0B1221] to-[#020617] border border-amber-400/35 p-2.5 shadow-lg space-y-2">
        <div className="relative flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5 min-w-0">
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-400/15 border border-amber-400/45 text-amber-200 text-[9px] font-extrabold">
              <Gift className="w-2.5 h-2.5" />
              RS. 0 ENTRY • 24H–48H DELIVERY
            </span>
            <h2 className="text-sm font-bold text-white flex items-center gap-1.5 leading-snug">
              <Gavel className="w-3.5 h-3.5 text-amber-300 shrink-0" />
              Win Gifts (Boli)
            </h2>
            <p className="text-[11px] text-slate-300 leading-snug">
              Chota Rs. 50 • Normal Rs. 100 • Bara Rs. 200 — 100% Return Voucher!
            </p>
          </div>

          <button
            type="button"
            onClick={onOpenAddFunds}
            className="py-1.5 px-3 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-[#020617] text-xs font-black inline-flex items-center justify-center gap-1 shadow-sm shadow-emerald-500/20 cursor-pointer shrink-0 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>Add Funds to Wallet</span>
          </button>
        </div>

        {/* Dual Balance Strip: Cash Wallet vs Non-Withdrawable Return Voucher */}
        <div className="relative grid grid-cols-2 gap-2 pt-1.5 border-t border-white/[0.08]">
          <div className="rounded-lg bg-black/35 border border-emerald-400/30 p-2 flex items-center justify-between gap-1.5">
            <div className="min-w-0">
              <p className="text-[9px] font-bold uppercase text-emerald-300 flex items-center gap-1 whitespace-nowrap">
                <Wallet className="w-2.5 h-2.5 shrink-0" /> Wallet
              </p>
              <p className="text-sm font-black font-mono text-white tabular-nums whitespace-nowrap leading-tight mt-0.5">
                {formatPkrFixed(walletBalancePkr)}
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenAddFunds}
              className="px-2 py-1 rounded-md bg-emerald-400/15 hover:bg-emerald-400/25 border border-emerald-400/40 text-emerald-200 text-[10px] font-extrabold cursor-pointer shrink-0 whitespace-nowrap"
            >
              Top-Up
            </button>
          </div>

          <div className="rounded-lg bg-black/35 border border-purple-400/35 p-2 flex items-center justify-between gap-1.5">
            <div className="min-w-0">
              <p className="text-[9px] font-bold uppercase text-purple-300 flex items-center gap-1 whitespace-nowrap">
                <Ticket className="w-2.5 h-2.5 shrink-0" /> Voucher
              </p>
              <p className="text-sm font-black font-mono text-purple-200 tabular-nums whitespace-nowrap leading-tight mt-0.5">
                {formatPkr(returnVoucherBalancePkr)}
              </p>
            </div>
            {returnVoucherBalancePkr > 0 && (
              <button
                type="button"
                onClick={onNavigateToPromote}
                className="px-2 py-1 rounded-md bg-purple-400/20 hover:bg-purple-400/30 border border-purple-300/45 text-purple-100 text-[10px] font-extrabold cursor-pointer shrink-0 whitespace-nowrap"
              >
                Use →
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Compact Mode Filter Tabs */}
      <div data-drag-scroll="x" className="flex items-center gap-1.5 overflow-x-auto pb-1 select-none">
        {(
          [
            { id: 'ALL' as const, label: `All (${auctions.length})` },
            {
              id: 'SNIPER_2H' as const,
              label: `Chota Inam Rs. 50 (${auctions.filter((a) => a.mode === 'SNIPER_2H').length})`,
            },
            {
              id: 'REVERSE_COUNT' as const,
              label: `Normal Rs. 100 (${auctions.filter((a) => a.mode === 'REVERSE_COUNT').length})`,
            },
            {
              id: 'WEEKLY_MEGA' as const,
              label: `Bara Inam Rs. 200 (${auctions.filter((a) => a.mode === 'WEEKLY_MEGA').length})`,
            },
            { id: 'MY_BIDS' as const, label: `Meri Bids (${myBids.length})` },
          ] as const
        ).map((tab) => {
          const active = filterTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterTab(tab.id)}
              className={`shrink-0 px-2.5 py-1.5 rounded-lg border text-[11px] font-extrabold whitespace-nowrap transition cursor-pointer ${
                active
                  ? 'bg-amber-400 text-[#020617] border-amber-300 shadow-sm shadow-amber-500/20'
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
        <section className="rounded-xl bg-[#0B1221] border border-white/[0.08] p-2.5 space-y-2 shadow-lg">
          <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
            <Trophy className="w-4 h-4 text-amber-300" />
            My Placed Bids ({myBids.length})
          </h3>
          {myBids.length === 0 ? (
            <p className="text-[11px] leading-snug text-slate-400 py-4 text-center">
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
        <section className="rounded-xl bg-[#0B1221] border border-white/[0.08] p-4 text-center space-y-2 shadow-lg">
          <div className="mx-auto flex h-9 w-9 items-center justify-center rounded-xl bg-amber-400/15 border border-amber-400/35 text-amber-300">
            <Gift className="w-4 h-4" />
          </div>
          <h3 className="text-sm font-bold text-white">No Live Auctions Right Now</h3>
          <p className="text-[11px] text-slate-400 max-w-md mx-auto leading-snug">
            Admin ki taraf se nayi gift auction publish hote hi yahan real-time show ho jayegi. Tab
            tak apna Wallet top-up rakh sakte hain!
          </p>
          <button
            type="button"
            onClick={onOpenAddFunds}
            className="py-1.5 px-3 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-[#020617] text-xs font-extrabold cursor-pointer whitespace-nowrap"
          >
            + Add Funds to Wallet
          </button>
        </section>
      ) : (
        <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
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
            const userAuctionBids = myBids.filter((b) => b.auctionId === auction.id);
            const userAuctionBidsCount = userAuctionBids.length;
            const isCurrentUserWinner = Boolean(
              currentUid &&
                ((auction.winnerId && auction.winnerId === currentUid) ||
                  (auction.winnerUid && auction.winnerUid === currentUid))
            );
            const bidVal = bidInputs[auction.id] ?? '';
            const cardErr = cardErrors[auction.id];
            const showLowBal = lowBalanceAuctionId === auction.id;
            const totalFeeNow =
              auction.bidFeePKR + (!hasEntered && auction.entryFeePKR > 0 ? auction.entryFeePKR : 0);

            return (
              <div
                key={auction.id}
                className={`rounded-xl bg-[#0B1221] border overflow-hidden flex flex-col justify-between shadow-lg transition ${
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

                    {/* Meri Bids Chip List (shows all unlimited bids placed by current user) */}
                    {userAuctionBidsCount > 0 && (
                      <div className="rounded-lg bg-emerald-500/10 border border-emerald-400/30 px-2.5 py-1.5 space-y-1">
                        <p className="text-[10px] font-extrabold text-emerald-300">
                          Meri Bids ({userAuctionBidsCount}):
                        </p>
                        <div className="flex flex-wrap gap-1">
                          {userAuctionBids.slice(0, 12).map((b) => (
                            <span
                              key={b.id}
                              className="px-1.5 py-0.5 rounded bg-[#020617] border border-emerald-400/40 text-[10px] font-mono font-bold text-amber-300"
                            >
                              #{b.bidAmount}
                            </span>
                          ))}
                          {userAuctionBids.length > 12 && (
                            <span className="text-[10px] text-slate-300 font-bold">
                              +{userAuctionBids.length - 12} more
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Universal Return Voucher Pill */}
                    <div className="rounded-lg bg-purple-500/10 border border-purple-400/30 px-2.5 py-1.5 text-[10px] font-semibold text-purple-200 flex items-center gap-1.5">
                      <Sparkles className="w-3 h-3 text-purple-300 shrink-0" />
                      <span>24h–48h Delivery • 100% Return Voucher for non-winners</span>
                    </div>
                  </div>
                </div>

                {/* Bid Controls Footer */}
                <div className="p-3 border-t border-white/[0.08] bg-[#070D19]/75 space-y-2">
                  {auction.status === 'ENDED' && (auction.winnerName || isCurrentUserWinner) ? (
                    <div className="space-y-2">
                      <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/40 p-2.5 text-center">
                        <p className="text-[10px] font-extrabold uppercase text-emerald-300">
                          🏆 Winner Announced
                        </p>
                        <p className="text-sm font-black text-white mt-0.5">
                          {auction.winnerName || (isCurrentUserWinner ? currentUserName : 'Winner')}
                          {auction.winningBidAmount ? ` • #${auction.winningBidAmount}` : ''}
                        </p>
                      </div>
                      {isCurrentUserWinner && (
                        <WinnerPrizeClaimForm
                          auction={auction}
                          defaultName={currentUserName}
                          onSubmitted={() =>
                            onNotify('🎉 Mubarak ho! Aapki Prize Claim details Admin ko bhej di gayi hain (24h–48h delivery).')
                          }
                        />
                      )}
                    </div>
                  ) : isCurrentUserWinner ? (
                    <WinnerPrizeClaimForm
                      auction={auction}
                      defaultName={currentUserName}
                      onSubmitted={() =>
                        onNotify('🎉 Mubarak ho! Aapki Prize Claim details Admin ko bhej di gayi hain (24h–48h delivery).')
                      }
                    />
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
