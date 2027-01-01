/** Thin wrapper around the `window.MizanAndroid` object injected by the Android app. */
export interface AndroidDialogue {
  line: string;
  followUp: string;
  action: string;
}

export interface AndroidPrayerConfig {
  lat: number;
  lng: number;
  method: number;
  cityName: string;
  globalOffsetMin: number;
  offsets: Record<string, number>;
}

export interface AndroidState {
  date: string;
  prayed: string[];
  socialUsedSec: number;
  socialLimitSec: number;
  wakeMin?: number;
  wakeEnabled?: boolean;
  prayers?: Record<string, number>;
  prayerSource?: string;
  prayerUpdatedAt?: number;
  prayerCity?: string;
  prayerConfig?: AndroidPrayerConfig;
  prayerLock?: boolean;
  distractionWindow?: {
    enabled: boolean;
    startMinute: number;
    durationMinutes: number;
  };
  ritual?: {
    enabled: boolean;
    seconds: number;
    startAction: string;
  };
  dialogue?: AndroidDialogue;
}

export interface AndroidPrayerDay {
  date: string;
  times: Record<string, number>;
}

export interface AndroidPrayerTimes {
  source: string;
  updatedAt: number;
  city: string;
  today: AndroidPrayerDay;
  tomorrow: AndroidPrayerDay;
}

interface MizanAndroid {
  syncDay(json: string): void;
  getState(): string;
  getPrayerTimes?(): string;
  refreshPrayers?(): void;
  provisionPairing?(pairingCode: string, label?: string): boolean;
  getMobileSyncStatus?(): string;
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

/** Today's + tomorrow's cached official prayer times stored on the phone. */
export function readAndroidPrayerTimes(): AndroidPrayerTimes | null {
  try {
    const raw = bridge()?.getPrayerTimes?.();
    return raw ? (JSON.parse(raw) as AndroidPrayerTimes) : null;
  } catch {
    return null;
  }
}

/** Asks the Android shell to re-fetch official prayer times from Aladhan now. */
export function refreshAndroidPrayers(): void {
  bridge()?.refreshPrayers?.();
}

export function syncDayToAndroid(json: string): void {
  bridge()?.syncDay(json);
}

export function openAndroidSettings(): void {
  bridge()?.openSettings();
}
