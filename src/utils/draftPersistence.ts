export function saveSessionDraft<T>(key: string, data: T): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    const serialized = JSON.stringify(data);
    if (serialized.length <= 250_000) {
      window.sessionStorage.setItem(key, serialized);
    }
  } catch {
    // Ignore storage quota or private mode restrictions
  }
}

export function loadSessionDraft<T>(key: string): T | null {
  if (typeof window === 'undefined' || !window.sessionStorage) return null;
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function clearSessionDraft(key: string): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Ignore
  }
}

export function saveSessionString(key: string, value: string | null): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    if (value === null) {
      window.sessionStorage.removeItem(key);
    } else {
      window.sessionStorage.setItem(key, value);
    }
  } catch {
    // Ignore
  }
}

export function loadSessionString(key: string): string | null {
  if (typeof window === 'undefined' || !window.sessionStorage) return null;
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}
