/** Thin wrapper around the `window.MizanAndroid` object injected by the Android app. */
export interface AndroidState {
  date: string;
  prayed: string[];
  socialUsedSec: number;
  socialLimitSec: number;
}

interface MizanAndroid {
  syncDay(json: string): void;
  getState(): string;
  openSettings(): void;
}

function bridge(): MizanAndroid | null {
  if (typeof window === 'undefined') return null;
  return (window as unknown as { MizanAndroid?: MizanAndroid }).MizanAndroid ?? null;
}

/** True only when the page is running inside the Mizan Android WebView shell. */
export function isAndroidShell(): boolean {
  return bridge() !== null;
}

export function readAndroidState(): AndroidState | null {
  try {
    const raw = bridge()?.getState();
    return raw ? (JSON.parse(raw) as AndroidState) : null;
  } catch {
    return null;
  }
}

export function syncDayToAndroid(json: string): void {
  bridge()?.syncDay(json);
}

export function openAndroidSettings(): void {
  bridge()?.openSettings();
}
