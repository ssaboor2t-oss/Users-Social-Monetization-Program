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

export const TARGET_IMAGE_MAX_WIDTH = 900;
export const TARGET_IMAGE_QUALITY = 0.72;
export const TARGET_IMAGE_MAX_BYTES = 120 * 1024; // 120 KB strict ceiling

export function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return dataUrl.length;
  const base64 = dataUrl.slice(commaIdx + 1);
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

function encodeCanvasUnderLimit(
  img: HTMLImageElement,
  startMaxWidth: number,
  startQuality: number,
  maxBytes: number
): string {
  const srcWidth = img.naturalWidth || img.width || startMaxWidth;
  const srcHeight = img.naturalHeight || img.height || startMaxWidth;
  const maxHeightCap = Math.round(startMaxWidth * 1.85);

  const widthScales = [1, 0.8, 0.65, 0.5];
  const qualitySteps = [startQuality, 0.52, 0.4, 0.3];

  let bestOutput = '';

  for (const wFactor of widthScales) {
    const capW = Math.max(240, Math.round(startMaxWidth * wFactor));
    const capH = Math.max(240, Math.round(maxHeightCap * wFactor));
    const scale = Math.min(1, capW / Math.max(1, srcWidth), capH / Math.max(1, srcHeight));
    const width = Math.max(1, Math.round(srcWidth * scale));
    const height = Math.max(1, Math.round(srcHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);

    // Prefer WebP first for smallest size; fallback to JPEG if browser lacks WebP encoding
    const webpProbe = canvas.toDataURL('image/webp', startQuality);
    const preferredMime = webpProbe.startsWith('data:image/webp') ? 'image/webp' : 'image/jpeg';

    for (const q of qualitySteps) {
      const candidate =
        q === startQuality && preferredMime === 'image/webp'
          ? webpProbe
          : canvas.toDataURL(preferredMime, q);
      bestOutput = candidate;
      if (candidate.length <= maxBytes && estimateDataUrlBytes(candidate) <= maxBytes) {
        return candidate;
      }
    }
  }

  return bestOutput;
}

export function fileToCompressedDataUrl(
  file: File,
  maxWidth = TARGET_IMAGE_MAX_WIDTH,
  quality = TARGET_IMAGE_QUALITY,
  maxBytes = TARGET_IMAGE_MAX_BYTES
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!result.startsWith('data:image/')) {
        reject(new Error('Please select a valid image screenshot (JPG, PNG, or WebP).'));
        return;
      }
      const img = new Image();
      img.onerror = () =>
        reject(new Error('Image decode nahi ho saki. Naya gallery screenshot select karein.'));
      img.onload = () => {
        const compressed = encodeCanvasUnderLimit(img, maxWidth, quality, maxBytes);
        if (!compressed) {
          reject(new Error('Image compress nahi ho saki. Dobara koshish karein.'));
          return;
        }
        resolve(compressed);
      };
      img.src = result;
    };
    reader.readAsDataURL(file);
  });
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

