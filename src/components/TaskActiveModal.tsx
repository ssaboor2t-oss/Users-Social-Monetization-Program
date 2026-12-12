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
  Pause,
  Play,
  ShieldAlert,
  SkipForward,
  Smartphone,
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

    // 1. Always try the sub-task's own individual serviceId first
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
        const comboCount = COMBO_SPLIT_COUNTS[parentComboKey] || 2;
        return Math.max(0.01, Math.round((comboBase / comboCount) * 100) / 100);
      }
    }

    return task.rewardPkr;
  }, [pricingMap, task]);

  const isVideoTask = useMemo(() => checkIsVideoViewTask(task), [task]);
  const normalizedTargetUrl = useMemo(
    () => normalizeExternalUrl(task?.targetUrl) || (task?.targetUrl || '').trim(),
    [task?.targetUrl]
  );
  const platformMeta = useMemo(
    () => detectPlatformLaunchMeta(task?.targetUrl, task?.category, task?.platform),
    [task?.targetUrl, task?.category, task?.platform]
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

  const totalWatchSeconds = Math.max(1, task.durationSeconds || 30);
  const totalWatchMs = totalWatchSeconds * 1000;

  const TASK_DRAFT_KEY = 'boss_task_modal_draft_v1';
  const savedTaskDraft = useMemo(() => {
    const d = loadSessionDraft<{
      taskId?: string;
      accumulatedMs?: number;
      startedAt?: number | null;
      isTimerRunning?: boolean;
      proofBase64?: string | null;
      proofHash?: string | null;
      proofLabel?: string | null;
      appInstalledConfirmed?: boolean;
    }>(TASK_DRAFT_KEY);
    return d && d.taskId === task.id ? d : null;
  }, [task.id]);

  // Background-safe real wall-clock watch timer refs (Date.now() based; never paused when switching apps)
  const accumulatedMsRef = useRef<number>(savedTaskDraft?.accumulatedMs || 0);
  const startedAtRef = useRef<number | null>(savedTaskDraft?.startedAt ?? null);

  const [isTimerRunning, setIsTimerRunning] = useState(Boolean(savedTaskDraft?.isTimerRunning));
  const [remainingSeconds, setRemainingSeconds] = useState(() => {
    if (isTaskInvalid || !isVideoTask) return 0;
    const elapsed =
      (savedTaskDraft?.accumulatedMs || 0) +
      (savedTaskDraft?.startedAt ? Math.max(0, Date.now() - savedTaskDraft.startedAt) : 0);
    return Math.ceil(Math.max(0, totalWatchMs - elapsed) / 1000);
  });
  const [antiFraudWarning, setAntiFraudWarning] = useState<string | null>(null);
  const [proofBase64, setProofBase64] = useState<string | null>(savedTaskDraft?.proofBase64 || null);
  const [proofHash, setProofHash] = useState<string | null>(savedTaskDraft?.proofHash || null);
  const [proofLabel, setProofLabel] = useState<string | null>(savedTaskDraft?.proofLabel || null);
  const [appInstalledConfirmed, setAppInstalledConfirmed] = useState(
    savedTaskDraft?.appInstalledConfirmed !== undefined
      ? savedTaskDraft.appInstalledConfirmed
      : task.category !== TaskCategory.APP_DOWNLOAD && task.category !== TaskCategory.PLAY_STORE_TESTER
  );
  const [submitting, setSubmitting] = useState(false);
  const [launchingApp, setLaunchingApp] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const flushTaskDraft = useCallback(() => {
    saveSessionDraft(TASK_DRAFT_KEY, {
      taskId: task.id,
      accumulatedMs: accumulatedMsRef.current,
      startedAt: startedAtRef.current,
      isTimerRunning,
      proofBase64,
      proofHash,
      proofLabel,
      appInstalledConfirmed,
    });
  }, [task.id, isTimerRunning, proofBase64, proofHash, proofLabel, appInstalledConfirmed]);

  useEffect(() => {
    if (!isTaskInvalid) {
      flushTaskDraft();
    }
  }, [isTaskInvalid, flushTaskDraft]);

  const syncRemainingFromClock = useCallback(() => {
    if (!isVideoTask) {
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
  }, [isVideoTask, totalWatchMs]);

  const startOrResumeTimer = useCallback(() => {
    if (!isVideoTask) return;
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
  }, [isVideoTask, totalWatchMs, syncRemainingFromClock]);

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

  // Defensive anti-fraud guard: stop/reset timer and close immediately if task is invalid/empty/full
  useEffect(() => {
    if (isTaskInvalid) {
      accumulatedMsRef.current = 0;
      startedAtRef.current = null;
      setIsTimerRunning(false);
      setRemainingSeconds(0);
      clearSessionDraft(TASK_DRAFT_KEY);
      onCancel();
    }
  }, [isTaskInvalid, onCancel]);

  // Reset wall-clock timer & proof state cleanly when transitioning to a different task in Auto-Play queue
  const prevTaskIdRef = useRef<string>(task.id);
  useEffect(() => {
    if (isTaskInvalid) return;
    if (prevTaskIdRef.current === task.id) return;
    prevTaskIdRef.current = task.id;
    accumulatedMsRef.current = 0;
    startedAtRef.current = null;
    setIsTimerRunning(false);
    setRemainingSeconds(isVideoTask ? Math.max(1, task.durationSeconds || 30) : 0);
    setAntiFraudWarning(null);
    setProofBase64(null);
    setProofHash(null);
    setProofLabel(null);
    setAppInstalledConfirmed(
      task.category !== TaskCategory.APP_DOWNLOAD && task.category !== TaskCategory.PLAY_STORE_TESTER
    );
    setSubmitting(false);
    setLaunchingApp(false);
    clearSessionDraft(TASK_DRAFT_KEY);
  }, [task.id, task.category, task.durationSeconds, isVideoTask, isTaskInvalid]);

  // Wall-clock sync loop (NEVER pauses when app goes to background so user can watch in real app)
  useEffect(() => {
    if (isTaskInvalid || !isVideoTask || !isTimerRunning) {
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
  }, [isTaskInvalid, isVideoTask, isTimerRunning, syncRemainingFromClock]);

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
      if (isVideoTask) {
        startOrResumeTimer();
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
      if (isVideoTask) {
        startOrResumeTimer();
      }
      window.setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      setAntiFraudWarning('Link copy nahi ho saka — upar se manual copy kar ke browser mein kholein.');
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

  const watchedProgressPercent = isVideoTask
    ? Math.min(100, Math.round(((totalWatchSeconds - remainingSeconds) / totalWatchSeconds) * 100))
    : 100;

  const isWatchCompleted = !isVideoTask || remainingSeconds === 0;
  const canVerify =
    hasLaunchedExternalLink &&
    Boolean(proofHash) &&
    isWatchCompleted &&
    appInstalledConfirmed &&
    !submitting;

  if (isTaskInvalid) {
    return null;
  }

  const primaryButtonText = launchingApp
    ? `Opening ${platformMeta.appLabel}...`
    : isVideoTask
      ? hasLaunchedExternalLink && (isTimerRunning || remainingSeconds === 0)
        ? `▶ Re-open in ${platformMeta.appLabel}`
        : `▶ Open in ${platformMeta.appLabel} & Start Watch`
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
          <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-amber-400/25 bg-amber-500/[0.07] p-2 text-[10px]">
            <div className="rounded-lg bg-black/25 px-2 py-1.5">
              <span className="font-extrabold text-amber-300">1. Open App</span>
              <p className="text-slate-200 leading-tight mt-0.5">
                {isVideoTask
                  ? `${platformMeta.name} mein ${totalWatchSeconds}s dekhein`
                  : `${platformMeta.name} mein task karein`}
              </p>
            </div>
            <div className="rounded-lg bg-black/25 px-2 py-1.5">
              <span className="font-extrabold text-amber-300">2. Screenshot</span>
              <p className="text-slate-200 leading-tight mt-0.5">Clear proof photo upload karein</p>
            </div>
            <div className="rounded-lg bg-black/25 px-2 py-1.5">
              <span className="font-extrabold text-emerald-300">3. Claim Reward</span>
              <p className="text-slate-200 leading-tight mt-0.5">Wapis aa kar claim dabayein</p>
            </div>
          </div>

          {task.description && (
            <p className="text-[11px] text-slate-300 leading-snug">{task.description}</p>
          )}

          {/* Step 1: Direct Real-App Task Card (100% Authentic Views, Follows & Reviews) */}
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
                      Step 1: Open in {platformMeta.appLabel}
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

            <div className="rounded-lg bg-emerald-500/[0.08] border border-emerald-400/25 px-3 py-2">
              <p className="text-[11px] text-slate-100 leading-relaxed font-medium">
                📲 Video / Channel ko asli app mein kholne ke liye neeche green button dabayein —
                poora time dekh kar aur Follow/Subscribe/Like kar ke screenshot lein!
              </p>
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

          {/* Step 2: Background-Safe Real-Clock Video Watch Timer (Date.now() based) */}
          {isVideoTask && (
            <div className="rounded-xl bg-[#1E293B] border border-[#334155] p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-white inline-flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  Step 2: Watch Timer ({totalWatchSeconds}s)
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
                    ? '✅ Watchtime poora ho gaya — ab screenshot upload karein!'
                    : isTimerRunning
                      ? `🟢 Background mein timer chal raha hai — ${platformMeta.name} mein video dekhein`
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
            <div className="rounded-xl bg-amber-400/10 border border-amber-400/40 p-2.5 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <p className="text-[11px] text-amber-200 leading-snug">
                Anti-Fraud Policy: Later unfollowing or unsubscribing deducts{' '}
                <strong className="text-white">Rs. 50.00</strong> fine automatically.
              </p>
            </div>
          )}

          {/* Step 3: Real Gallery Screenshot Proof (SHA-256 Duplicate Guard) */}
          <div className="rounded-xl bg-[#020617] border border-[#334155] p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-white">
                Step {isVideoTask ? '3' : '2'}: Upload Screenshot Proof (SHA-256 Guard)
              </span>
              {proofHash && <BadgeCheck className="w-4 h-4 text-emerald-400 shrink-0" />}
            </div>

            {proofBase64 && (
              <div className="rounded-lg bg-black border border-emerald-400/30 p-2 flex items-center gap-2.5">
                <img
                  src={proofBase64}
                  alt="Screenshot proof preview"
                  className="h-14 w-16 rounded object-contain bg-black shrink-0"
                />
                {proofLabel && (
                  <p className="text-[11px] font-mono text-emerald-400 truncate flex-1">
                    {proofLabel}
                  </p>
                )}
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
              ? 'Verifying SHA-256...'
              : isVideoTask && remainingSeconds > 0
                ? hasLaunchedExternalLink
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
