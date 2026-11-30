"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/public/app/icons";
import { useOnline } from "@/components/public/app/hooks";
import { Logo, ProgressBar } from "@/components/public/app/ui";
import {
  estimateStorage,
  fetchRemotePlay,
  fetchRemotePlayList,
  formatBytes,
  listStoredPlays,
  savePlayLocally,
  type StoredPlay,
} from "@/lib/client/offline-store";
import { STORAGE_KEY_PREFIX } from "@/lib/constants";
import { actorLabel } from "@/lib/script-model";
import type { PublicPlaySummary } from "@/lib/types";
import "./library.css";

type SaveState = "ok" | "update" | "incomplete" | "none";

type LibraryItem = {
  id: string;
  slug: string;
  title: string;
  isActive: boolean;
  stored: StoredPlay | null;
  state: SaveState;
};

type RemoteState = { status: "idle" } | { status: "ok"; plays: PublicPlaySummary[] } | { status: "failed" };

type SaveJob = { phase: "saving"; progress: number } | { phase: "error"; message: string };

const STOPWORDS = new Set(["el", "la", "los", "las", "lo", "de", "del", "y", "e", "en", "un", "una", "unos", "unas", "a", "al"]);

const TINTS = ["mine", "ok", "info", "accent"] as const;

function splitTitle(title: string): { main: string; subtitle: string | null } {
  const index = title.indexOf(" — ");
  if (index === -1) return { main: title, subtitle: null };
  return { main: title.slice(0, index).trim(), subtitle: title.slice(index + 3).trim() || null };
}

function titleInitials(title: string): string {
  const words = splitTitle(title)
    .main.split(/[\s\-–—:,.¿?¡!"«»()]+/)
    .filter((word) => word.length > 0);
  const meaningful = words.filter((word) => !STOPWORDS.has(word.toLowerCase()));
  const source = meaningful.length > 0 ? meaningful : words;
  const letters = source
    .slice(0, 2)
    .map((word) => Array.from(word)[0] ?? "")
    .join("");
  return letters.toLocaleUpperCase("es") || "•";
}

function tintFor(id: string): (typeof TINTS)[number] {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return TINTS[hash % TINTS.length];
}

/** Actor id saved by the play screen: JSON string (useStoredState) or a raw string (older builds). */
function readActorId(playId: string): string | null {
  try {
    const raw = window.localStorage.getItem(`${STORAGE_KEY_PREFIX}:actor:${playId}`);
    if (raw === null || raw.trim() === "") return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === "string") return parsed.trim() || null;
      if (typeof parsed === "number") return String(parsed);
      return null;
    } catch {
      return raw.trim();
    }
  } catch {
    return null;
  }
}

function readActorIds(ids: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const id of ids) {
    const actorId = readActorId(id);
    if (actorId) out[id] = actorId;
  }
  return out;
}

function stateOf(stored: StoredPlay | null, remoteVersion: string | null): SaveState {
  if (!stored) return "none";
  if (!stored.complete) return "incomplete";
  if (remoteVersion && stored.play.version !== remoteVersion) return "update";
  return "ok";
}

export function Library({ plays }: { plays: PublicPlaySummary[] }) {
  const online = useOnline();
  const [stored, setStored] = useState<StoredPlay[] | null>(null);
  const [remote, setRemote] = useState<RemoteState>({ status: "idle" });
  const [actorIds, setActorIds] = useState<Record<string, string>>({});
  const [persisted, setPersisted] = useState(false);
  const [jobs, setJobs] = useState<Record<string, SaveJob>>({});

  const refreshStored = useCallback(async () => {
    const list = await listStoredPlays();
    setStored(list);
    const ids = [...plays.map((play) => play.id), ...list.map((record) => record.play.id)];
    setActorIds((current) => ({ ...current, ...readActorIds(ids) }));
    const estimate = await estimateStorage();
    setPersisted(Boolean(estimate?.persisted));
  }, [plays]);

  useEffect(() => {
    let cancelled = false;
    void listStoredPlays().then(async (list) => {
      if (cancelled) return;
      setStored(list);
      const ids = [...plays.map((play) => play.id), ...list.map((record) => record.play.id)];
      setActorIds((current) => ({ ...current, ...readActorIds(ids) }));
      const estimate = await estimateStorage();
      if (!cancelled) setPersisted(Boolean(estimate?.persisted));
    });
    return () => {
      cancelled = true;
    };
  }, [plays]);

  useEffect(() => {
    if (!online) return;
    let cancelled = false;
    void fetchRemotePlayList().then((list) => {
      if (cancelled) return;
      if (list) {
        setRemote({ status: "ok", plays: list });
        setActorIds((current) => ({ ...current, ...readActorIds(list.map((play) => play.id)) }));
      } else {
        setRemote({ status: "failed" });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [online]);

  const items = useMemo<LibraryItem[]>(() => {
    const storedBySlug = new Map((stored ?? []).map((record) => [record.slug, record]));
    const fresh = remote.status === "ok";
    const base = fresh ? remote.plays : plays;
    // Only compare versions against data we trust to be current.
    const compareVersions = online && (fresh || remote.status === "idle");
    const list: LibraryItem[] = base.map((play) => {
      const record = storedBySlug.get(play.slug) ?? null;
      return {
        id: play.id,
        slug: play.slug,
        title: play.title,
        isActive: play.isActive,
        stored: record,
        state: stateOf(record, compareVersions ? play.version : null),
      };
    });

    // Offline (or the list could not be fetched): plays saved on this phone are still available.
    if (!fresh && (!online || remote.status === "failed")) {
      const known = new Set(list.map((item) => item.slug));
      for (const record of stored ?? []) {
        if (known.has(record.slug)) continue;
        list.push({
          id: record.play.id,
          slug: record.slug,
          title: record.play.title,
          isActive: false,
          stored: record,
          state: stateOf(record, null),
        });
      }
    }

    return list;
  }, [plays, stored, remote, online]);

  const featured = useMemo<LibraryItem | null>(() => {
    const active = items.find((item) => item.isActive);
    if (active) return active;
    let best: LibraryItem | null = null;
    for (const item of items) {
      if (item.stored && (!best || (best.stored && item.stored.savedAt > best.stored.savedAt))) best = item;
    }
    return best;
  }, [items]);

  const others = featured ? items.filter((item) => item.slug !== featured.slug) : items;
  const storedList = stored ?? [];
  const totalBytes = storedList.reduce((sum, record) => sum + (record.bytes || 0), 0);

  const roleFor = (item: LibraryItem): string | null => {
    const actorId = actorIds[item.id];
    if (!actorId || !item.stored) return null;
    const actor = item.stored.play.actors.find((candidate) => candidate.id === actorId);
    if (!actor) return null;
    try {
      return actorLabel(actor) || null;
    } catch {
      return null;
    }
  };

  const save = async (item: LibraryItem) => {
    if (jobs[item.slug]?.phase === "saving") return;
    setJobs((current) => ({ ...current, [item.slug]: { phase: "saving", progress: 0 } }));
    const result = await fetchRemotePlay(item.slug);

    if (result.status !== "ok") {
      setJobs((current) => ({
        ...current,
        [item.slug]: {
          phase: "error",
          message: result.status === "gone" ? "Esta obra ya no está publicada" : "Sin conexión · intenta de nuevo",
        },
      }));
      return;
    }

    try {
      await savePlayLocally(result.play, {
        onProgress: (done, total) => {
          const progress = total > 0 ? done / total : 0;
          setJobs((current) => ({ ...current, [item.slug]: { phase: "saving", progress } }));
        },
      });
      setJobs((current) => {
        const next = { ...current };
        delete next[item.slug];
        return next;
      });
    } catch {
      setJobs((current) => ({
        ...current,
        [item.slug]: { phase: "error", message: "No se pudo guardar todo · toca para reintentar" },
      }));
    }

    await refreshStored();
  };

  const loading = stored === null;
  const empty = !loading && items.length === 0;

  return (
    <div className="e-app">
      <div className="e-column">
        <main className="e-screen e-lb">
          <header className="e-lb-head">
            <Logo size={36} />
            <h1 className="e-h1 e-lb-title">Mis obras</h1>
          </header>

          {!online ? (
            <p className="e-card e-lb-offline" role="status">
              <Icon name="wifiOff" size={20} />
              <span>Sin conexión: mostrando las obras guardadas en este teléfono.</span>
            </p>
          ) : null}

          {empty ? (
            <section className="e-card e-lb-empty">
              <span className="e-tile e-lb-emptyIcon">
                <Icon name="library" size={22} />
              </span>
              <p className="e-lb-emptyText">Todavía no hay obras publicadas.</p>
            </section>
          ) : null}

          {featured ? (
            <section className="e-lb-section" aria-labelledby="e-lb-featured">
              <h2 id="e-lb-featured" className="e-eyebrow">
                En ensayo
              </h2>
              <FeaturedCard item={featured} role={roleFor(featured)} loading={loading} />
            </section>
          ) : null}

          {others.length > 0 ? (
            <section className="e-lb-section" aria-labelledby="e-lb-others">
              <h2 id="e-lb-others" className="e-eyebrow">
                {featured ? "Otras obras" : "Obras"}
              </h2>
              <ul className="e-lb-list">
                {others.map((item) => (
                  <li key={item.slug}>
                    <PlayRow
                      item={item}
                      job={jobs[item.slug] ?? null}
                      online={online}
                      loading={loading}
                      onSave={() => void save(item)}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <div className="e-lb-spacer" />

          {storedList.length > 0 ? (
            <section className="e-card e-lb-storage" aria-label="Almacenamiento">
              <span className="e-lb-storageIcon">
                <Icon name="shieldCheck" size={20} />
              </span>
              <span className="e-rowText">
                <span className="e-lb-storageTitle">Guardado en este teléfono</span>
                <span className="e-rowSub">
                  {formatBytes(totalBytes)} de {storedList.length} {storedList.length === 1 ? "obra" : "obras"}
                </span>
              </span>
              {persisted ? (
                <span className="e-chip e-chip--ok">
                  <Icon name="shield" size={14} />
                  Protegido
                </span>
              ) : null}
            </section>
          ) : null}
        </main>
      </div>
    </div>
  );
}

function FeaturedCard({ item, role, loading }: { item: LibraryItem; role: string | null; loading: boolean }) {
  const { main, subtitle } = splitTitle(item.title);
  const href = `/obras/${encodeURIComponent(item.slug)}`;

  return (
    <div className="e-lb-poster">
      <span className="e-lb-ring e-lb-ring--a" aria-hidden="true" />
      <span className="e-lb-ring e-lb-ring--b" aria-hidden="true" />
      <div className="e-lb-posterHead">
        {role ? (
          <span className="e-lb-posterChip e-lb-posterChip--gold">
            <Icon name="user" size={14} />
            Eres {role}
          </span>
        ) : null}
        <p className="e-disp e-lb-posterTitle">{main}</p>
        {subtitle ? <p className="e-lb-posterSub">{subtitle}</p> : null}
      </div>
      {!loading ? (
        <div className="e-lb-posterStatus">
          <PosterStatus state={item.state} />
        </div>
      ) : null}
      <Link href={href} className="e-btn e-lb-posterBtn">
        {role ? "Seguir ensayando" : "Abrir obra"}
        <Icon name="arrowRight" size={20} />
      </Link>
    </div>
  );
}

function PosterStatus({ state }: { state: SaveState }) {
  switch (state) {
    case "ok":
      return (
        <span className="e-lb-posterChip e-lb-posterChip--ok">
          <Icon name="check" size={14} strokeWidth={2.5} />
          En tu teléfono
        </span>
      );
    case "update":
      return (
        <span className="e-lb-posterChip e-lb-posterChip--info">
          <Icon name="refresh" size={14} />
          Actualización lista
        </span>
      );
    case "incomplete":
      return <span className="e-lb-posterChip e-lb-posterChip--soft">Guardado incompleto</span>;
    default:
      return (
        <span className="e-lb-posterChip e-lb-posterChip--soft">
          <Icon name="download" size={14} />
          Sin descargar
        </span>
      );
  }
}

function StateChip({ item, job }: { item: LibraryItem; job: SaveJob | null }) {
  if (job?.phase === "saving") {
    return (
      <span className="e-chip e-chip--ok e-lb-chip">
        <Icon name="download" size={14} />
        Guardando · {Math.round(job.progress * 100)} %
      </span>
    );
  }
  if (job?.phase === "error") {
    return <span className="e-chip e-lb-chip e-lb-chip--danger">{job.message}</span>;
  }
  switch (item.state) {
    case "ok":
      return (
        <span className="e-chip e-chip--ok e-lb-chip">
          <Icon name="check" size={14} strokeWidth={2.5} />
          En tu teléfono
        </span>
      );
    case "update":
      return (
        <span className="e-chip e-chip--info e-lb-chip">
          <Icon name="refresh" size={14} />
          Actualización lista
        </span>
      );
    case "incomplete":
      return <span className="e-chip e-chip--accent e-lb-chip">Guardado incompleto</span>;
    default:
      return <span className="e-chip e-lb-chip">Sin descargar · toca para guardar</span>;
  }
}

function ProgressRing({ value }: { value: number }) {
  const radius = 9;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0.04, Math.min(1, value));
  return (
    <svg className="e-lb-progressRing" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r={radius} fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="3" />
      <circle
        cx="12"
        cy="12"
        r={radius}
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - clamped)}
        transform="rotate(-90 12 12)"
      />
    </svg>
  );
}

function PlayRow({
  item,
  job,
  online,
  loading,
  onSave,
}: {
  item: LibraryItem;
  job: SaveJob | null;
  online: boolean;
  loading: boolean;
  onSave: () => void;
}) {
  const href = `/obras/${encodeURIComponent(item.slug)}`;
  const { main, subtitle } = splitTitle(item.title);
  const saving = job?.phase === "saving";
  const canSave = !loading && (item.state === "none" || item.state === "incomplete" || job?.phase === "error");

  return (
    <div className="e-lb-row">
      <Link href={href} className="e-lb-rowLink">
        <span className={`e-lb-thumb e-lb-thumb--${tintFor(item.id)}`} aria-hidden="true">
          {titleInitials(item.title)}
        </span>
        <span className="e-lb-rowText">
          <span className="e-rowTitle e-lb-rowTitle">{main}</span>
          {subtitle ? <span className="e-rowSub e-lb-rowSub">{subtitle}</span> : null}
          {!loading ? <StateChip item={item} job={job} /> : null}
          {job?.phase === "saving" ? <ProgressBar value={job.progress} label={`Guardando ${item.title}`} /> : null}
        </span>
        {!canSave ? <Icon name="forward" size={20} className="e-lb-chevron" /> : null}
      </Link>
      {canSave ? (
        <button
          type="button"
          className="e-iconBtn e-iconBtn--card e-lb-saveBtn"
          aria-label={`Guardar ${item.title} en el teléfono`}
          onClick={onSave}
          disabled={saving || !online}
          aria-busy={saving || undefined}
        >
          {job?.phase === "saving" ? <ProgressRing value={job.progress} /> : <Icon name="download" size={20} />}
        </button>
      ) : null}
    </div>
  );
}
