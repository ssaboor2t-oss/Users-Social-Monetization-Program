export type AlertSoundVariant = 'message' | 'deal' | 'win';

let sharedAudioCtx: AudioContext | null = null;
let unlockListenerRegistered = false;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    try {
      sharedAudioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  return sharedAudioCtx;
}

export function registerNotificationAudioUnlock(): void {
  if (typeof window === 'undefined' || unlockListenerRegistered) return;
  unlockListenerRegistered = true;

  const unlock = () => {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
  };

  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('touchstart', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
  window.addEventListener('click', unlock, { passive: true });
}

export function playAlertSound(variant: AlertSoundVariant = 'message'): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;
    const notes =
      variant === 'win'
        ? [523.25, 659.25, 783.99, 1046.5]
        : variant === 'deal'
          ? [659.25, 880, 1174.66]
          : [880, 1174.66];

    notes.forEach((freq, idx) => {
      const startAt = now + idx * 0.085;
      const dur = idx === notes.length - 1 ? 0.22 : 0.11;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = variant === 'win' ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, startAt);
      gain.gain.setValueAtTime(0.0001, startAt);
      gain.gain.linearRampToValueAtTime(0.08, startAt + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, startAt + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(startAt);
      osc.stop(startAt + dur + 0.02);
    });
  } catch {
    // Ignore Web Audio / autoplay restrictions
  }
}

export function triggerAlertVibration(pattern: number[] = [180, 80, 180]): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore unsupported vibration API
  }
}

export function triggerRealtimeAlert(variant: AlertSoundVariant = 'message'): void {
  playAlertSound(variant);
  triggerAlertVibration([180, 80, 180]);
}
