"use client";

import {
  useEffect,
  useMemo,
  useOptimistic,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
  type FormEvent,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import {
  createPlayAction,
  deletePlayAction,
  setPlayActiveAction,
  setPlayHiddenAction,
  setPlayPublishedAction,
} from "@/app/admin/actions";
import { Icon } from "@/components/public/app/icons";
import { ADMIN_BASE_PATH } from "@/lib/constants";
import type { AdminPlaySummary } from "@/lib/types";

import "./dashboard.css";

type AdminDashboardProps = {
  plays: AdminPlaySummary[];
};

type Row = AdminPlaySummary & { pending?: boolean };
type ToggleField = "published" | "visible" | "active";
type Patch = { id: string; field: ToggleField; value: boolean };
type Toast = { kind: "ok" | "error"; message: string; key: number };

/* ---------- Clock (minute resolution, no Date.now in render) ---------- */

const MINUTE = 60_000;

function subscribeClock(onChange: () => void) {
  const timer = window.setInterval(onChange, 30_000);
  return () => window.clearInterval(timer);
}

function getClock() {
  return Math.floor(Date.now() / MINUTE) * MINUTE;
}

function getServerClock() {
  return 0;
}

function useNow() {
  return useSyncExternalStore(subscribeClock, getClock, getServerClock);
}

/** SQLite CURRENT_TIMESTAMP is "YYYY-MM-DD HH:MM:SS" in UTC without a zone marker. */
function parseTimestamp(value: string) {
  if (!value) return Number.NaN;
  const hasZone = /[zZ]|[+-]\d{2}:?\d{2}$/.test(value);
  const iso = value.includes("T") ? value : value.replace(" ", "T");
  return Date.parse(hasZone ? iso : `${iso}Z`);
}

const dateFormatter = new Intl.DateTimeFormat("es", { day: "numeric", month: "short", year: "numeric" });
const fullFormatter = new Intl.DateTimeFormat("es", { dateStyle: "long", timeStyle: "short" });

function relativeTime(timestamp: number, now: number) {
  if (!now || Number.isNaN(timestamp)) return "";
  const diff = Math.max(0, now - timestamp);
  const minutes = Math.floor(diff / MINUTE);
  if (minutes < 1) return "hace un momento";
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? "hace 1 h" : `hace ${hours} h`;
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const startOfYesterday = startOfToday.getTime() - 24 * 60 * MINUTE;
  if (timestamp >= startOfYesterday && timestamp < startOfToday.getTime()) return "ayer";
  const days = Math.floor(hours / 24);
  if (days < 7) return `hace ${days} días`;
  return dateFormatter.format(timestamp);
}

/* ---------- Helpers ---------- */

function applyPatch(rows: Row[], patch: Patch): Row[] {
  return rows.map((row) => {
    if (row.id !== patch.id) {
      // Only one play can be active at a time.
      return patch.field === "active" && patch.value && row.isActive ? { ...row, isActive: false } : row;
    }
    if (patch.field === "published") {
      return { ...row, pending: true, published: patch.value, isActive: patch.value ? row.isActive : false };
    }
    if (patch.field === "visible") {
      return { ...row, pending: true, hidden: !patch.value, isActive: patch.value ? row.isActive : false };
    }
    return { ...row, pending: true, isActive: patch.value };
  });
}

function sortRows(rows: Row[]) {
  return [...rows].sort((a, b) => {
    if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
    return (parseTimestamp(b.updatedAt) || 0) - (parseTimestamp(a.updatedAt) || 0);
  });
}

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

function successMessage(patch: Patch, title: string) {
  if (patch.field === "published") return patch.value ? `«${title}» publicada.` : `«${title}» pasó a borrador.`;
  if (patch.field === "visible") return patch.value ? `«${title}» ahora es visible.` : `«${title}» quedó oculta.`;
  return patch.value ? `«${title}» es la obra activa.` : `«${title}» ya no es la obra activa.`;
}

function editHref(id: string) {
  return `${ADMIN_BASE_PATH}/obras/${id}`;
}

function isTypingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

/* ---------- Component ---------- */

export function AdminDashboard({ plays }: AdminDashboardProps) {
  const router = useRouter();
  const now = useNow();
  const [, startToggle] = useTransition();
  const [isCreating, startCreate] = useTransition();
  const [isDeleting, startDelete] = useTransition();
  const [rows, addPatch] = useOptimistic<Row[], Patch>(plays, applyPatch);

  const [query, setQuery] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [createError, setCreateError] = useState("");
  const [menuId, setMenuId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AdminPlaySummary | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);

  const searchRef = useRef<HTMLInputElement>(null);
  const createDialogRef = useRef<HTMLDialogElement>(null);
  const deleteDialogRef = useRef<HTMLDialogElement>(null);

  /* Stats */
  const totalPlays = rows.length;
  const liveCount = rows.filter((play) => play.published && !play.hidden).length;
  const actorTotal = rows.reduce((sum, play) => sum + play.actorCount, 0);
  const assignmentTotal = rows.reduce((sum, play) => sum + play.assignmentCount, 0);
  const voteTotal = rows.reduce((sum, play) => sum + play.voteCount, 0);
  const votePossible = rows.reduce((sum, play) => sum + play.actorCount * play.voteBlockCount, 0);
  const votePercent = votePossible ? Math.min(100, Math.round((voteTotal / votePossible) * 100)) : 0;
  const activePlay = rows.find((play) => play.isActive) ?? null;

  const visibleRows = useMemo(() => {
    const sorted = sortRows(rows);
    const needle = query.trim().toLocaleLowerCase("es");
    if (!needle) return sorted;
    return sorted.filter(
      (play) => play.title.toLocaleLowerCase("es").includes(needle) || play.slug.toLowerCase().includes(needle),
    );
  }, [rows, query]);

  /* "/" focuses the search box */
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target) || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      searchRef.current?.focus();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  /* Row menu: close on outside click / Escape */
  useEffect(() => {
    if (!menuId) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target;
      if (target instanceof Element && target.closest(`[data-menu-root="${menuId}"]`)) return;
      setMenuId(null);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setMenuId(null);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuId]);

  /* Toast auto-hide */
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  function notify(kind: Toast["kind"], message: string) {
    setToast((current) => ({ kind, message, key: (current?.key ?? 0) + 1 }));
  }

  /* Toggles */
  function toggle(play: Row, field: ToggleField, value: boolean) {
    const patch: Patch = { id: play.id, field, value };
    const formData = new FormData();
    formData.set("id", play.id);
    if (field === "published") formData.set("published", String(value));
    if (field === "visible") formData.set("hidden", String(!value));
    if (field === "active") formData.set("active", String(value));

    startToggle(async () => {
      addPatch(patch);
      try {
        const result =
          field === "published"
            ? await setPlayPublishedAction(formData)
            : field === "visible"
              ? await setPlayHiddenAction(formData)
              : await setPlayActiveAction(formData);

        if (!result.ok) {
          notify("error", result.error || "No se pudo actualizar la obra.");
          return;
        }
        notify("ok", successMessage(patch, play.title));
        router.refresh();
      } catch {
        notify("error", "No se pudo actualizar la obra.");
      }
    });
  }

  /* Create */
  function openCreate() {
    setNewTitle("");
    setCreateError("");
    createDialogRef.current?.showModal();
  }

  function submitCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = newTitle.trim();
    if (!title) {
      setCreateError("Escribe un título para la obra.");
      return;
    }
    if (title.length > 160) {
      setCreateError("El título es demasiado largo (máximo 160 caracteres).");
      return;
    }

    const formData = new FormData();
    formData.set("title", title);
    startCreate(async () => {
      setCreateError("");
      try {
        const result = await createPlayAction(formData);
        if (!result.ok || !result.id) {
          setCreateError(result.error || "No se pudo crear la obra.");
          return;
        }
        createDialogRef.current?.close();
        router.push(editHref(result.id));
        router.refresh();
      } catch {
        setCreateError("No se pudo crear la obra.");
      }
    });
  }

  /* Delete */
  function askDelete(play: AdminPlaySummary) {
    setMenuId(null);
    setDeleteTarget(play);
    deleteDialogRef.current?.showModal();
  }

  function confirmDelete() {
    if (!deleteTarget) return;
    const target = deleteTarget;
    const formData = new FormData();
    formData.set("id", target.id);
    startDelete(async () => {
      try {
        const result = await deletePlayAction(formData);
        if (!result.ok) {
          notify("error", result.error || "No se pudo eliminar la obra.");
          return;
        }
        deleteDialogRef.current?.close();
        notify("ok", `«${target.title}» se eliminó.`);
        router.refresh();
      } catch {
        notify("error", "No se pudo eliminar la obra.");
      }
    });
  }

  return (
    <>
      <header className="a-topbar a-dash-topbar">
        <div className="a-dash-heading">
          <h1 className="a-h1">Obras</h1>
          <span className="a-muted a-dash-count">{plural(totalPlays, "obra", "obras")}</span>
        </div>

        <div className="a-dash-tools">
          <label className="a-dash-search">
            <Icon name="search" size={16} aria-hidden="true" />
            <span className="a-dash-srOnly">Buscar obras</span>
            <input
              ref={searchRef}
              className="a-input"
              type="search"
              placeholder="Buscar por título o dirección"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setQuery("");
                  event.currentTarget.blur();
                }
              }}
            />
            <span className="a-kbd" aria-hidden="true">
              /
            </span>
          </label>

          <button type="button" className="a-btn a-btn--primary" onClick={openCreate}>
            <Icon name="plusSquare" size={18} aria-hidden="true" />
            Nueva obra
          </button>
        </div>
      </header>

      <div className="a-page">
        {/* KPIs */}
        <section className="a-dash-kpis" aria-label="Resumen">
          <article className="a-card a-dash-kpi">
            <span className="a-dash-kpiIcon">
              <Icon name="eye" size={18} aria-hidden="true" />
            </span>
            <p className="a-eyebrow">Obras publicadas</p>
            <p className="a-dash-kpiValue">
              {liveCount}
              <span className="a-dash-kpiOf"> de {totalPlays}</span>
            </p>
            <p className="a-small a-muted">Publicadas y visibles en el sitio.</p>
          </article>

          <article className="a-card a-dash-kpi">
            <span className="a-dash-kpiIcon">
              <Icon name="user" size={18} aria-hidden="true" />
            </span>
            <p className="a-eyebrow">Actores</p>
            <p className="a-dash-kpiValue">{actorTotal}</p>
            <p className="a-small a-muted">En el reparto de todas las obras.</p>
          </article>

          <article className="a-card a-dash-kpi">
            <span className="a-dash-kpiIcon">
              <Icon name="script" size={18} aria-hidden="true" />
            </span>
            <p className="a-eyebrow">Fragmentos asignados</p>
            <p className="a-dash-kpiValue">{assignmentTotal}</p>
            <p className="a-small a-muted">Líneas del guion repartidas a actores.</p>
          </article>

          <article className="a-card a-dash-kpi">
            <span className="a-dash-kpiIcon">
              <Icon name="ballot" size={18} aria-hidden="true" />
            </span>
            <p className="a-eyebrow">Votos</p>
            {votePossible ? (
              <>
                <p className="a-dash-kpiValue">
                  {voteTotal}
                  <span className="a-dash-kpiOf"> de {votePossible}</span>
                </p>
                <div
                  className="a-dash-bar"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={votePercent}
                  aria-label="Participación en votaciones"
                >
                  <span style={{ width: `${votePercent}%` }} />
                </div>
                <p className="a-small a-muted">{votePercent}% de participación</p>
              </>
            ) : (
              <>
                <p className="a-dash-kpiValue a-dash-kpiValue--muted">—</p>
                <p className="a-small a-muted">Sin votaciones</p>
              </>
            )}
          </article>
        </section>

        {/* Active play */}
        {activePlay ? (
          <section className="a-dash-active" aria-label="Obra activa">
            <span className="a-dash-activeStar" aria-hidden="true">
              ★
            </span>
            <div className="a-dash-activeText">
              <p className="a-dash-activeEyebrow">Obra activa</p>
              <p className="a-dash-activeTitle">{activePlay.title}</p>
              <p className="a-dash-activeSub">Es la que ven los actores al abrir el sitio</p>
            </div>
            <div className="a-dash-activeActions">
              <Link className="a-btn a-dash-btnWhite" href={editHref(activePlay.id)}>
                Editar
              </Link>
              <a
                className="a-btn a-dash-btnOutline"
                href={`/obras/${activePlay.slug}`}
                target="_blank"
                rel="noreferrer"
              >
                <Icon name="phone" size={16} aria-hidden="true" />
                Ver como actor
              </a>
            </div>
          </section>
        ) : null}

        {/* Table */}
        {totalPlays === 0 ? (
          <section className="a-card a-dash-emptyCard">
            <div className="a-empty">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/logo-mark.png" alt="" width={110} height={96} className="a-dash-emptyLogo" />
              <h2 className="a-h2">Aún no hay obras</h2>
              <p>Crea una obra, escribe el guion y reparte las líneas entre tu elenco.</p>
              <button type="button" className="a-btn a-btn--primary" onClick={openCreate}>
                <Icon name="plusSquare" size={18} aria-hidden="true" />
                Crear tu primera obra
              </button>
            </div>
          </section>
        ) : (
          <section className="a-card a-dash-tableCard">
            {visibleRows.length === 0 ? (
              <div className="a-empty">
                <Icon name="search" size={28} aria-hidden="true" />
                <p>
                  Ninguna obra coincide con <strong>«{query.trim()}»</strong>.
                </p>
                <button type="button" className="a-btn a-btn--sm" onClick={() => setQuery("")}>
                  Limpiar búsqueda
                </button>
              </div>
            ) : (
              <table className="a-dash-table">
                <thead>
                  <tr>
                    <th scope="col">Obra</th>
                    <th scope="col">Estado</th>
                    <th scope="col" className="a-dash-num">
                      Reparto
                    </th>
                    <th scope="col" className="a-dash-num">
                      Fragmentos
                    </th>
                    <th scope="col" className="a-dash-num">
                      Votos
                    </th>
                    <th scope="col">Actualizada</th>
                    <th scope="col" className="a-dash-actionsHead">
                      Acciones
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map((play) => {
                    const possible = play.actorCount * play.voteBlockCount;
                    const visible = !play.hidden;
                    const canActivate = play.published && visible;
                    const updated = parseTimestamp(play.updatedAt);
                    const menuOpen = menuId === play.id;
                    return (
                      <tr key={play.id} className={`${play.isActive ? "is-active" : ""} ${play.pending ? "is-pending" : ""}`}>
                        <td data-label="Obra" className="a-dash-titleCell">
                          <Link className="a-dash-title" href={editHref(play.id)}>
                            {play.title}
                          </Link>
                          <a
                            className="a-mono a-dash-slug"
                            href={`/obras/${play.slug}`}
                            target="_blank"
                            rel="noreferrer"
                            title="Abrir la página pública"
                          >
                            /obras/{play.slug}
                          </a>
                        </td>
                        <td data-label="Estado">
                          <div className="a-dash-pills">
                            {play.published ? (
                              <span className="a-pill a-pill--ok">Publicada</span>
                            ) : (
                              <span className="a-pill">Borrador</span>
                            )}
                            {play.hidden ? <span className="a-pill a-pill--warn">Oculta</span> : null}
                            {play.isActive ? <span className="a-pill a-pill--gold">★ Activa</span> : null}
                          </div>
                        </td>
                        <td data-label="Reparto" className="a-dash-num">
                          {plural(play.actorCount, "actor", "actores")}
                        </td>
                        <td data-label="Fragmentos" className="a-dash-num">
                          {play.assignmentCount}
                        </td>
                        <td data-label="Votos" className="a-dash-num">
                          {possible ? `${play.voteCount}/${possible}` : <span className="a-muted">—</span>}
                        </td>
                        <td data-label="Actualizada">
                          <time
                            className="a-muted"
                            dateTime={Number.isNaN(updated) ? undefined : new Date(updated).toISOString()}
                            title={now && !Number.isNaN(updated) ? fullFormatter.format(updated) : undefined}
                          >
                            {relativeTime(updated, now) || "—"}
                          </time>
                        </td>
                        <td data-label="Acciones" className="a-dash-actionsCell">
                          <div className="a-dash-actions">
                            <div className="a-dash-switches">
                              <label className="a-switchLabel a-dash-switch" title="Publicada: la obra deja de ser borrador.">
                                <input
                                  type="checkbox"
                                  className="a-switch"
                                  checked={play.published}
                                  disabled={play.pending}
                                  onChange={(event) => toggle(play, "published", event.target.checked)}
                                />
                                <span>Publicada</span>
                              </label>
                              <label
                                className="a-switchLabel a-dash-switch"
                                title="Visible: aparece en la lista pública de obras."
                              >
                                <input
                                  type="checkbox"
                                  className="a-switch"
                                  checked={visible}
                                  disabled={play.pending}
                                  onChange={(event) => toggle(play, "visible", event.target.checked)}
                                />
                                <span>Visible</span>
                              </label>
                              <label
                                className="a-switchLabel a-dash-switch"
                                title={
                                  canActivate
                                    ? "Activa: es la obra que se abre al entrar al sitio."
                                    : "Solo una obra publicada y visible puede quedar activa."
                                }
                              >
                                <input
                                  type="checkbox"
                                  className="a-switch"
                                  checked={play.isActive}
                                  disabled={play.pending || (!canActivate && !play.isActive)}
                                  onChange={(event) => toggle(play, "active", event.target.checked)}
                                />
                                <span>Activa</span>
                              </label>
                            </div>

                            <Link className="a-btn a-btn--sm" href={editHref(play.id)}>
                              Editar
                            </Link>

                            <div className="a-dash-menuRoot" data-menu-root={play.id}>
                              <button
                                type="button"
                                className="a-btn a-btn--sm a-btn--icon a-btn--ghost"
                                aria-haspopup="menu"
                                aria-expanded={menuOpen}
                                aria-label={`Más acciones para ${play.title}`}
                                onClick={() => setMenuId(menuOpen ? null : play.id)}
                              >
                                <Icon name="more" size={18} aria-hidden="true" />
                              </button>
                              {menuOpen ? (
                                <div className="a-dash-menu" role="menu">
                                  <a
                                    role="menuitem"
                                    className="a-dash-menuItem"
                                    href={`/obras/${play.slug}`}
                                    target="_blank"
                                    rel="noreferrer"
                                    onClick={() => setMenuId(null)}
                                  >
                                    <Icon name="phone" size={16} aria-hidden="true" />
                                    Ver como actor
                                  </a>
                                  <a
                                    role="menuitem"
                                    className="a-dash-menuItem"
                                    href={`/obras/${play.slug}/pdf`}
                                    target="_blank"
                                    rel="noreferrer"
                                    onClick={() => setMenuId(null)}
                                  >
                                    <Icon name="download" size={16} aria-hidden="true" />
                                    PDF del guion
                                  </a>
                                  <a
                                    role="menuitem"
                                    className="a-dash-menuItem"
                                    href={`/obras/${play.slug}/imprimir`}
                                    target="_blank"
                                    rel="noreferrer"
                                    onClick={() => setMenuId(null)}
                                  >
                                    <Icon name="printer" size={16} aria-hidden="true" />
                                    Vista de impresión
                                  </a>
                                  <hr className="a-dash-menuSep" />
                                  <button
                                    type="button"
                                    role="menuitem"
                                    className="a-dash-menuItem a-dash-menuItem--danger"
                                    onClick={() => askDelete(play)}
                                  >
                                    <Icon name="trash" size={16} aria-hidden="true" />
                                    Eliminar obra…
                                  </button>
                                </div>
                              ) : null}
                            </div>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </section>
        )}
      </div>

      {/* Create dialog */}
      <dialog ref={createDialogRef} className="a-dialog" aria-labelledby="a-dash-createTitle">
        <form onSubmit={submitCreate} noValidate>
          <div className="a-dialogBody">
            <h2 id="a-dash-createTitle" className="a-h2">
              Nueva obra
            </h2>
            <label className="a-field">
              <span className="a-label">Título</span>
              <input
                className="a-input"
                name="title"
                autoFocus
                autoComplete="off"
                placeholder="Ej: Romeo y Julieta"
                value={newTitle}
                aria-invalid={createError ? true : undefined}
                onChange={(event) => {
                  setNewTitle(event.target.value);
                  if (createError) setCreateError("");
                }}
              />
            </label>
            {createError ? (
              <p className="a-small a-dash-fieldError" role="alert">
                {createError}
              </p>
            ) : (
              <p className="a-small a-muted">Podrás cambiar el título y la dirección después.</p>
            )}
          </div>
          <div className="a-dialogFoot">
            <button type="button" className="a-btn a-btn--ghost" onClick={() => createDialogRef.current?.close()}>
              Cancelar
            </button>
            <button type="submit" className="a-btn a-btn--primary" disabled={isCreating}>
              {isCreating ? "Creando…" : "Crear obra"}
            </button>
          </div>
        </form>
      </dialog>

      {/* Delete dialog */}
      <dialog
        ref={deleteDialogRef}
        className="a-dialog"
        aria-labelledby="a-dash-deleteTitle"
        onClose={() => setDeleteTarget(null)}
      >
        <div className="a-dialogBody">
          <h2 id="a-dash-deleteTitle" className="a-h2">
            ¿Eliminar «{deleteTarget?.title}»?
          </h2>
          <p>
            Se borrarán la obra, su reparto, las asignaciones de fragmentos y los votos. Esta acción no se puede
            deshacer.
          </p>
        </div>
        <div className="a-dialogFoot">
          <button
            type="button"
            className="a-btn a-btn--ghost"
            onClick={() => deleteDialogRef.current?.close()}
            disabled={isDeleting}
          >
            Cancelar
          </button>
          <button type="button" className="a-btn a-dash-btnDanger" onClick={confirmDelete} disabled={isDeleting}>
            <Icon name="trash" size={16} aria-hidden="true" />
            {isDeleting ? "Eliminando…" : "Eliminar obra"}
          </button>
        </div>
      </dialog>

      {toast ? (
        <div key={toast.key} className={`a-toast ${toast.kind === "error" ? "a-toast--error" : ""}`} role="status" aria-live="polite">
          <Icon name={toast.kind === "error" ? "close" : "check"} size={18} aria-hidden="true" />
          <span>{toast.message}</span>
        </div>
      ) : null}
    </>
  );
}
