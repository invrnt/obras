"use client";

import { useEffect, useRef, type CSSProperties } from "react";

import { Icon } from "@/components/public/app/icons";
import { actorLabel, initials, splitActorName } from "@/lib/script-model";
import type { ActorSummary } from "@/lib/types";

type SelectionContextMenuProps = {
  left: number;
  top: number;
  placement: "top" | "bottom";
  /** Horizontal shift (px) of the arrow from the menu centre, when the menu was clamped to the viewport. */
  arrowOffset?: number;
  selectedText: string;
  actors: ActorSummary[];
  selectedActorIds: string[];
  /** Actor focused in the cast panel: offers a one-click "Solo …" assignment. */
  focusedActor?: ActorSummary | null;
  disabled: boolean;
  onToggleActor: (actorId: string) => void;
  /** Saves with the given actors, or with `selectedActorIds` when omitted. */
  onSave: (actorIds?: string[]) => void;
  onClose: () => void;
};

const PREVIEW_LIMIT = 140;

export function SelectionContextMenu({
  left,
  top,
  placement,
  arrowOffset = 0,
  selectedText,
  actors,
  selectedActorIds,
  focusedActor = null,
  disabled,
  onToggleActor,
  onSave,
  onClose,
}: SelectionContextMenuProps) {
  const canSave = selectedText.trim().length > 0 && selectedActorIds.length > 0 && !disabled;
  const trimmed = selectedText.trim().replace(/\s+/g, " ");
  const preview = trimmed.length > PREVIEW_LIMIT ? `${trimmed.slice(0, PREVIEW_LIMIT).trim()}…` : trimmed;
  const latest = useRef({ canSave, onSave, onClose });
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    latest.current = { canSave, onSave, onClose };
  });

  // Enter saves, Esc closes (captured so the textarea doesn't replace the selection with a newline).
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.isComposing) return;

      // Only react while the user is in the script textarea or the menu itself (not in other inputs).
      const target = event.target;
      const inMenu = target instanceof Node && menuRef.current?.contains(target);
      if (!(target instanceof HTMLTextAreaElement) && !inMenu && target !== document.body) return;

      if (event.key === "Escape") {
        event.preventDefault();
        latest.current.onClose();
        return;
      }

      if (event.key === "Enter" && !event.shiftKey && !event.altKey && latest.current.canSave) {
        event.preventDefault();
        latest.current.onSave();
      }
    }

    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, []);

  return (
    <div
      ref={menuRef}
      className={`a-sel ${placement === "bottom" ? "a-sel--below" : "a-sel--above"}`}
      style={{ left, top, "--a-sel-arrow": `${arrowOffset}px` } as CSSProperties}
      role="dialog"
      aria-label="Asignar fragmento seleccionado"
      onMouseDown={(event) => event.preventDefault()}
    >
      <span className="a-sel-arrow" aria-hidden="true" />

      <div className="a-sel-head">
        <span className="a-sel-eyebrow">Asignar fragmento</span>
        <button className="a-sel-close" type="button" onClick={onClose} aria-label="Cerrar">
          <Icon name="close" size={14} />
        </button>
      </div>

      <blockquote className="a-sel-quote">{preview}</blockquote>

      {focusedActor ? (
        <button
          className="a-sel-quick"
          type="button"
          disabled={disabled || !trimmed}
          onClick={() => onSave([focusedActor.id])}
        >
          <span className="a-sel-avatar is-focus" aria-hidden="true">
            {initials(actorLabel(focusedActor))}
          </span>
          <span>
            Solo <strong>{actorLabel(focusedActor)}</strong>
          </span>
          <Icon name="arrowRight" size={14} />
        </button>
      ) : null}

      <div className="a-sel-actors" role="group" aria-label="Actores">
        {actors.length ? null : <span className="a-muted a-small">Primero agrega actores en «Reparto».</span>}
        {actors.map((actor) => {
          const isSelected = selectedActorIds.includes(actor.id);
          const { person, role } = splitActorName(actor.name);

          return (
            <button
              key={actor.id}
              className={`a-sel-chip ${isSelected ? "is-on" : ""}`}
              type="button"
              onClick={() => onToggleActor(actor.id)}
              aria-pressed={isSelected}
              title={actor.name}
            >
              <span className="a-sel-avatar" aria-hidden="true">
                {isSelected ? <Icon name="check" size={12} strokeWidth={3} /> : initials(role || person)}
              </span>
              <span className="a-sel-chipText">{role || person}</span>
            </button>
          );
        })}
      </div>

      <div className="a-sel-foot">
        <span className="a-sel-hint">
          <kbd className="a-kbd">Enter</kbd> guardar · <kbd className="a-kbd">Esc</kbd> cerrar
        </span>
        <button className="a-btn a-btn--primary a-btn--sm" type="button" onClick={() => onSave()} disabled={!canSave}>
          Guardar
        </button>
      </div>
    </div>
  );
}
