"use client";

/**
 * PWA install + service worker registration, captured as early as possible.
 * `beforeinstallprompt` fires once per page load, so it is stored in a module-level store
 * that any component can subscribe to via `useInstallState()` (components/public/app/hooks.ts).
 */

export type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
};

export type InstallPlatform = "android" | "ios-safari" | "ios-other" | "desktop" | "other";

export type InstallState = {
  /** Running as an installed app (display-mode standalone / iOS navigator.standalone). */
  standalone: boolean;
  /** A native install prompt is available (Chromium: Android/desktop). */
  canPrompt: boolean;
  platform: InstallPlatform;
  /** The user accepted the native prompt in this session (app installed, still in the browser tab). */
  justInstalled: boolean;
  serviceWorkerReady: boolean;
};

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let state: InstallState = {
  standalone: false,
  canPrompt: false,
  platform: "other",
  justInstalled: false,
  serviceWorkerReady: false,
};
const listeners = new Set<() => void>();
let initialized = false;

function emit(patch: Partial<InstallState>) {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

export function detectPlatform(): InstallPlatform {
  if (typeof navigator === "undefined") return "other";
  const ua = navigator.userAgent;
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  if (isIOS) {
    return /CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(ua) ? "ios-other" : "ios-safari";
  }

  if (/Android/i.test(ua)) return "android";
  if (window.matchMedia("(pointer: fine)").matches) return "desktop";
  return "other";
}

export function isStandaloneMode() {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone)
  );
}

/** Idempotent. Called from <AppBoot/> in the root layout. */
export function initInstall() {
  if (initialized || typeof window === "undefined") return;
  initialized = true;

  emit({ standalone: isStandaloneMode(), platform: detectPlatform() });

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    emit({ canPrompt: true });
  });

  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    emit({ canPrompt: false, justInstalled: true });
  });

  window.matchMedia("(display-mode: standalone)").addEventListener("change", () => {
    emit({ standalone: isStandaloneMode() });
  });

  if ("serviceWorker" in navigator && !window.location.pathname.startsWith("/admin")) {
    void navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then(() => navigator.serviceWorker.ready)
      .then(() => emit({ serviceWorkerReady: true }))
      .catch(() => emit({ serviceWorkerReady: false }));
  }
}

export function getInstallState() {
  return state;
}

export function subscribeInstall(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Shows the native prompt. Resolves "unavailable" when there is none (iOS, Firefox, already installed). */
export async function promptInstall(): Promise<"accepted" | "dismissed" | "unavailable"> {
  if (!deferredPrompt) return "unavailable";
  const promptEvent = deferredPrompt;
  await promptEvent.prompt();
  const choice = await promptEvent.userChoice;
  deferredPrompt = null;
  emit({ canPrompt: false, justInstalled: choice.outcome === "accepted" });
  return choice.outcome;
}
