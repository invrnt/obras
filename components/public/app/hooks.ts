"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import { getInstallState, initInstall, subscribeInstall, type InstallState } from "@/lib/client/install";
import { STORAGE_KEY_PREFIX } from "@/lib/constants";

const SERVER_INSTALL_STATE: InstallState = {
  standalone: false,
  canPrompt: false,
  platform: "other",
  justInstalled: false,
  serviceWorkerReady: false,
};

export function useInstallState(): InstallState {
  useEffect(() => initInstall(), []);
  return useSyncExternalStore(subscribeInstall, getInstallState, () => SERVER_INSTALL_STATE);
}

export function useOnline() {
  return useSyncExternalStore(
    (listener) => {
      window.addEventListener("online", listener);
      window.addEventListener("offline", listener);
      return () => {
        window.removeEventListener("online", listener);
        window.removeEventListener("offline", listener);
      };
    },
    () => navigator.onLine,
    () => true,
  );
}

function safeRead<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      // Legacy values were stored as raw strings (e.g. the selected actor id).
      return (typeof fallback === "string" ? raw : fallback) as T;
    }
  } catch {
    return fallback;
  }
}

function safeWrite(key: string, value: unknown) {
  try {
    if (value === undefined || value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // private mode / quota: ignore
  }
}

/** JSON value in localStorage under `${STORAGE_KEY_PREFIX}:${key}`. Hydrates after mount (SSR-safe). */
export function useStoredState<T>(key: string, fallback: T) {
  const fullKey = `${STORAGE_KEY_PREFIX}:${key}`;
  const [value, setValue] = useState<T>(fallback);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setValue(safeRead(fullKey, fallback));
    setHydrated(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fullKey]);

  const update = useCallback(
    (next: T | ((current: T) => T)) => {
      setValue((current) => {
        const resolved = typeof next === "function" ? (next as (current: T) => T)(current) : next;
        safeWrite(fullKey, resolved);
        return resolved;
      });
    },
    [fullKey],
  );

  return [value, update, hydrated] as const;
}

export type ReadingTheme = "light" | "sepia" | "dark";
export type HighlightColor = "gold" | "blue" | "green" | "pink";

export type ReadingPrefs = {
  /** 1..5, 3 = default (18px script text). */
  size: 1 | 2 | 3 | 4 | 5;
  theme: ReadingTheme;
  keepAwake: boolean;
  showDirections: boolean;
  dimOthers: boolean;
  highlight: HighlightColor;
};

export const DEFAULT_READING_PREFS: ReadingPrefs = {
  size: 3,
  theme: "light",
  keepAwake: true,
  showDirections: true,
  dimOthers: false,
  highlight: "gold",
};

export function useReadingPrefs() {
  const [stored, setStored, hydrated] = useStoredState<Partial<ReadingPrefs>>("reading", DEFAULT_READING_PREFS);
  const prefs: ReadingPrefs = { ...DEFAULT_READING_PREFS, ...stored };
  const setPrefs = useCallback(
    (patch: Partial<ReadingPrefs>) => setStored((current) => ({ ...DEFAULT_READING_PREFS, ...current, ...patch })),
    [setStored],
  );
  return { prefs, setPrefs, hydrated };
}

/** Screen Wake Lock while `enabled` and the page is visible. */
export function useWakeLock(enabled: boolean) {
  useEffect(() => {
    if (!enabled || !("wakeLock" in navigator)) return;
    let sentinel: WakeLockSentinel | null = null;
    let cancelled = false;

    const acquire = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        sentinel = await navigator.wakeLock.request("screen");
        if (cancelled) void sentinel.release();
      } catch {
        // denied / unsupported: ignore
      }
    };

    void acquire();
    const onVisibility = () => {
      if (document.visibilityState === "visible") void acquire();
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibility);
      void sentinel?.release().catch(() => undefined);
    };
  }, [enabled]);
}
