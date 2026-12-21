import React from 'react';
import {
  Crown,
  Gift,
  Sparkles,
  Trophy,
  Video,
  X,
  MapPin,
  History,
} from 'lucide-react';
import { AuctionItem, AuctionPrizeTier } from '../types/models';
import { formatPkr } from '../utils/crypto';

export interface WinnerAnnouncementModalProps {
  auction: AuctionItem | null;
  rankedWinners: AuctionPrizeTier[];
  isCurrentUserWinner: boolean;
  hasSubmittedClaim: boolean;
  hasUploadedVideo: boolean;
  myWonTier?: AuctionPrizeTier;
  onClose: () => void;
  onOpenClaimDetails: () => void;
  onOpenUploadVideo: () => void;
  onOpenWinnersHistory: () => void;
}

function getMedal(rank: number): string {
  if (rank === 1) return '🥇';
  if (rank === 2) return '🥈';
  if (rank === 3) return '🥉';
  return '🏅';
}

function getOrdinal(rank: number): string {
  if (rank === 1) return '1st Winner';
  if (rank === 2) return '2nd Winner';
  if (rank === 3) return '3rd Winner';
  return `${rank}th Winner`;
}

const CONFETTI_PIECES = [
  { left: '6%', delay: '0s', color: 'bg-amber-300', size: 'w-2 h-3' },
  { left: '16%', delay: '0.5s', color: 'bg-emerald-400', size: 'w-2.5 h-2.5 rounded-full' },
  { left: '28%', delay: '1.1s', color: 'bg-yellow-200', size: 'w-1.5 h-3.5' },
  { left: '42%', delay: '0.3s', color: 'bg-purple-400', size: 'w-2 h-2 rounded-full' },
  { left: '55%', delay: '0.9s', color: 'bg-amber-400', size: 'w-2 h-3.5' },
  { left: '68%', delay: '0.2s', color: 'bg-emerald-300', size: 'w-2 h-2.5' },
  { left: '79%', delay: '1.4s', color: 'bg-pink-400', size: 'w-2 h-2 rounded-full' },
  { left: '90%', delay: '0.7s', color: 'bg-amber-200', size: 'w-2.5 h-3' },
];

export const WinnerAnnouncementModal: React.FC<WinnerAnnouncementModalProps> = ({
  auction,
  rankedWinners,
  isCurrentUserWinner,
  hasSubmittedClaim,
  hasUploadedVideo,
  myWonTier,
  onClose,
  onOpenClaimDetails,
  onOpenUploadVideo,
  onOpenWinnersHistory,
}) => {
  if (!auction) return null;

  const primaryWinner = rankedWinners[0];
  const heroImage =
    (isCurrentUserWinner && myWonTier?.imageUrl) ||
    primaryWinner?.imageUrl ||
    auction.imageUrl;
  const displayWinnerName =
    primaryWinner?.winnerName || auction.winnerName || 'Lucky Winner';
  const displayBid = primaryWinner?.winningBidAmount ?? auction.winningBidAmount;
  const displayPrizeTitle =
    (isCurrentUserWinner && (myWonTier?.title || myWonTier?.prizeName)) ||
    primaryWinner?.title ||
    primaryWinner?.prizeName ||
    auction.prizeName ||
    auction.title;
  const settledDate = auction.settledAtMillis || auction.createdAtMillis;

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center p-3 sm:p-5 bg-slate-950/85 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label="Winner Announcement"
    >
      <div className="relative w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-3xl bg-gradient-to-b from-[#1f1606] via-[#0B1221] to-[#020617] border-2 border-amber-400/65 shadow-[0_0_65px_rgba(251,191,36,0.28)] animate-winner-pop">
        {/* Decorative Celebration Glow & Confetti */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-3xl">
          <div className="absolute -top-24 left-1/2 -translate-x-1/2 w-80 h-80 rounded-full bg-amber-400/20 blur-3xl" />
          <div className="absolute -bottom-24 left-1/2 -translate-x-1/2 w-72 h-72 rounded-full bg-emerald-500/15 blur-3xl" />
          {CONFETTI_PIECES.map((piece, idx) => (
            <span
              key={idx}
              style={{ left: piece.left, animationDelay: piece.delay }}
              className={`absolute -top-4 ${piece.color} ${piece.size} opacity-80 rounded-sm animate-confetti`}
            />
          ))}
        </div>

        {/* Close Button */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Winner Announcement"
          className="absolute top-3.5 right-3.5 z-20 w-9 h-9 rounded-full bg-slate-950/80 hover:bg-slate-800 border border-white/15 text-slate-200 flex items-center justify-center cursor-pointer transition"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Main Content */}
        <div className="relative z-10 p-5 sm:p-6 text-center space-y-4">
          {/* Crown Header Emblem */}
          <div className="flex flex-col items-center gap-2">
            <div className="animate-winner-float relative flex items-center justify-center w-20 h-20 rounded-full bg-gradient-to-br from-amber-300 via-yellow-400 to-amber-600 shadow-[0_0_35px_rgba(251,191,36,0.55)] border-4 border-amber-100/80">
              <Crown className="w-10 h-10 text-[#1c1202]" />
              <Sparkles className="w-5 h-5 text-white absolute -top-1 -right-1 drop-shadow" />
            </div>

            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-400/20 border border-amber-300/55 text-amber-200 text-[11px] font-black uppercase tracking-wider">
              <Trophy className="w-3.5 h-3.5 text-amber-300" />
              {isCurrentUserWinner
                ? 'Mubarak Ho! Aap Jeet Gaye!'
                : rankedWinners.length > 1
                  ? `${rankedWinners.length} Winners Announced!`
                  : 'Official Winner Announced!'}
            </span>

            <h2 className="text-2xl sm:text-3xl font-black text-transparent bg-clip-text bg-gradient-to-r from-amber-200 via-yellow-100 to-emerald-300 leading-tight">
              {isCurrentUserWinner ? 'CONGRATULATIONS! 🎉' : auction.title}
            </h2>
            <p className="text-xs sm:text-sm text-slate-200 font-medium max-w-sm mx-auto">
              {isCurrentUserWinner
                ? `Aap ne "${displayPrizeTitle}" (${getOrdinal(myWonTier?.rank || 1)}) jeet liya hai!`
                : `"${auction.title}" ka official result announce ho chuka hai.`}
            </p>
          </div>

          {/* Prize Showcase Card */}
          <div className="rounded-2xl bg-[#020617]/80 border border-amber-400/35 p-3.5 flex flex-col sm:flex-row items-center gap-3.5 text-center sm:text-left">
            <div className="w-24 h-24 sm:w-28 sm:h-28 rounded-2xl bg-slate-950 border border-white/10 p-2 flex items-center justify-center shrink-0 overflow-hidden shadow-inner">
              {heroImage ? (
                <img
                  src={heroImage}
                  alt={displayPrizeTitle}
                  className="max-h-full max-w-full w-auto h-auto object-contain drop-shadow-lg"
                />
              ) : (
                <Gift className="w-12 h-12 text-amber-300" />
              )}
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-300">
                {getMedal(isCurrentUserWinner ? myWonTier?.rank || 1 : 1)} Grand Prize
              </p>
              <p className="text-base sm:text-lg font-black text-white leading-snug">
                {displayPrizeTitle}
              </p>
              {auction.prizeValuePKR > 0 && (
                <p className="text-xs font-mono font-extrabold text-amber-300 tabular-nums">
                  Worth {formatPkr(auction.prizeValuePKR)}
                </p>
              )}
              {settledDate > 0 && (
                <p className="text-[10px] text-slate-400">
                  Settled: {new Date(settledDate).toLocaleDateString()}
                </p>
              )}
            </div>
          </div>

          {/* Primary Winner Highlight or Multi-Winner Podium */}
          {rankedWinners.length > 1 ? (
            <div className="rounded-2xl bg-[#020617]/85 border border-emerald-400/35 p-3.5 space-y-2 text-left">
              <p className="text-[11px] font-black uppercase tracking-wide text-emerald-300 text-center">
                🏆 Official Ranked Winners Podium
              </p>
              <div className="space-y-1.5 max-h-52 overflow-y-auto pr-0.5">
                {rankedWinners.map((w) => (
                  <div
                    key={`${auction.id}_modal_rank_${w.rank}`}
                    className={`flex items-center justify-between gap-2.5 rounded-xl px-3 py-2 border ${
                      w.rank === 1
                        ? 'bg-gradient-to-r from-amber-500/20 to-emerald-500/10 border-amber-400/50'
                        : 'bg-[#0B1221] border-white/10'
                    }`}
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <span className="text-lg shrink-0">{getMedal(w.rank)}</span>
                      <div className="min-w-0">
                        <p className="text-xs font-black text-white truncate">
                          {w.winnerName || 'Boss Winner'}
                        </p>
                        <p className="text-[10px] text-slate-300 truncate">
                          {getOrdinal(w.rank)} • {w.title || w.prizeName || auction.prizeName}
                        </p>
                      </div>
                    </div>
                    {w.winningBidAmount ? (
                      <span className="shrink-0 px-2.5 py-1 rounded-lg bg-emerald-500/20 border border-emerald-400/45 text-emerald-200 font-mono text-xs font-black tabular-nums">
                        #{w.winningBidAmount}
                      </span>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="rounded-2xl bg-gradient-to-r from-emerald-500/20 via-amber-400/15 to-emerald-500/20 border border-emerald-400/45 p-4 space-y-1">
              <p className="text-[10px] font-extrabold uppercase tracking-widest text-emerald-300">
                🥇 Champion Winner
              </p>
              <p className="text-2xl font-black text-white tracking-tight">
                {displayWinnerName}
              </p>
              {displayBid ? (
                <p className="inline-flex items-center gap-1.5 mt-1 px-3 py-1 rounded-full bg-slate-950/90 border border-amber-400/50 text-amber-300 font-mono text-sm font-black tabular-nums">
                  Winning Bid #{displayBid}
                </p>
              ) : null}
            </div>
          )}

          {/* Action Buttons */}
          <div className="space-y-2 pt-1">
            {isCurrentUserWinner && !hasSubmittedClaim && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenClaimDetails();
                }}
                className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-emerald-400 to-teal-300 hover:opacity-95 text-[#020617] text-sm font-black inline-flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/25 cursor-pointer"
              >
                <MapPin className="w-4 h-4" />
                Apna Number &amp; Address Submit Karein
              </button>
            )}

            {isCurrentUserWinner && !hasUploadedVideo && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenUploadVideo();
                }}
                className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-amber-400 to-yellow-300 hover:opacity-95 text-[#020617] text-xs sm:text-sm font-black inline-flex items-center justify-center gap-2 shadow-lg shadow-amber-500/20 cursor-pointer"
              >
                <Video className="w-4 h-4" />
                Gift Receiving Video Upload Karein
              </button>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenWinnersHistory();
                }}
                className="py-2.5 px-3 rounded-xl bg-[#0F172A] hover:bg-[#1E293B] border border-amber-400/40 text-amber-200 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <History className="w-3.5 h-3.5" />
                Winners History
              </button>
              <button
                type="button"
                onClick={onClose}
                className="py-2.5 px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-slate-200 text-xs font-extrabold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
