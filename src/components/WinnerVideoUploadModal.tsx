import React, { useState } from 'react';
import { Link2, Loader2, Upload, Video, X, CheckCircle2, Sparkles } from 'lucide-react';
import { AuctionItem } from '../types/models';
import {
  saveAuctionWinnerVideo,
  uploadAuctionWinnerVideoFile,
} from '../services/auctionService';
import {
  compressVideoForUpload,
  CompressedVideoResult,
  formatBytesCompact,
} from '../utils/videoCompressor';

export interface WinnerVideoUploadModalProps {
  auction: AuctionItem | null;
  rank: number;
  prizeTitle: string;
  prizeImageUrl?: string;
  winnerName: string;
  winningBidAmount?: number;
  existingVideoUrl?: string;
  existingCaption?: string;
  onClose: () => void;
  onUploaded: () => void;
}

type UploadStage = 'idle' | 'compressing' | 'uploading' | 'saving';

export const WinnerVideoUploadModal: React.FC<WinnerVideoUploadModalProps> = ({
  auction,
  rank,
  prizeTitle,
  prizeImageUrl,
  winnerName,
  winningBidAmount,
  existingVideoUrl,
  existingCaption,
  onClose,
  onUploaded,
}) => {
  const [mode, setMode] = useState<'file' | 'link'>('file');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [linkUrl, setLinkUrl] = useState(existingVideoUrl || '');
  const [caption, setCaption] = useState(existingCaption || '');
  const [stage, setStage] = useState<UploadStage>('idle');
  const [progress, setProgress] = useState(0);
  const [compressionInfo, setCompressionInfo] = useState<CompressedVideoResult | null>(null);
  const [err, setErr] = useState<string | null>(null);

  if (!auction) return null;

  const isBusy = stage !== 'idle';

  const handleSave = async () => {
    setErr(null);
    setProgress(0);
    setCompressionInfo(null);

    try {
      let finalUrl = linkUrl.trim();
      let finalType: 'storage' | 'link' = 'link';

      if (mode === 'file') {
        if (!selectedFile) {
          throw new Error('Pehle apni gift receiving video file select karein.');
        }

        // Step 1: Always shrink/compress large videos on the user's device first (saves Firebase quota)
        setStage('compressing');
        const compressed = await compressVideoForUpload(selectedFile, {
          maxDimension: 480,
          videoBitsPerSecond: 420_000,
          audioBitsPerSecond: 48_000,
          maxDurationSeconds: 60,
          onProgress: (pct) => setProgress(pct),
        });
        setCompressionInfo(compressed);

        // Step 2: Upload the tiny compressed video with 1-year browser caching
        setStage('uploading');
        setProgress(0);
        finalUrl = await uploadAuctionWinnerVideoFile({
          auctionId: auction.id,
          file: compressed.file,
          onProgress: (pct) => setProgress(pct),
        });
        finalType = 'storage';
      } else {
        if (!/^https?:\/\/.+/i.test(finalUrl)) {
          throw new Error('Valid video link likhein (https://youtube.com/... ya Google Drive / MP4 link).');
        }
      }

      setStage('saving');
      await saveAuctionWinnerVideo({
        auction,
        rank,
        prizeTitle,
        prizeImageUrl,
        winnerName,
        winningBidAmount,
        videoUrl: finalUrl,
        videoType: finalType,
        caption,
      });

      onUploaded();
      onClose();
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Video upload nahi ho saki.';
      setErr(msg);
      if (mode === 'file' && /Paste Link|Paste Video Link/i.test(msg)) {
        setMode('link');
      }
    } finally {
      setStage('idle');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[130] flex items-center justify-center p-3 sm:p-5 bg-slate-950/85 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label="Upload Gift Receiving Video"
    >
      <div className="relative w-full max-w-md rounded-2xl bg-[#0B1221] border border-amber-400/50 shadow-2xl p-4 sm:p-5 space-y-3.5">
        <button
          type="button"
          onClick={onClose}
          disabled={isBusy}
          aria-label="Close Video Upload Modal"
          className="absolute top-3 right-3 w-8 h-8 rounded-full bg-slate-900 hover:bg-slate-800 border border-white/10 text-slate-300 flex items-center justify-center cursor-pointer disabled:opacity-40"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="space-y-1 pr-8">
          <p className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-amber-300">
            <Video className="w-3.5 h-3.5" /> Winner Proof Video
          </p>
          <h3 className="text-base font-black text-white leading-snug">
            Gift Receiving Video Upload Karein
          </h3>
          <p className="text-[11px] text-slate-300 leading-snug">
            Badi se badi video select karein — app khud usay <strong className="text-emerald-300">auto-compress (chhota)</strong> karke upload karegi taake data aur space bachay!
          </p>
        </div>

        {/* Mode Switch */}
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#020617] border border-white/10 text-xs">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => {
              setMode('file');
              setErr(null);
            }}
            className={`py-2 px-2 rounded-lg font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition ${
              mode === 'file'
                ? 'bg-amber-400 text-[#020617]'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Upload className="w-3.5 h-3.5" /> Upload File
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => {
              setMode('link');
              setErr(null);
            }}
            className={`py-2 px-2 rounded-lg font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition ${
              mode === 'link'
                ? 'bg-emerald-400 text-[#020617]'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Link2 className="w-3.5 h-3.5" /> Paste Link
          </button>
        </div>

        {mode === 'file' ? (
          <div className="space-y-2">
            <label className="flex flex-col items-center justify-center gap-2 p-4 rounded-xl border-2 border-dashed border-amber-400/40 bg-[#020617] hover:border-amber-300/70 cursor-pointer text-center transition">
              <Video className="w-7 h-7 text-amber-300" />
              {selectedFile ? (
                <div className="space-y-0.5">
                  <p className="text-xs font-bold text-emerald-300 break-all">
                    {selectedFile.name}
                  </p>
                  <p className="text-[10px] text-slate-400">
                    Original: {formatBytesCompact(selectedFile.size)} • Upload par auto-compress hogi
                  </p>
                </div>
              ) : (
                <div className="space-y-1">
                  <p className="text-xs font-bold text-white">Koi Bhi Video Select Karein</p>
                  <p className="text-[10px] text-emerald-300 font-semibold inline-flex items-center gap-1">
                    <Sparkles className="w-3 h-3" /> Auto-Compress 480p • Ultra-Low Space (Max 60s)
                  </p>
                </div>
              )}
              <input
                type="file"
                accept="video/*"
                className="hidden"
                disabled={isBusy}
                onChange={(e) => {
                  const file = e.target.files?.[0] || null;
                  setSelectedFile(file);
                  setCompressionInfo(null);
                  setErr(null);
                }}
              />
            </label>

            {compressionInfo && (
              <div className="rounded-lg bg-emerald-500/15 border border-emerald-400/40 px-2.5 py-2 text-[11px] text-emerald-200 flex items-center justify-between gap-2">
                <span className="font-bold">
                  {compressionInfo.wasCompressed
                    ? `Shrunk: ${formatBytesCompact(compressionInfo.originalSizeBytes)} → ${formatBytesCompact(compressionInfo.compressedSizeBytes)}`
                    : `Ready: ${formatBytesCompact(compressionInfo.compressedSizeBytes)}`}
                </span>
                {compressionInfo.savedPercent > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-400 text-[#020617] text-[10px] font-black whitespace-nowrap">
                    -{compressionInfo.savedPercent}% Size
                  </span>
                )}
              </div>
            )}

            {isBusy && (
              <div className="space-y-1">
                <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      stage === 'compressing'
                        ? 'bg-gradient-to-r from-purple-400 to-amber-400'
                        : 'bg-gradient-to-r from-amber-400 to-emerald-400'
                    }`}
                    style={{ width: `${stage === 'saving' ? 100 : Math.max(4, progress)}%` }}
                  />
                </div>
                <p className="text-[10px] text-amber-200 font-mono text-right">
                  {stage === 'compressing'
                    ? `Compressing video... ${progress}%`
                    : stage === 'uploading'
                      ? `Uploading compressed video... ${progress}%`
                      : 'Saving to Winners History...'}
                </p>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold text-slate-200 block">
              YouTube / Google Drive / MP4 Video Link *
            </label>
            <input
              type="url"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              disabled={isBusy}
              placeholder="https://youtu.be/... ya https://drive.google.com/..."
              className="w-full h-10 px-3 rounded-xl bg-[#020617] border border-emerald-400/40 text-white text-xs outline-none focus:border-emerald-300"
            />
          </div>
        )}

        <div className="space-y-1.5">
          <label className="text-[11px] font-bold text-slate-200 block">
            Short Message (Optional)
          </label>
          <textarea
            rows={2}
            maxLength={300}
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            disabled={isBusy}
            placeholder="Shukriya Boss Social! Mera gift receive ho gaya hai..."
            className="w-full p-2.5 rounded-xl bg-[#020617] border border-white/15 text-white text-xs outline-none focus:border-amber-400 resize-none"
          />
        </div>

        {err && (
          <p className="text-[11px] font-semibold text-red-300 bg-red-500/10 border border-red-400/35 rounded-lg p-2">
            {err}
          </p>
        )}

        <div className="flex items-center gap-2 pt-1">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleSave()}
            className="flex-1 py-2.5 px-4 rounded-xl bg-gradient-to-r from-emerald-400 to-teal-300 hover:opacity-95 disabled:opacity-50 text-[#020617] text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            {isBusy ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />{' '}
                {stage === 'compressing'
                  ? 'Compressing...'
                  : stage === 'uploading'
                    ? 'Uploading...'
                    : 'Saving...'}
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4" /> Compress &amp; Upload Video
              </>
            )}
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            className="py-2.5 px-3.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-slate-200 text-xs font-bold cursor-pointer disabled:opacity-40"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};
