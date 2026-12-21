/**
 * Client-side video compressor using offscreen <video> + <canvas> + MediaRecorder.
 * Shrinks large phone/camera videos down to compact 480p clips (~420 kbps video + 48 kbps audio)
 * before uploading to Firebase Storage so storage & bandwidth quotas stay minimal.
 */

export interface CompressedVideoResult {
  file: File;
  originalSizeBytes: number;
  compressedSizeBytes: number;
  savedPercent: number;
  width: number;
  height: number;
  durationSeconds: number;
  wasCompressed: boolean;
  wasTrimmed: boolean;
}

export interface CompressVideoOptions {
  /** Maximum dimension on the longest side in pixels (default: 480). */
  maxDimension?: number;
  /** Target video bitrate in bits per second (default: 420_000 ≈ 420 kbps). */
  videoBitsPerSecond?: number;
  /** Target audio bitrate in bits per second (default: 48_000 ≈ 48 kbps). */
  audioBitsPerSecond?: number;
  /** Maximum output duration in seconds (default: 60). */
  maxDurationSeconds?: number;
  /** Skip re-encoding if file is already smaller than this threshold (default: 2.2 MB). */
  skipIfSmallerThanBytes?: number;
  /** Progress callback (0 - 100). */
  onProgress?: (pct: number) => void;
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function pickSupportedMimeType(): { mimeType: string; ext: string } {
  if (typeof MediaRecorder === 'undefined') {
    return { mimeType: '', ext: 'webm' };
  }
  const candidates: Array<{ mimeType: string; ext: string }> = [
    { mimeType: 'video/webm;codecs=vp9,opus', ext: 'webm' },
    { mimeType: 'video/webm;codecs=vp8,opus', ext: 'webm' },
    { mimeType: 'video/webm;codecs=vp9', ext: 'webm' },
    { mimeType: 'video/webm;codecs=vp8', ext: 'webm' },
    { mimeType: 'video/webm', ext: 'webm' },
    { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4' },
    { mimeType: 'video/mp4', ext: 'mp4' },
  ];
  for (const c of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(c.mimeType)) {
        return c;
      }
    } catch {
      // ignore unsupported checks
    }
  }
  return { mimeType: '', ext: 'webm' };
}

function computeTargetSize(
  srcWidth: number,
  srcHeight: number,
  maxDimension: number
): { width: number; height: number } {
  const safeW = Math.max(2, srcWidth || 480);
  const safeH = Math.max(2, srcHeight || 480);
  const longest = Math.max(safeW, safeH);
  const scale = longest > maxDimension ? maxDimension / longest : 1;
  // Keep dimensions even for encoder compatibility
  const w = Math.max(2, Math.floor((safeW * scale) / 2) * 2);
  const h = Math.max(2, Math.floor((safeH * scale) / 2) * 2);
  return { width: w, height: h };
}

function getBaseFileName(name: string): string {
  const trimmed = (name || 'winner_video').trim();
  const dot = trimmed.lastIndexOf('.');
  const stem = dot > 0 ? trimmed.slice(0, dot) : trimmed;
  return stem.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) || 'winner_video';
}

export async function compressVideoForUpload(
  inputFile: File,
  options: CompressVideoOptions = {}
): Promise<CompressedVideoResult> {
  const maxDimension = options.maxDimension ?? 480;
  const videoBitsPerSecond = options.videoBitsPerSecond ?? 420_000;
  const audioBitsPerSecond = options.audioBitsPerSecond ?? 48_000;
  const maxDurationSeconds = options.maxDurationSeconds ?? 60;
  const skipIfSmallerThanBytes = options.skipIfSmallerThanBytes ?? Math.round(2.2 * 1024 * 1024);
  const onProgress = options.onProgress;

  if (!inputFile.type.startsWith('video/')) {
    throw new Error('Sirf video file (MP4, MOV, WebM) select karein.');
  }

  // Already tiny? Upload as-is to save user time and preserve original quality.
  if (inputFile.size <= skipIfSmallerThanBytes) {
    onProgress?.(100);
    return {
      file: inputFile,
      originalSizeBytes: inputFile.size,
      compressedSizeBytes: inputFile.size,
      savedPercent: 0,
      width: 0,
      height: 0,
      durationSeconds: 0,
      wasCompressed: false,
      wasTrimmed: false,
    };
  }

  const canRecord =
    typeof window !== 'undefined' &&
    typeof document !== 'undefined' &&
    typeof MediaRecorder !== 'undefined' &&
    typeof HTMLCanvasElement !== 'undefined' &&
    typeof HTMLCanvasElement.prototype.captureStream === 'function';

  if (!canRecord) {
    if (inputFile.size <= 12 * 1024 * 1024) {
      onProgress?.(100);
      return {
        file: inputFile,
        originalSizeBytes: inputFile.size,
        compressedSizeBytes: inputFile.size,
        savedPercent: 0,
        width: 0,
        height: 0,
        durationSeconds: 0,
        wasCompressed: false,
        wasTrimmed: false,
      };
    }
    throw new Error(
      'Is browser mein automatic compression available nahi hai. Chhoti video select karein ya "Paste Link" tab se YouTube / Drive link paste karein.'
    );
  }

  const objectUrl = URL.createObjectURL(inputFile);
  const video = document.createElement('video');
  video.preload = 'auto';
  video.playsInline = true;
  video.crossOrigin = 'anonymous';
  video.src = objectUrl;
  // Route audio through AudioContext (when supported) so speaker stays silent while recording
  video.muted = false;
  video.volume = 1;

  let audioCtx: AudioContext | null = null;
  let drawTimer: number | null = null;
  let finished = false;

  const cleanup = () => {
    finished = true;
    if (drawTimer !== null) {
      window.clearInterval(drawTimer);
      drawTimer = null;
    }
    try {
      video.pause();
      video.removeAttribute('src');
      video.load();
    } catch {
      // ignore video cleanup errors
    }
    if (audioCtx) {
      void audioCtx.close().catch(() => {});
      audioCtx = null;
    }
    URL.revokeObjectURL(objectUrl);
  };

  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        reject(new Error('Video load hone mein zyada waqt lag gaya. Dobara koshish karein.'));
      }, 20_000);
      video.onloadedmetadata = () => {
        window.clearTimeout(timeout);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(timeout);
        reject(new Error('Yeh video format is device par read nahi ho saka. MP4 file ya link try karein.'));
      };
    });

    const rawDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const effectiveDuration = rawDuration > 0 ? Math.min(rawDuration, maxDurationSeconds) : maxDurationSeconds;
    const wasTrimmed = rawDuration > maxDurationSeconds + 0.5;
    const { width, height } = computeTargetSize(video.videoWidth, video.videoHeight, maxDimension);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Video compress karne ke liye canvas available nahi hai.');
    }

    const canvasStream = canvas.captureStream(24);
    const combinedTracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];

    // Attach audio track silently through AudioContext so sound is kept without blasting speakers
    try {
      const AudioCtxCtor =
        window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtxCtor) {
        audioCtx = new AudioCtxCtor();
        const source = audioCtx.createMediaElementSource(video);
        const dest = audioCtx.createMediaStreamDestination();
        source.connect(dest);
        // Do NOT connect to audioCtx.destination so it stays silent during compression
        const audioTracks = dest.stream.getAudioTracks();
        if (audioTracks.length > 0) {
          combinedTracks.push(audioTracks[0]);
        }
      }
    } catch {
      // If AudioContext capture isn't allowed/available, proceed silently with video-only track
      video.muted = true;
    }

    const combinedStream = new MediaStream(combinedTracks);
    const { mimeType, ext } = pickSupportedMimeType();
    const recorderOptions: MediaRecorderOptions = {
      videoBitsPerSecond,
      audioBitsPerSecond,
      ...(mimeType ? { mimeType } : {}),
    };

    const recorder = new MediaRecorder(combinedStream, recorderOptions);
    const chunks: BlobPart[] = [];

    const blobPromise = new Promise<Blob>((resolve, reject) => {
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunks.push(ev.data);
        }
      };
      recorder.onerror = () => {
        reject(new Error('Video compression ke dauran error aa gaya. Link option use kar sakte hain.'));
      };
      recorder.onstop = () => {
        const finalType = mimeType || 'video/webm';
        resolve(new Blob(chunks, { type: finalType }));
      };
    });

    // Draw initial frame
    ctx.drawImage(video, 0, 0, width, height);
    recorder.start(250);

    try {
      await video.play();
    } catch {
      // Fallback for autoplay restriction: mute and retry
      video.muted = true;
      await video.play();
    }

    const stopRecordingSafely = () => {
      if (finished) return;
      finished = true;
      if (drawTimer !== null) {
        window.clearInterval(drawTimer);
        drawTimer = null;
      }
      try {
        video.pause();
      } catch {
        // ignore
      }
      if (recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // ignore
        }
      }
    };

    video.onended = () => {
      onProgress?.(98);
      stopRecordingSafely();
    };

    const startedAt = Date.now();
    // Safety timeout: never hang forever if a video stalls
    const hardStopMs = Math.max(25_000, Math.ceil((effectiveDuration + 10) * 1000));

    drawTimer = window.setInterval(() => {
      if (finished) return;
      try {
        ctx.drawImage(video, 0, 0, width, height);
      } catch {
        // ignore frame errors
      }
      const elapsedSec = video.currentTime || (Date.now() - startedAt) / 1000;
      const pct = Math.min(97, Math.max(1, Math.round((elapsedSec / effectiveDuration) * 100)));
      onProgress?.(pct);

      if (elapsedSec >= effectiveDuration || Date.now() - startedAt >= hardStopMs) {
        stopRecordingSafely();
      }
    }, Math.round(1000 / 24));

    const compressedBlob = await blobPromise;
    onProgress?.(100);

    if (!compressedBlob || compressedBlob.size === 0) {
      throw new Error('Compressed video empty bani. Dobara koshish karein ya Paste Link use karein.');
    }

    // If somehow the compressed file is larger than original and original is small enough, keep original
    if (compressedBlob.size >= inputFile.size && inputFile.size <= 15 * 1024 * 1024) {
      return {
        file: inputFile,
        originalSizeBytes: inputFile.size,
        compressedSizeBytes: inputFile.size,
        savedPercent: 0,
        width,
        height,
        durationSeconds: Math.round(effectiveDuration),
        wasCompressed: false,
        wasTrimmed: false,
      };
    }

    const outName = `${getBaseFileName(inputFile.name)}_compressed.${ext}`;
    const compressedFile = new File([compressedBlob], outName, {
      type: compressedBlob.type || `video/${ext}`,
      lastModified: Date.now(),
    });
    const savedPercent = Math.max(
      0,
      Math.round(((inputFile.size - compressedFile.size) / inputFile.size) * 100)
    );

    return {
      file: compressedFile,
      originalSizeBytes: inputFile.size,
      compressedSizeBytes: compressedFile.size,
      savedPercent,
      width,
      height,
      durationSeconds: Math.round(effectiveDuration),
      wasCompressed: true,
      wasTrimmed,
    };
  } finally {
    cleanup();
  }
}
