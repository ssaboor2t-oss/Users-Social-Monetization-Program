import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  ImagePlus,
  Loader2,
  Pause,
  Play,
  ShieldAlert,
  SkipForward,
  Smartphone,
  Sparkles,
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
  currentPktDateString,
  estimateDataUrlBytes,
  fileToCompressedDataUrl,
  formatPkr,
  formatSecondsMmSs,
  sha256File,
} from '../utils/crypto';
import {
  clearSessionDraft,
  loadSessionDraft,
  saveSessionDraft,
} from '../utils/draftPersistence';
import {
  detectPlatformLaunchMeta,
  normalizeExternalUrl,
  openExternalCampaignUrl,
} from '../utils/externalLinks';
import {
  extractYouTubeVideoId,
  getSuggestedReviewForTask,
  isTodayRetentionAlreadyChecked,
  loadRetentionProgress,
  RetentionProgressRecord,
  saveRetentionProgress,
  ScreenshotOcrResult,
  validateProofFileSize,
  validateScreenshotTimestamp,
  verifyTaskScreenshotWithOcr,
} from '../utils/taskVerification';

interface YouTubePlayerInstance {
  getCurrentTime: () => number;
  getPlayerState: () => number;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  destroy: () => void;
}

interface YouTubeApiGlobal {
  Player: new (
    element: HTMLElement | string,
    config: {
      videoId: string;
      width?: string | number;
      height?: string | number;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (ev: { target: YouTubePlayerInstance }) => void;
        onStateChange?: (ev: { data: number; target: YouTubePlayerInstance }) => void;
        onError?: (ev: { data: number }) => void;
      };
    }
  ) => YouTubePlayerInstance;
}

declare global {
  interface Window {
    YT?: YouTubeApiGlobal;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiLoadPromise: Promise<YouTubeApiGlobal> | null = null;

function loadYouTubeIframeApi(): Promise<YouTubeApiGlobal> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Window unavailable'));
  }
  if (window.YT?.Player) {
    return Promise.resolve(window.YT);
  }
  if (ytApiLoadPromise) return ytApiLoadPromise;

  ytApiLoadPromise = new Promise<YouTubeApiGlobal>((resolve, reject) => {
    const prevReady = window.onYouTubeIframeAPIReady;
    const timeoutId = window.setTimeout(() => {
      ytApiLoadPromise = null;
      reject(new Error('YouTube Player API timeout'));
    }, 10000);

    window.onYouTubeIframeAPIReady = () => {
      window.clearTimeout(timeoutId);
      if (typeof prevReady === 'function') prevReady();
      if (window.YT?.Player) {
        resolve(window.YT);
      } else {
        ytApiLoadPromise = null;
        reject(new Error('YouTube Player missing'));
      }
    };

    if (!document.getElementById('boss-yt-iframe-api')) {
      const tag = document.createElement('script');
      tag.id = 'boss-yt-iframe-api';
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.async = true;
      tag.onerror = () => {
        window.clearTimeout(timeoutId);
        ytApiLoadPromise = null;
        reject(new Error('Failed to load YouTube IFrame API'));
      };
      document.head.appendChild(tag);
    }
  });

  return ytApiLoadPromise;
}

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
  'yt-combo': 2,
  'tt-combo': 2,
  'ig-combo': 2,
  'fb-combo': 2,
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
        const comboCount = COMBO_SPLIT_COUNTS[parentComboKey] || 2;
        return Math.max(0.01, Math.round((comboBase / comboCount) * 100) / 100);
      }
    }

    return task.rewardPkr;
  }, [pricingMap, task]);

  const isVideoTask = useMemo(() => checkIsVideoViewTask(task), [task]);
  const isSearchCtrTask = task.category === TaskCategory.GOOGLE_CTR;
  const isReviewTask =
    task.category === TaskCategory.GOOGLE_MAPS || task.category === TaskCategory.TRUSTPILOT;
  const isAppRetentionTask =
    task.category === TaskCategory.APP_DOWNLOAD || task.category === TaskCategory.PLAY_STORE_TESTER;
  const retentionDaysRequired = task.category === TaskCategory.PLAY_STORE_TESTER ? 15 : 7;
  const campaignIdKey = useMemo(
    () => (task.campaignId || task.id.replace(/^campaign_/, '')).trim(),
    [task.campaignId, task.id]
  );

  const normalizedTargetUrl = useMemo(
    () => normalizeExternalUrl(task?.targetUrl) || (task?.targetUrl || '').trim(),
    [task?.targetUrl]
  );
  const ytVideoId = useMemo(
    () =>
      isVideoTask && task.category === TaskCategory.YOUTUBE_VIDEO
        ? extractYouTubeVideoId(normalizedTargetUrl)
        : null,
    [isVideoTask, task.category, normalizedTargetUrl]
  );
  const platformMeta = useMemo(
    () => detectPlatformLaunchMeta(task?.targetUrl, task?.category, task?.platform),
    [task?.targetUrl, task?.category, task?.platform]
  );

  const suggestedReviewText = useMemo(
    () => (isReviewTask ? getSuggestedReviewForTask(task.id, task.title, campaignIdKey) : ''),
    [isReviewTask, task.id, task.title, campaignIdKey]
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

  const totalWatchSeconds = Math.max(
    1,
    task.durationSeconds || (isSearchCtrTask ? 60 : isReviewTask ? 30 : 30)
  );
  const totalWatchMs = totalWatchSeconds * 1000;
  const requiresEndScreenshotTimestamp = isVideoTask || isSearchCtrTask || isReviewTask;

  const TASK_DRAFT_KEY = 'boss_task_modal_draft_v1';
  const savedTaskDraft = useMemo(() => {
    const d = loadSessionDraft<{
      taskId?: string;
      accumulatedMs?: number;
      startedAt?: number | null;
      taskStartedAt?: number | null;
      isTimerRunning?: boolean;
      proofBase64?: string | null;
      proofHash?: string | null;
      proofLabel?: string | null;
      appInstalledConfirmed?: boolean;
      ocrVerdict?: ScreenshotOcrResult | null;
    }>(TASK_DRAFT_KEY);
    return d && d.taskId === task.id ? d : null;
  }, [task.id]);

  // Background-safe real wall-clock watch timer refs
  const accumulatedMsRef = useRef<number>(savedTaskDraft?.accumulatedMs || 0);
  const startedAtRef = useRef<number | null>(savedTaskDraft?.startedAt ?? null);
  const taskStartedAtRef = useRef<number | null>(savedTaskDraft?.taskStartedAt ?? null);

  // Embedded YouTube Player refs
  const ytContainerRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<YouTubePlayerInstance | null>(null);
  const ytWatchedSecRef = useRef<number>(0);
  const ytStateRef = useRef<number>(-1);
  const [ytEmbedFailed, setYtEmbedFailed] = useState(false);
  const [ytPlayerReady, setYtPlayerReady] = useState(false);
  const [ytIsPlaying, setYtIsPlaying] = useState(false);
  const [ytWatchedSeconds, setYtWatchedSeconds] = useState(0);
  const useEmbeddedYt = Boolean(ytVideoId && !ytEmbedFailed);

  const [isTimerRunning, setIsTimerRunning] = useState(Boolean(savedTaskDraft?.isTimerRunning));
  const [remainingSeconds, setRemainingSeconds] = useState(() => {
    if (isTaskInvalid || !(isVideoTask || isSearchCtrTask)) return 0;
    const elapsed =
      (savedTaskDraft?.accumulatedMs || 0) +
      (savedTaskDraft?.startedAt ? Math.max(0, Date.now() - savedTaskDraft.startedAt) : 0);
    return Math.ceil(Math.max(0, totalWatchMs - elapsed) / 1000);
  });
  const [antiFraudWarning, setAntiFraudWarning] = useState<string | null>(null);
  const [proofBase64, setProofBase64] = useState<string | null>(savedTaskDraft?.proofBase64 || null);
  const [proofHash, setProofHash] = useState<string | null>(savedTaskDraft?.proofHash || null);
  const [proofLabel, setProofLabel] = useState<string | null>(savedTaskDraft?.proofLabel || null);
  const [ocrVerdict, setOcrVerdict] = useState<ScreenshotOcrResult | null>(
    savedTaskDraft?.ocrVerdict || null
  );
  const [analyzingOcr, setAnalyzingOcr] = useState(false);
  const [appInstalledConfirmed, setAppInstalledConfirmed] = useState(
    savedTaskDraft?.appInstalledConfirmed !== undefined
      ? savedTaskDraft.appInstalledConfirmed
      : !isAppRetentionTask
  );
  const [retentionProgress, setRetentionProgress] = useState<RetentionProgressRecord>(() =>
    loadRetentionProgress('local', campaignIdKey, retentionDaysRequired)
  );
  const [retentionElapsedSec, setRetentionElapsedSec] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [launchingApp, setLaunchingApp] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedReview, setCopiedReview] = useState(false);

  const flushTaskDraft = useCallback(() => {
    saveSessionDraft(TASK_DRAFT_KEY, {
      taskId: task.id,
      accumulatedMs: accumulatedMsRef.current,
      startedAt: startedAtRef.current,
      taskStartedAt: taskStartedAtRef.current,
      isTimerRunning,
      proofBase64,
      proofHash,
      proofLabel,
      appInstalledConfirmed,
      ocrVerdict,
    });
  }, [
    task.id,
    isTimerRunning,
    proofBase64,
    proofHash,
    proofLabel,
    appInstalledConfirmed,
    ocrVerdict,
  ]);

  useEffect(() => {
    if (!isTaskInvalid) {
      flushTaskDraft();
    }
  }, [isTaskInvalid, flushTaskDraft]);

  const markTaskStartedTimestamp = useCallback(() => {
    if (taskStartedAtRef.current === null) {
      taskStartedAtRef.current = Date.now();
    }
  }, []);

  const syncRemainingFromClock = useCallback(() => {
    if (useEmbeddedYt) return;
    if (!(isVideoTask || isSearchCtrTask)) {
      setRemainingSeconds(0);
      return;
    }
    const elapsedMs =
      accumulatedMsRef.current +
      (startedAtRef.current !== null ? Math.max(0, Date.now() - startedAtRef.current) : 0);
    const leftMs = Math.max(0, totalWatchMs - elapsedMs);
    const nextSec = Math.ceil(leftMs / 1000);
    setRemainingSeconds(nextSec);

    if (leftMs <= 0 && startedAtRef.current !== null) {
      accumulatedMsRef.current = totalWatchMs;
      startedAtRef.current = null;
      setIsTimerRunning(false);
    }
  }, [useEmbeddedYt, isVideoTask, isSearchCtrTask, totalWatchMs]);

  const startOrResumeTimer = useCallback(() => {
    if (useEmbeddedYt) return;
    if (!(isVideoTask || isSearchCtrTask)) return;
    if (accumulatedMsRef.current >= totalWatchMs) {
      setRemainingSeconds(0);
      setIsTimerRunning(false);
      return;
    }
    if (startedAtRef.current === null) {
      startedAtRef.current = Date.now();
    }
    setIsTimerRunning(true);
    syncRemainingFromClock();
  }, [useEmbeddedYt, isVideoTask, isSearchCtrTask, totalWatchMs, syncRemainingFromClock]);

  const pauseTimer = useCallback(() => {
    if (startedAtRef.current !== null) {
      accumulatedMsRef.current = Math.min(
        totalWatchMs,
        accumulatedMsRef.current + Math.max(0, Date.now() - startedAtRef.current)
      );
      startedAtRef.current = null;
    }
    setIsTimerRunning(false);
    syncRemainingFromClock();
  }, [totalWatchMs, syncRemainingFromClock]);

  // Embedded YouTube IFrame Player with anti-seek guard & visibility check
  useEffect(() => {
    if (isTaskInvalid || !useEmbeddedYt || !ytVideoId) return;
    let cancelled = false;
    let tickId: number | null = null;
    let lastTickMs = Date.now();

    ytWatchedSecRef.current = 0;
    ytStateRef.current = -1;
    setYtWatchedSeconds(0);
    setYtPlayerReady(false);
    setYtIsPlaying(false);
    setRemainingSeconds(totalWatchSeconds);

    void loadYouTubeIframeApi()
      .then((YT) => {
        if (cancelled || !ytContainerRef.current) return;
        ytContainerRef.current.innerHTML = '';
        const mountDiv = document.createElement('div');
        ytContainerRef.current.appendChild(mountDiv);

        ytPlayerRef.current = new YT.Player(mountDiv, {
          videoId: ytVideoId,
          width: '100%',
          height: '100%',
          playerVars: {
            playsinline: 1,
            rel: 0,
            modestbranding: 1,
            disablekb: 1,
            origin: window.location.origin,
          },
          events: {
            onReady: () => {
              if (!cancelled) setYtPlayerReady(true);
            },
            onStateChange: (ev) => {
              if (cancelled) return;
              ytStateRef.current = ev.data;
              const playingNow = ev.data === 1;
              setYtIsPlaying(playingNow);
              if (playingNow) {
                lastTickMs = Date.now();
                onMarkExternalLinkOpened();
                markTaskStartedTimestamp();
              }
            },
            onError: () => {
              if (!cancelled) {
                setYtEmbedFailed(true);
                setAntiFraudWarning(
                  'Is video par YouTube embed disabled hai — upar green button se YouTube App mein khol kar poora time dekhein.'
                );
              }
            },
          },
        });

        tickId = window.setInterval(() => {
          const player = ytPlayerRef.current;
          if (!player || cancelled) return;
          const now = Date.now();
          const dtSec = Math.min(0.6, Math.max(0, (now - lastTickMs) / 1000));
          lastTickMs = now;

          const isVisible = document.visibilityState === 'visible';
          const isPlayingNow = ytStateRef.current === 1;

          // Anti-seek guard: snap back if user drags scrubber ahead of watched progress
          try {
            const currentPos = player.getCurrentTime();
            if (Number.isFinite(currentPos) && currentPos > ytWatchedSecRef.current + 2.5) {
              player.seekTo(ytWatchedSecRef.current, true);
              setAntiFraudWarning(
                '⏩ Video aage skip karna block hai! Poora time bina skip kiye dekhein.'
              );
              return;
            }
          } catch {
            // ignore player getter error during teardown
          }

          if (isPlayingNow && isVisible && ytWatchedSecRef.current < totalWatchSeconds) {
            ytWatchedSecRef.current = Math.min(totalWatchSeconds, ytWatchedSecRef.current + dtSec);
            const wholeWatched = Math.floor(ytWatchedSecRef.current);
            setYtWatchedSeconds(wholeWatched);
            setRemainingSeconds(Math.max(0, Math.ceil(totalWatchSeconds - ytWatchedSecRef.current)));
          }
        }, 250);
      })
      .catch(() => {
        if (!cancelled) {
          setYtEmbedFailed(true);
        }
      });

    return () => {
      cancelled = true;
      if (tickId !== null) window.clearInterval(tickId);
      try {
        ytPlayerRef.current?.destroy();
      } catch {
        // ignore destroy errors
      }
      ytPlayerRef.current = null;
    };
  }, [
    isTaskInvalid,
    useEmbeddedYt,
    ytVideoId,
    totalWatchSeconds,
    onMarkExternalLinkOpened,
    markTaskStartedTimestamp,
  ]);

  // Multi-day App Install / 15 Testers retention 60s daily clock ticker
  useEffect(() => {
    if (!isAppRetentionTask || !retentionProgress.todayStartedAt) {
      setRetentionElapsedSec(0);
      return;
    }
    const tick = () => {
      const elapsed = Math.floor(Math.max(0, Date.now() - (retentionProgress.todayStartedAt || 0)) / 1000);
      setRetentionElapsedSec(Math.min(60, elapsed));
    };
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [isAppRetentionTask, retentionProgress.todayStartedAt]);

  // Defensive anti-fraud guard
  useEffect(() => {
    if (isTaskInvalid) {
      accumulatedMsRef.current = 0;
      startedAtRef.current = null;
      taskStartedAtRef.current = null;
      setIsTimerRunning(false);
      setRemainingSeconds(0);
      clearSessionDraft(TASK_DRAFT_KEY);
      onCancel();
    }
  }, [isTaskInvalid, onCancel]);

  // Reset state cleanly when switching tasks in Auto-Play queue
  const prevTaskIdRef = useRef<string>(task.id);
  useEffect(() => {
    if (isTaskInvalid) return;
    if (prevTaskIdRef.current === task.id) return;
    prevTaskIdRef.current = task.id;
    accumulatedMsRef.current = 0;
    startedAtRef.current = null;
    taskStartedAtRef.current = null;
    setYtEmbedFailed(false);
    setIsTimerRunning(false);
    setRemainingSeconds(isVideoTask || isSearchCtrTask ? Math.max(1, task.durationSeconds || (isSearchCtrTask ? 60 : 30)) : 0);
    setAntiFraudWarning(null);
    setProofBase64(null);
    setProofHash(null);
    setProofLabel(null);
    setOcrVerdict(null);
    setAnalyzingOcr(false);
    setAppInstalledConfirmed(!isAppRetentionTask);
    setRetentionProgress(loadRetentionProgress('local', campaignIdKey, retentionDaysRequired));
    setSubmitting(false);
    setLaunchingApp(false);
    clearSessionDraft(TASK_DRAFT_KEY);
  }, [
    task.id,
    task.durationSeconds,
    isVideoTask,
    isSearchCtrTask,
    isAppRetentionTask,
    campaignIdKey,
    retentionDaysRequired,
    isTaskInvalid,
  ]);

  // Wall-clock sync loop for external video/website tasks
  useEffect(() => {
    if (isTaskInvalid || useEmbeddedYt || !(isVideoTask || isSearchCtrTask) || !isTimerRunning) {
      return;
    }
    syncRemainingFromClock();
    const intervalId = window.setInterval(syncRemainingFromClock, 250);
    const handleReturnToApp = () => {
      syncRemainingFromClock();
    };
    document.addEventListener('visibilitychange', handleReturnToApp);
    window.addEventListener('focus', handleReturnToApp);
    window.addEventListener('pageshow', handleReturnToApp);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleReturnToApp);
      window.removeEventListener('focus', handleReturnToApp);
      window.removeEventListener('pageshow', handleReturnToApp);
    };
  }, [isTaskInvalid, useEmbeddedYt, isVideoTask, isSearchCtrTask, isTimerRunning, syncRemainingFromClock]);

  const handleOpenInRealApp = async () => {
    onClearVerificationError();
    setAntiFraudWarning(null);

    const safeUrl = normalizeExternalUrl(task.targetUrl);
    if (!safeUrl) {
      setAntiFraudWarning('Is campaign ka link invalid hai. Skip button se agla task kholein.');
      return;
    }

    setLaunchingApp(true);
    try {
      onMarkExternalLinkOpened();
      markTaskStartedTimestamp();
      if (isVideoTask || isSearchCtrTask) {
        startOrResumeTimer();
      }
      if (isAppRetentionTask && !isTodayRetentionAlreadyChecked(retentionProgress)) {
        const nextRec: RetentionProgressRecord = {
          ...retentionProgress,
          todayStartedAt: retentionProgress.todayStartedAt || Date.now(),
        };
        setRetentionProgress(nextRec);
        saveRetentionProgress('local', campaignIdKey, nextRec);
      }
      const opened = await openExternalCampaignUrl(safeUrl);
      if (!opened) {
        setAntiFraudWarning(
          'External app launch nahi ho saki. Dobara button dabayein ya browser check karein.'
        );
      }
    } finally {
      window.setTimeout(() => setLaunchingApp(false), 300);
    }
  };

  const handleCopyCampaignUrl = async () => {
    const safeUrl = normalizeExternalUrl(task.targetUrl) || normalizedTargetUrl;
    if (!safeUrl) return;
    try {
      await navigator.clipboard.writeText(safeUrl);
      setCopiedUrl(true);
      onMarkExternalLinkOpened();
      markTaskStartedTimestamp();
      if (isVideoTask || isSearchCtrTask) {
        startOrResumeTimer();
      }
      window.setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      setAntiFraudWarning('Link copy nahi ho saka — upar se manual copy kar ke browser mein kholein.');
    }
  };

  const handleCopySuggestedReview = async () => {
    if (!suggestedReviewText) return;
    try {
      await navigator.clipboard.writeText(suggestedReviewText);
      setCopiedReview(true);
      window.setTimeout(() => setCopiedReview(false), 2000);
    } catch {
      setAntiFraudWarning('Review copy nahi ho saka — text select kar ke manual copy karein.');
    }
  };

  const handleVerifyDailyRetention = () => {
    if (isTodayRetentionAlreadyChecked(retentionProgress)) return;
    if (!retentionProgress.todayStartedAt || retentionElapsedSec < 60) {
      setAntiFraudWarning(
        `App ko kam az kam 60 seconds (1 minute) real clock time open rakhna zaroori hai (${retentionElapsedSec}/60s).`
      );
      return;
    }
    const nextRec: RetentionProgressRecord = {
      daysCompleted: Math.min(retentionDaysRequired, retentionProgress.daysCompleted + 1),
      lastCheckInDate: currentPktDateString(),
      todayStartedAt: null,
      retentionDays: retentionDaysRequired,
    };
    setRetentionProgress(nextRec);
    saveRetentionProgress('local', campaignIdKey, nextRec);
    setRetentionElapsedSec(0);
    setAntiFraudWarning(null);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    onClearVerificationError();
    setAntiFraudWarning(null);
    setOcrVerdict(null);

    // 1. Strict > 15 KB file size & valid image check
    const sizeCheck = validateProofFileSize(file);
    if (!sizeCheck.valid) {
      setProofBase64(null);
      setProofHash(null);
      setProofLabel(null);
      setAntiFraudWarning(sizeCheck.reason || 'Screenshot file size > 15 KB honi chahiye.');
      e.target.value = '';
      return;
    }

    // 2. End-screenshot timestamp validation for external Video Watch, Search CTR & Reviews
    if (requiresEndScreenshotTimestamp && !useEmbeddedYt) {
      const requiredSec = isReviewTask ? 30 : totalWatchSeconds;
      const tsCheck = validateScreenshotTimestamp({
        file,
        taskStartedAt: taskStartedAtRef.current,
        requiredSeconds: requiredSec,
        toleranceSeconds: 5,
      });
      if (!tsCheck.valid) {
        setProofBase64(null);
        setProofHash(null);
        setProofLabel(null);
        setAntiFraudWarning(
          tsCheck.reason ||
            'Screenshot poora time mukammal karne ke baad END mein lein — jaldi liya gaya screenshot reject hoga.'
        );
        e.target.value = '';
        return;
      }
    }

    try {
      const [hash, dataUrl] = await Promise.all([sha256File(file), fileToCompressedDataUrl(file)]);
      const sizeKb = Math.max(1, Math.round(estimateDataUrlBytes(dataUrl) / 1024));
      setProofHash(hash);
      setProofBase64(dataUrl);
      setProofLabel(`${file.name} (${sizeKb} KB • SHA-256: ${hash.slice(0, 10)}...)`);

      // 3. Client-side Tesseract.js OCR anti-cheat verification
      setAnalyzingOcr(true);
      const verdict = await verifyTaskScreenshotWithOcr({
        task,
        imageDataUrl: dataUrl,
        suggestedReviewText,
      });
      if (verdict.decision === 'reject') {
        setProofBase64(null);
        setProofHash(null);
        setProofLabel(null);
        setOcrVerdict(null);
        setAntiFraudWarning(
          verdict.rejectReason || 'Screenshot verify nahi hua — sahi END screenshot dubara upload karein.'
        );
      } else {
        setOcrVerdict(verdict);
      }
    } catch (err) {
      setAntiFraudWarning(
        err instanceof Error ? err.message : 'Image load karne mein masla aaya. Dubara select karein.'
      );
    } finally {
      setAnalyzingOcr(false);
      e.target.value = '';
    }
  };

  const watchedProgressPercent =
    isVideoTask || isSearchCtrTask
      ? Math.min(
          100,
          Math.round(
            useEmbeddedYt
              ? (ytWatchedSeconds / totalWatchSeconds) * 100
              : ((totalWatchSeconds - remainingSeconds) / totalWatchSeconds) * 100
          )
        )
      : 100;

  const isWatchCompleted =
    !(isVideoTask || isSearchCtrTask) || remainingSeconds === 0;
  const isRetentionComplete =
    !isAppRetentionTask || retentionProgress.daysCompleted >= retentionDaysRequired;
  const alreadyCheckedToday = isTodayRetentionAlreadyChecked(retentionProgress);

  const canVerify =
    (hasLaunchedExternalLink || (useEmbeddedYt && isWatchCompleted)) &&
    Boolean(proofHash) &&
    Boolean(ocrVerdict) &&
    !analyzingOcr &&
    isWatchCompleted &&
    appInstalledConfirmed &&
    isRetentionComplete &&
    !submitting;

  if (isTaskInvalid) {
    return null;
  }

  const primaryButtonText = launchingApp
    ? `Opening ${platformMeta.appLabel}...`
    : isVideoTask || isSearchCtrTask
      ? hasLaunchedExternalLink && (isTimerRunning || remainingSeconds === 0)
        ? `▶ Re-open in ${platformMeta.appLabel}`
        : `▶ Open in ${platformMeta.appLabel} & Start Timer`
      : hasLaunchedExternalLink
        ? `▶ Re-open in ${platformMeta.appLabel}`
        : `▶ Open in ${platformMeta.appLabel}`;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
      <div className="w-full max-w-lg rounded-2xl bg-[#0F172A] border border-emerald-400/50 shadow-2xl overflow-hidden max-h-[92dvh] flex flex-col">
        <div className="px-4 sm:px-5 py-3 border-b border-[#334155] flex items-center justify-between gap-2">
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

        <div className="p-3.5 sm:p-4 space-y-3 overflow-y-auto">
          {/* Mandatory End-Screenshot Warning Notice */}
          <div className="rounded-xl border border-red-400/60 bg-red-500/15 px-3 py-2.5 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
            <p className="text-[11px] sm:text-xs font-extrabold text-amber-100 leading-snug">
              ⚠️ Zaroori Hidayat: Screenshot hamesha poora time mukammal karne ke baad END mein lein — shuru mein ya jaldi liya gaya screenshot auto-reject ho jayega!
            </p>
          </div>

          <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-amber-400/25 bg-amber-500/[0.07] p-2 text-[10px]">
            <div className="rounded-lg bg-black/25 px-2 py-1.5">
              <span className="font-extrabold text-amber-300">1. {useEmbeddedYt ? 'Watch Here' : 'Open App'}</span>
              <p className="text-slate-200 leading-tight mt-0.5">
                {isVideoTask || isSearchCtrTask
                  ? `${totalWatchSeconds}s poora dekhein`
                  : `${platformMeta.name} mein task karein`}
              </p>
            </div>
            <div className="rounded-lg bg-black/25 px-2 py-1.5">
              <span className="font-extrabold text-amber-300">2. End Screenshot</span>
              <p className="text-slate-200 leading-tight mt-0.5">END mein clear proof (&gt;15KB)</p>
            </div>
            <div className="rounded-lg bg-black/25 px-2 py-1.5">
              <span className="font-extrabold text-emerald-300">3. Claim Reward</span>
              <p className="text-slate-200 leading-tight mt-0.5">OCR verify kar ke claim dabayein</p>
            </div>
          </div>

          {task.description && (
            <p className="text-[11px] text-slate-300 leading-snug">{task.description}</p>
          )}

          {/* Embedded YouTube Player (Anti-Seek + Visibility Guard) */}
          {useEmbeddedYt && (
            <div className="rounded-xl bg-[#020617] border border-emerald-500/45 overflow-hidden space-y-2 p-2.5">
              <div className="flex items-center justify-between gap-2 px-1">
                <span className="text-[11px] font-extrabold text-emerald-300">
                  🎬 In-App YouTube Watch (Skip Blocked)
                </span>
                <span
                  className={`text-xs font-mono font-extrabold tabular-nums ${
                    remainingSeconds === 0 ? 'text-emerald-400' : 'text-amber-300'
                  }`}
                >
                  {remainingSeconds === 0 ? 'Completed ✓' : formatSecondsMmSs(remainingSeconds)}
                </span>
              </div>
              <div className="relative w-full aspect-video rounded-lg overflow-hidden bg-black">
                <div ref={ytContainerRef} className="w-full h-full" />
                {!ytPlayerReady && (
                  <div className="absolute inset-0 flex items-center justify-center bg-black/70 text-xs text-slate-300 gap-2">
                    <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
                    Loading YouTube player...
                  </div>
                )}
              </div>
              <div className="h-2 w-full rounded-full bg-[#1E293B] overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-emerald-500 to-emerald-300 transition-all duration-300"
                  style={{ width: `${watchedProgressPercent}%` }}
                />
              </div>
              <p className="text-[10px] text-slate-300 px-1">
                {remainingSeconds === 0
                  ? '✅ Watchtime mukammal! Ab END mein screenshot le kar upload karein.'
                  : ytIsPlaying
                    ? '🟢 Playing & visible — forward skip karne par timer wapas snap ho jayega.'
                    : '▶️ Play button dabayein — timer sirf video play aur screen visible hone par count hoga.'}
              </p>
            </div>
          )}

          {/* Step 1: Direct Real-App Task Card */}
          <div className="rounded-xl bg-[#020617] border border-emerald-500/40 p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center text-lg shadow-md shrink-0 ${platformMeta.iconBgClass}`}
                  aria-hidden="true"
                >
                  {platformMeta.emoji}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-extrabold text-white">
                      Step 1: {useEmbeddedYt ? 'Open in YouTube App (Backup)' : `Open in ${platformMeta.appLabel}`}
                    </span>
                    <span
                      className={`text-[9px] font-black uppercase px-1.5 py-0.5 rounded border ${platformMeta.accentClass}`}
                    >
                      {platformMeta.badgeText}
                    </span>
                  </div>
                  <p className="text-[10px] text-emerald-300/90 font-semibold mt-0.5">
                    100% Real App Engagement • Direct Launch
                  </p>
                </div>
              </div>

              {hasLaunchedExternalLink && (
                <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-md bg-emerald-400/15 border border-emerald-400/40 text-emerald-300 inline-flex items-center gap-1 shrink-0">
                  <CheckCircle2 className="w-3 h-3" /> Opened
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <p
                title={normalizedTargetUrl}
                className="flex-1 min-w-0 text-[10px] text-slate-400 font-mono truncate bg-[#0F172A] border border-[#334155] rounded-lg px-2.5 py-1.5"
              >
                {normalizedTargetUrl}
              </p>
              <button
                type="button"
                onClick={() => void handleCopyCampaignUrl()}
                title="Copy campaign link"
                className="shrink-0 px-2.5 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#273549] border border-[#334155] hover:border-emerald-400/50 text-[10px] font-bold text-slate-200 inline-flex items-center gap-1 cursor-pointer transition"
              >
                {copiedUrl ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-400" />
                    <span className="text-emerald-300">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3 text-slate-300" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>

            <button
              type="button"
              disabled={launchingApp}
              onClick={() => void handleOpenInRealApp()}
              className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 active:scale-[0.99] text-[#020617] font-extrabold text-xs sm:text-[13px] shadow-lg shadow-emerald-500/20 flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-70"
            >
              <span>{primaryButtonText}</span>
              <ExternalLink className="w-4 h-4 shrink-0" />
            </button>
          </div>

          {/* Step 2: Suggested Review Box for Google Maps & Trustpilot */}
          {isReviewTask && suggestedReviewText && (
            <div className="rounded-xl bg-cyan-500/10 border border-cyan-400/40 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-cyan-200 inline-flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-cyan-300" />
                  Suggested 5-Star Review (Copy &amp; Post)
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopySuggestedReview()}
                  className="px-2.5 py-1 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-[#020617] text-[10px] font-extrabold inline-flex items-center gap-1 cursor-pointer transition"
                >
                  {copiedReview ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  {copiedReview ? 'Copied!' : 'Copy Review'}
                </button>
              </div>
              <p className="text-[11px] text-slate-100 leading-relaxed bg-[#020617]/70 rounded-lg px-2.5 py-2 border border-cyan-400/20">
                &ldquo;{suggestedReviewText}&rdquo;
              </p>
              <p className="text-[10px] text-cyan-200/85">
                5-star review post kar ke kam az kam 25s baad END screenshot lein jismein business name aur &ldquo;Just now / Posted&rdquo; nazar aaye.
              </p>
            </div>
          )}

          {/* Step 2: Background-Safe Real-Clock Timer (External Video Watch / Search CTR Website) */}
          {!useEmbeddedYt && (isVideoTask || isSearchCtrTask) && (
            <div className="rounded-xl bg-[#1E293B] border border-[#334155] p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-white inline-flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  Step 2: {isSearchCtrTask ? `Website Stay Timer (${totalWatchSeconds}s)` : `Watch Timer (${totalWatchSeconds}s)`}
                </span>
                <span
                  className={`text-sm font-mono font-extrabold tabular-nums ${
                    remainingSeconds === 0 ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  {remainingSeconds === 0 ? 'Completed ✓' : formatSecondsMmSs(remainingSeconds)}
                </span>
              </div>

              <div className="h-2 w-full rounded-full bg-[#020617] overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-emerald-500 to-emerald-300 transition-all duration-300"
                  style={{ width: `${watchedProgressPercent}%` }}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[10px] text-slate-300 font-medium leading-snug">
                  {remainingSeconds === 0
                    ? '✅ Time poora ho gaya — ab END screenshot upload karein!'
                    : isTimerRunning
                      ? `🟢 Background mein timer chal raha hai — ${platformMeta.name} mein ${totalWatchSeconds}s rukein`
                      : hasLaunchedExternalLink
                        ? '⏸ Timer paused — Resume dabayein ya dobara app kholein'
                        : `👆 Upar green button dabate hi ${totalWatchSeconds}s timer start ho jayega`}
                </span>

                {hasLaunchedExternalLink && remainingSeconds > 0 && (
                  <button
                    type="button"
                    onClick={() => (isTimerRunning ? pauseTimer() : startOrResumeTimer())}
                    className="px-2 py-1 rounded-lg bg-[#020617] border border-[#334155] hover:border-emerald-400/50 text-[10px] font-bold text-slate-200 inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    {isTimerRunning ? (
                      <>
                        <Pause className="w-3 h-3 text-amber-400" />
                        <span>Pause</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3 h-3 text-emerald-400" />
                        <span>Resume</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Step 2b: App Download / 15 Testers Pack — Account Creation & Multi-Day 1-Min Retention */}
          {isAppRetentionTask && (
            <div className="rounded-xl bg-[#1E293B] border border-emerald-400/35 p-3 space-y-2.5">
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <div className="flex items-center gap-2.5">
                  <Smartphone className="w-5 h-5 text-emerald-400 shrink-0" />
                  <div>
                    <p className="text-xs font-bold text-white">
                      Day 1: Installed &amp; Account/ID Created
                    </p>
                    <p className="text-[11px] text-slate-400 font-mono">
                      {task.packageName || 'Play Store Package'} (Logged-in screenshot required)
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

              <div className="rounded-lg bg-[#020617] border border-[#334155] p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-extrabold text-emerald-300">
                    Daily 1-Minute Retention Check-In
                  </span>
                  <span className="text-[11px] font-mono font-bold text-white tabular-nums">
                    Day {retentionProgress.daysCompleted} / {retentionDaysRequired}
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-[#1E293B] overflow-hidden">
                  <div
                    className="h-full bg-emerald-400 transition-all duration-300"
                    style={{
                      width: `${Math.min(100, Math.round((retentionProgress.daysCompleted / retentionDaysRequired) * 100))}%`,
                    }}
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] text-slate-300">
                    {isRetentionComplete
                      ? '✅ Saare retention days mukammal!'
                      : alreadyCheckedToday
                        ? '✓ Aaj ka check-in complete — kal wapas aa kar 1 min app kholein.'
                        : retentionProgress.todayStartedAt
                          ? `Aaj ka real clock time: ${retentionElapsedSec}/60s`
                          : 'Upar button se app khol kar kam az kam 60s rukein.'}
                  </span>
                  {!isRetentionComplete && !alreadyCheckedToday && (
                    <button
                      type="button"
                      onClick={handleVerifyDailyRetention}
                      disabled={!retentionProgress.todayStartedAt || retentionElapsedSec < 60}
                      className="px-2.5 py-1 rounded-lg bg-emerald-400 hover:bg-emerald-300 disabled:bg-[#334155] disabled:text-slate-400 text-[#020617] text-[10px] font-extrabold cursor-pointer shrink-0"
                    >
                      Check-In ({retentionElapsedSec}/60s)
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Unfollow Rs. 50 Fine Notice */}
          {task.isFollowOrSubscribeTask && (
            <div className="rounded-xl bg-amber-400/10 border border-amber-400/40 p-2.5 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <p className="text-[11px] text-amber-200 leading-snug">
                Anti-Fraud Policy: Later unfollowing or unsubscribing deducts{' '}
                <strong className="text-white">Rs. 50.00</strong> fine automatically. Screenshot mein{' '}
                <strong className="text-white">&ldquo;Subscribed / Following / Joined&rdquo;</strong> zaroor nazar aana chahiye.
              </p>
            </div>
          )}

          {/* Step 3: Real Gallery Screenshot Proof (SHA-256 + OCR Guard) */}
          <div className="rounded-xl bg-[#020617] border border-[#334155] p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-white">
                Step {isVideoTask || isSearchCtrTask ? '3' : '2'}: Upload END Screenshot (&gt;15 KB, SHA-256 + OCR)
              </span>
              {proofHash && ocrVerdict && (
                <BadgeCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              )}
            </div>

            {analyzingOcr && (
              <div className="rounded-lg bg-cyan-500/10 border border-cyan-400/35 px-3 py-2 flex items-center gap-2 text-[11px] font-bold text-cyan-200">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                Analyzing screenshot (OCR)...
              </div>
            )}

            {proofBase64 && (
              <div className="rounded-lg bg-black border border-emerald-400/30 p-2 flex items-center gap-2.5">
                <img
                  src={proofBase64}
                  alt="Screenshot proof preview"
                  className="h-14 w-16 rounded object-contain bg-black shrink-0"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  {proofLabel && (
                    <p className="text-[11px] font-mono text-emerald-400 truncate">
                      {proofLabel}
                    </p>
                  )}
                  {ocrVerdict && (
                    <span
                      className={`inline-block text-[10px] font-extrabold px-2 py-0.5 rounded border ${
                        ocrVerdict.decision === 'auto_approved'
                          ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                          : 'bg-amber-500/15 border-amber-400/40 text-amber-200'
                      }`}
                    >
                      {ocrVerdict.decision === 'auto_approved'
                        ? `OCR Match High (${ocrVerdict.confidence}%) • Instant Credit`
                        : 'Low OCR Match • Manual Review Queue'}
                    </span>
                  )}
                </div>
              </div>
            )}

            <label className="w-full h-10 rounded-xl bg-[#1E293B] border border-[#334155] hover:border-emerald-400/60 text-xs font-bold text-white flex items-center justify-center gap-2 cursor-pointer">
              <ImagePlus className="w-4 h-4 text-emerald-400" />
              {proofBase64 ? 'Change Real Gallery Screenshot' : 'Upload Real Gallery Screenshot'}
              <input
                type="file"
                accept="image/*"
                onClick={flushTaskDraft}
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

        <div className="px-4 sm:px-5 py-3 border-t border-[#334155] flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              clearSessionDraft(TASK_DRAFT_KEY);
              onCancel();
            }}
            className="h-11 px-3.5 rounded-xl border border-[#334155] text-slate-300 hover:text-white text-xs font-bold cursor-pointer shrink-0"
          >
            Cancel
          </button>
          {onSkip && typeof queueTotal === 'number' && queueTotal > 1 && (
            <button
              type="button"
              onClick={() => {
                clearSessionDraft(TASK_DRAFT_KEY);
                onSkip();
              }}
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
                  autoDecision:
                    ocrVerdict?.decision === 'auto_approved'
                      ? 'auto_approved'
                      : 'pending_approval',
                  autoVerified: ocrVerdict?.decision === 'auto_approved',
                  flagReason: ocrVerdict?.flagReason,
                  ocrConfidence: ocrVerdict?.confidence,
                  ocrSummary: ocrVerdict?.ocrSummary,
                }
              )
                .then((ok) => {
                  if (ok) clearSessionDraft(TASK_DRAFT_KEY);
                })
                .finally(() => setSubmitting(false));
            }}
            className="flex-1 h-11 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:bg-[#1E293B] disabled:text-slate-500 text-[#020617] text-xs font-extrabold transition cursor-pointer"
          >
            {submitting
              ? 'Verifying & Submitting...'
              : analyzingOcr
                ? 'Analyzing OCR...'
                : !isRetentionComplete
                  ? `Complete Day ${retentionProgress.daysCompleted}/${retentionDaysRequired}`
                  : (isVideoTask || isSearchCtrTask) && remainingSeconds > 0
                    ? useEmbeddedYt || hasLaunchedExternalLink
                      ? `Wait ${formatSecondsMmSs(remainingSeconds)} to Claim`
                      : `Open ${platformMeta.name} First`
                    : `Verify & Claim ${formatPkr(displayRewardPkr)}`}
          </button>
        </div>
      </div>
    </div>
  );
};

export default TaskActiveModal;
