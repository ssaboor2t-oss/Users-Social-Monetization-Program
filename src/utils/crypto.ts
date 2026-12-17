export async function sha256String(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function sha256File(file: File | Blob): Promise<string> {
  const buffer = await file.arrayBuffer();
  const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export const TARGET_IMAGE_MAX_WIDTH = 800;
export const TARGET_IMAGE_QUALITY = 0.68;
export const TARGET_IMAGE_MAX_BYTES = 70 * 1024; // ~45-75 KB strict ceiling for Firebase free-tier protection

export function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return dataUrl.length;
  const base64 = dataUrl.slice(commaIdx + 1);
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

function encodeDrawableUnderLimit(
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  startMaxWidth: number,
  startQuality: number,
  maxBytes: number,
  forceMimeType: 'auto' | 'image/jpeg' = 'auto'
): string {
  const safeMaxW = Math.min(TARGET_IMAGE_MAX_WIDTH, Math.max(240, startMaxWidth));
  const maxHeightCap = Math.round(safeMaxW * 1.85);

  const widthScales = [1, 0.78, 0.6, 0.45, 0.34, 0.25];
  const qualitySteps = [startQuality, 0.56, 0.44, 0.32, 0.22];

  let bestOutput = '';

  for (const wFactor of widthScales) {
    const capW = Math.max(180, Math.round(safeMaxW * wFactor));
    const capH = Math.max(180, Math.round(maxHeightCap * wFactor));
    const scale = Math.min(1, capW / Math.max(1, srcWidth), capH / Math.max(1, srcHeight));
    const width = Math.max(1, Math.round(srcWidth * scale));
    const height = Math.max(1, Math.round(srcHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      canvas.width = 0;
      canvas.height = 0;
      continue;
    }

    try {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      if (forceMimeType === 'image/jpeg') {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
      }
      ctx.drawImage(source, 0, 0, width, height);

      let preferredMime: 'image/webp' | 'image/jpeg' = 'image/jpeg';
      let initialProbe = '';
      if (forceMimeType !== 'image/jpeg') {
        initialProbe = canvas.toDataURL('image/webp', startQuality);
        preferredMime = initialProbe.startsWith('data:image/webp') ? 'image/webp' : 'image/jpeg';
      }

      for (const q of qualitySteps) {
        const candidate =
          q === startQuality && preferredMime === 'image/webp' && initialProbe
            ? initialProbe
            : canvas.toDataURL(preferredMime, q);
        bestOutput = candidate;
        if (estimateDataUrlBytes(candidate) <= maxBytes) {
          return candidate;
        }
      }
    } finally {
      // Immediately free GPU/Canvas backing buffer on budget Android devices
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  return bestOutput;
}

export async function fileToCompressedDataUrl(
  file: File,
  maxWidth = TARGET_IMAGE_MAX_WIDTH,
  quality = TARGET_IMAGE_QUALITY,
  maxBytes = TARGET_IMAGE_MAX_BYTES,
  forceMimeType: 'auto' | 'image/jpeg' = 'auto'
): Promise<string> {
  if (file.type && !file.type.startsWith('image/')) {
    throw new Error('Please select a valid image screenshot (JPG, PNG, or WebP).');
  }

  const effectiveMaxWidth = Math.min(TARGET_IMAGE_MAX_WIDTH, maxWidth);
  const effectiveMaxBytes = Math.min(TARGET_IMAGE_MAX_BYTES, maxBytes);

  // 1. Prefer low-memory downsampled decoding via createImageBitmap when supported
  if (typeof createImageBitmap === 'function') {
    let bitmap: ImageBitmap | null = null;
    try {
      try {
        bitmap = await createImageBitmap(file, {
          resizeWidth: effectiveMaxWidth,
          resizeQuality: 'high',
        });
      } catch {
        bitmap = await createImageBitmap(file);
      }
      const compressed = encodeDrawableUnderLimit(
        bitmap,
        bitmap.width || effectiveMaxWidth,
        bitmap.height || effectiveMaxWidth,
        effectiveMaxWidth,
        quality,
        effectiveMaxBytes,
        forceMimeType
      );
      if (compressed) return compressed;
    } catch {
      // Fallback cleanly to ObjectURL + HTMLImageElement below
    } finally {
      try {
        bitmap?.close();
      } catch {
        // ignore
      }
    }
  }

  // 2. Fallback: ObjectURL + async Image decode with guaranteed revokeObjectURL cleanup
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.decoding = 'async';
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(new Error('Image decode nahi ho saki. Naya gallery screenshot select karein.'));
      el.src = objectUrl;
    });

    const compressed = encodeDrawableUnderLimit(
      img,
      img.naturalWidth || img.width || effectiveMaxWidth,
      img.naturalHeight || img.height || effectiveMaxWidth,
      effectiveMaxWidth,
      quality,
      effectiveMaxBytes,
      forceMimeType
    );
    img.src = '';
    if (!compressed) {
      throw new Error('Image compress nahi ho saki. Dobara koshish karein.');
    }
    return compressed;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function formatPkr(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `Rs. ${safe.toLocaleString('en-PK', {
    minimumFractionDigits: safe % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatPkrFixed(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `Rs. ${safe.toLocaleString('en-PK', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function roundPkr(value: number): number {
  return Math.round(value * 100) / 100;
}

export function formatCountdownHhMmSs(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function formatSecondsMmSs(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function currentPktDateString(nowMillis: number = Date.now()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(nowMillis));
}

export function formatCnicIfPossible(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 13) {
    return `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12, 13)}`;
  }
  return raw.trim();
}

export function safeStr(val: unknown, fallback = ''): string {
  if (typeof val === 'string') return val;
  if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  if (typeof val === 'boolean') return String(val);
  return fallback;
}

export function safeNum(val: unknown, fallback = 0): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : fallback;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return fallback;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

