"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { useInstallState, useOnline, useReadingPrefs, useStoredState, useWakeLock } from "@/components/public/app/hooks";
import { Icon } from "@/components/public/app/icons";
import { InstallSheet } from "@/components/public/app/install";
import { MoreTab } from "@/components/public/app/more-tab";
import { ActorPicker, IntroScreen, ReadyScreen } from "@/components/public/app/onboarding";
import { ReaderTab } from "@/components/public/app/reader-tab";
import { ReadingSettingsSheet } from "@/components/public/app/reading-settings-sheet";
import { RehearseTab } from "@/components/public/app/rehearse-tab";
import { ScenesTab } from "@/components/public/app/scenes-tab";
import { TracksSheet } from "@/components/public/app/tracks-sheet";
import { TabBar, Toast, type AppTab } from "@/components/public/app/ui";
import { UpdateSheet } from "@/components/public/app/update-sheet";
import { usePlaySync } from "@/components/public/app/use-play-sync";
import { STORAGE_KEY_PREFIX } from "@/lib/constants";
import { diffMyLines, type MyLinesDiff } from "@/lib/script-model";
import type { PublicPlayDetail } from "@/lib/types";

type Flow = "intro" | "picker" | "ready" | "app";
type SheetName = "settings" | "tracks" | "install" | null;

function readPendingVotes(playId: string, actorId: string) {
  if (!actorId) return 0;
  try {
    const raw = window.localStorage.getItem(`${STORAGE_KEY_PREFIX}:votes:${playId}:${actorId}`);
    const parsed = raw ? (JSON.parse(raw) as { pending?: unknown }) : null;
    return Array.isArray(parsed?.pending) ? parsed.pending.length : 0;
  } catch {
    return 0;
  }
}

/** The whole phone experience for one play: onboarding, the four tabs, sheets and offline sync. */
export function PlayApp({ initialPlay }: { initialPlay: PublicPlayDetail }) {
  const sync = usePlaySync(initialPlay);
  const { play } = sync;
  const install = useInstallState();
  const online = useOnline();
  const { prefs, setPrefs, hydrated: prefsHydrated } = useReadingPrefs();

  const [storedActorId, setStoredActorId, actorHydrated] = useStoredState<string>(`actor:${play.id}`, "");
  const [readOnly, setReadOnly, readOnlyHydrated] = useStoredState<boolean>(`read-only:${play.id}`, false);
  const [readySeen, setReadySeen] = useStoredState<boolean>(`ready-seen:${play.id}`, false);
  const actorId = play.actors.some((actor) => actor.id === storedActorId) ? storedActorId : "";
  const hydrated = actorHydrated && readOnlyHydrated && prefsHydrated;

  const [flowOverride, setFlowOverride] = useState<Flow | null>(null);
  const flow: Flow = flowOverride ?? (actorId || readOnly ? "app" : "intro");
  const [tab, setTab] = useState<AppTab>("guion");
  const [sheet, setSheet] = useState<SheetName>(null);
  const [currentSection, setCurrentSection] = useState<number | null>(null);
  const [jump, setJump] = useState<{ sectionIndex: number; nonce: number } | null>(null);
  const [offlineToastDismissed, setOfflineToastDismissed] = useState(false);
  const [pendingVotes, setPendingVotes] = useState(0);

  useWakeLock(flow === "app" && prefs.keepAwake);

  // Theme on <html> so the page background (overscroll, safe areas) matches.
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.eTheme = prefs.theme;
    return () => {
      delete root.dataset.eTheme;
    };
  }, [prefs.theme]);

  // Pending (offline) votes live in MarkdownArticle's localStorage state; poll it lightly.
  useEffect(() => {
    const refresh = () => setPendingVotes(readPendingVotes(play.id, actorId));
    const timer = window.setInterval(refresh, 3000);
    const firstRun = window.setTimeout(refresh, 0);
    window.addEventListener("storage", refresh);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(firstRun);
      window.removeEventListener("storage", refresh);
    };
  }, [play.id, actorId]);

  const updateDiff: MyLinesDiff | null = useMemo(() => {
    if (!sync.update) return null;
    if (!actorId) return { changes: [], otherChanges: true };
    try {
      return diffMyLines(sync.update.previous, sync.update.next, actorId);
    } catch {
      return { changes: [], otherChanges: true };
    }
  }, [sync.update, actorId]);

  const goTab = useCallback((next: AppTab) => {
    setTab(next);
    if (next !== "guion") window.scrollTo({ top: 0 });
  }, []);

  const confirmActor = (id: string) => {
    setStoredActorId(id);
    setReadOnly(false);
    if (!readySeen) {
      setFlowOverride("ready");
    } else {
      setFlowOverride(null);
      setTab("guion");
    }
  };

  const themeAttrs = {
    "data-theme": prefs.theme,
    "data-size": String(prefs.size),
    "data-highlight": prefs.highlight,
  };

  if (!hydrated) {
    return <div className="e-app" {...themeAttrs} aria-busy="true" />;
  }

  if (flow === "intro") {
    return (
      <div className="e-app" {...themeAttrs}>
        <IntroScreen
          play={play}
          saveStatus={sync.status}
          saveProgress={sync.progress}
          onChooseActor={() => setFlowOverride("picker")}
          onReadOnly={() => {
            setReadOnly(true);
            setFlowOverride(null);
            setTab("guion");
          }}
        />
      </div>
    );
  }

  if (flow === "picker") {
    return (
      <div className="e-app" {...themeAttrs}>
        <ActorPicker
          play={play}
          selectedActorId={actorId}
          onConfirm={confirmActor}
          onBack={() => setFlowOverride(actorId || readOnly ? null : "intro")}
        />
      </div>
    );
  }

  if (flow === "ready") {
    return (
      <div className="e-app" {...themeAttrs}>
        <ReadyScreen
          play={play}
          actorId={actorId}
          standalone={install.standalone}
          onContinue={() => {
            setReadySeen(true);
            setFlowOverride(null);
            setTab("guion");
          }}
        />
      </div>
    );
  }

  const offlineToast =
    !online && !offlineToastDismissed ? (
      <Toast
        icon="wifiOff"
        action={
          <button
            type="button"
            className="e-iconBtn"
            style={{ color: "inherit", width: 36, height: 36 }}
            aria-label="Ocultar aviso"
            onClick={() => setOfflineToastDismissed(true)}
          >
            <Icon name="close" size={18} />
          </button>
        }
      >
        Sin conexión · todo funciona igual
        {pendingVotes
          ? `. ${pendingVotes === 1 ? "1 voto pendiente: se enviará" : `${pendingVotes} votos pendientes: se enviarán`} al volver la conexión.`
          : ""}
      </Toast>
    ) : null;

  return (
    <div className="e-app" {...themeAttrs}>
      {tab === "guion" ? (
        <ReaderTab
          play={play}
          actorId={actorId}
          prefs={prefs}
          jump={jump}
          onSectionChange={setCurrentSection}
          onOpenSettings={() => setSheet("settings")}
          onOpenScenes={() => goTab("escenas")}
          floatingExtra={offlineToast}
        />
      ) : null}

      {tab === "escenas" ? (
        <ScenesTab
          play={play}
          actorId={actorId}
          currentSectionIndex={currentSection}
          onJump={(sectionIndex) => {
            setJump({ sectionIndex, nonce: Date.now() });
            setTab("guion");
          }}
          onOpenTracks={() => setSheet("tracks")}
        />
      ) : null}

      {tab === "ensayar" ? (
        <RehearseTab play={play} actorId={actorId} onChooseActor={() => setFlowOverride("picker")} />
      ) : null}

      {tab === "mas" ? (
        <MoreTab
          play={play}
          actorId={actorId}
          sync={sync}
          standalone={install.standalone}
          onChangeActor={() => setFlowOverride("picker")}
          onOpenSettings={() => setSheet("settings")}
          onOpenTracks={() => setSheet("tracks")}
          onOpenInstall={() => setSheet("install")}
          onDeleted={() => {
            setStoredActorId("");
            setReadOnly(false);
            setReadySeen(false);
            setFlowOverride("intro");
            setTab("guion");
          }}
        />
      ) : null}

      {tab !== "guion" && offlineToast ? <div className="e-floating">{offlineToast}</div> : null}

      <TabBar tab={tab} onChange={goTab} />

      <ReadingSettingsSheet open={sheet === "settings"} onClose={() => setSheet(null)} prefs={prefs} setPrefs={setPrefs} />
      <TracksSheet open={sheet === "tracks"} onClose={() => setSheet(null)} play={play} />
      <InstallSheet open={sheet === "install"} onClose={() => setSheet(null)} />
      {updateDiff && sync.update ? (
        <UpdateSheet
          open
          onClose={sync.dismissUpdate}
          onView={() => {
            sync.dismissUpdate();
            goTab("guion");
          }}
          diff={updateDiff}
          updatedAt={sync.update.next.updatedAt}
        />
      ) : null}
    </div>
  );
}
