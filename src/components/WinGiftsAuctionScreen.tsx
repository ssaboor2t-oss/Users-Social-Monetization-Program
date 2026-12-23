import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Clock,
  Crown,
  ExternalLink,
  Flame,
  Gavel,
  Gift,
  History,
  Info,
  Loader2,
  PartyPopper,
  Plus,
  Sparkles,
  Ticket,
  Trophy,
  Video,
  Wallet,
} from 'lucide-react';
import {
  AuctionBid,
  AuctionItem,
  AuctionMode,
  AuctionPrizeTier,
  AuctionWinnerClaimDetails,
  AuctionWinnerVideo,
  calculateGoldenCardDiscount,
  DEFAULT_GOLDEN_CARD_CONFIG,
  GoldenCardConfig,
  GoldenCardStatus,
} from '../types/models';
import {
  autoSettleAuction,
  fetchMyAuctionWinnerClaim,
  observeAuctionWinnerVideos,
  observeCompletedAuctionsHistory,
  observeLiveAuctions,
  observeUserAuctionBids,
  placeAuctionBid,
  placeAuctionComboBids,
  submitAuctionWinnerClaim,
} from '../services/auctionService';
import { formatPkr, formatPkrFixed } from '../utils/crypto';
import { normalizeExternalUrl } from '../utils/videoLinks';
import { triggerRealtimeAlert } from '../utils/notificationSound';
import { RomanUrduGuideCard } from './RomanUrduGuideCard';
import { WinnerAnnouncementModal } from './WinnerAnnouncementModal';
import { WinnerVideoUploadModal } from './WinnerVideoUploadModal';
import { auth, db } from '../firebase';
import { onAuthStateChanged } from 'firebase/auth';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';

const SEEN_WINNER_POPUPS_KEY = 'boss_seen_winner_popups_v1';

function readSeenWinnerPopupIds(): Set<string> {
  try {
    const raw = window.localStorage.getItem(SEEN_WINNER_POPUPS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((v): v is string => typeof v === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function markSeenWinnerPopupId(id: string): void {
  try {
    const set = readSeenWinnerPopupIds();
    set.add(id);
    const arr = Array.from(set).slice(-80);
    window.localStorage.setItem(SEEN_WINNER_POPUPS_KEY, JSON.stringify(arr));
  } catch {
    // ignore storage errors
  }
}

function extractYoutubeEmbedUrl(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtu.be') {
      const id = u.pathname.replace(/^\//, '').split('/')[0];
      return id ? `https://www.youtube.com/embed/${encodeURIComponent(id)}` : null;
    }
    if (host === 'youtube.com' || host === 'm.youtube.com') {
      const v = u.searchParams.get('v');
      if (v) return `https://www.youtube.com/embed/${encodeURIComponent(v)}`;
      const parts = u.pathname.split('/').filter(Boolean);
      if ((parts[0] === 'shorts' || parts[0] === 'embed') && parts[1]) {
        return `https://www.youtube.com/embed/${encodeURIComponent(parts[1])}`;
      }
    }
    return null;
  } catch {
    return null;
  }
}

const WinnerVideoPlayerCard: React.FC<{ video: AuctionWinnerVideo }> = ({ video }) => {
  const safeVideoUrl = normalizeExternalUrl(video.videoUrl);
  const ytEmbed = extractYoutubeEmbedUrl(safeVideoUrl);
  const isDirectVideo =
    video.videoType === 'storage' ||
    /\.(mp4|webm|mov|ogg)(\?|$)/i.test(safeVideoUrl);

  return (
    <div className="rounded-xl bg-[#020617] border border-amber-400/35 p-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 text-[10px] font-extrabold text-amber-300">
          <Video className="w-3.5 h-3.5" />
          Gift Receiving Video ({maskWinnerDisplayName(video.winnerName)})
        </span>
        <span className="text-[9px] text-slate-400">
          {new Date(video.createdAtMillis).toLocaleDateString()}
        </span>
      </div>
      {ytEmbed ? (
        <div className="relative w-full aspect-video rounded-lg overflow-hidden bg-black border border-white/10">
          <iframe
            src={ytEmbed}
            title={`Gift receiving video by ${video.winnerName}`}
            className="w-full h-full"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
          />
        </div>
      ) : isDirectVideo && safeVideoUrl ? (
        <video
          controls
          playsInline
          preload="metadata"
          src={safeVideoUrl}
          className="w-full max-h-64 rounded-lg bg-black border border-white/10"
        />
      ) : safeVideoUrl ? (
        <a
          href={safeVideoUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="w-full py-2 px-3 rounded-lg bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/45 text-amber-200 text-xs font-extrabold inline-flex items-center justify-center gap-1.5"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          Watch Gift Receiving Video
        </a>
      ) : (
        <p className="text-[11px] text-slate-400">Invalid video link.</p>
      )}
      {video.caption && (
        <p className="text-[11px] text-slate-200 italic leading-snug">“{video.caption}”</p>
      )}
    </div>
  );
};

function getMedalBadge(rank: number): string {
  if (rank === 1) return '🥇';
  if (rank === 2) return '🥈';
  if (rank === 3) return '🥉';
  return '🏅';
}

function getOrdinalPrizeLabel(rank: number): string {
  if (rank === 1) return '1st Prize';
  if (rank === 2) return '2nd Prize';
  if (rank === 3) return '3rd Prize';
  return `${rank}th Prize`;
}

function getOrdinalShort(rank: number): string {
  if (rank === 1) return '1st';
  if (rank === 2) return '2nd';
  if (rank === 3) return '3rd';
  return `${rank}th`;
}

function getAuctionWinnerCount(auction: AuctionItem): number {
  return Math.max(
    1,
    Math.min(
      10,
      auction.prizes?.length || auction.winners?.length || auction.winnerCount || 1
    )
  );
}

function maskWinnerDisplayName(rawName?: string): string {
  const clean = (rawName || '').trim();
  if (!clean) return 'Boss Winner';
  const parts = clean.split(/\s+/);
  if (parts.length >= 2 && parts[1]) {
    return `${parts[0]} ${parts[1][0]}.`;
  }
  return parts[0];
}

function getSettledRankedWinners(auction: AuctionItem): AuctionPrizeTier[] {
  const byRank = new Map<number, AuctionPrizeTier>();

  if (Array.isArray(auction.prizes)) {
    auction.prizes.forEach((tier, idx) => {
      const rank = tier.rank || idx + 1;
      byRank.set(rank, { ...tier, rank });
    });
  }

  if (Array.isArray(auction.winners)) {
    auction.winners.forEach((w, idx) => {
      const rank = w.rank || idx + 1;
      const existing = byRank.get(rank);
      byRank.set(rank, {
        rank,
        title: w.title || w.prizeName || existing?.title || existing?.prizeName || auction.prizeName,
        prizeName: w.prizeName || w.title || existing?.prizeName || existing?.title,
        prizeValuePKR: w.prizeValuePKR > 0 ? w.prizeValuePKR : existing?.prizeValuePKR ?? auction.prizeValuePKR,
        imageUrl: w.imageUrl || existing?.imageUrl || auction.imageUrl,
        winnerName: w.winnerName || existing?.winnerName,
        winnerId: w.winnerId || w.winnerUid || existing?.winnerId || existing?.winnerUid,
        winnerUid: w.winnerUid || w.winnerId || existing?.winnerUid || existing?.winnerId,
        winningBidAmount: w.winningBidAmount ?? existing?.winningBidAmount,
        winnerClaimDetails: w.winnerClaimDetails || existing?.winnerClaimDetails,
      });
    });
  }

  // Merge top-level single-winner fields onto Rank 1 if Rank 1 is missing winner metadata
  if (auction.winnerName || auction.winnerId || auction.winnerUid || auction.winningBidAmount) {
    const existing1 = byRank.get(1);
    byRank.set(1, {
      rank: 1,
      title: existing1?.title || existing1?.prizeName || auction.prizeName,
      prizeName: existing1?.prizeName || auction.prizeName,
      prizeValuePKR: existing1?.prizeValuePKR ?? auction.prizeValuePKR,
      imageUrl: existing1?.imageUrl || auction.imageUrl,
      winnerName: existing1?.winnerName || auction.winnerName,
      winnerId: existing1?.winnerId || auction.winnerId || auction.winnerUid,
      winnerUid: existing1?.winnerUid || auction.winnerUid || auction.winnerId,
      winningBidAmount: existing1?.winningBidAmount ?? auction.winningBidAmount,
      winnerClaimDetails: existing1?.winnerClaimDetails || auction.winnerClaimDetails,
    });
  }

  return Array.from(byRank.values())
    .filter((t) => Boolean(t.winnerName || t.winnerUid || t.winnerId || t.winningBidAmount))
    .sort((a, b) => a.rank - b.rank);
}

const WinnerPrizeClaimForm: React.FC<{
  auction: AuctionItem;
  currentUid: string;
  currentUserEmail?: string;
  defaultName: string;
  wonRank?: number;
  wonPrizeTitle?: string;
  isPrimaryWinner?: boolean;
  onSubmitted: () => void;
  onOpenUploadVideo?: () => void;
  hasUploadedVideo?: boolean;
}> = ({
  auction,
  currentUid,
  currentUserEmail,
  defaultName,
  wonRank = 1,
  wonPrizeTitle,
  isPrimaryWinner = false,
  onSubmitted,
  onOpenUploadVideo,
  hasUploadedVideo = false,
}) => {
  const [name, setName] = useState(defaultName);
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [fetchedClaim, setFetchedClaim] = useState<AuctionWinnerClaimDetails | null>(null);

  const authUid = auth.currentUser?.uid || '';
  const inlineClaim =
    (authUid ? auction.winnerClaims?.[authUid] : undefined) ||
    auction.winnerClaims?.[currentUid] ||
    (isPrimaryWinner ? auction.winnerClaimDetails : undefined) ||
    fetchedClaim;

  useEffect(() => {
    if (inlineClaim || !auction.id || (!currentUid && !authUid)) return;
    let active = true;
    void fetchMyAuctionWinnerClaim(auction.id, authUid || currentUid).then((res) => {
      if (active && res) setFetchedClaim(res);
    });
    return () => {
      active = false;
    };
  }, [auction.id, currentUid, authUid, inlineClaim]);

  if (inlineClaim?.phone) {
    return (
      <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/50 p-2.5 space-y-2 text-left text-[11px]">
        <div className="space-y-0.5">
          <p className="font-black text-emerald-300">
            🎉 Prize Claim Submitted! ({getOrdinalPrizeLabel(wonRank)} • 24h–48h Delivery)
          </p>
          <p className="text-slate-200">
            <strong className="text-white">{inlineClaim.name}</strong> •{' '}
            <span className="font-mono">{inlineClaim.phone}</span>
          </p>
          <p className="text-slate-300 text-[10px]">{inlineClaim.address}</p>
        </div>
        {onOpenUploadVideo && (
          <button
            type="button"
            onClick={onOpenUploadVideo}
            className="w-full py-2 px-3 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#020617] text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Video className="w-3.5 h-3.5" />
            {hasUploadedVideo
              ? 'Update Gift Receiving Video'
              : 'Gift Receiving Video Upload Karein'}
          </button>
        )}
      </div>
    );
  }

  const handleSubmit = async () => {
    setSaving(true);
    setErr(null);
    try {
      const isInWinnerUids = Boolean(
        auction.winnerUids &&
          ((authUid && auction.winnerUids.includes(authUid)) ||
            (currentUid && auction.winnerUids.includes(currentUid)))
      );
      await submitAuctionWinnerClaim({
        auctionId: auction.id,
        name,
        phone,
        address,
        email: currentUserEmail,
        rank: wonRank,
        prizeTitle: wonPrizeTitle || auction.prizeName,
        isPrimaryWinner,
        isInWinnerUids,
      });
      setFetchedClaim({ name: name.trim(), phone: phone.trim(), address: address.trim() });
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
        <p className="text-xs font-black text-emerald-300">
          🎉 {getMedalBadge(wonRank)} {getOrdinalPrizeLabel(wonRank)} Claim Form — Mubarak Ho!
        </p>
        <p className="text-[10px] text-slate-200">
          Aap {wonPrizeTitle ? `(${wonPrizeTitle}) ` : ''}jeet gaye hain! 24h–48h mein prize delivery ke liye apni details submit karein:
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
  goldenCardStatus?: GoldenCardStatus | null;
  goldenCardConfig?: GoldenCardConfig;
  onOpenAddFunds: () => void;
  onNavigateToPromote: () => void;
  onNotify: (msg: string) => void;
}

type FilterTab = 'ALL' | AuctionMode | 'MY_BIDS' | 'WINNERS_HISTORY';

function isAuctionEndedOrComplete(auction?: {
  status?: string;
  targetBidCount?: number;
  totalBids?: number;
}): boolean {
  if (!auction) return false;
  const st = (auction.status || '').trim().toUpperCase();
  if (['ENDED', 'SETTLED', 'CLOSED', 'COMPLETED', 'CANCELLED', 'CANCELED'].includes(st)) {
    return true;
  }
  if (
    typeof auction.targetBidCount === 'number' &&
    auction.targetBidCount > 0 &&
    typeof auction.totalBids === 'number' &&
    auction.totalBids >= auction.targetBidCount
  ) {
    return true;
  }
  return false;
}

function formatRemainingTime(
  endsAtMillis: number | undefined,
  nowMs: number,
  auction?: {
    status?: string;
    targetBidCount?: number;
    totalBids?: number;
  }
): {
  text: string;
  isFinalMinute: boolean;
  isExpired: boolean;
} {
  // Whenever an auction's status is ENDED, SETTLED, CLOSED, or COMPLETED (or its target bid count has reached 100%),
  // immediately stop the live countdown interval and display 00:00:00 (or "Ended") instead of continuing to count down.
  if (isAuctionEndedOrComplete(auction)) {
    return { text: '00:00:00', isFinalMinute: false, isExpired: true };
  }

  if (!endsAtMillis) {
    return { text: 'Count-Based', isFinalMinute: false, isExpired: false };
  }
  const diff = Math.max(0, Math.floor((endsAtMillis - nowMs) / 1000));
  if (diff <= 0) {
    return { text: '00:00:00', isFinalMinute: false, isExpired: true };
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

export const WinGiftsAuctionScreen: React.FC<WinGiftsAuctionScreenProps> = React.memo(({
  currentUid,
  currentUserName,
  currentUserEmail,
  isFirebaseUser,
  isSuspended,
  walletBalancePkr,
  returnVoucherBalancePkr,
  voucherMaxDiscountPct,
  goldenCardStatus = null,
  goldenCardConfig = DEFAULT_GOLDEN_CARD_CONFIG,
  onOpenAddFunds,
  onNavigateToPromote,
  onNotify,
}) => {
  const [auctions, setAuctions] = useState<AuctionItem[]>([]);
  const [endedHistoryAuctions, setEndedHistoryAuctions] = useState<AuctionItem[]>([]);
  const [winnerVideos, setWinnerVideos] = useState<AuctionWinnerVideo[]>([]);
  const [myBids, setMyBids] = useState<AuctionBid[]>([]);
  const [filterTab, setFilterTab] = useState<FilterTab>('ALL');
  const [bidInputs, setBidInputs] = useState<Record<string, string>>({});
  const [comboInputs, setComboInputs] = useState<Record<string, [string, string, string]>>({});
  const [comboSelected, setComboSelected] = useState<Record<string, boolean>>({});
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [lowBalanceAuctionId, setLowBalanceAuctionId] = useState<string | null>(null);
  const [cardErrors, setCardErrors] = useState<Record<string, string>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [popupAuction, setPopupAuction] = useState<AuctionItem | null>(null);
  const [videoUploadTarget, setVideoUploadTarget] = useState<{
    auction: AuctionItem;
    rank: number;
    prizeTitle: string;
    prizeImageUrl?: string;
    winnerName: string;
    winningBidAmount?: number;
    existingVideo?: AuctionWinnerVideo;
  } | null>(null);

  const [authReadyUid, setAuthReadyUid] = useState<string>(() => auth.currentUser?.uid || '');
  useEffect(() => {
    return onAuthStateChanged(auth, (fbUser) => {
      setAuthReadyUid(fbUser?.uid || '');
    });
  }, []);

  const authUid = authReadyUid || auth.currentUser?.uid || '';
  const matchWinnerUid = (candidateUid?: string) => {
    if (!candidateUid) return false;
    return (Boolean(currentUid) && candidateUid === currentUid) || (Boolean(authUid) && candidateUid === authUid);
  };

  // Live auction bids map for real-time private bid status badge evaluation
  const [auctionAllBidsMap, setAuctionAllBidsMap] = useState<Record<string, Array<{ bidAmount: number; userId: string }>>>({});

  // Countdown timer interval: immediately stops ticking if all auctions are ended, closed, settled, or 100% target reached
  useEffect(() => {
    const hasLiveTickingAuction = auctions.some((a) => {
      if (isAuctionEndedOrComplete(a)) return false;
      return Boolean(a.endsAtMillis && a.endsAtMillis > Date.now());
    });

    if (auctions.length > 0 && !hasLiveTickingAuction) {
      return;
    }

    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [auctions]);

  const [hasOpenedWinnersHistory, setHasOpenedWinnersHistory] = useState(
    () => filterTab === 'WINNERS_HISTORY' || Boolean(popupAuction) || Boolean(videoUploadTarget)
  );
  useEffect(() => {
    if (filterTab === 'WINNERS_HISTORY' || popupAuction || videoUploadTarget) {
      setHasOpenedWinnersHistory(true);
    }
  }, [filterTab, popupAuction, videoUploadTarget]);

  useEffect(() => {
    if (!authReadyUid && !auth.currentUser) {
      return;
    }
    const unsubAuctions = observeLiveAuctions(setAuctions);
    const unsubBids =
      isFirebaseUser && currentUid
        ? observeUserAuctionBids(currentUid, setMyBids)
        : () => {};
    return () => {
      unsubAuctions();
      unsubBids();
    };
  }, [currentUid, isFirebaseUser, authReadyUid]);

  useEffect(() => {
    if (!hasOpenedWinnersHistory || (!authReadyUid && !auth.currentUser)) {
      return;
    }
    const unsubHistory = observeCompletedAuctionsHistory(setEndedHistoryAuctions);
    const unsubVideos = observeAuctionWinnerVideos(setWinnerVideos);
    return () => {
      unsubHistory();
      unsubVideos();
    };
  }, [hasOpenedWinnersHistory, authReadyUid]);

  // Auto-settlement watcher: Automatically settles auctions when target bids are reached or timer expires
  const settlingAuctionIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!isFirebaseUser || auctions.length === 0) return;
    const now = Date.now();
    for (const a of auctions) {
      if (a.status !== 'LIVE') continue;
      const targetReached = Boolean(a.targetBidCount && a.targetBidCount > 0 && a.totalBids >= a.targetBidCount);
      const isFreshRestartWithStaleTimer = Boolean(
        a.restartedAtMillis && a.endsAtMillis && a.endsAtMillis < a.restartedAtMillis
      );
      const timerExpired =
        !isFreshRestartWithStaleTimer && Boolean(a.endsAtMillis && a.endsAtMillis <= now);
      if ((targetReached || timerExpired) && !settlingAuctionIdsRef.current.has(a.id)) {
        settlingAuctionIdsRef.current.add(a.id);
        void autoSettleAuction(a.id)
          .then((res) => {
            if (!res.settled) {
              window.setTimeout(() => {
                settlingAuctionIdsRef.current.delete(a.id);
              }, 12000);
            }
          })
          .catch(() => {
            window.setTimeout(() => {
              settlingAuctionIdsRef.current.delete(a.id);
            }, 12000);
          });
      }
    }
  }, [auctions, isFirebaseUser, nowMs]);

  // Deduplicated sound + vibration alerts when a live auction settles or current user wins
  const auctionStatusRef = useRef<Record<string, string>>({});
  const auctionAlertsReadyRef = useRef(false);

  useEffect(() => {
    const t = window.setTimeout(() => {
      auctionAlertsReadyRef.current = true;
    }, 1500);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    for (const a of auctions) {
      const prevStatus = auctionStatusRef.current[a.id];
      auctionStatusRef.current[a.id] = a.status;
      if (!auctionAlertsReadyRef.current) continue;
      if (prevStatus && prevStatus !== 'ENDED' && a.status === 'ENDED') {
        const userWon =
          (a.winnerUid && (a.winnerUid === currentUid || a.winnerUid === authUid)) ||
          (a.winnerId && (a.winnerId === currentUid || a.winnerId === authUid)) ||
          Boolean(
            a.winnerUids &&
              ((currentUid && a.winnerUids.includes(currentUid)) ||
                (authUid && a.winnerUids.includes(authUid)))
          );
        triggerRealtimeAlert('win');
        markSeenWinnerPopupId(`${a.id}_r${Math.max(1, Math.floor(a.roundNumber ?? 1))}`);
        setPopupAuction(a);
        onNotify(
          userWon
            ? `🏆 Mubarak! Aap "${a.title}" jeet gaye hain — Prize Claim submit karein!`
            : `🎉 "${a.title}" ended! Winner announced.`
        );
      }
    }
  }, [auctions, currentUid, authUid, onNotify]);

  // Fetch auction bids ONLY when user has active bids & needs badge status evaluation (tight limit 30)
  const liveAuctionsMetaRef = useRef<Array<{ id: string; roundNumber: number; restartedAtMillis?: number }>>([]);
  const liveBidSignature = useMemo(() => {
    if (myBids.length === 0) {
      liveAuctionsMetaRef.current = [];
      return '';
    }
    const myAuctionIds = new Set(myBids.map((b) => b.auctionId));
    const live = auctions.filter((a) => a.status === 'LIVE' && myAuctionIds.has(a.id));
    liveAuctionsMetaRef.current = live.map((a) => ({
      id: a.id,
      roundNumber: Math.max(1, Math.floor(a.roundNumber ?? 1)),
      restartedAtMillis: a.restartedAtMillis,
    }));
    return live
      .map((a) => `${a.id}:r${Math.max(1, Math.floor(a.roundNumber ?? 1))}:${a.totalBids}:${a.restartedAtMillis || 0}`)
      .join('|');
  }, [auctions, myBids]);

  useEffect(() => {
    if (!isFirebaseUser || !liveBidSignature || myBids.length === 0) return;
    let cancelled = false;
    const liveAuctionsMeta = liveAuctionsMetaRef.current;
    if (liveAuctionsMeta.length === 0) return;

    const toMsSafe = (val: unknown): number => {
      if (val && typeof val === 'object' && typeof (val as { toMillis?: () => number }).toMillis === 'function') {
        return (val as { toMillis: () => number }).toMillis();
      }
      if (typeof val === 'number' && Number.isFinite(val)) return val;
      return 0;
    };

    const matchesRound = (data: Record<string, unknown>, targetRound: number, restartedAtMs?: number): boolean => {
      const bidRound = Math.max(1, Math.floor(Number(data.roundNumber) || 1));
      if (bidRound !== targetRound) return false;
      const createdMs = toMsSafe(data.createdAt);
      if (restartedAtMs && restartedAtMs > 0 && createdMs > 0 && createdMs < restartedAtMs) {
        return false;
      }
      return true;
    };

    const fetchAllBids = async () => {
      try {
        const map: Record<string, Array<{ bidAmount: number; userId: string }>> = {};
        for (const meta of liveAuctionsMeta) {
          if (cancelled) return;
          const auctionId = meta.id;
          try {
            const bidsSnap = await getDocs(
              query(collection(db, 'auctions', auctionId, 'bids'), limit(30))
            );
            if (!bidsSnap.empty) {
              const rows = bidsSnap.docs
                .map((d) => d.data() as Record<string, unknown>)
                .filter((data) => matchesRound(data, meta.roundNumber, meta.restartedAtMillis))
                .map((data) => ({
                  bidAmount: Math.floor(Number(data.bidAmount) || 0),
                  userId: String(data.userId || data.ownerUid || ''),
                }))
                .filter((r) => r.bidAmount >= 1);
              map[auctionId] = rows;
              continue;
            }
          } catch {
            // fallback to bidNumbers below
          }

          const qBidNums = query(
            collection(db, 'auctions', auctionId, 'bidNumbers'),
            where('auctionId', '==', auctionId),
            limit(30)
          );
          const snap = await getDocs(qBidNums);
          const rows = snap.docs
            .map((d) => d.data() as Record<string, unknown>)
            .filter((data) => matchesRound(data, meta.roundNumber, meta.restartedAtMillis))
            .map((data) => ({
              bidAmount: Math.floor(Number(data.bidAmount) || 0),
              userId: '',
            }))
            .filter((r) => r.bidAmount >= 1);
          map[auctionId] = rows;
        }
        if (!cancelled) {
          setAuctionAllBidsMap(map);
        }
      } catch {
        // ignore fetch failures
      }
    };

    void fetchAllBids();
    return () => {
      cancelled = true;
    };
  }, [liveBidSignature, myBids.length, isFirebaseUser]);

  const enteredAuctionIds = useMemo(
    () => new Set(myBids.map((b) => `${b.auctionId}_r${Math.max(1, Math.floor(b.roundNumber ?? 1))}`)),
    [myBids]
  );

  const visibleAuctions = useMemo(() => {
    if (filterTab === 'MY_BIDS' || filterTab === 'WINNERS_HISTORY') return [];
    const list =
      filterTab === 'ALL' ? auctions : auctions.filter((a) => a.mode === filterTab);
    return [...list].sort((a, b) => {
      const rank = (s: AuctionItem['status']) =>
        s === 'LIVE' ? 0 : s === 'UPCOMING' ? 1 : 2;
      const aRecency = Math.max(a.restartedAtMillis || 0, a.createdAtMillis || 0);
      const bRecency = Math.max(b.restartedAtMillis || 0, b.createdAtMillis || 0);
      return rank(a.status) - rank(b.status) || bRecency - aRecency;
    });
  }, [auctions, filterTab]);

  const auctionsById = useMemo(() => {
    const map = new Map<string, AuctionItem>();
    auctions.forEach((a) => map.set(a.id, a));
    return map;
  }, [auctions]);

  const completedAuctions = useMemo(() => {
    const merged = new Map<string, AuctionItem>();
    const hasWinner = (a: AuctionItem) =>
      a.status === 'ENDED' &&
      Boolean(
        a.winnerName ||
          a.winningBidAmount ||
          (a.winners && a.winners.length > 0) ||
          (a.prizes && a.prizes.some((p) => p.winnerName || p.winningBidAmount))
      );
    for (const a of auctions) {
      if (hasWinner(a)) merged.set(a.id, a);
    }
    for (const a of endedHistoryAuctions) {
      if (hasWinner(a) && !merged.has(a.id)) merged.set(a.id, a);
    }
    return Array.from(merged.values()).sort(
      (a, b) => (b.settledAtMillis || b.createdAtMillis) - (a.settledAtMillis || a.createdAtMillis)
    );
  }, [auctions, endedHistoryAuctions]);

  const videosByAuction = useMemo(() => {
    const map = new Map<string, AuctionWinnerVideo[]>();
    for (const v of winnerVideos) {
      const existing = map.get(v.auctionId) || [];
      existing.push(v);
      map.set(v.auctionId, existing);
    }
    return map;
  }, [winnerVideos]);

  // Show the big attractive Winner Announcement Popup once per unseen ended auction round (prioritizing user's own win)
  const autoPopupCheckedRef = useRef(false);
  useEffect(() => {
    if (autoPopupCheckedRef.current || completedAuctions.length === 0 || popupAuction) return;
    const seenIds = readSeenWinnerPopupIds();
    const unseen = completedAuctions.filter(
      (a) => !seenIds.has(`${a.id}_r${Math.max(1, Math.floor(a.roundNumber ?? 1))}`)
    );
    if (unseen.length === 0) {
      autoPopupCheckedRef.current = true;
      return;
    }
    const myWinUnseen = unseen.find((a) => {
      const ranked = getSettledRankedWinners(a);
      return (
        (a.winnerUid && (a.winnerUid === currentUid || a.winnerUid === authUid)) ||
        (a.winnerId && (a.winnerId === currentUid || a.winnerId === authUid)) ||
        ranked.some(
          (w) =>
            (w.winnerUid && (w.winnerUid === currentUid || w.winnerUid === authUid)) ||
            (w.winnerId && (w.winnerId === currentUid || w.winnerId === authUid))
        )
      );
    });
    const pick = myWinUnseen || unseen[0];
    if (pick) {
      autoPopupCheckedRef.current = true;
      markSeenWinnerPopupId(`${pick.id}_r${Math.max(1, Math.floor(pick.roundNumber ?? 1))}`);
      setPopupAuction(pick);
      triggerRealtimeAlert('win');
    }
  }, [completedAuctions, currentUid, authUid, popupAuction]);

  const handleIntegerInputChange = (auctionId: string, raw: string) => {
    const digitsOnly = raw.replace(/[^0-9]/g, '');
    setBidInputs((prev) => ({ ...prev, [auctionId]: digitsOnly }));
    setCardErrors((prev) => ({ ...prev, [auctionId]: '' }));
    setLowBalanceAuctionId(null);
  };

  const handleComboIntegerInputChange = (auctionId: string, slotIndex: 0 | 1 | 2, raw: string) => {
    const digitsOnly = raw.replace(/[^0-9]/g, '');
    setComboInputs((prev) => {
      const current: [string, string, string] = prev[auctionId] ? [...prev[auctionId]] as [string, string, string] : ['', '', ''];
      current[slotIndex] = digitsOnly;
      return { ...prev, [auctionId]: current };
    });
    setCardErrors((prev) => ({ ...prev, [auctionId]: '' }));
    setLowBalanceAuctionId(null);
  };

  const handlePlaceBid = async (auction: AuctionItem, isCombo = false) => {
    setCardErrors((prev) => ({ ...prev, [auction.id]: '' }));
    setLowBalanceAuctionId(null);

    if (isSuspended) {
      onNotify('Account suspended: Official WhatsApp Support se rabta karein.');
      return;
    }
    if (!isFirebaseUser) {
      setCardErrors((prev) => ({
        ...prev,
        [auction.id]: 'Bid lagane ke liye verified account se sign in karein.',
      }));
      return;
    }

    const currentRound = Math.max(1, Math.floor(auction.roundNumber ?? 1));
    const hasAlreadyEntered = enteredAuctionIds.has(`${auction.id}_r${currentRound}`);
    const entryFeeNow = !hasAlreadyEntered && auction.entryFeePKR > 0 ? auction.entryFeePKR : 0;
    const baseBidFee = auction.bidFeePKR;
    const comboDiscountPct = auction.comboPackDiscountPercent ?? 15;

    if (isCombo) {
      const rawCombo = comboInputs[auction.id] || ['', '', ''];
      const trimmedCombo = rawCombo.map((v) => v.trim());
      if (trimmedCombo.some((v) => !v || !/^\d+$/.test(v))) {
        setCardErrors((prev) => ({
          ...prev,
          [auction.id]: `Barah-e-karam apni pasand ke teenon poore numbers (Bid #1, Bid #2, Bid #3) ${auction.minBidNumber} se ${auction.maxBidNumber} ke darmiyan likhein.`,
        }));
        return;
      }

      const comboNumbers = trimmedCombo.map((v) => Number(v));
      if (
        comboNumbers.some(
          (n) => !Number.isInteger(n) || n < auction.minBidNumber || n > auction.maxBidNumber
        )
      ) {
        setCardErrors((prev) => ({
          ...prev,
          [auction.id]: `Sab bid numbers ${auction.minBidNumber} se ${auction.maxBidNumber} ke darmiyan poore numbers hone chahiye.`,
        }));
        return;
      }

      if (new Set(comboNumbers).size !== 3) {
        setCardErrors((prev) => ({
          ...prev,
          [auction.id]: 'Teenon numbers alag (distinct) hone chahiye — ek hi number dobara nahi likh sakte.',
        }));
        return;
      }

      const comboBidFee = Math.round(baseBidFee * 3 * (1 - comboDiscountPct / 100));
      const rawComboFee = Math.round((comboBidFee + entryFeeNow) * 100) / 100;
      const comboGolden = calculateGoldenCardDiscount(
        rawComboFee,
        goldenCardStatus,
        goldenCardConfig,
        'auctions'
      );
      const totalComboFee = comboGolden.finalPayablePKR;

      if (walletBalancePkr + 0.001 < totalComboFee) {
        setLowBalanceAuctionId(auction.id);
        return;
      }

      setSubmittingId(auction.id);
      try {
        const res = await placeAuctionComboBids({
          auction,
          bidAmounts: comboNumbers,
          hasAlreadyEntered,
          userName: currentUserName,
          userEmail: currentUserEmail,
          ...(comboGolden.discountPKR > 0 && comboGolden.tierUsed
            ? {
                goldenCardDiscountAppliedPKR: comboGolden.discountPKR,
                goldenCardTierUsed: comboGolden.tierUsed,
              }
            : {}),
        });
        setComboInputs((prev) => ({ ...prev, [auction.id]: ['', '', ''] }));
        onNotify(
          res.extendedBy60s
            ? `🎉 3-Bid Combo Pack placed! #${comboNumbers.join(', #')} (${res.discountPercent}% OFF, Rs. ${res.deductedPKR}) & Timer +1 min extended!`
            : `🎉 3-Bid Combo Pack placed successfully! Numbers #${comboNumbers.join(', #')} placed with ${res.discountPercent}% discount (Rs. ${res.deductedPKR})!`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Combo bid submit nahi ho saki.';
        if (msg.startsWith('INSUFFICIENT_BALANCE:')) {
          setLowBalanceAuctionId(auction.id);
        } else {
          setCardErrors((prev) => ({ ...prev, [auction.id]: msg }));
        }
      } finally {
        setSubmittingId(null);
      }
      return;
    }

    // Single Bid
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

    const rawSingleFee = Math.round((baseBidFee + entryFeeNow) * 100) / 100;
    const singleGolden = calculateGoldenCardDiscount(
      rawSingleFee,
      goldenCardStatus,
      goldenCardConfig,
      'auctions'
    );
    const totalFee = singleGolden.finalPayablePKR;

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
        ...(singleGolden.discountPKR > 0 && singleGolden.tierUsed
          ? {
              goldenCardDiscountAppliedPKR: singleGolden.discountPKR,
              goldenCardTierUsed: singleGolden.tierUsed,
            }
          : {}),
      });
      setBidInputs((prev) => ({ ...prev, [auction.id]: '' }));
      onNotify(
        res.extendedBy60s
          ? `✅ Bid #${parsedBid} placed! Rs. ${res.deductedPKR} deducted & Timer +1 min extended!`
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

  // Evaluate real-time private bid status badge for each user bid (supports top-N multi-winners)
  const evaluateBidStatus = (
    auctionId: string,
    bidAmount: number
  ): { label: string; shortLabel: string; className: string } => {
    const auction = auctionsById.get(auctionId);
    const winnerSlots = auction ? getAuctionWinnerCount(auction) : 1;
    const allBids = auctionAllBidsMap[auctionId];

    if (!allBids || allBids.length === 0) {
      return {
        label: '🟢 Unique — Currently #1 Winner',
        shortLabel: '🟢 #1 Win',
        className: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50',
      };
    }

    const freqMap: Record<number, number> = {};
    for (const b of allBids) {
      freqMap[b.bidAmount] = (freqMap[b.bidAmount] || 0) + 1;
    }

    const count = freqMap[bidAmount] || 0;
    if (count > 1) {
      return {
        label: 'Duplicate Number — Not Unique',
        shortLabel: '🔴 Dup',
        className: 'bg-red-500/20 text-red-200 border-red-400/50',
      };
    }

    const uniqueBids = Object.entries(freqMap)
      .filter(([, c]) => c === 1)
      .map(([amt]) => Number(amt))
      .sort((x, y) => x - y);

    if (uniqueBids.length === 0) {
      return {
        label: '🟢 Unique — Currently #1 Winner',
        shortLabel: '🟢 #1 Win',
        className: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50',
      };
    }

    const uniqueIndex = uniqueBids.indexOf(bidAmount);
    if (uniqueIndex >= 0 && uniqueIndex < winnerSlots) {
      const rank = uniqueIndex + 1;
      return {
        label: `🟢 Unique — Currently #${rank} Winner`,
        shortLabel: `🟢 #${rank} Win`,
        className: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50',
      };
    }

    return {
      label: winnerSlots > 1 ? `Unique, Outside Top ${winnerSlots}` : 'Unique, But Not Lowest',
      shortLabel: '🟡 Unique',
      className: 'bg-amber-500/20 text-amber-200 border-amber-400/50',
    };
  };

  return (
    <div className="space-y-3">
      {/* Simple User-Friendly Roman Urdu Guide */}
      <RomanUrduGuideCard
        sectionTitle="Win Gifts (Boli) — Asaan Guide"
        subtitle="Rs. 0 entry fee • Lowest Unique Bid (Sab se chhota akela poora number jeetta hai) • 100% Return Voucher!"
        steps={[
          {
            title: '3 Asaan Categories (Rs. 0 Entry)',
            detail: 'Auction 1, Auction 2, aur Auction 3. Sab mein lowest unique whole-number bid rule lagta hai. 3-Bid Smart Pack se instant discount bhi payein!',
          },
          {
            title: 'Multi-Winner Prizes & Real-Time Status',
            detail: 'Jin auctions mein zyada prizes hon wahan Top N unique bids jeetti hain! Meri Bids mein live rank dekhein: Green (#1/#2/#3 Winner), Amber (Unique), ya Red (Duplicate).',
          },
          {
            title: '24h–48h Delivery & Return Voucher',
            detail: 'Winners ko 24–48 ghante mein prize deliver hota hai. Na jeetne walon ko 100% bid fee Return Voucher mein wapas milti hai!',
          },
        ]}
        tip={`Return Voucher balance sirf Campaign (Ads) discount ke liye hai (non-withdrawable — Promote par up to ${voucherMaxDiscountPct}% OFF). Auction bids sirf Cash Wallet se lagti hain.`}
      />

      {/* Compact Hero + Live Wallet & Return Voucher Strip */}
      <section className="relative overflow-hidden rounded-xl bg-gradient-to-br from-[#3b2906]/70 via-[#0B1221] to-[#020617] border border-amber-400/35 p-2.5 shadow-lg space-y-2">
        <div className="relative flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5 min-w-0">
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-400/15 border border-amber-400/45 text-amber-200 text-[9px] font-extrabold">
              <Gift className="w-2.5 h-2.5" />
              RS. 0 ENTRY • LOWEST UNIQUE BID WINS
            </span>
            <h2 className="text-sm font-bold text-white flex items-center gap-1.5 leading-snug">
              <Gavel className="w-3.5 h-3.5 text-amber-300 shrink-0" />
              Win Gifts (Boli)
            </h2>
            <p className="text-[11px] text-slate-300 leading-snug">
              Auction 1 • Auction 2 • Auction 3 — Lowest Unique Bid Rule &amp; 100% Return Voucher!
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
                <Wallet className="w-2.5 h-2.5 shrink-0" /> Cash Wallet (Bids)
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
                <Ticket className="w-2.5 h-2.5 shrink-0" /> Voucher (Ads Only)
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
                Ads Mein Use →
              </button>
            )}
          </div>
        </div>

        <div className="text-[10px] text-slate-400 bg-black/20 border border-white/[0.06] rounded-md px-2 py-1 flex items-center gap-1.5">
          <Info className="w-3 h-3 text-amber-400 shrink-0" />
          <span>Auction bids sirf <strong>Cash Wallet</strong> se lagti hain. <strong>Return Voucher</strong> sirf Campaign (Ads) create karne ke liye hai.</span>
        </div>
      </section>

      {/* Compact Mode Filter Tabs ("Auction 1", "Auction 2", "Auction 3") */}
      <div data-drag-scroll="x" className="flex items-center gap-1.5 overflow-x-auto pb-1 select-none">
        {(
          [
            { id: 'ALL' as const, label: `All (${auctions.length})` },
            {
              id: 'SNIPER_2H' as const,
              label: `Auction 1 (${auctions.filter((a) => a.mode === 'SNIPER_2H').length})`,
            },
            {
              id: 'REVERSE_COUNT' as const,
              label: `Auction 2 (${auctions.filter((a) => a.mode === 'REVERSE_COUNT').length})`,
            },
            {
              id: 'WEEKLY_MEGA' as const,
              label: `Auction 3 (${auctions.filter((a) => a.mode === 'WEEKLY_MEGA').length})`,
            },
            { id: 'MY_BIDS' as const, label: `Meri Bids (${myBids.length})` },
            { id: 'WINNERS_HISTORY' as const, label: `🏆 Winners (${completedAuctions.length})` },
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

      {/* MY BIDS VIEW WITH REAL-TIME PRIVATE BID STATUS BADGES */}
      {filterTab === 'MY_BIDS' ? (
        <section className="rounded-xl bg-[#0B1221] border border-white/[0.08] p-3 space-y-3 shadow-lg">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
              <Trophy className="w-4 h-4 text-amber-300" />
              My Placed Bids &amp; Real-Time Status ({myBids.length})
            </h3>
            <span className="text-[10px] text-emerald-300 font-semibold">100% Private to You</span>
          </div>
          {myBids.length === 0 ? (
            <p className="text-[11px] leading-snug text-slate-400 py-4 text-center">
              Aap ne abhi tak koi bid nahi lagayi. Kisi bhi LIVE auction par apna lucky poora number
              (1 se 500) lagayein!
            </p>
          ) : (
            <div className="space-y-2">
              {myBids.map((bid) => {
                const statusBadge = evaluateBidStatus(bid.auctionId, bid.bidAmount);
                return (
                  <div
                    key={bid.id}
                    className="rounded-2xl bg-[#020617] border border-white/[0.08] p-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-md border bg-amber-400/15 border-amber-400/40 text-amber-300">
                          {bid.mode === 'SNIPER_2H'
                            ? 'Auction 1'
                            : bid.mode === 'REVERSE_COUNT'
                              ? 'Auction 2'
                              : 'Auction 3'}
                        </span>
                        <span
                          className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md border ${
                            bid.status === 'WON'
                              ? 'bg-emerald-400/20 text-emerald-300 border-emerald-400/45'
                              : bid.status === 'LOST_REFUNDED_VOUCHER'
                                ? 'bg-purple-400/20 text-purple-200 border-purple-400/45'
                                : statusBadge.className
                          }`}
                        >
                          {bid.status === 'WON'
                            ? '🏆 WINNER!'
                            : bid.status === 'LOST_REFUNDED_VOUCHER'
                              ? '🎟️ 100% Voucher Returned'
                              : statusBadge.label}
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
      ) : filterTab === 'WINNERS_HISTORY' ? (
        <section className="space-y-3">
          <div className="rounded-xl bg-gradient-to-r from-[#2b1e06] via-[#0B1221] to-[#020617] border border-amber-400/40 p-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-black text-white flex items-center gap-1.5">
                <History className="w-4 h-4 text-amber-300" />
                Auction Winners History ({completedAuctions.length})
              </h3>
              <p className="text-[11px] text-slate-300">
                Sab verified winners, delivery details &amp; gift receiving videos ({winnerVideos.length} videos uploaded)
              </p>
            </div>
            <span className="text-[10px] font-extrabold px-2 py-1 rounded-md bg-emerald-500/15 border border-emerald-400/35 text-emerald-300">
              100% Verified Proofs
            </span>
          </div>

          {completedAuctions.length === 0 ? (
            <div className="rounded-xl bg-[#0B1221] border border-white/[0.08] p-6 text-center space-y-2">
              <Trophy className="w-8 h-8 text-amber-400/70 mx-auto" />
              <p className="text-sm font-bold text-white">Abhi Koi Winner History Nahi Hai</p>
              <p className="text-[11px] text-slate-400">
                Jaise hi koi auction complete hogi, uske winners aur gift receiving videos yahan show honge!
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {completedAuctions.map((item) => {
                const rankedWinners = getSettledRankedWinners(item);
                const myWonTier = rankedWinners.find(
                  (w) => matchWinnerUid(w.winnerUid) || matchWinnerUid(w.winnerId)
                );
                const isPrimaryWinner = Boolean(
                  matchWinnerUid(item.winnerId) || matchWinnerUid(item.winnerUid)
                );
                const isUserWinner = Boolean(isPrimaryWinner || myWonTier);
                const itemVideos = videosByAuction.get(item.id) || [];
                const myUploadedVideo = itemVideos.find((v) => matchWinnerUid(v.winnerUid));
                const settledDate = item.settledAtMillis || item.createdAtMillis;

                const openUpload = () =>
                  setVideoUploadTarget({
                    auction: item,
                    rank: myWonTier?.rank || 1,
                    prizeTitle: myWonTier?.title || myWonTier?.prizeName || item.prizeName,
                    prizeImageUrl: myWonTier?.imageUrl || item.imageUrl,
                    winnerName: myWonTier?.winnerName || item.winnerName || currentUserName,
                    winningBidAmount: myWonTier?.winningBidAmount ?? item.winningBidAmount,
                    existingVideo: myUploadedVideo,
                  });

                return (
                  <div
                    key={`hist_${item.id}`}
                    className={`rounded-2xl bg-[#0B1221] border p-3.5 space-y-3 shadow-lg ${
                      isUserWinner ? 'border-emerald-400/60' : 'border-amber-400/30'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <div className="w-16 h-16 rounded-xl bg-slate-950 border border-white/10 p-1.5 flex items-center justify-center shrink-0 overflow-hidden">
                        {item.imageUrl ? (
                          <img
                            src={item.imageUrl}
                            alt={item.title}
                            className="max-h-full max-w-full object-contain"
                          />
                        ) : (
                          <Trophy className="w-7 h-7 text-amber-400" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-400/35">
                            {isUserWinner ? '🎉 Aap Winner Hain!' : 'Settled'}
                          </span>
                          <span className="text-[10px] text-slate-400">
                            {new Date(settledDate).toLocaleDateString()}
                          </span>
                        </div>
                        <h4 className="text-sm font-black text-white leading-snug">
                          {item.title}
                        </h4>
                        <p className="text-[11px] text-amber-300 font-mono font-bold">
                          {item.prizeValuePKR > 0 ? formatPkr(item.prizeValuePKR) : item.prizeName}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPopupAuction(item)}
                        className="shrink-0 px-2.5 py-1.5 rounded-lg bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/45 text-amber-200 text-[10px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <PartyPopper className="w-3.5 h-3.5" />
                        Popup
                      </button>
                    </div>

                    {/* Ranked Winners List */}
                    <div className="space-y-1.5">
                      {rankedWinners.length > 0 ? (
                        rankedWinners.map((w) => (
                          <div
                            key={`hist_${item.id}_w_${w.rank}`}
                            className="flex items-center justify-between gap-2 rounded-xl bg-[#020617] border border-white/[0.08] px-2.5 py-2"
                          >
                            <div className="min-w-0 flex items-center gap-2">
                              <span className="text-base shrink-0">{getMedalBadge(w.rank)}</span>
                              <div className="min-w-0">
                                <p className="text-xs font-black text-white truncate">
                                  {w.winnerName || 'Boss Winner'}
                                </p>
                                <p className="text-[10px] text-slate-400 truncate">
                                  {getOrdinalPrizeLabel(w.rank)} • {w.title || w.prizeName || item.prizeName}
                                </p>
                              </div>
                            </div>
                            {w.winningBidAmount ? (
                              <span className="shrink-0 font-mono text-xs font-black text-emerald-300 bg-emerald-500/15 border border-emerald-400/35 px-2 py-0.5 rounded-md tabular-nums">
                                #{w.winningBidAmount}
                              </span>
                            ) : null}
                          </div>
                        ))
                      ) : (
                        <div className="rounded-xl bg-[#020617] border border-white/[0.08] px-3 py-2 text-xs text-amber-200 font-bold">
                          🥇 {item.winnerName || 'Winner'} {item.winningBidAmount ? `• #${item.winningBidAmount}` : ''}
                        </div>
                      )}
                    </div>

                    {/* Uploaded Gift Receiving Videos */}
                    {itemVideos.length > 0 && (
                      <div className="space-y-2">
                        {itemVideos.map((vid) => (
                          <WinnerVideoPlayerCard key={vid.id} video={vid} />
                        ))}
                      </div>
                    )}

                    {/* Winner Claim & Video Upload Actions for Current User */}
                    {isUserWinner && (
                      <div className="space-y-2 pt-1 border-t border-white/[0.08]">
                        <WinnerPrizeClaimForm
                          auction={item}
                          currentUid={currentUid}
                          currentUserEmail={currentUserEmail}
                          defaultName={currentUserName}
                          wonRank={myWonTier?.rank || 1}
                          wonPrizeTitle={myWonTier?.title || myWonTier?.prizeName || item.prizeName}
                          isPrimaryWinner={isPrimaryWinner}
                          hasUploadedVideo={Boolean(myUploadedVideo)}
                          onOpenUploadVideo={openUpload}
                          onSubmitted={() =>
                            onNotify('🎉 Mubarak ho! Aapki Prize Claim details Admin ko bhej di gayi hain (24h–48h delivery).')
                          }
                        />
                        {!item.winnerClaims?.[authUid || currentUid]?.phone && (
                          <button
                            type="button"
                            onClick={openUpload}
                            className="w-full py-2 px-3 rounded-xl bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/45 text-amber-200 text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <Video className="w-3.5 h-3.5" />
                            {myUploadedVideo
                              ? 'Update Gift Receiving Video'
                              : 'Gift Mil Gaya? Receiving Video Upload Karein'}
                          </button>
                        )}
                      </div>
                    )}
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
            const isEndedStatus = [
              'ENDED',
              'SETTLED',
              'CLOSED',
              'COMPLETED',
              'CANCELLED',
              'CANCELED',
            ].includes((auction.status || '').toUpperCase());
            const isTargetReached = Boolean(
              auction.targetBidCount &&
                auction.targetBidCount > 0 &&
                auction.totalBids >= auction.targetBidCount
            );
            const countPct = auction.targetBidCount
              ? Math.min(100, Math.round((auction.totalBids / auction.targetBidCount) * 100))
              : 0;
            const timer = formatRemainingTime(auction.endsAtMillis, nowMs, auction);
            const isEndedOrComplete = isEndedStatus || isTargetReached || timer.isExpired;
            const isClosed = auction.status !== 'LIVE' || isEndedOrComplete;

            const currentRound = Math.max(1, Math.floor(auction.roundNumber ?? 1));
            const hasEntered = enteredAuctionIds.has(`${auction.id}_r${currentRound}`);
            const userAuctionBids = myBids.filter(
              (b) => b.auctionId === auction.id && Math.max(1, Math.floor(b.roundNumber ?? 1)) === currentRound
            );
            const userAuctionBidsCount = userAuctionBids.length;
            const prizeTiers = auction.prizes && auction.prizes.length > 0 ? auction.prizes : [];
            const winnerSlots = getAuctionWinnerCount(auction);
            const settledWinners = getSettledRankedWinners(auction);
            const myWonTier = settledWinners.find(
              (w) => matchWinnerUid(w.winnerUid) || matchWinnerUid(w.winnerId)
            );
            const isPrimaryWinner = Boolean(
              matchWinnerUid(auction.winnerId) || matchWinnerUid(auction.winnerUid)
            );
            const isCurrentUserWinner = Boolean(isPrimaryWinner || myWonTier);
            const cardVideos = videosByAuction.get(auction.id) || [];
            const myCardVideo = cardVideos.find((v) => matchWinnerUid(v.winnerUid));
            const bidVal = bidInputs[auction.id] ?? '';
            const comboVals = comboInputs[auction.id] ?? ['', '', ''];
            const cardErr = cardErrors[auction.id];
            const showLowBal = lowBalanceAuctionId === auction.id;
            const isComboActive = Boolean(comboSelected[auction.id]);
            const baseBidFee = auction.bidFeePKR;
            const discountPct = auction.comboPackDiscountPercent ?? 15;
            const entryFeeNow = !hasEntered && auction.entryFeePKR > 0 ? auction.entryFeePKR : 0;
            const comboBidsFee = Math.round(baseBidFee * 3 * (1 - discountPct / 100));
            const rawComboTotalFee = Math.round((comboBidsFee + entryFeeNow) * 100) / 100;
            const rawSingleTotalFee = Math.round((baseBidFee + entryFeeNow) * 100) / 100;
            const comboGolden = calculateGoldenCardDiscount(
              rawComboTotalFee,
              goldenCardStatus,
              goldenCardConfig,
              'auctions'
            );
            const singleGolden = calculateGoldenCardDiscount(
              rawSingleTotalFee,
              goldenCardStatus,
              goldenCardConfig,
              'auctions'
            );
            const comboTotalFee = comboGolden.finalPayablePKR;
            const singleTotalFee = singleGolden.finalPayablePKR;
            const totalFeeNow = isComboActive ? comboTotalFee : singleTotalFee;

            const modeDisplayLabel =
              auction.mode === 'SNIPER_2H'
                ? 'Auction 1'
                : auction.mode === 'REVERSE_COUNT'
                  ? 'Auction 2'
                  : 'Auction 3';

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
                    <div className="relative h-48 w-full bg-slate-950/80 border-b border-white/[0.06] flex items-center justify-center p-2 overflow-hidden">
                      <img
                        src={auction.imageUrl}
                        alt={auction.title}
                        className="max-h-full max-w-full w-auto h-auto object-contain drop-shadow-md"
                      />
                      <span className="absolute top-2.5 left-2.5 text-[10px] font-extrabold px-2 py-0.5 rounded-md border backdrop-blur-md bg-amber-400/15 border-amber-400/40 text-amber-300">
                        {modeDisplayLabel}
                        {currentRound > 1 ? ` • R${currentRound}` : ''}
                      </span>
                      <span className="absolute top-2.5 right-2.5 text-[10px] font-extrabold px-2 py-0.5 rounded-md bg-emerald-950/90 text-emerald-300 border border-emerald-400/45">
                        {auction.entryFeePKR > 0
                          ? `Entry ${formatPkr(auction.entryFeePKR)}`
                          : 'Rs. 0 FREE ENTRY'}
                      </span>
                      {winnerSlots > 1 && (
                        <span className="absolute bottom-2 right-2.5 text-[10px] font-black px-2 py-0.5 rounded-md bg-purple-950/90 text-purple-200 border border-purple-400/50 backdrop-blur-md">
                          🏆 {winnerSlots} Winners
                        </span>
                      )}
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
                      <span className="absolute top-2.5 left-2.5 text-[10px] font-extrabold px-2 py-0.5 rounded-md border bg-amber-400/15 border-amber-400/40 text-amber-300">
                        {modeDisplayLabel}
                      </span>
                      <span className="absolute top-2.5 right-2.5 text-[10px] font-extrabold px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-400/40">
                        {auction.entryFeePKR > 0
                          ? `Entry ${formatPkr(auction.entryFeePKR)}`
                          : 'Rs. 0 FREE ENTRY'}
                      </span>
                      {winnerSlots > 1 && (
                        <span className="absolute bottom-2 right-2.5 text-[10px] font-black px-2 py-0.5 rounded-md bg-purple-500/20 text-purple-200 border border-purple-400/45">
                          🏆 {winnerSlots} Winners
                        </span>
                      )}
                    </div>
                  )}

                  <div className="p-4 space-y-3">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-sm sm:text-base font-black text-white leading-snug">
                          {auction.title}
                        </h3>
                        {winnerSlots > 1 && (
                          <span className="shrink-0 text-[9px] font-black uppercase px-2 py-0.5 rounded-md bg-amber-400/15 border border-amber-400/45 text-amber-200 whitespace-nowrap">
                            Top {winnerSlots} Win
                          </span>
                        )}
                      </div>
                      {auction.description && (
                        <p className="text-[11px] text-slate-300/90 mt-1 line-clamp-2 leading-snug">
                          {auction.description}
                        </p>
                      )}
                    </div>

                    {/* Multi-Winner Prize Breakdown List */}
                    {prizeTiers.length > 0 && (
                      <div className="rounded-xl bg-[#020617] border border-amber-400/30 p-2.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-extrabold uppercase tracking-wide text-amber-300 inline-flex items-center gap-1">
                            <Trophy className="w-3 h-3 text-amber-400" />
                            {prizeTiers.length > 1
                              ? `Multi-Winner Prizes (${prizeTiers.length} Chances to Win!)`
                              : 'Prize Details'}
                          </span>
                        </div>
                        <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
                          {prizeTiers.map((tier) => {
                            const thumb = tier.imageUrl || auction.imageUrl;
                            const labelTitle = tier.title || tier.prizeName || auction.prizeName;
                            return (
                              <div
                                key={`${auction.id}_prize_${tier.rank}`}
                                className="flex items-center gap-2.5 rounded-lg bg-[#0B1221] border border-white/[0.07] p-1.5"
                              >
                                <div className="w-10 h-10 rounded-lg bg-slate-950/90 border border-white/10 flex items-center justify-center p-1 overflow-hidden shrink-0">
                                  {thumb ? (
                                    <img
                                      src={thumb}
                                      alt={labelTitle}
                                      className="max-h-full max-w-full w-auto h-auto object-contain"
                                    />
                                  ) : (
                                    <Gift className="w-4 h-4 text-amber-300" />
                                  )}
                                </div>
                                <div className="min-w-0 flex-1">
                                  <p className="text-[10px] font-black text-amber-300 leading-tight">
                                    {getMedalBadge(tier.rank)} {getOrdinalPrizeLabel(tier.rank)}
                                  </p>
                                  <p className="text-[11px] font-bold text-white truncate">
                                    {labelTitle}
                                  </p>
                                </div>
                                {tier.prizeValuePKR > 0 && (
                                  <span className="text-[11px] font-mono font-extrabold text-emerald-300 shrink-0 tabular-nums">
                                    {formatPkr(tier.prizeValuePKR)}
                                  </span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Key Metrics Grid */}
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="rounded-xl bg-[#020617] border border-white/[0.07] p-2.5">
                        <p className="text-[10px] text-slate-400">
                          {prizeTiers.length > 1 ? 'Total Prize Pool' : 'Prize Value'}
                        </p>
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

                    {/* Live Countdown Timer */}
                    {(auction.endsAtMillis || isEndedOrComplete) && (
                      <div
                        className={`rounded-xl border px-3 py-2 flex items-center justify-between text-xs transition-colors ${
                          isEndedOrComplete
                            ? 'bg-slate-900/60 border-slate-700/40 text-slate-400'
                            : timer.isFinalMinute && auction.mode === 'SNIPER_2H'
                              ? 'bg-red-500/15 border-red-400/55 text-red-200 animate-pulse'
                              : 'bg-[#020617] border-white/[0.08] text-slate-200'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold">
                          <Clock
                            className={`w-3.5 h-3.5 ${
                              isEndedOrComplete ? 'text-slate-500' : 'text-amber-300'
                            }`}
                          />
                          {isEndedOrComplete
                            ? 'Auction Ended'
                            : timer.isFinalMinute && auction.mode === 'SNIPER_2H'
                              ? '⚡ Anti-Snipe (+1m on bid!)'
                              : 'Time Left'}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {isEndedOrComplete && (
                            <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700">
                              Ended
                            </span>
                          )}
                          <span
                            className={`font-mono font-black tabular-nums ${
                              isEndedOrComplete ? 'text-slate-400' : 'text-white'
                            }`}
                          >
                            {isEndedOrComplete ? '00:00:00' : timer.text}
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Progress Bar & Bilingual Message (ZERO Bid Counts Hidden Everywhere) */}
                    <div className="space-y-1.5">
                      <p className="text-[10px] text-slate-300 font-medium leading-relaxed">
                        As soon as this line completes, the timer will end and the winner will be announced<br />
                        <span className="text-[9px] text-slate-400 font-normal">
                          جیسے ہی یہ لائن مکمل ہوگی، ٹائمر ختم ہو جائے گا اور ونر کا اعلان کر دیا جائے گا
                        </span>
                      </p>
                      {auction.targetBidCount && (
                        <div className="h-2 rounded-full bg-[#1E293B] overflow-hidden border border-white/10">
                          <div
                            className={`h-full rounded-full transition-all ${
                              isEndedStatus || isTargetReached
                                ? 'bg-emerald-400'
                                : 'bg-gradient-to-r from-amber-400 to-emerald-400'
                            }`}
                            style={{ width: `${isEndedStatus || isTargetReached ? 100 : countPct}%` }}
                          />
                        </div>
                      )}
                    </div>

                    {/* Meri Bids Chip List with Real-Time Private Status Badges */}
                    {userAuctionBidsCount > 0 && (
                      <div className="rounded-lg bg-emerald-500/10 border border-emerald-400/30 px-2.5 py-2 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <p className="text-[10px] font-extrabold text-emerald-300">
                            Meri Bids ({userAuctionBidsCount}):
                          </p>
                          <span className="text-[9px] text-emerald-400 font-semibold">Real-Time Status</span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {userAuctionBids.slice(0, 12).map((b) => {
                            const badge = evaluateBidStatus(auction.id, b.bidAmount);
                            return (
                              <span
                                key={b.id}
                                title={badge.label}
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#020617] border text-[10px] font-mono font-bold ${badge.className}`}
                              >
                                <span>#{b.bidAmount}</span>
                                <span className="text-[8px] opacity-90 uppercase tracking-tighter">
                                  {badge.shortLabel}
                                </span>
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Universal Return Voucher Pill */}
                    <div className="rounded-lg bg-purple-500/10 border border-purple-400/30 px-2.5 py-1.5 text-[10px] font-semibold text-purple-200 flex items-center gap-1.5">
                      <Sparkles className="w-3 h-3 text-purple-300 shrink-0" />
                      <span>
                        24h–48h Delivery • {winnerSlots > 1 ? `Top ${winnerSlots} Unique Bids Win` : 'Lowest Unique Bid Wins'} • 100% Return Voucher
                      </span>
                    </div>
                  </div>
                </div>

                {/* Bid Controls Footer with Dynamic 3-Bid Smart Combo Pack */}
                <div className="p-3 border-t border-white/[0.08] bg-[#070D19]/75 space-y-2.5">
                  {auction.status === 'ENDED' && (settledWinners.length > 0 || isCurrentUserWinner) ? (
                    <div className="space-y-2">
                      <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/40 p-2.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[10px] font-extrabold uppercase text-emerald-300">
                            🏆 {settledWinners.length > 1 ? `Winners Announced (${settledWinners.length})` : 'Winner Announced'}
                          </p>
                          <button
                            type="button"
                            onClick={() => setPopupAuction(auction)}
                            className="text-[10px] font-black text-amber-200 hover:text-amber-100 bg-amber-400/15 border border-amber-400/40 px-2 py-0.5 rounded-md inline-flex items-center gap-1 cursor-pointer"
                          >
                            <PartyPopper className="w-3 h-3" /> Popup
                          </button>
                        </div>
                        {settledWinners.length > 0 ? (
                          <div className="space-y-1">
                            {settledWinners.map((w) => (
                              <div
                                key={`${auction.id}_won_${w.rank}`}
                                className="flex items-center justify-between gap-2 rounded-lg bg-[#020617]/75 border border-emerald-400/25 px-2 py-1 text-[11px]"
                              >
                                <span className="font-bold text-white truncate">
                                  {getMedalBadge(w.rank)} {getOrdinalShort(w.rank)}:{' '}
                                  {w.winnerName || 'Winner'}
                                </span>
                                <span className="font-mono font-extrabold text-amber-300 shrink-0">
                                  {w.winningBidAmount ? `#${w.winningBidAmount}` : w.title || ''}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="text-sm font-black text-white text-center">
                            {auction.winnerName || currentUserName}
                            {auction.winningBidAmount ? ` • #${auction.winningBidAmount}` : ''}
                          </p>
                        )}
                      </div>
                      {cardVideos.length > 0 && (
                        <WinnerVideoPlayerCard video={cardVideos[0]} />
                      )}
                      {isCurrentUserWinner && (
                        <WinnerPrizeClaimForm
                          auction={auction}
                          currentUid={currentUid}
                          currentUserEmail={currentUserEmail}
                          defaultName={currentUserName}
                          wonRank={myWonTier?.rank || 1}
                          wonPrizeTitle={myWonTier?.title || myWonTier?.prizeName || auction.prizeName}
                          isPrimaryWinner={isPrimaryWinner}
                          hasUploadedVideo={Boolean(myCardVideo)}
                          onOpenUploadVideo={() =>
                            setVideoUploadTarget({
                              auction,
                              rank: myWonTier?.rank || 1,
                              prizeTitle: myWonTier?.title || myWonTier?.prizeName || auction.prizeName,
                              prizeImageUrl: myWonTier?.imageUrl || auction.imageUrl,
                              winnerName: myWonTier?.winnerName || auction.winnerName || currentUserName,
                              winningBidAmount: myWonTier?.winningBidAmount ?? auction.winningBidAmount,
                              existingVideo: myCardVideo,
                            })
                          }
                          onSubmitted={() =>
                            onNotify('🎉 Mubarak ho! Aapki Prize Claim details Admin ko bhej di gayi hain (24h–48h delivery).')
                          }
                        />
                      )}
                    </div>
                  ) : isCurrentUserWinner ? (
                    <WinnerPrizeClaimForm
                      auction={auction}
                      currentUid={currentUid}
                      currentUserEmail={currentUserEmail}
                      defaultName={currentUserName}
                      wonRank={myWonTier?.rank || 1}
                      wonPrizeTitle={myWonTier?.title || myWonTier?.prizeName || auction.prizeName}
                      isPrimaryWinner={isPrimaryWinner}
                      hasUploadedVideo={Boolean(myCardVideo)}
                      onOpenUploadVideo={() =>
                        setVideoUploadTarget({
                          auction,
                          rank: myWonTier?.rank || 1,
                          prizeTitle: myWonTier?.title || myWonTier?.prizeName || auction.prizeName,
                          prizeImageUrl: myWonTier?.imageUrl || auction.imageUrl,
                          winnerName: myWonTier?.winnerName || auction.winnerName || currentUserName,
                          winningBidAmount: myWonTier?.winningBidAmount ?? auction.winningBidAmount,
                          existingVideo: myCardVideo,
                        })
                      }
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
                      {/* Smart Mode Toggle: Single vs Dynamic 3-Bid Combo Pack */}
                      <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#020617] border border-white/10 text-xs">
                        <button
                          type="button"
                          onClick={() => setComboSelected((p) => ({ ...p, [auction.id]: false }))}
                          className={`py-1.5 px-2 rounded-lg font-bold transition cursor-pointer ${
                            !isComboActive
                              ? 'bg-amber-400 text-[#020617] shadow-sm'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          Single Bid
                        </button>
                        <button
                          type="button"
                          onClick={() => setComboSelected((p) => ({ ...p, [auction.id]: true }))}
                          className={`py-1.5 px-2 rounded-lg font-bold transition cursor-pointer ${
                            isComboActive
                              ? 'bg-gradient-to-r from-purple-500 to-indigo-500 text-white shadow-sm'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          🔥 3-Bid Pack (-{discountPct}%)
                        </button>
                      </div>

                      {isComboActive ? (
                        <div className="space-y-2">
                          <div className="rounded-xl bg-purple-500/10 border border-purple-400/35 p-2.5 text-xs space-y-1 text-purple-200">
                            <p className="font-extrabold text-white flex items-center gap-1">
                              <Sparkles className="w-3.5 h-3.5 text-purple-400" />
                              3-Bid Smart Combo Pack (Save {discountPct}%)
                            </p>
                            <p className="text-[10px] leading-snug">
                              Apni pasand ke 3 alag poore numbers ({auction.minBidNumber}–{auction.maxBidNumber}) khud type karein aur total fee par {discountPct}% discount payein!
                            </p>
                          </div>
                          <div className="grid grid-cols-3 gap-2">
                            {([0, 1, 2] as const).map((slotIdx) => (
                              <div key={`${auction.id}_combo_slot_${slotIdx}`} className="space-y-1">
                                <label
                                  htmlFor={`${auction.id}_combo_input_${slotIdx}`}
                                  className="block text-[10px] font-extrabold text-purple-200 text-center"
                                >
                                  Bid #{slotIdx + 1}
                                </label>
                                <input
                                  id={`${auction.id}_combo_input_${slotIdx}`}
                                  type="text"
                                  inputMode="numeric"
                                  pattern="[0-9]*"
                                  value={comboVals[slotIdx]}
                                  onKeyDown={(e) => {
                                    if (
                                      e.key === '.' ||
                                      e.key === ',' ||
                                      e.key === '-' ||
                                      e.key === 'e' ||
                                      e.key === 'E'
                                    ) {
                                      e.preventDefault();
                                    }
                                  }}
                                  onChange={(e) =>
                                    handleComboIntegerInputChange(auction.id, slotIdx, e.target.value)
                                  }
                                  placeholder={`${auction.minBidNumber}–${auction.maxBidNumber}`}
                                  aria-label={`Bid #${slotIdx + 1} whole number between ${auction.minBidNumber} and ${auction.maxBidNumber}`}
                                  className="w-full h-11 px-2 rounded-xl bg-[#020617] border border-[#334155] focus:border-purple-400 outline-none text-sm font-mono font-black text-white text-center tabular-nums"
                                />
                              </div>
                            ))}
                          </div>
                          <p className="text-[10px] text-purple-200/85 leading-snug">
                            ⚠️ Teenon boxes mein apni pasand ke 3 alag poore numbers ({auction.minBidNumber}–{auction.maxBidNumber}) likhein.
                          </p>
                          <button
                            type="button"
                            disabled={submittingId === auction.id}
                            onClick={() => void handlePlaceBid(auction, true)}
                            className="w-full h-11 rounded-xl bg-gradient-to-r from-purple-500 via-indigo-500 to-purple-600 hover:opacity-95 disabled:opacity-60 text-white text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer shadow-lg shadow-purple-500/25"
                          >
                            {submittingId === auction.id ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Gavel className="w-4 h-4" />
                            )}
                            <span>
                              {submittingId === auction.id
                                ? 'Placing Combo...'
                                : `Place 3-Bid Smart Pack (${formatPkr(comboTotalFee)})`}
                            </span>
                          </button>
                        </div>
                      ) : (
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
                              onClick={() => void handlePlaceBid(auction, false)}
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
                                  : `Place Bid (${formatPkr(singleTotalFee)})`}
                              </span>
                            </button>
                          </div>
                          <p className="text-[10px] text-amber-200/85 leading-snug">
                            ⚠️ Sirf poora number ({auction.minBidNumber} se {auction.maxBidNumber} ke
                            darmiyan) likhein — point (jaise 5.3) allowed nahi hai.
                          </p>
                        </div>
                      )}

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

      {/* RECENT WINNERS PROOF WALL (Completed Auctions Showcase Strip — Displays ALL Ranked Winners) */}
      {completedAuctions.length > 0 && filterTab !== 'WINNERS_HISTORY' && (
        <section className="mt-4 rounded-2xl bg-[#0B1221] border border-amber-400/30 p-3.5 space-y-2.5 shadow-xl">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs sm:text-sm font-extrabold text-white flex items-center gap-1.5">
              <Trophy className="w-4 h-4 text-amber-400 shrink-0" />
              Recent Winners Proof Wall ({completedAuctions.length})
            </h3>
            <button
              type="button"
              onClick={() => setFilterTab('WINNERS_HISTORY')}
              className="text-[11px] text-amber-300 hover:text-amber-200 font-extrabold cursor-pointer"
            >
              View Full Winners History →
            </button>
          </div>
          <div data-drag-scroll="x" className="flex items-stretch gap-2.5 overflow-x-auto pb-1">
            {completedAuctions.map((item) => {
              const rankedWinners = getSettledRankedWinners(item);
              const vidCount = (videosByAuction.get(item.id) || []).length;
              return (
                <button
                  type="button"
                  key={item.id}
                  onClick={() => setPopupAuction(item)}
                  className="shrink-0 w-72 text-left rounded-xl bg-[#020617] border border-amber-400/25 hover:border-amber-300/60 p-3 space-y-2 shadow-md flex flex-col justify-between cursor-pointer transition"
                >
                  <div className="flex items-center gap-2.5">
                    <div className="w-11 h-11 rounded-lg bg-slate-950 border border-white/10 overflow-hidden shrink-0 flex items-center justify-center p-1">
                      {item.imageUrl ? (
                        <img src={item.imageUrl} alt={item.title} className="max-h-full max-w-full object-contain" />
                      ) : (
                        <Trophy className="w-5 h-5 text-amber-400" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[9px] font-extrabold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 uppercase">
                          {rankedWinners.length > 1 ? `${rankedWinners.length} Winners` : 'Won Prize'}
                        </span>
                        {vidCount > 0 && (
                          <span className="text-[9px] font-extrabold px-1.5 py-0.5 rounded bg-amber-400/20 text-amber-200 inline-flex items-center gap-0.5">
                            <Video className="w-2.5 h-2.5" /> {vidCount}
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-extrabold text-white truncate mt-0.5">{item.title}</p>
                    </div>
                  </div>

                  {rankedWinners.length > 0 ? (
                    <div className="space-y-1.5 border-t border-white/[0.06] pt-2">
                      {rankedWinners.map((w) => {
                        const prizeImg = w.imageUrl || item.imageUrl;
                        const prizeLabel = w.title || w.prizeName || item.prizeName;
                        return (
                          <div
                            key={`${item.id}_rw_${w.rank}`}
                            className="flex items-center gap-2 rounded-lg bg-[#0B1221] border border-white/[0.06] px-2 py-1.5"
                          >
                            {prizeImg && (
                              <div className="w-7 h-7 rounded bg-slate-950 border border-white/10 flex items-center justify-center p-0.5 shrink-0 overflow-hidden">
                                <img
                                  src={prizeImg}
                                  alt={prizeLabel}
                                  className="max-h-full max-w-full object-contain"
                                />
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <p className="text-[10px] font-extrabold text-amber-200 truncate">
                                {getMedalBadge(w.rank)} {getOrdinalShort(w.rank)}: {maskWinnerDisplayName(w.winnerName)}
                                {w.winningBidAmount ? (
                                  <span className="font-mono text-emerald-300"> • #{w.winningBidAmount}</span>
                                ) : null}
                              </p>
                              <p className="text-[9px] text-slate-300 truncate">{prizeLabel}</p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-[10px] text-amber-200 font-semibold truncate">
                      {maskWinnerDisplayName(item.winnerName)} •{' '}
                      <span className="font-mono text-amber-300">#{item.winningBidAmount || 'N/A'}</span>
                    </p>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* BIG ATTRACTIVE WINNER ANNOUNCEMENT POPUP */}
      {popupAuction && (() => {
        const ranked = getSettledRankedWinners(popupAuction);
        const myWonTier = ranked.find(
          (w) => matchWinnerUid(w.winnerUid) || matchWinnerUid(w.winnerId)
        );
        const isPrimaryWinner = Boolean(
          matchWinnerUid(popupAuction.winnerId) || matchWinnerUid(popupAuction.winnerUid)
        );
        const isUserWinner = Boolean(isPrimaryWinner || myWonTier);
        const claim =
          (authUid ? popupAuction.winnerClaims?.[authUid] : undefined) ||
          popupAuction.winnerClaims?.[currentUid] ||
          (isPrimaryWinner ? popupAuction.winnerClaimDetails : undefined);
        const popupVideos = videosByAuction.get(popupAuction.id) || [];
        const myPopupVideo = popupVideos.find((v) => matchWinnerUid(v.winnerUid));
        return (
          <WinnerAnnouncementModal
            auction={popupAuction}
            rankedWinners={ranked}
            isCurrentUserWinner={isUserWinner}
            hasSubmittedClaim={Boolean(claim?.phone)}
            hasUploadedVideo={Boolean(myPopupVideo)}
            myWonTier={myWonTier}
            onClose={() => setPopupAuction(null)}
            onOpenClaimDetails={() => setFilterTab('WINNERS_HISTORY')}
            onOpenUploadVideo={() =>
              setVideoUploadTarget({
                auction: popupAuction,
                rank: myWonTier?.rank || 1,
                prizeTitle: myWonTier?.title || myWonTier?.prizeName || popupAuction.prizeName,
                prizeImageUrl: myWonTier?.imageUrl || popupAuction.imageUrl,
                winnerName: myWonTier?.winnerName || popupAuction.winnerName || currentUserName,
                winningBidAmount: myWonTier?.winningBidAmount ?? popupAuction.winningBidAmount,
                existingVideo: myPopupVideo,
              })
            }
            onOpenWinnersHistory={() => setFilterTab('WINNERS_HISTORY')}
          />
        );
      })()}

      {/* WINNER GIFT RECEIVING VIDEO UPLOAD MODAL */}
      {videoUploadTarget && (
        <WinnerVideoUploadModal
          auction={videoUploadTarget.auction}
          rank={videoUploadTarget.rank}
          prizeTitle={videoUploadTarget.prizeTitle}
          prizeImageUrl={videoUploadTarget.prizeImageUrl}
          winnerName={videoUploadTarget.winnerName}
          winningBidAmount={videoUploadTarget.winningBidAmount}
          existingVideoUrl={videoUploadTarget.existingVideo?.videoUrl}
          existingCaption={videoUploadTarget.existingVideo?.caption}
          onClose={() => setVideoUploadTarget(null)}
          onUploaded={() => {
            onNotify('🎉 Gift receiving video upload ho gayi hai! Ab yeh Winners History mein show hogi.');
            setFilterTab('WINNERS_HISTORY');
          }}
        />
      )}
    </div>
  );
});

export default WinGiftsAuctionScreen;
