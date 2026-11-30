"use client";

import { useSyncExternalStore } from "react";

import { Icon } from "@/components/public/app/icons";
import { Sheet } from "@/components/public/app/ui";
import type { LineChange, MyLinesDiff } from "@/lib/script-model";

import "./more.css";

type UpdateSheetProps = {
  open: boolean;
  onClose: () => void;
  onView: () => void;
  diff: MyLinesDiff;
  updatedAt: string;
};

const KIND: Record<LineChange["kind"], { label: string; className: string }> = {
  changed: { label: "Cambió", className: "e-chip e-chip--info" },
  added: { label: "Nueva", className: "e-chip e-chip--ok" },
  removed: { label: "Se quitó", className: "e-chip e-chip--accent" },
};

/* Current time, coarse to the minute (stable snapshot, no Date.now() during render). */
const MINUTE = 60_000;
function subscribeMinute(listener: () => void) {
  const id = window.setInterval(listener, MINUTE);
  return () => window.clearInterval(id);
}
function getMinute() {
  return Math.floor(Date.now() / MINUTE);
}
function getServerMinute(): number | null {
  return null;
}

function shortDate(date: Date): string {
  return new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "short" }).format(date).replace(/\.$/, "");
}

function describeWhen(updatedAt: string, nowMinute: number | null): string {
  const date = new Date(updatedAt);
  if (Number.isNaN(date.getTime())) return "Hace poco";
  if (nowMinute === null) return `El ${shortDate(date)}`;
  const minutes = Math.max(0, Math.floor((nowMinute * MINUTE - date.getTime()) / MINUTE));
  if (minutes < 1) return "Hace un momento";
  if (minutes < 60) return minutes === 1 ? "Hace 1 minuto" : `Hace ${minutes} minutos`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? "Hace 1 hora" : `Hace ${hours} horas`;
  if (hours < 48) return "Ayer";
  return `El ${shortDate(date)}`;
}

export function UpdateSheet({ open, onClose, onView, diff, updatedAt }: UpdateSheetProps) {
  const nowMinute = useSyncExternalStore(subscribeMinute, getMinute, getServerMinute);

  if (!open) return null;

  const changes = diff.changes;

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="La dirección actualizó el guion"
      hideTitle
      className="e-more-update"
      footer={
        <>
          <button type="button" className="e-btn e-btn--primary" onClick={onView}>
            <Icon name="script" size={20} />
            Ver en el guion
          </button>
          <button type="button" className="e-btn e-btn--ghost" onClick={onClose}>
            Entendido
          </button>
        </>
      }
    >
      <div className="e-more-updHead">
        <span className="e-more-updIcon" aria-hidden="true">
          <Icon name="sparkDoc" size={24} />
        </span>
        <div className="e-more-updText">
          <p className="e-disp e-more-updTitle" aria-hidden="true">
            La dirección actualizó el guion
          </p>
          <p className="e-more-updSub">{describeWhen(updatedAt, nowMinute)} · ya está guardado en tu teléfono</p>
        </div>
      </div>

      <div className="e-more-changes">
        {changes.length > 0 ? (
          <>
            <h3 className="e-more-label">Cambios en tus líneas ({changes.length})</h3>
            <ul className="e-more-changeList">
              {changes.map((change, index) => {
                const kind = KIND[change.kind];
                return (
                  <li key={`${change.kind}-${index}`} className="e-more-changeCard">
                    <div className="e-more-changeHead">
                      <span className="e-more-changeSection">{change.sectionTitle ?? "Guion"}</span>
                      <span className={kind.className}>{kind.label}</span>
                    </div>
                    {change.before !== undefined ? (
                      <div className="e-more-diff e-more-diff--before">
                        <span className="e-more-diffMark" aria-hidden="true">
                          −
                        </span>
                        <span className="e-more-diffText">
                          <span className="e-srOnly">Antes: </span>
                          <del>{change.before}</del>
                        </span>
                      </div>
                    ) : null}
                    {change.after !== undefined ? (
                      <div className="e-more-diff e-more-diff--after">
                        <span className="e-more-diffMark" aria-hidden="true">
                          +
                        </span>
                        <span className="e-more-diffText">
                          <span className="e-srOnly">Ahora: </span>
                          {change.after}
                        </span>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <p className="e-more-noChanges">
            <Icon name="check" size={18} />
            Tus líneas no cambiaron.
          </p>
        )}
        {diff.otherChanges ? <p className="e-more-updSub">También hubo cambios en otras partes del guion.</p> : null}
      </div>
    </Sheet>
  );
}
