import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  CheckCircle2,
  ExternalLink,
  ImagePlus,
  Pause,
  Play,
  PlayCircle,
  ShieldAlert,
  SkipForward,
  Smartphone,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  EarningTask,
  TASK_CATEGORY_META,
  TaskCategory,
  calculateEarnerTaskRewardPKR,
  matchLivePricingPlan,
  supportsMultipleVideoLinks,
} from '../types/models';
import {
  estimateDataUrlBytes,
  fileToCompressedDataUrl,
  formatPkr,
  formatSecondsMmSs,
  sha256File,
} from '../utils/crypto';

export interface LivePricingRateEntry {
  id: string;
  platform?: string;
  earnerRewardPKR?: number;
  userRewardPKR?: number;
  rewardPKR?: number;
  userSharePKR?: number;
  ratePerActionPKR?: number;
}

const COMBO_SPLIT_COUNTS: Record<string, number> = {
  'yt-combo': 3,
  'tt-combo': 3,
  'ig-combo': 3,
  'fb-combo': 3,
};

export interface TaskActiveModalProps {
  task: EarningTask;
  pricingMap?: Record<string, LivePricingRateEntry>;
  hasLaunchedExternalLink: boolean;
  verificationError: string | null;
  onMarkExternalLinkOpened: () => void;
  onClearVerificationError: () => void;
  onCancel: () => void;
  onComplete: (
    task: EarningTask,
    options?: { isInstalledOnDevice?: boolean; screenshotHash?: string; screenshotBase64?: string }
  ) => Promise<boolean>;
  onTriggerUnfollowPenalty?: () => void;
  queuePosition?: number;
  queueTotal?: number;
  onSkip?: () => void;
}

function checkIsVideoViewTask(task: EarningTask): boolean {
  if (task.isVideoTask || task.category === TaskCategory.YOUTUBE_VIDEO) return true;
  if (supportsMultipleVideoLinks(task.serviceId)) return true;
  const svc = (task.serviceId || '').toLowerCase();
  if (task.isFollowOrSubscribeTask || svc.includes('sub') || svc.includes('follow')) {
    return false;
  }
  return (
    svc.includes('view') ||
    svc.includes('watch') ||
    svc.includes('reel') ||
    svc.includes('short')
  );
}

interface EmbeddedPlayerInfo {
  embedUrl: string;
  platformLabel: string;
  isVertical: boolean;
}

function resolveEmbeddedVideoPlayer(rawUrl: string, task: EarningTask): EmbeddedPlayerInfo {
  const url = (rawUrl || '').trim();
  const lower = url.toLowerCase();

  // 1. YouTube (watch?v=, youtu.be/, shorts/, live/, embed/)
  if (
    lower.includes('youtube.com') ||
    lower.includes('youtu.be') ||
    task.category === TaskCategory.YOUTUBE_VIDEO
  ) {
    let videoId = '';
    try {
      const parsed = new URL(url.startsWith('http') ? url : `https://${url}`);
      if (parsed.hostname.includes('youtu.be')) {
        videoId = parsed.pathname.replace(/^\//, '').split('/')[0] || '';
      } else if (parsed.pathname.includes('/shorts/')) {
        videoId = parsed.pathname.split('/shorts/')[1]?.split('/')[0] || '';
      } else if (parsed.pathname.includes('/embed/')) {
        videoId = parsed.pathname.split('/embed/')[1]?.split('/')[0] || '';
      } else if (parsed.pathname.includes('/live/')) {
        videoId = parsed.pathname.split('/live/')[1]?.split('/')[0] || '';
      } else {
        videoId = parsed.searchParams.get('v') || '';
      }
    } catch {
      const m = url.match(/(?:v=|youtu\.be\/|shorts\/|embed\/|live\/)([a-zA-Z0-9_-]{6,15})/);
      videoId = m?.[1] || '';
    }

    const embedUrl = videoId
      ? `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?autoplay=1&rel=0&playsinline=1&enablejsapi=1`
      : `https://www.youtube.com/embed?listType=search&list=${encodeURIComponent(task.title || 'Boss Social')}`;

    return {
      embedUrl,
      platformLabel: 'YouTube In-App Player',
      isVertical: lower.includes('/shorts/'),
    };
  }

  // 2. TikTok (tiktok.com/@user/video/1234567890)
  if (lower.includes('tiktok.com') || task.category === TaskCategory.TIKTOK) {
    const idMatch = url.match(/\/video\/(\d+)/) || url.match(/\/v\/(\d+)/) || url.match(/(\d{15,22})/);
    const videoId = idMatch?.[1] || '7106594312292453675';
    const embedUrl = `https://www.tiktok.com/embed/v2/${videoId}?autoplay=1`;
    return {
      embedUrl,
      platformLabel: 'TikTok In-App Player',
      isVertical: true,
    };
  }

  // 3. Instagram Reels / Posts (instagram.com/reel/CODE or /p/CODE)
  if (lower.includes('instagram.com') || task.category === TaskCategory.INSTAGRAM) {
    const reelMatch = url.match(/instagram\.com\/(?:reels?|p|tv)\/([A-Za-z0-9_-]+)/i);
    const shortcode = reelMatch?.[1] || '';
    const isReel = lower.includes('/reel');
    const embedUrl = shortcode
      ? `https://www.instagram.com/${isReel ? 'reel' : 'p'}/${shortcode}/embed/`
      : `https://www.youtube.com/embed?listType=search&list=${encodeURIComponent(task.title || 'Boss Social Reels')}`;
    return {
      embedUrl,
      platformLabel: 'Instagram Reels In-App Player',
      isVertical: true,
    };
  }

  // 4. Facebook Watch / Video / Reels
  if (
    lower.includes('facebook.com') ||
    lower.includes('fb.watch') ||
    task.category === TaskCategory.FACEBOOK
  ) {
    const embedUrl = `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(
      url
    )}&show_text=false&autoplay=true&allowfullscreen=true`;
    return {
      embedUrl,
      platformLabel: 'Facebook Watch In-App Player',
      isVertical: lower.includes('/reel'),
    };
  }

  return {
    embedUrl: url,
    platformLabel: 'In-App Video Player',
    isVertical: false,
  };
}

export const TaskActiveModal: React.FC<TaskActiveModalProps> = ({
  task,
  pricingMap,
  hasLaunchedExternalLink,
  verificationError,
  onMarkExternalLinkOpened,
  onClearVerificationError,
  onCancel,
  onComplete,
  queuePosition,
  queueTotal,
  onSkip,
}) => {
  const displayRewardPkr = useMemo(() => {
    if (!pricingMap || !task) return task.rewardPkr;
    const allPlans = Object.values(pricingMap);
    const svcKey = (task.serviceId || '').trim().toLowerCase();
    const isLegacyComboId = Boolean(COMBO_SPLIT_COUNTS[svcKey]);
    const parentComboKey = (task.parentComboServiceId || (isLegacyComboId ? svcKey : ''))
      .trim()
      .toLowerCase();

    // 1. Always try the sub-task's own individual serviceId first (never divide by 3)
    if (!isLegacyComboId) {
      const individualRate = matchLivePricingPlan(allPlans, task.serviceId, task.platform, {
        isVideoTask: checkIsVideoViewTask(task),
        isFollowOrSubscribeTask: task.isFollowOrSubscribeTask,
        category: task.category,
        durationSeconds: task.durationSeconds,
        title: task.title,
      });
      if (individualRate) {
        return calculateEarnerTaskRewardPKR({
          earnerRewardPKR: individualRate.earnerRewardPKR,
          liveUserRewardPKR: individualRate.userRewardPKR,
          rewardPKR: individualRate.rewardPKR,
          userSharePKR: individualRate.userSharePKR,
          ratePerActionPKR: individualRate.ratePerActionPKR,
          hasLiveCatalogMatch: true,
        });
      }
    }

    // 2. Fallback to parent combo equal division ONLY when individual sub-task rate is not configured
    if (parentComboKey && task.id.includes('_part_')) {
      const parentRate = matchLivePricingPlan(allPlans, parentComboKey, task.platform);
      if (parentRate) {
        const comboBase = calculateEarnerTaskRewardPKR({
          earnerRewardPKR: parentRate.earnerRewardPKR,
          liveUserRewardPKR: parentRate.userRewardPKR,
          rewardPKR: parentRate.rewardPKR,
          userSharePKR: parentRate.userSharePKR,
          ratePerActionPKR: parentRate.ratePerActionPKR,
          hasLiveCatalogMatch: true,
        });
        const comboCount = COMBO_SPLIT_COUNTS[parentComboKey] || 3;
        return Math.max(0.01, Math.round((comboBase / comboCount) * 100) / 100);
      }
    }

    return task.rewardPkr;
  }, [pricingMap, task]);

  const isVideoTask = useMemo(() => checkIsVideoViewTask(task), [task]);
  const playerInfo = useMemo(
    () => (isVideoTask ? resolveEmbeddedVideoPlayer(task.targetUrl, task) : null),
    [isVideoTask, task]
  );

  const isTaskInvalid =
    !task ||
    !task.id ||
    !task.targetUrl ||
    (task.status ? task.status.toLowerCase() !== 'active' : false) ||
    (typeof task.targetQuantity === 'number' &&
      task.targetQuantity > 0 &&
      (task.completedCount || 0) >= task.targetQuantity) ||
    task.isCompleted ||
    task.isPendingVerification;

  const [remainingSeconds, setRemainingSeconds] = useState(
    !isTaskInvalid && isVideoTask ? Math.max(1, task.durationSeconds || 30) : 0
  );
  const [isVideoPlaying, setIsVideoPlaying] = useState(!isTaskInvalid && isVideoTask);
  const [isPlayerLoaded, setIsPlayerLoaded] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [isTabHidden, setIsTabHidden] = useState(
    typeof document !== 'undefined' ? document.visibilityState === 'hidden' : false
  );
  const [antiFraudWarning, setAntiFraudWarning] = useState<string | null>(null);
  const [proofBase64, setProofBase64] = useState<string | null>(null);
  const [proofHash, setProofHash] = useState<string | null>(null);
  const [proofLabel, setProofLabel] = useState<string | null>(null);
  const [appInstalledConfirmed, setAppInstalledConfirmed] = useState(
    task.category !== TaskCategory.APP_DOWNLOAD && task.category !== TaskCategory.PLAY_STORE_TESTER
  );
  const [submitting, setSubmitting] = useState(false);

  // Defensive anti-fraud guard: stop/reset timer and close immediately if task is invalid/empty/full
  useEffect(() => {
    if (isTaskInvalid) {
      setRemainingSeconds(0);
      setIsVideoPlaying(false);
      onCancel();
    }
  }, [isTaskInvalid, onCancel]);

  // Reset player & proof state cleanly whenever transitioning to a new task in Auto-Play queue
  useEffect(() => {
    if (isTaskInvalid) return;
    setRemainingSeconds(isVideoTask ? Math.max(1, task.durationSeconds || 30) : 0);
    setIsVideoPlaying(isVideoTask);
    setIsPlayerLoaded(false);
    setIsMuted(false);
    setAntiFraudWarning(null);
    setProofBase64(null);
    setProofHash(null);
    setProofLabel(null);
    setAppInstalledConfirmed(
      task.category !== TaskCategory.APP_DOWNLOAD && task.category !== TaskCategory.PLAY_STORE_TESTER
    );
    setSubmitting(false);
  }, [task.id, task.category, task.durationSeconds, isVideoTask, isTaskInvalid]);

  // Mark in-app video session active automatically so video tasks never require leaving the app
  useEffect(() => {
    if (!isTaskInvalid && isVideoTask && isVideoPlaying && !hasLaunchedExternalLink) {
      onMarkExternalLinkOpened();
    }
  }, [isTaskInvalid, isVideoTask, isVideoPlaying, hasLaunchedExternalLink, onMarkExternalLinkOpened]);

  // Pause countdown if user switches browser tab / minimizes app
  useEffect(() => {
    if (isTaskInvalid || !isVideoTask || typeof document === 'undefined') return;
    const onVisChange = () => {
      setIsTabHidden(document.visibilityState === 'hidden');
    };
    document.addEventListener('visibilitychange', onVisChange);
    return () => document.removeEventListener('visibilitychange', onVisChange);
  }, [isTaskInvalid, isVideoTask]);

  // Strict real-second countdown only while video is playing, sound is ON, and tab is visible
  useEffect(() => {
    if (!isVideoTask || !isVideoPlaying || isMuted || isTabHidden || remainingSeconds <= 0) {
      return;
    }
    const id = window.setInterval(() => {
      setRemainingSeconds((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [isVideoTask, isVideoPlaying, isMuted, isTabHidden, remainingSeconds]);

  const handleMuteToggle = (muted: boolean) => {
    setIsMuted(muted);
    if (muted && isVideoTask) {
      setRemainingSeconds(Math.max(1, task.durationSeconds || 30));
      setAntiFraudWarning('Audio Mute Detected! Anti-fraud timer reset to full duration.');
    } else {
      setAntiFraudWarning(null);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    onClearVerificationError();
    setAntiFraudWarning(null);
    try {
      const [hash, dataUrl] = await Promise.all([sha256File(file), fileToCompressedDataUrl(file)]);
      const sizeKb = Math.max(1, Math.round(estimateDataUrlBytes(dataUrl) / 1024));
      setProofHash(hash);
      setProofBase64(dataUrl);
      setProofLabel(`${file.name} (${sizeKb} KB • SHA-256: ${hash.slice(0, 10)}...)`);
    } catch (err) {
      setAntiFraudWarning(
        err instanceof Error ? err.message : 'Image load karne mein masla aaya. Dubara select karein.'
      );
    }
  };

  const totalWatchSeconds = Math.max(1, task.durationSeconds || 30);
  const watchedProgressPercent = isVideoTask
    ? Math.min(100, Math.round(((totalWatchSeconds - remainingSeconds) / totalWatchSeconds) * 100))
    : 100;

  const canVerify =
    (isVideoTask || hasLaunchedExternalLink) &&
    Boolean(proofHash) &&
    (!isVideoTask || (!isMuted && remainingSeconds === 0)) &&
    appInstalledConfirmed &&
    !submitting;

  if (isTaskInvalid) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
      <div className="w-full max-w-lg rounded-2xl bg-[#0F172A] border border-emerald-400/50 shadow-2xl overflow-hidden max-h-[92dvh] flex flex-col">
        <div className="px-5 py-3.5 border-b border-[#334155] flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-[11px] font-extrabold uppercase text-emerald-400">
                {TASK_CATEGORY_META[task.category].titleEn} • +{formatPkr(displayRewardPkr)}
              </p>
              {typeof queueTotal === 'number' && queueTotal > 0 && (
                <span className="px-2 py-0.5 rounded-md bg-cyan-400/15 border border-cyan-400/35 text-[10px] font-extrabold text-cyan-300 tabular-nums">
                  Task {queuePosition || 1} of {queueTotal} Remaining
                </span>
              )}
            </div>
            <h3 className="text-sm font-extrabold text-white truncate mt-0.5">{task.title}</h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="text-slate-400 hover:text-white p-1 cursor-pointer shrink-0"
            aria-label="Close task modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-3.5 overflow-y-auto">
          <p className="text-xs text-slate-300 leading-relaxed">{task.description}</p>

          {/* Step 1: Embedded In-App Video Player (for Video/View/Watchtime) OR External Link (for Non-Video) */}
          {isVideoTask && playerInfo ? (
            <div className="rounded-xl bg-[#020617] border border-emerald-500/35 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-white flex items-center gap-1.5">
                  <PlayCircle className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>Step 1: {playerInfo.platformLabel}</span>
                </span>
                <span
                  className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md border ${
                    isVideoPlaying && !isMuted
                      ? 'bg-emerald-400/15 border-emerald-400/40 text-emerald-300'
                      : 'bg-amber-400/15 border-amber-400/40 text-amber-300'
                  }`}
                >
                  {isVideoPlaying
                    ? isPlayerLoaded
                      ? 'Playing In-App'
                      : 'Loading Player...'
                    : 'Paused'}
                </span>
              </div>

              <div
                className={`relative w-full rounded-xl overflow-hidden bg-black border border-[#334155] ${
                  playerInfo.isVertical ? 'h-[320px] sm:h-[360px]' : 'aspect-video'
                }`}
              >
                <iframe
                  src={playerInfo.embedUrl}
                  title={task.title}
                  onLoad={() => setIsPlayerLoaded(true)}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                  allowFullScreen
                  referrerPolicy="strict-origin-when-cross-origin"
                  className="w-full h-full border-0"
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-400">
                  Video yahin app ke andar play hogi • Bahar jane ki zaroorat nahi
                </span>
                <button
                  type="button"
                  onClick={() => setIsVideoPlaying((prev) => !prev)}
                  className="px-2.5 py-1.5 rounded-lg bg-[#1E293B] border border-[#334155] hover:border-emerald-400/50 text-[11px] font-bold text-slate-200 flex items-center gap-1 cursor-pointer shrink-0"
                >
                  {isVideoPlaying ? (
                    <>
                      <Pause className="w-3.5 h-3.5 text-amber-400" />
                      <span>Pause Timer</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Resume Play</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-xl bg-[#020617] border border-[#334155] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-white">
                  Step 1: Open Target Page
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
                Open Target Page
              </a>
            </div>
          )}

          {/* Step 2 (Strict Real-Time Video Watch Timer — No Demo Buttons) */}
          {isVideoTask && (
            <div className="rounded-xl bg-[#1E293B] border border-[#334155] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold text-white">
                  Step 2: Watch Timer ({totalWatchSeconds}s)
                </span>
                <span className="text-sm font-mono font-extrabold text-amber-400 tabular-nums">
                  {remainingSeconds === 0 ? 'Completed' : formatSecondsMmSs(remainingSeconds)}
                </span>
              </div>

              <div className="h-1.5 w-full rounded-full bg-[#020617] overflow-hidden">
                <div
                  className="h-full bg-[#10B981] transition-all duration-300"
                  style={{ width: `${watchedProgressPercent}%` }}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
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
                  {isMuted ? 'Muted (Timer Reset & Paused)' : 'Volume ON'}
                </button>
                <span className="text-[10px] text-slate-400 font-medium">
                  {isTabHidden
                    ? 'Tab hidden — timer paused'
                    : !isVideoPlaying
                      ? 'Video paused'
                      : remainingSeconds > 0
                        ? 'Live watchtime active'
                        : 'Watchtime verified'}
                </span>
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

          {/* Unfollow Rs. 50 Fine Notice (Production — No Test Button) */}
          {task.isFollowOrSubscribeTask && (
            <div className="rounded-xl bg-amber-400/10 border border-amber-400/40 p-3 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <p className="text-[11px] text-amber-200 leading-snug">
                Anti-Fraud Policy: Later unfollowing or unsubscribing deducts{' '}
                <strong className="text-white">Rs. 50.00</strong> fine automatically.
              </p>
            </div>
          )}

          {/* Step 3: Real Gallery Screenshot Proof (SHA-256 Duplicate Guard) */}
          <div className="rounded-xl bg-[#020617] border border-[#334155] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold text-white">
                Step {isVideoTask ? '3' : '2'}: Upload Screenshot Proof (SHA-256 Guard)
              </span>
              {proofHash && <BadgeCheck className="w-4 h-4 text-emerald-400" />}
            </div>

            {proofLabel && (
              <p className="text-[11px] font-mono text-emerald-400 bg-emerald-400/10 border border-emerald-400/30 rounded-lg px-2.5 py-1.5 truncate">
                {proofLabel}
              </p>
            )}

            <label className="w-full h-10 rounded-xl bg-[#1E293B] border border-[#334155] hover:border-emerald-400/60 text-xs font-bold text-white flex items-center justify-center gap-2 cursor-pointer">
              <ImagePlus className="w-4 h-4 text-emerald-400" />
              Upload Real Gallery Screenshot
              <input
                type="file"
                accept="image/*"
                onChange={(e) => void handleFileChange(e)}
                className="hidden"
              />
            </label>
          </div>

          {(antiFraudWarning || verificationError) && (
            <div className="rounded-xl bg-red-950/90 border border-red-400 p-3 text-xs font-semibold text-red-100 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{verificationError || antiFraudWarning}</span>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-[#334155] flex items-center gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="h-11 px-3.5 rounded-xl border border-[#334155] text-slate-300 hover:text-white text-xs font-bold cursor-pointer shrink-0"
          >
            Cancel
          </button>
          {onSkip && typeof queueTotal === 'number' && queueTotal > 1 && (
            <button
              type="button"
              onClick={onSkip}
              disabled={submitting}
              className="h-11 px-3.5 rounded-xl bg-[#1E293B] border border-[#334155] hover:border-cyan-400/50 text-cyan-300 text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer shrink-0 disabled:opacity-50"
            >
              <span>Skip →</span>
              <SkipForward className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            disabled={!canVerify}
            onClick={() => {
              setSubmitting(true);
              void onComplete(
                { ...task, rewardPkr: displayRewardPkr },
                {
                  isInstalledOnDevice: appInstalledConfirmed,
                  screenshotHash: proofHash || undefined,
                  screenshotBase64: proofBase64 || undefined,
                }
              ).finally(() => setSubmitting(false));
            }}
            className="flex-1 h-11 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:bg-[#1E293B] disabled:text-slate-500 text-[#020617] text-xs font-extrabold transition cursor-pointer"
          >
            {submitting ? 'Verifying SHA-256...' : `Verify & Claim ${formatPkr(displayRewardPkr)}`}
          </button>
        </div>
      </div>
    </div>
  );
};

export default TaskActiveModal;
