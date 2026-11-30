"use client";

import Link from "next/link";
import { useId, useMemo, useState } from "react";

import { Icon } from "@/components/public/app/icons";
import { InstallPanel } from "@/components/public/app/install";
import { Avatar, Logo, ProgressBar } from "@/components/public/app/ui";
import type { SyncStatus } from "@/components/public/app/use-play-sync";
import { parsePlayContent } from "@/lib/markdown-votes";
import {
  actorLabel,
  getAudioTracks,
  getMyLines,
  initials,
  markdownToPlainText,
  parseSections,
  splitActorName,
} from "@/lib/script-model";
import type { PublicPlayDetail } from "@/lib/types";

import "./onboarding.css";

/* ---------- Helpers ---------- */

const EXCERPT_MAX = 180;

function splitTitle(title: string): { main: string; subtitle: string | null } {
  const index = title.indexOf(" — ");
  if (index === -1) return { main: title.trim(), subtitle: null };
  const main = title.slice(0, index).trim();
  const subtitle = title.slice(index + 3).trim();
  return { main: main || title.trim(), subtitle: subtitle || null };
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const lastSpace = cut.lastIndexOf(" ");
  const base = lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut;
  return `${base.replace(/[\s,;:.\-–—]+$/u, "")}…`;
}

/** First "plain" paragraph of the script (no headings, code, html, tables, images, votes, lists, rules). */
function firstParagraph(markdown: string): string {
  const { segments } = parsePlayContent(markdown);
  for (const segment of segments) {
    if (segment.type !== "markdown") continue;
    let inFence = false;
    const blocks: string[] = [];
    let current: string[] = [];
    for (const line of segment.markdown.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (/^(```|~~~)/.test(trimmed)) {
        inFence = !inFence;
        current = [];
        continue;
      }
      if (inFence) continue;
      if (!trimmed) {
        if (current.length) blocks.push(current.join(" "));
        current = [];
        continue;
      }
      current.push(trimmed);
    }
    if (current.length) blocks.push(current.join(" "));

    for (const block of blocks) {
      if (/^(#{1,6}\s|<|\||!\[|>|[-*+]\s|\d+[.)]\s|(-{3,}|\*{3,}|_{3,})$)/.test(block)) continue;
      const text = markdownToPlainText(block).trim();
      if (text.length >= 2) return clip(text, EXCERPT_MAX);
    }
  }
  return "";
}

/** Sections of the most common heading level that has at least 2 headings (0 if none). */
function countScenes(play: PublicPlayDetail): number {
  const counts = new Map<number, number>();
  for (const section of parseSections(play.markdown, play.assignments)) {
    counts.set(section.level, (counts.get(section.level) ?? 0) + 1);
  }
  let best = 0;
  let bestLevel = 0;
  for (const [level, count] of counts) {
    if (count < 2) continue;
    if (count > best || (count === best && level > bestLevel)) {
      best = count;
      bestLevel = level;
    }
  }
  return best;
}

function hasMedia(markdown: string): boolean {
  if (/!\[[^\]]*\]\([^)]+\)|<img\b|<video\b/i.test(markdown)) return true;
  return getAudioTracks(markdown).length > 0;
}

function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
}

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

/* ---------- Intro ---------- */

type IntroScreenProps = {
  play: PublicPlayDetail;
  saveStatus: SyncStatus;
  saveProgress: number;
  onChooseActor: () => void;
  onReadOnly: () => void;
};

function SavePill({ status, progress }: { status: SyncStatus; progress: number }) {
  if (status === "idle") return null;
  const percent = Math.round(Math.max(0, Math.min(1, progress)) * 100);

  if (status === "saving") {
    return (
      <div className="e-ob-save" role="status" aria-live="polite">
        <span className="e-ob-saveIcon is-ok">
          <Icon name="download" size={20} />
        </span>
        <div className="e-ob-saveBody">
          <div className="e-ob-saveHead">
            <span className="e-ob-saveTitle">Guardando la obra en tu teléfono</span>
            <span className="e-muted">{percent} %</span>
          </div>
          <ProgressBar value={progress} label="Progreso de guardado" />
        </div>
      </div>
    );
  }

  if (status === "saved") {
    return (
      <div className="e-ob-save" role="status" aria-live="polite">
        <span className="e-ob-saveIcon is-ok is-filled">
          <Icon name="check" size={18} strokeWidth={2.6} />
        </span>
        <span className="e-ob-saveTitle">Guardada en tu teléfono · funciona sin internet</span>
      </div>
    );
  }

  return (
    <div className="e-ob-save is-error" role="status" aria-live="polite">
      <span className="e-ob-saveIcon is-error">
        <Icon name="wifiOff" size={20} />
      </span>
      <span className="e-ob-saveTitle">No se pudo guardar todo. Se reintentará con conexión.</span>
    </div>
  );
}

export function IntroScreen({ play, saveStatus, saveProgress, onChooseActor, onReadOnly }: IntroScreenProps) {
  const { main, subtitle } = useMemo(() => splitTitle(play.title), [play.title]);
  const excerpt = useMemo(() => firstParagraph(play.markdown), [play.markdown]);
  const scenes = useMemo(() => countScenes(play), [play]);
  const actorCount = play.actors.length;
  const hasActors = actorCount > 0;

  return (
    <main className="e-screen e-column e-ob-intro">
      <header className="e-ob-head">
        <div className="e-ob-brand">
          <Logo size={36} />
          <span className="e-disp e-ob-wordmark">Ensayo</span>
        </div>
        <Link href="/obras" className="e-iconBtn e-iconBtn--card" aria-label="Mis obras">
          <Icon name="library" size={22} />
        </Link>
      </header>

      <SavePill status={saveStatus} progress={saveProgress} />

      <section className="e-ob-poster" aria-labelledby="e-ob-posterTitle">
        <span className="e-ob-ring e-ob-ring--a" aria-hidden="true" />
        <span className="e-ob-ring e-ob-ring--b" aria-hidden="true" />
        <div className="e-ob-posterTop">
          <span className="e-ob-posterEyebrow">Obra en ensayo</span>
          <h1 id="e-ob-posterTitle" className="e-ob-posterTitle">
            {main}
          </h1>
          {subtitle ? <p className="e-ob-posterSub">{subtitle}</p> : null}
        </div>
        <div className="e-ob-posterBottom">
          {excerpt ? <p className="e-ob-posterText">{excerpt}</p> : null}
          {scenes > 0 || hasActors ? (
            <ul className="e-ob-posterChips">
              {scenes > 0 ? <li>{plural(scenes, "escena", "escenas")}</li> : null}
              {hasActors ? <li>{plural(actorCount, "actor", "actores")}</li> : null}
            </ul>
          ) : null}
        </div>
      </section>

      <div className="e-ob-cta">
        {hasActors ? (
          <>
            <h2 className="e-h2">¿Quién eres en la obra?</h2>
            <p className="e-lead">Elige tu nombre una vez y el guion resaltará solo tus líneas.</p>
            <button type="button" className="e-btn e-btn--primary e-ob-ctaMain" onClick={onChooseActor}>
              Elegir mi personaje
              <Icon name="arrowRight" size={20} />
            </button>
            <button type="button" className="e-btn e-btn--outline e-ob-ctaAlt" onClick={onReadOnly}>
              Solo quiero leer el guion
            </button>
          </>
        ) : (
          <>
            <h2 className="e-h2">El guion completo</h2>
            <p className="e-lead">Esta obra aún no tiene reparto. Puedes leer el guion mientras tanto.</p>
            <button type="button" className="e-btn e-btn--primary e-ob-ctaMain" onClick={onReadOnly}>
              Leer el guion
              <Icon name="arrowRight" size={20} />
            </button>
          </>
        )}
      </div>
    </main>
  );
}

/* ---------- Actor picker ---------- */

type ActorPickerProps = {
  play: PublicPlayDetail;
  selectedActorId: string;
  onConfirm: (actorId: string) => void;
  onBack: () => void;
};

type ActorRow = {
  id: string;
  primary: string;
  secondary: string | null;
  avatar: string;
  lines: number;
  haystack: string;
};

export function ActorPicker({ play, selectedActorId, onConfirm, onBack }: ActorPickerProps) {
  const searchId = useId();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState(selectedActorId);

  const rows = useMemo<ActorRow[]>(
    () =>
      play.actors.map((actor) => {
        const { person, role } = splitActorName(actor.name);
        const label = role || person;
        return {
          id: actor.id,
          primary: label,
          secondary: role ? person : null,
          avatar: initials(label),
          lines: getMyLines(play.markdown, play.assignments, actor.id).length,
          haystack: normalize(`${person} ${role} ${actor.name}`),
        };
      }),
    [play.actors, play.markdown, play.assignments],
  );

  const needle = normalize(query);
  const visible = needle ? rows.filter((row) => row.haystack.includes(needle)) : rows;
  const pickedRow = rows.find((row) => row.id === picked) ?? null;

  return (
    <main className="e-screen e-column e-ob-picker">
      <div className="e-ob-pickHead">
        <div className="e-ob-pickTop">
          <button type="button" className="e-iconBtn e-iconBtn--card" aria-label="Volver" onClick={onBack}>
            <Icon name="back" size={22} />
          </button>
          <span className="e-ob-pickPlay">{play.title}</span>
        </div>
        <h1 className="e-h1">¿Quién eres?</h1>
        <label className="e-ob-search" htmlFor={searchId}>
          <Icon name="search" size={20} className="e-ob-searchIcon" />
          <span className="e-srOnly">Buscar por tu nombre o tu personaje</span>
          <input
            id={searchId}
            type="search"
            className="e-ob-searchInput"
            placeholder="Tu nombre o tu personaje"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      </div>

      {visible.length > 0 ? (
        <ul className="e-ob-list" aria-label="Reparto">
          {visible.map((row) => {
            const on = row.id === picked;
            return (
              <li key={row.id}>
                <button
                  type="button"
                  className={`e-ob-actor ${on ? "is-on" : ""}`}
                  aria-pressed={on}
                  onClick={() => setPicked(row.id)}
                >
                  <Avatar text={row.avatar} active={on} />
                  <span className="e-rowText">
                    <span className="e-rowTitle">{row.primary}</span>
                    {row.secondary ? <span className="e-rowSub">{row.secondary}</span> : null}
                  </span>
                  <span className="e-ob-actorCount">
                    {row.lines > 0 ? plural(row.lines, "línea", "líneas") : "Sin líneas"}
                    {on ? <Icon name="check" size={20} strokeWidth={2.5} /> : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="e-ob-empty" role="status">
          {rows.length === 0 ? (
            <p className="e-lead">Esta obra todavía no tiene reparto.</p>
          ) : (
            <>
              <p className="e-ob-emptyTitle">Nadie coincide con «{query.trim()}»</p>
              <p className="e-lead">Prueba con tu nombre o con el de tu personaje.</p>
              <button type="button" className="e-btn e-btn--small e-btn--outline" onClick={() => setQuery("")}>
                Borrar búsqueda
              </button>
            </>
          )}
        </div>
      )}

      <div className="e-ob-pickFoot">
        <button
          type="button"
          className="e-btn e-btn--primary"
          disabled={!pickedRow}
          onClick={() => {
            if (pickedRow) onConfirm(pickedRow.id);
          }}
        >
          {pickedRow ? `Soy ${pickedRow.primary}` : "Elige tu personaje"}
        </button>
        <span className="e-ob-pickHint">Puedes cambiarlo cuando quieras en Más.</span>
      </div>
    </main>
  );
}

/* ---------- Ready ---------- */

type ReadyScreenProps = {
  play: PublicPlayDetail;
  actorId: string;
  standalone: boolean;
  onContinue: () => void;
};

export function ReadyScreen({ play, actorId, standalone, onContinue }: ReadyScreenProps) {
  const actor = play.actors.find((item) => item.id === actorId) ?? null;
  const name = actor ? actorLabel(actor) : "";
  const lineCount = useMemo(
    () => (actorId ? getMyLines(play.markdown, play.assignments, actorId).length : 0),
    [play.markdown, play.assignments, actorId],
  );
  const media = useMemo(() => hasMedia(play.markdown), [play.markdown]);

  const checklist = [
    "Guion completo y reparto",
    lineCount === 1
      ? "Tu línea resaltada"
      : lineCount > 1
        ? `Tus ${lineCount} líneas resaltadas`
        : "Tu personaje marcado en el guion",
  ];
  if (media) checklist.push("Imágenes y audios");

  return (
    <main className="e-ob-ready">
      <div className="e-column e-ob-readyTop">
        <span className="e-ob-readyBadge" aria-hidden="true">
          <Icon name="check" size={34} strokeWidth={2.4} />
        </span>
        <h1 className="e-ob-readyTitle">
          {name ? `Listo, ${name}.` : "Listo."}
          <br />
          Tu guion ya está en este teléfono.
        </h1>
        <ul className="e-ob-check">
          {checklist.map((item) => (
            <li key={item}>
              <span className="e-ob-checkIcon" aria-hidden="true">
                <Icon name="check" size={16} strokeWidth={3} />
              </span>
              {item}
            </li>
          ))}
        </ul>
      </div>

      <section className="e-column e-ob-readyPanel" aria-label={standalone ? "Continuar" : "Instalar la app"}>
        <div className="e-ob-grabber" aria-hidden="true" />
        {standalone ? (
          <button type="button" className="e-btn e-btn--primary" onClick={onContinue}>
            Ir a mis líneas
            <Icon name="arrowRight" size={20} />
          </button>
        ) : (
          <InstallPanel variant="ready" onDone={onContinue} onSkip={onContinue} />
        )}
      </section>
    </main>
  );
}
