import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  CheckCircle2,
  ExternalLink,
  ImagePlus,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { EarningTask, TASK_CATEGORY_META, TaskCategory } from '../types/models';
import {
  fileToCompressedDataUrl,
  formatPkr,
  formatSecondsMmSs,
  sha256File,
  sha256String,
} from '../utils/crypto';

export interface TaskActiveModalProps {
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

export const TaskActiveModal: React.FC<TaskActiveModalProps> = ({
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

export default TaskActiveModal;
