"use client";

/**
 * Local-first storage for plays on the phone. CONTRACT — signatures are fixed.
 * - IndexedDB database "ensayo-obras" (version 1), object store "plays" keyed by slug, holding StoredPlay.
 * - Pages and media live in the service worker caches (public/sw.js); helpers here talk to it via postMessage.
 */
import { extractPlayMediaUrls } from "@/lib/play-offline-assets";
import type { PublicPlayDetail, PublicPlaySummary } from "@/lib/types";

export type StoredPlay = {
  slug: string;
  play: PublicPlayDetail;
  /** The copy that `play` replaced, kept to show "what changed" until the user dismisses it. */
  previous: PublicPlayDetail | null;
  savedAt: number;
  /** Every URL warmed into the SW cache for this play (pages + media). */
  cachedUrls: string[];
  /** All cachedUrls were stored successfully. */
  complete: boolean;
  /** Approx. bytes of the cached media + json (sum of Content-Length / blob sizes), 0 if unknown. */
  bytes: number;
};

export type RemotePlayResult =
  | { status: "ok"; play: PublicPlayDetail }
  | { status: "gone" } // 404: unpublished/hidden/deleted
  | { status: "offline" }; // network error or 5xx

const DB_NAME = "ensayo-obras";
const DB_VERSION = 1;
const STORE = "plays";
const WARM_TIMEOUT_MS = 120_000;
const SW_READY_TIMEOUT_MS = 10_000;

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") {
    return Promise.resolve(null);
  }

  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase | null>((resolve) => {
      let request: IDBOpenDBRequest;

      try {
        request = indexedDB.open(DB_NAME, DB_VERSION);
      } catch {
        resolve(null);
        return;
      }

      request.onupgradeneeded = () => {
        const db = request.result;

        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: "slug" });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        db.onclose = () => {
          dbPromise = null;
        };
        resolve(db);
      };
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    }).then((db) => {
      if (!db) {
        dbPromise = null;
      }

      return db;
    });
  }

  return dbPromise;
}

async function withStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest | null,
  fallback: T,
): Promise<T> {
  const db = await openDb();

  if (!db) {
    return fallback;
  }

  return new Promise<T>((resolve) => {
    try {
      const tx = db.transaction(STORE, mode);
      const request = run(tx.objectStore(STORE));
      let result: T = fallback;

      if (request) {
        request.onsuccess = () => {
          result = (request.result as T | undefined) ?? fallback;
        };
      }

      tx.oncomplete = () => resolve(mode === "readonly" ? result : fallback);
      tx.onerror = () => resolve(fallback);
      tx.onabort = () => resolve(fallback);
    } catch {
      resolve(fallback);
    }
  });
}

function isStoredPlay(value: unknown): value is StoredPlay {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as StoredPlay).slug === "string" &&
    typeof (value as StoredPlay).play === "object" &&
    (value as StoredPlay).play !== null
  );
}

export async function getStoredPlay(slug: string): Promise<StoredPlay | null> {
  const value = await withStore<unknown>("readonly", (store) => store.get(slug), null);
  return isStoredPlay(value) ? value : null;
}

export async function listStoredPlays(): Promise<StoredPlay[]> {
  const value = await withStore<unknown>("readonly", (store) => store.getAll(), []);
  return Array.isArray(value) ? value.filter(isStoredPlay) : [];
}

export async function putStoredPlay(record: StoredPlay): Promise<void> {
  await withStore<undefined>("readwrite", (store) => store.put(record), undefined);
}

export async function deleteStoredPlay(slug: string): Promise<void> {
  await withStore<undefined>("readwrite", (store) => store.delete(slug), undefined);
}

/** ["/", "/obras", `/obras/${slug}`, ...media urls from the markdown] (absolute-path strings, de-duplicated). */
export function playCacheUrls(play: PublicPlayDetail): string[] {
  const urls = ["/", "/obras", `/obras/${encodeURIComponent(play.slug)}`, ...extractPlayMediaUrls(play.markdown)];
  return [...new Set(urls.filter((url) => url.trim().length > 0))];
}

/** Resolves to absolute http(s) URLs (relative ones against this origin); never /api or /admin. */
function normalizeUrls(urls: string[]): string[] {
  if (typeof window === "undefined") {
    return [];
  }

  const out = new Set<string>();

  for (const raw of urls) {
    try {
      const url = new URL(raw, window.location.origin);

      if (url.protocol !== "http:" && url.protocol !== "https:") {
        continue;
      }

      if (
        url.origin === window.location.origin &&
        (url.pathname.startsWith("/api/") || url.pathname.startsWith("/admin"))
      ) {
        continue;
      }

      url.hash = "";
      out.add(url.toString());
    } catch {
      // ignore malformed urls
    }
  }

  return [...out];
}

async function getActiveWorker(): Promise<ServiceWorker | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return null;
  }

  try {
    const registration = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), SW_READY_TIMEOUT_MS)),
    ]);

    if (!registration) {
      return null;
    }

    return navigator.serviceWorker.controller ?? registration.active ?? null;
  } catch {
    return null;
  }
}

type SwReply =
  | { type: "progress"; done: number; total: number; url: string; ok: boolean; bytes: number }
  | { type: "done"; ok: boolean; bytes?: number };

function postToWorker(
  worker: ServiceWorker,
  message: { type: string; urls: string[] },
  onProgress?: (reply: Extract<SwReply, { type: "progress" }>) => void,
): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const channel = new MessageChannel();
    let settled = false;

    const finish = (error: Error | null, bytes = 0) => {
      if (settled) {
        return;
      }

      settled = true;
      window.clearTimeout(timeout);
      channel.port1.onmessage = null;
      channel.port1.close();

      if (error) {
        reject(error);
      } else {
        resolve(bytes);
      }
    };

    const timeout = window.setTimeout(() => finish(new Error("cache-timeout")), WARM_TIMEOUT_MS);

    channel.port1.onmessage = (event: MessageEvent<SwReply | null>) => {
      const data = event.data;

      if (!data || typeof data !== "object") {
        return;
      }

      if (data.type === "progress") {
        onProgress?.(data);
        return;
      }

      if (data.type === "done") {
        if (data.ok) {
          finish(null, typeof data.bytes === "number" ? data.bytes : 0);
        } else {
          finish(new Error("cache-failed"));
        }
      }
    };

    try {
      worker.postMessage(message, [channel.port2]);
    } catch {
      finish(new Error("service-worker-unavailable"));
    }
  });
}

/**
 * Asks the SW to fetch+cache the urls (message {type:"warm-cache", urls}); reports progress per url.
 * Resolves with the total bytes cached. Rejects if the SW is unavailable or any url failed.
 */
export async function warmCache(urls: string[], onProgress?: (done: number, total: number) => void): Promise<number> {
  const normalized = normalizeUrls(urls);

  if (normalized.length === 0) {
    onProgress?.(0, 0);
    return 0;
  }

  const worker = await getActiveWorker();

  if (!worker) {
    throw new Error("service-worker-unavailable");
  }

  onProgress?.(0, normalized.length);

  return postToWorker(worker, { type: "warm-cache", urls: normalized }, (reply) => {
    onProgress?.(reply.done, reply.total);
  });
}

/** Removes the urls from every SW cache (message {type:"clear-cache", urls}). */
export async function clearCachedUrls(urls: string[]): Promise<void> {
  const normalized = normalizeUrls(urls);

  if (normalized.length === 0) {
    return;
  }

  const worker = await getActiveWorker();

  if (worker) {
    try {
      await postToWorker(worker, { type: "clear-cache", urls: normalized });
      return;
    } catch {
      // fall through to the direct Cache API
    }
  }

  // Fallback: the Cache API is also reachable from the page.
  if (typeof caches === "undefined") {
    return;
  }

  try {
    const keys = await caches.keys();
    await Promise.all(
      keys.map(async (key) => {
        const cache = await caches.open(key);
        await Promise.all(normalized.map((url) => cache.delete(url, { ignoreVary: true })));
      }),
    );
  } catch {
    // ignore
  }
}

/** navigator.storage.persist(), swallowing errors. True when storage is (now) persistent. */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator === "undefined" || !navigator.storage) {
      return false;
    }

    if (navigator.storage.persisted && (await navigator.storage.persisted())) {
      return true;
    }

    if (!navigator.storage.persist) {
      return false;
    }

    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export async function estimateStorage(): Promise<{ usage: number; quota: number; persisted: boolean } | null> {
  try {
    if (typeof navigator === "undefined" || !navigator.storage?.estimate) {
      return null;
    }

    const estimate = await navigator.storage.estimate();
    let persisted = false;

    try {
      persisted = navigator.storage.persisted ? await navigator.storage.persisted() : false;
    } catch {
      persisted = false;
    }

    return { usage: estimate.usage ?? 0, quota: estimate.quota ?? 0, persisted };
  } catch {
    return null;
  }
}

function isPlayDetail(value: unknown): value is PublicPlayDetail {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as PublicPlayDetail).slug === "string" &&
    typeof (value as PublicPlayDetail).markdown === "string" &&
    typeof (value as PublicPlayDetail).version === "string"
  );
}

/** GET /api/obras/<slug> with cache: "no-store". */
export async function fetchRemotePlay(slug: string): Promise<RemotePlayResult> {
  try {
    const response = await fetch(`/api/obras/${encodeURIComponent(slug)}`, {
      cache: "no-store",
      headers: { Accept: "application/json" },
    });

    if (response.status === 404) {
      return { status: "gone" };
    }

    if (!response.ok) {
      return { status: "offline" };
    }

    const body: unknown = await response.json();
    const play = typeof body === "object" && body !== null ? (body as { play?: unknown }).play : undefined;

    return isPlayDetail(play) ? { status: "ok", play } : { status: "offline" };
  } catch {
    return { status: "offline" };
  }
}

/** GET /api/obras. null when offline. */
export async function fetchRemotePlayList(): Promise<PublicPlaySummary[] | null> {
  try {
    const response = await fetch("/api/obras", { cache: "no-store", headers: { Accept: "application/json" } });

    if (!response.ok) {
      return null;
    }

    const body: unknown = await response.json();
    const plays = typeof body === "object" && body !== null ? (body as { plays?: unknown }).plays : undefined;

    return Array.isArray(plays) ? (plays as PublicPlaySummary[]) : null;
  } catch {
    return null;
  }
}

function jsonBytes(play: PublicPlayDetail): number {
  try {
    return new Blob([JSON.stringify(play)]).size;
  } catch {
    return 0;
  }
}

/**
 * Full local copy: fetch json (if needed), warm caches with progress, put StoredPlay, request persistence.
 * The play JSON is written to IndexedDB first (complete: false) so a copy exists even if warming fails;
 * if warming fails the record stays complete: false and the error is rethrown.
 */
export async function savePlayLocally(
  play: PublicPlayDetail,
  options?: { previous?: PublicPlayDetail | null; onProgress?: (done: number, total: number) => void },
): Promise<StoredPlay> {
  const existing = await getStoredPlay(play.slug);
  const previous = options?.previous !== undefined ? options.previous : (existing?.previous ?? null);
  const cachedUrls = playCacheUrls(play);
  const sameVersionComplete = Boolean(existing?.complete && existing.play.version === play.version);

  const draft: StoredPlay = {
    slug: play.slug,
    play,
    previous,
    savedAt: existing?.savedAt ?? Date.now(),
    cachedUrls,
    complete: sameVersionComplete && sameUrls(existing?.cachedUrls ?? [], cachedUrls),
    bytes: existing?.bytes ?? jsonBytes(play),
  };

  await putStoredPlay(draft);

  let mediaBytes: number;

  try {
    mediaBytes = await warmCache(cachedUrls, options?.onProgress);
  } catch (error) {
    // A failed refresh of a copy that was already complete keeps it complete (the SW keeps the cached entries).
    if (!draft.complete) {
      await putStoredPlay({ ...draft, complete: false });
    }
    throw error;
  }

  const record: StoredPlay = {
    ...draft,
    savedAt: Date.now(),
    complete: true,
    bytes: mediaBytes + jsonBytes(play),
  };

  await putStoredPlay(record);
  await requestPersistentStorage();

  return record;
}

function sameUrls(a: string[], b: string[]): boolean {
  if (a.length !== b.length) {
    return false;
  }

  const set = new Set(a);
  return b.every((url) => set.has(url));
}

/** "9,4 MB" style (es-CO). */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 KB";
  }

  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;

  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }

  if (unit === 0) {
    return `${Math.round(value)} B`;
  }

  const digits = value < 10 && unit >= 2 ? 1 : 0;
  const formatted = new Intl.NumberFormat("es-CO", {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  }).format(value);

  return `${formatted} ${units[unit]}`;
}
