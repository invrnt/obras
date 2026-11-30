"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";

import { Icon, type IconName } from "@/components/public/app/icons";
import { Avatar } from "@/components/public/app/ui";
import type { PlaySync } from "@/components/public/app/use-play-sync";
import { estimateStorage, formatBytes } from "@/lib/client/offline-store";
import { STORAGE_KEY_PREFIX } from "@/lib/constants";
import { getAudioTracks, initials, splitActorName } from "@/lib/script-model";
import type { PublicPlayDetail } from "@/lib/types";

import "./more.css";

type MoreTabProps = {
  play: PublicPlayDetail;
  actorId: string;
  sync: PlaySync;
  standalone: boolean;
  onChangeActor: () => void;
  onOpenSettings: () => void;
  onOpenTracks: () => void;
  onOpenInstall: () => void;
  onDeleted: () => void;
};

type TileTone = "plain" | "gold" | "accent" | "ok" | "danger";

type CheckResult = "updated" | "current" | "offline" | "gone";

const CHECK_MESSAGES: Record<CheckResult, string> = {
  current: "Ya tienes la última versión",
  updated: "Guion actualizado",
  offline: "Sin conexión: se revisará al volver",
  gone: "La obra ya no está publicada",
};

function shortDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "short" }).format(date).replace(/\.$/, "");
}

function Tile({ icon, tone = "plain" }: { icon: IconName; tone?: TileTone }) {
  return (
    <span className={`e-tile e-more-tile e-more-tile--${tone}`} aria-hidden="true">
      <Icon name={icon} size={18} />
    </span>
  );
}

function Chevron() {
  return <Icon name="forward" size={18} className="e-more-chev" />;
}

export function MoreTab({
  play,
  actorId,
  sync,
  standalone,
  onChangeActor,
  onOpenSettings,
  onOpenTracks,
  onOpenInstall,
  onDeleted,
}: MoreTabProps) {
  const actor = play.actors.find((item) => item.id === actorId) ?? null;
  const identity = actor ? splitActorName(actor.name) : null;
  const displayName = identity ? identity.role || identity.person : "";
  const identitySub = identity ? (identity.role ? `${identity.person} · ${play.title}` : play.title) : play.title;

  const hasTracks = useMemo(() => {
    try {
      return getAudioTracks(play.markdown).length > 0;
    } catch {
      return false;
    }
  }, [play.markdown]);

  const base = `/obras/${encodeURIComponent(play.slug)}`;
  const actorQuery = actor ? `?actor=${encodeURIComponent(actor.id)}` : "";

  /* ---------- Share ---------- */
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    },
    [],
  );

  const flashShare = (message: string) => {
    setShareFeedback(message);
    if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    feedbackTimer.current = setTimeout(() => setShareFeedback(null), 3000);
  };

  const share = async () => {
    const url = `${window.location.origin}${base}`;
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: play.title, url });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      flashShare("Enlace copiado");
    } catch {
      flashShare("No se pudo copiar el enlace");
    }
  };

  /* ---------- Updates ---------- */
  const [checkResult, setCheckResult] = useState<CheckResult | null>(null);

  const check = async () => {
    setCheckResult(null);
    try {
      setCheckResult(await sync.checkForUpdates());
    } catch {
      setCheckResult("offline");
    }
  };

  /* ---------- Storage ---------- */
  const [storage, setStorage] = useState<{ usage: number; quota: number; persisted: boolean } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void estimateStorage().then((result) => {
      if (!cancelled) setStorage(result);
    });
    return () => {
      cancelled = true;
    };
  }, [sync.status, sync.bytes]);

  /* ---------- Delete ---------- */
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const removeData = async () => {
    setDeleting(true);
    try {
      await sync.removeLocalCopy();
    } catch {
      // keep going: local keys are still removed
    }
    try {
      const prefix = `${STORAGE_KEY_PREFIX}:`;
      const keys: string[] = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const key = window.localStorage.key(i);
        if (key && key.startsWith(prefix) && key.includes(play.id)) keys.push(key);
      }
      keys.forEach((key) => window.localStorage.removeItem(key));
    } catch {
      // storage unavailable
    }
    setDeleting(false);
    setConfirming(false);
    onDeleted();
  };

  /* ---------- Offline status ---------- */
  const status = sync.status;
  const chip =
    status === "saved"
      ? { className: "e-chip e-chip--ok", text: "Al día" }
      : status === "saving"
        ? { className: "e-chip e-chip--info", text: `Guardando ${Math.round(Math.max(0, Math.min(1, sync.progress)) * 100)} %` }
        : status === "error"
          ? { className: "e-chip e-chip--accent", text: "Incompleto" }
          : { className: "e-chip", text: "Sin guardar" };
  const dateText = shortDate(play.updatedAt);
  const statusSub = [dateText ? `Versión del ${dateText}` : "", sync.bytes > 0 ? formatBytes(sync.bytes) : ""]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="e-column e-screen e-screen--tabs e-more">
      <h1 className="e-h1 e-more-title">Más</h1>

      <section className="e-more-identity" aria-label="Tu personaje">
        <Avatar text={identity ? initials(displayName) : "?"} active={Boolean(actor)} size={48} />
        <span className="e-rowText">
          {actor ? (
            <>
              <span className="e-disp e-more-identityName">{displayName}</span>
              <span className="e-rowSub">{identitySub}</span>
            </>
          ) : (
            <>
              <span className="e-disp e-more-identityName">Aún no eliges personaje</span>
              <span className="e-rowSub">{play.title}</span>
            </>
          )}
        </span>
        <button type="button" className="e-more-change" onClick={onChangeActor}>
          {actor ? "Cambiar" : "Elegir"}
        </button>
      </section>

      <section className="e-more-section" aria-labelledby="e-more-share">
        <h2 id="e-more-share" className="e-more-groupTitle">
          Compartir e imprimir
        </h2>
        <div className="e-group">
          {actor ? (
            <a className="e-row" href={`${base}/pdf${actorQuery}`}>
              <Tile icon="file" tone="gold" />
              <span className="e-rowText">
                <span className="e-more-rowTitle">PDF con mis líneas</span>
                <span className="e-rowSub">Tus partes resaltadas · A4</span>
              </span>
              <Chevron />
            </a>
          ) : null}
          <a className="e-row" href={`${base}/pdf`}>
            <Tile icon="download" />
            <span className="e-rowText">
              <span className="e-more-rowTitle">Guion completo en PDF</span>
            </span>
            <Chevron />
          </a>
          <a className="e-row" href={`${base}/imprimir${actorQuery}`}>
            <Tile icon="printer" />
            <span className="e-rowText">
              <span className="e-more-rowTitle">Vista de impresión</span>
            </span>
            <Chevron />
          </a>
          <button type="button" className="e-row" onClick={() => void share()}>
            <Tile icon="link" />
            <span className="e-rowText">
              <span className="e-more-rowTitle">Compartir enlace de la obra</span>
              {shareFeedback ? (
                <span className="e-rowSub e-more-feedback" role="status">
                  {shareFeedback}
                </span>
              ) : null}
            </span>
            {shareFeedback ? <Icon name="check" size={18} className="e-more-okIcon" /> : <Chevron />}
          </button>
        </div>
      </section>

      <section className="e-more-section" aria-labelledby="e-more-reading">
        <h2 id="e-more-reading" className="e-more-groupTitle">
          Lectura
        </h2>
        <div className="e-group">
          <button type="button" className="e-row" onClick={onOpenSettings}>
            <Tile icon="eye" />
            <span className="e-rowText">
              <span className="e-more-rowTitle">Ajustes de lectura</span>
              <span className="e-rowSub">Tamaño, tema y resaltado</span>
            </span>
            <Chevron />
          </button>
          {hasTracks ? (
            <button type="button" className="e-row" onClick={onOpenTracks}>
              <Tile icon="music" />
              <span className="e-rowText">
                <span className="e-more-rowTitle">Pistas de audio</span>
              </span>
              <Chevron />
            </button>
          ) : null}
        </div>
      </section>

      <section className="e-more-section" aria-labelledby="e-more-device">
        <h2 id="e-more-device" className="e-more-groupTitle">
          En este teléfono
        </h2>
        <div className="e-group">
          <div className="e-row e-more-static">
            <Tile icon={status === "saved" ? "check" : status === "error" ? "wifiOff" : "download"} tone={status === "saved" ? "ok" : "plain"} />
            <span className="e-rowText">
              <span className="e-more-rowTitle">Guardado sin conexión</span>
              {statusSub ? <span className="e-rowSub">{statusSub}</span> : null}
            </span>
            <span className={chip.className}>
              {status === "saved" ? <span className="e-more-dot" aria-hidden="true" /> : null}
              {chip.text}
            </span>
          </div>

          <button type="button" className="e-row" onClick={() => void check()} disabled={sync.checking} aria-busy={sync.checking}>
            <Tile icon="refresh" />
            <span className="e-rowText">
              <span className="e-more-rowTitle">{sync.checking ? "Buscando actualizaciones…" : "Buscar actualizaciones"}</span>
              <span className="e-rowSub e-more-feedback" role="status">
                {!sync.checking && checkResult ? CHECK_MESSAGES[checkResult] : ""}
              </span>
            </span>
            {sync.checking ? <span className="e-more-spinner" aria-hidden="true" /> : <Chevron />}
          </button>

          {!standalone ? (
            <button type="button" className="e-row" onClick={onOpenInstall}>
              <Tile icon="phone" tone="accent" />
              <span className="e-rowText">
                <span className="e-more-rowTitle">Instalar la app</span>
                <span className="e-rowSub">Recomendado: así no se borra</span>
              </span>
              <span className="e-more-pill" aria-hidden="true">
                Instalar
              </span>
            </button>
          ) : null}

          {storage ? (
            <div className="e-row e-more-static">
              <Tile icon={storage.persisted ? "shieldCheck" : "shield"} tone={storage.persisted ? "ok" : "plain"} />
              <span className="e-rowText">
                <span className="e-more-rowTitle">Espacio usado</span>
                <span className="e-rowSub">
                  {formatBytes(storage.usage)}
                  {storage.quota > 0 ? ` de ${formatBytes(storage.quota)} disponibles` : ""}
                </span>
              </span>
              {storage.persisted ? <span className="e-chip e-chip--ok">Protegido</span> : null}
            </div>
          ) : null}

          <button
            type="button"
            className="e-row e-more-danger"
            onClick={() => setConfirming(true)}
            aria-expanded={confirming}
            aria-controls="e-more-confirm"
          >
            <Tile icon="trash" tone="danger" />
            <span className="e-rowText">
              <span className="e-more-rowTitle">Borrar datos de esta obra</span>
            </span>
          </button>

          {confirming ? (
            <div id="e-more-confirm" className="e-more-confirm" role="group" aria-label="Confirmar borrado">
              <p className="e-more-confirmText">
                Se borrará el guion guardado, tus avances de ensayo y tu personaje en este teléfono.
              </p>
              <div className="e-more-confirmActions">
                <button
                  type="button"
                  className="e-btn e-btn--danger e-btn--small"
                  onClick={() => void removeData()}
                  disabled={deleting}
                >
                  {deleting ? "Borrando…" : "Borrar"}
                </button>
                <button
                  type="button"
                  className="e-btn e-btn--outline e-btn--small"
                  onClick={() => setConfirming(false)}
                  disabled={deleting}
                >
                  Cancelar
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </section>

      <section className="e-more-section" aria-labelledby="e-more-help">
        <h2 id="e-more-help" className="e-more-groupTitle">
          Ayuda
        </h2>
        <div className="e-group">
          <Link className="e-row" href="/obras">
            <Tile icon="library" />
            <span className="e-rowText">
              <span className="e-more-rowTitle">Mis obras</span>
            </span>
            <Chevron />
          </Link>
        </div>
      </section>

      <p className="e-more-footer">Ensayo</p>
    </div>
  );
}
