"use client";

import { useMemo } from "react";

import { useStoredState } from "@/components/public/app/hooks";
import { Icon } from "@/components/public/app/icons";
import { Segmented } from "@/components/public/app/ui";
import { getAudioTracks, getMyLines, parseSections, type ScriptSection, pickSceneLevel } from "@/lib/script-model";
import type { PublicPlayDetail } from "@/lib/types";

import "./scenes.css";

type ScenesFilter = "all" | "mine";

type SceneRow = {
  section: ScriptSection;
  /** Array position of the row's heading in `sections`. */
  start: number;
  /** Array position of the next visible heading (exclusive), or sections.length. */
  end: number;
  /** Position within its group (1-based). */
  number: number;
  lines: number;
  roles: string[];
};

type SceneGroup = { key: string; title: string | null; rows: SceneRow[] };

type Outline = { groups: SceneGroup[]; rows: SceneRow[] };

/** Scene level = pickSceneLevel (most frequent heading level). */
function buildOutline(sections: ScriptSection[]): Outline {
  if (sections.length === 0) return { groups: [], rows: [] };

  const counts = new Map<number, number>();
  for (const section of sections) counts.set(section.level, (counts.get(section.level) ?? 0) + 1);
  const sceneLevel = pickSceneLevel(sections) ?? Math.min(...counts.keys());

  const visible: number[] = [];
  sections.forEach((section, position) => {
    if (section.level <= sceneLevel) visible.push(position);
  });

  const hasSceneChildren = (k: number) => {
    const level = sections[visible[k]].level;
    if (level >= sceneLevel) return false;
    for (let j = k + 1; j < visible.length; j += 1) {
      const next = sections[visible[j]];
      if (next.level <= level) return false;
      if (next.level === sceneLevel) return true;
    }
    return false;
  };

  const groups: SceneGroup[] = [];
  let current: SceneGroup | null = null;
  let headerLevel = 0;

  const openGroup = (title: string | null, key: string, level: number) => {
    current = { key, title, rows: [] };
    groups.push(current);
    headerLevel = level;
  };

  visible.forEach((position, k) => {
    const section = sections[position];
    if (hasSceneChildren(k)) {
      openGroup(section.title, `g-${section.index}`, section.level);
      return;
    }
    if (!current || (section.level < sceneLevel && section.level <= headerLevel)) {
      openGroup(null, `r-${section.index}`, 0);
    }
    const end = k + 1 < visible.length ? visible[k + 1] : sections.length;
    let lines = 0;
    const roles: string[] = [];
    for (let i = position; i < end; i += 1) {
      lines += sections[i].myLineCount;
      for (const role of sections[i].roles) if (!roles.includes(role)) roles.push(role);
    }
    const group = current as SceneGroup | null;
    if (!group) return;
    group.rows.push({ section, start: position, end, number: group.rows.length + 1, lines, roles });
  });

  const nonEmpty = groups.filter((group) => group.rows.length > 0);
  return { groups: nonEmpty, rows: nonEmpty.flatMap((group) => group.rows) };
}

function linesLabel(count: number, mine = false) {
  if (count === 1) return mine ? "1 línea tuya" : "1 línea";
  return `${count} líneas${mine ? " tuyas" : ""}`;
}

export function ScenesTab({
  play,
  actorId,
  currentSectionIndex,
  onJump,
  onOpenTracks,
}: {
  play: PublicPlayDetail;
  actorId: string;
  currentSectionIndex: number | null;
  onJump: (sectionIndex: number) => void;
  onOpenTracks: () => void;
}) {
  const [storedFilter, setFilter] = useStoredState<ScenesFilter>("scenes-filter", "all");
  const filter: ScenesFilter = actorId && storedFilter === "mine" ? "mine" : "all";

  const sections = useMemo(
    () => parseSections(play.markdown, play.assignments, actorId || undefined),
    [play.markdown, play.assignments, actorId],
  );
  const outline = useMemo(() => buildOutline(sections), [sections]);
  const totalLines = useMemo(
    () => (actorId ? getMyLines(play.markdown, play.assignments, actorId).length : 0),
    [play.markdown, play.assignments, actorId],
  );
  const trackCount = useMemo(() => getAudioTracks(play.markdown).length, [play.markdown]);

  const mineCount = outline.rows.filter((row) => row.lines > 0).length;

  // Row containing the heading currently at the top of the reader (by array position).
  const currentRowStart = useMemo(() => {
    if (currentSectionIndex === null) return null;
    const position = sections.findIndex((section) => section.index === currentSectionIndex);
    if (position < 0) return null;
    const row = outline.rows.find((item) => position >= item.start && position < item.end);
    return row ? row.start : null;
  }, [currentSectionIndex, sections, outline.rows]);

  const shownGroups =
    filter === "mine"
      ? outline.groups
          .map((group) => ({ ...group, rows: group.rows.filter((row) => row.lines > 0) }))
          .filter((group) => group.rows.length > 0)
      : outline.groups;

  return (
    <div className="e-column">
      <div className="e-screen e-screen--tabs e-sc-screen">
        <header className="e-sc-head">
          <h1 className="e-h1">Escenas</h1>
          <p className="e-sc-subtitle">{play.title}</p>
        </header>

        {outline.rows.length === 0 ? (
          <section className="e-card e-sc-empty">
            <span className="e-tile" aria-hidden="true">
              <Icon name="list" size={20} />
            </span>
            <h2 className="e-h2">Esta obra no tiene escenas marcadas</h2>
            <p className="e-lead">
              Cuando la dirección agregue títulos de escena al guion, aparecerán aquí para que puedas saltar directo a
              cada una. Mientras tanto, lee la obra completa en la pestaña Guion.
            </p>
          </section>
        ) : (
          <>
            {actorId ? (
              <section className="e-sc-summary" aria-label="Tu recorrido">
                <span className="e-sc-summaryEyebrow">Tu recorrido</span>
                <span className="e-sc-summaryText">
                  Hablas en {mineCount} de {outline.rows.length} {outline.rows.length === 1 ? "sección" : "secciones"} ·{" "}
                  {linesLabel(totalLines)}
                </span>
                <span className="e-sc-bar" aria-hidden="true">
                  {outline.rows.map((row) => (
                    <span key={row.start} className={`e-sc-barSeg ${row.lines > 0 ? "is-mine" : ""}`} />
                  ))}
                </span>
              </section>
            ) : null}

            {actorId ? (
              <Segmented<ScenesFilter>
                label="Mostrar escenas"
                value={filter}
                options={[
                  { value: "all", label: `Todas · ${outline.rows.length}` },
                  { value: "mine", label: `Donde hablo · ${mineCount}` },
                ]}
                onChange={setFilter}
              />
            ) : null}

            <nav className="e-sc-lists" aria-label="Lista de escenas">
              {shownGroups.length === 0 ? (
                <p className="e-lead e-sc-none">Tu personaje no tiene líneas asignadas en ninguna escena todavía.</p>
              ) : (
                shownGroups.map((group) => (
                  <div key={group.key} className="e-sc-groupWrap">
                    {group.title ? <h2 className="e-eyebrow e-sc-groupTitle">{group.title}</h2> : null}
                    <div className="e-group e-sc-list">
                      {group.rows.map((row) => {
                        const isCurrent = row.start === currentRowStart;
                        const isMine = Boolean(actorId) && row.lines > 0;
                        return (
                          <button
                            key={row.start}
                            type="button"
                            className={`e-sc-row ${isCurrent ? "is-current" : ""}`}
                            aria-current={isCurrent ? "location" : undefined}
                            onClick={() => onJump(row.section.index)}
                          >
                            <span
                              className={`e-sc-num ${isCurrent ? "is-current" : isMine ? "is-mine" : ""}`}
                              aria-hidden="true"
                            >
                              {row.number}
                            </span>
                            <span className="e-sc-mid">
                              {isCurrent ? (
                                <span className="e-sc-now">
                                  <span className="e-sc-nowDot" aria-hidden="true" />
                                  Leyendo ahora
                                </span>
                              ) : null}
                              <span className="e-sc-title">{row.section.title}</span>
                              {row.roles.length > 0 ? (
                                <span className="e-sc-roles">{row.roles.join(", ")}</span>
                              ) : null}
                            </span>
                            {actorId ? (
                              isMine ? (
                                <span className="e-chip e-chip--mine e-sc-chip">{linesLabel(row.lines, true)}</span>
                              ) : (
                                <span className="e-sc-no">Sin líneas</span>
                              )
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </nav>
          </>
        )}

        {trackCount > 0 ? (
          <div className="e-group">
            <button type="button" className="e-row" onClick={onOpenTracks}>
              <span className="e-tile" aria-hidden="true">
                <Icon name="music" size={20} />
              </span>
              <span className="e-rowText">
                <span className="e-rowTitle">Pistas de audio · {trackCount}</span>
                <span className="e-rowSub">Música y efectos de la obra</span>
              </span>
              <Icon name="forward" size={20} />
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
