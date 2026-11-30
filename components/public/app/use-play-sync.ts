"use client";

/**
 * Keeps a play's local copy in sync. CONTRACT — signature fixed.
 *
 * Behaviour:
 * - On mount: read StoredPlay (IndexedDB). The freshest of {initialPlay (server/SW-cached HTML), stored.play}
 *   wins (compare updatedAt; same version = no change). If the stored copy is older than initialPlay and its version
 *   differs, `update` = { previous: stored.play, next: initialPlay }.
 * - Then always ensure a full local copy (savePlayLocally) with progress — even when not installed.
 *   status: "saving" while warming, "saved" when complete, "error" on failure (retry next online event).
 * - Checks the server (fetchRemotePlay) on mount when online, on the window "online" event and when the page
 *   becomes visible (throttled to once per 60 s). A different version replaces `play`, is saved locally with
 *   previous = old play, and sets `update`. "gone" leaves the local copy untouched.
 * - dismissUpdate() clears `update` and the StoredPlay.previous field.
 * - removeLocalCopy() clears caches + IndexedDB for this play (status back to "idle").
 */
import { useCallback, useEffect, useRef, useState } from "react";

import {
  clearCachedUrls,
  deleteStoredPlay,
  fetchRemotePlay,
  getStoredPlay,
  listStoredPlays,
  playCacheUrls,
  putStoredPlay,
  savePlayLocally,
} from "@/lib/client/offline-store";
import type { PublicPlayDetail } from "@/lib/types";

export type SyncStatus = "idle" | "saving" | "saved" | "error";

export type PlayUpdate = {
  previous: PublicPlayDetail;
  next: PublicPlayDetail;
};

export type PlaySync = {
  play: PublicPlayDetail;
  status: SyncStatus;
  /** 0..1 while saving. */
  progress: number;
  /** ms epoch of the last complete local save, or null. */
  savedAt: number | null;
  /** Approx. bytes stored for this play (0 unknown). */
  bytes: number;
  update: PlayUpdate | null;
  dismissUpdate: () => void;
  checking: boolean;
  checkForUpdates: () => Promise<"updated" | "current" | "offline" | "gone">;
  removeLocalCopy: () => Promise<void>;
};

const CHECK_THROTTLE_MS = 60_000;
/** Pages shared by every play: never removed when deleting one play's copy. */
const SHARED_URLS = new Set(["/", "/obras"]);

type SaveJob = { play: PublicPlayDetail; previous: PublicPlayDetail | null; silent: boolean };

function timeOf(value: string): number {
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : 0;
}

function isOnline(): boolean {
  return typeof navigator === "undefined" ? true : navigator.onLine !== false;
}

export function usePlaySync(initialPlay: PublicPlayDetail): PlaySync {
  const [play, setPlay] = useState<PublicPlayDetail>(initialPlay);
  const [status, setStatus] = useState<SyncStatus>("idle");
  const [progress, setProgress] = useState(0);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [bytes, setBytes] = useState(0);
  const [update, setUpdate] = useState<PlayUpdate | null>(null);
  const [checking, setChecking] = useState(false);

  const mountedRef = useRef(false);
  const initializedSlugRef = useRef<string | null>(null);
  const playRef = useRef<PublicPlayDetail>(initialPlay);
  const updateRef = useRef<PlayUpdate | null>(null);
  const statusRef = useRef<SyncStatus>("idle");
  const savingRef = useRef(false);
  const pendingJobRef = useRef<SaveJob | null>(null);
  const generationRef = useRef(0);
  /** Set by removeLocalCopy(): no more automatic saves for this mount. */
  const removedRef = useRef(false);
  const checkingRef = useRef<Promise<"updated" | "current" | "offline" | "gone"> | null>(null);
  const lastCheckRef = useRef(0);

  const applyStatus = useCallback((next: SyncStatus) => {
    statusRef.current = next;

    if (mountedRef.current) {
      setStatus(next);
    }
  }, []);

  const applyPlay = useCallback((next: PublicPlayDetail) => {
    playRef.current = next;

    if (mountedRef.current) {
      setPlay(next);
    }
  }, []);

  const applyUpdate = useCallback((next: PlayUpdate | null) => {
    updateRef.current = next;

    if (mountedRef.current) {
      setUpdate(next);
    }
  }, []);

  /** Serialised saves: while one runs, only the latest requested job is kept and run afterwards. */
  const runSave = useCallback(
    async (job: SaveJob): Promise<void> => {
      if (removedRef.current) {
        return;
      }

      if (savingRef.current) {
        const pending = pendingJobRef.current;
        // A queued silent job must not hide a later visible one.
        pendingJobRef.current = pending && !pending.silent && job.silent ? { ...job, silent: false } : job;
        return;
      }

      savingRef.current = true;
      const generation = generationRef.current;
      let current: SaveJob | null = job;

      try {
        while (current) {
          const { play: target, previous, silent } = current;
          pendingJobRef.current = null;

          if (!silent) {
            applyStatus("saving");

            if (mountedRef.current) {
              setProgress(0);
            }
          }

          try {
            const record = await savePlayLocally(target, {
              previous,
              onProgress: silent
                ? undefined
                : (done, total) => {
                    if (mountedRef.current && generationRef.current === generation) {
                      setProgress(total > 0 ? Math.min(1, done / total) : 0);
                    }
                  },
            });

            if (generationRef.current !== generation) {
              // removeLocalCopy() ran meanwhile: undo the write that just landed.
              await deleteStoredPlay(record.slug);
              return;
            }

            if (record.previous && !updateRef.current) {
              // The update was dismissed while saving.
              await putStoredPlay({ ...record, previous: null });
            }

            if (mountedRef.current) {
              setProgress(1);
              setSavedAt(record.savedAt);
              setBytes(record.bytes);
            }

            applyStatus("saved");
          } catch {
            if (generationRef.current !== generation) {
              await deleteStoredPlay(target.slug);
              return;
            }

            // A silent refresh of an already complete copy keeps it "saved" (e.g. a flaky network).
            if (!silent) {
              applyStatus("error");
            }
          }

          current = pendingJobRef.current;
        }
      } finally {
        savingRef.current = false;
        pendingJobRef.current = null;
      }
    },
    [applyStatus],
  );

  const checkForUpdates = useCallback((): Promise<"updated" | "current" | "offline" | "gone"> => {
    if (checkingRef.current) {
      return checkingRef.current;
    }

    const run = async (): Promise<"updated" | "current" | "offline" | "gone"> => {
      lastCheckRef.current = Date.now();

      if (mountedRef.current) {
        setChecking(true);
      }

      try {
        const current = playRef.current;
        const result = await fetchRemotePlay(current.slug);

        if (result.status !== "ok") {
          return result.status;
        }

        const latest = playRef.current;

        if (result.play.version === latest.version) {
          if (statusRef.current === "error") {
            void runSave({ play: latest, previous: updateRef.current?.previous ?? null, silent: false });
          }

          return "current";
        }

        // Keep the oldest unseen copy as "previous" so the diff covers every change the user hasn't seen.
        const previous = updateRef.current?.previous ?? latest;
        const nextUpdate: PlayUpdate = { previous, next: result.play };

        applyPlay(result.play);
        applyUpdate(nextUpdate);
        void runSave({ play: result.play, previous, silent: false });

        return "updated";
      } finally {
        checkingRef.current = null;

        if (mountedRef.current) {
          setChecking(false);
        }
      }
    };

    const promise = run();
    checkingRef.current = promise;
    return promise;
  }, [applyPlay, applyUpdate, runSave]);

  // Mount / slug change: reconcile with the stored copy, ensure a full local copy, then check the server.
  useEffect(() => {
    mountedRef.current = true;

    if (initializedSlugRef.current !== initialPlay.slug) {
      initializedSlugRef.current = initialPlay.slug;
      const slug = initialPlay.slug;

      void (async () => {
        const stored = await getStoredPlay(slug);

        if (initializedSlugRef.current !== slug) {
          return;
        }

        let current = initialPlay;
        let nextUpdate: PlayUpdate | null = null;

        if (stored && stored.play.version !== initialPlay.version) {
          if (timeOf(stored.play.updatedAt) > timeOf(initialPlay.updatedAt)) {
            current = stored.play;
            nextUpdate = stored.previous ? { previous: stored.previous, next: stored.play } : null;
          } else {
            current = initialPlay;
            nextUpdate = { previous: stored.previous ?? stored.play, next: initialPlay };
          }
        } else if (stored?.previous) {
          nextUpdate = { previous: stored.previous, next: current };
        }

        applyPlay(current);
        applyUpdate(nextUpdate);

        const alreadyComplete = Boolean(stored?.complete && stored.play.version === current.version);

        if (alreadyComplete && stored) {
          applyStatus("saved");

          if (mountedRef.current) {
            setProgress(1);
            setSavedAt(stored.savedAt);
            setBytes(stored.bytes);
          }
        } else {
          applyStatus("idle");

          if (mountedRef.current) {
            setProgress(0);
            setSavedAt(null);
            setBytes(0);
          }
        }

        // Re-warm silently when the copy is already complete (the SW skips media it already has);
        // offline there is nothing to refresh.
        const save =
          alreadyComplete && !isOnline()
            ? Promise.resolve()
            : runSave({ play: current, previous: nextUpdate?.previous ?? null, silent: alreadyComplete });

        if (isOnline()) {
          void checkForUpdates();
        }

        await save;
      })();
    }

    return () => {
      mountedRef.current = false;
    };
  }, [initialPlay, applyPlay, applyStatus, applyUpdate, runSave, checkForUpdates]);

  // Online / visible: check the server; retry a failed save when coming back online.
  useEffect(() => {
    const onOnline = () => {
      if (statusRef.current === "error") {
        void runSave({ play: playRef.current, previous: updateRef.current?.previous ?? null, silent: false });
      }

      void checkForUpdates();
    };

    const onVisibility = () => {
      if (document.visibilityState !== "visible" || !isOnline()) {
        return;
      }

      if (Date.now() - lastCheckRef.current < CHECK_THROTTLE_MS) {
        return;
      }

      void checkForUpdates();
    };

    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [checkForUpdates, runSave]);

  const dismissUpdate = useCallback(() => {
    applyUpdate(null);
    const slug = playRef.current.slug;

    void (async () => {
      const stored = await getStoredPlay(slug);

      if (stored?.previous) {
        await putStoredPlay({ ...stored, previous: null });
      }
    })();
  }, [applyUpdate]);

  const removeLocalCopy = useCallback(async () => {
    removedRef.current = true;
    generationRef.current += 1;
    pendingJobRef.current = null;

    const current = playRef.current;
    const stored = await getStoredPlay(current.slug);
    const urls = new Set([...(stored?.cachedUrls ?? []), ...playCacheUrls(current)]);

    // Keep pages/media still used by other saved plays.
    const others = (await listStoredPlays()).filter((record) => record.slug !== current.slug);
    const inUse = new Set(others.flatMap((record) => record.cachedUrls));
    const toClear = [...urls].filter((url) => !SHARED_URLS.has(url) && !inUse.has(url));

    await deleteStoredPlay(current.slug);

    try {
      await clearCachedUrls(toClear);
    } catch {
      // best effort
    }

    applyUpdate(null);
    applyStatus("idle");

    if (mountedRef.current) {
      setProgress(0);
      setSavedAt(null);
      setBytes(0);
    }
  }, [applyStatus, applyUpdate]);

  return {
    play,
    status,
    progress,
    savedAt,
    bytes,
    update,
    dismissUpdate,
    checking,
    checkForUpdates,
    removeLocalCopy,
  };
}
