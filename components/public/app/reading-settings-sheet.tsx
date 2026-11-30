"use client";

import { useId } from "react";

import type { HighlightColor, ReadingPrefs, ReadingTheme } from "@/components/public/app/hooks";
import { Icon } from "@/components/public/app/icons";
import { Sheet, SwitchRow } from "@/components/public/app/ui";

import "./more.css";

type ReadingSettingsSheetProps = {
  open: boolean;
  onClose: () => void;
  prefs: ReadingPrefs;
  setPrefs: (patch: Partial<ReadingPrefs>) => void;
};

const SIZES: ReadingPrefs["size"][] = [1, 2, 3, 4, 5];
const SIZE_LABELS: Record<ReadingPrefs["size"], string> = {
  1: "Muy pequeña",
  2: "Pequeña",
  3: "Mediana",
  4: "Grande",
  5: "Muy grande",
};

const THEMES: Array<{ value: ReadingTheme; label: string }> = [
  { value: "light", label: "Claro" },
  { value: "sepia", label: "Sepia" },
  { value: "dark", label: "Oscuro" },
];

const HIGHLIGHTS: Array<{ value: HighlightColor; label: string }> = [
  { value: "gold", label: "Dorado" },
  { value: "blue", label: "Azul" },
  { value: "green", label: "Verde" },
  { value: "pink", label: "Rosa" },
];

export function ReadingSettingsSheet({ open, onClose, prefs, setPrefs }: ReadingSettingsSheetProps) {
  const sizeLabelId = useId();
  const themeLabelId = useId();
  const highlightLabelId = useId();

  if (!open) return null;

  const size = prefs.size;
  const setSize = (next: number) => {
    const clamped = Math.max(1, Math.min(5, Math.round(next))) as ReadingPrefs["size"];
    if (clamped !== size) setPrefs({ size: clamped });
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Lectura"
      className="e-more-settings"
      footer={
        <button type="button" className="e-btn e-btn--primary" onClick={onClose}>
          <Icon name="check" size={20} />
          Listo
        </button>
      }
    >
      <div className="e-more-field">
        <div className="e-more-fieldHead">
          <p id={sizeLabelId} className="e-more-label">
            Tamaño de letra
          </p>
          <span className="e-small e-muted" aria-live="polite">
            {SIZE_LABELS[size]} · {size} de 5
          </span>
        </div>
        <div className="e-more-sizeCtl" role="group" aria-labelledby={sizeLabelId}>
          <button
            type="button"
            className="e-more-stepA e-more-stepA--small"
            aria-label="Letra más pequeña"
            onClick={() => setSize(size - 1)}
            disabled={size <= 1}
          >
            A−
          </button>
          <div className="e-more-stops">
            <span className="e-more-track" aria-hidden="true" />
            <span className="e-more-trackFill" aria-hidden="true" style={{ width: `calc((100% - 44px) * ${(size - 1) / 4})` }} />
            {SIZES.map((stop) => (
              <button
                key={stop}
                type="button"
                className="e-more-stop"
                aria-label={`Tamaño ${stop}: ${SIZE_LABELS[stop]}`}
                aria-pressed={stop === size}
                onClick={() => setSize(stop)}
              >
                <span
                  className={`e-more-dot5 ${stop === size ? "is-on" : stop < size ? "is-past" : ""}`.trim()}
                  aria-hidden="true"
                />
              </button>
            ))}
          </div>
          <button
            type="button"
            className="e-more-stepA e-more-stepA--big"
            aria-label="Letra más grande"
            onClick={() => setSize(size + 1)}
            disabled={size >= 5}
          >
            A+
          </button>
        </div>
      </div>

      <div className="e-more-field">
        <p id={themeLabelId} className="e-more-label">
          Tema
        </p>
        <div className="e-more-themes" role="group" aria-labelledby={themeLabelId}>
          {THEMES.map((theme) => {
            const on = prefs.theme === theme.value;
            return (
              <button
                key={theme.value}
                type="button"
                className={`e-more-theme ${on ? "is-on" : ""}`.trim()}
                aria-pressed={on}
                onClick={() => setPrefs({ theme: theme.value })}
              >
                <span className={`e-more-preview e-more-preview--${theme.value}`} aria-hidden="true">
                  <span />
                  <span />
                  <span />
                </span>
                <span className="e-more-themeLabel">
                  {on ? <Icon name="check" size={14} /> : null}
                  {theme.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="e-more-switches">
        <SwitchRow
          label="Mantener la pantalla encendida"
          description="Mientras ensayas"
          checked={prefs.keepAwake}
          onChange={(checked) => setPrefs({ keepAwake: checked })}
        />
        <SwitchRow
          label="Mostrar acotaciones"
          description="Indicaciones de escena en cursiva"
          checked={prefs.showDirections}
          onChange={(checked) => setPrefs({ showDirections: checked })}
        />
        <SwitchRow
          label="Atenuar líneas de otros"
          description="Tus líneas resaltan aún más"
          checked={prefs.dimOthers}
          onChange={(checked) => setPrefs({ dimOthers: checked })}
        />
      </div>

      <div className="e-more-field">
        <p id={highlightLabelId} className="e-more-label">
          Color de tu resaltado
        </p>
        <div className="e-more-highlights" role="radiogroup" aria-labelledby={highlightLabelId}>
          {HIGHLIGHTS.map((color) => {
            const on = prefs.highlight === color.value;
            return (
              <button
                key={color.value}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={color.label}
                className={`e-more-hl ${on ? "is-on" : ""}`.trim()}
                data-color={color.value}
                onClick={() => setPrefs({ highlight: color.value })}
              >
                <span aria-hidden="true">Aa</span>
                {on ? (
                  <span className="e-more-hlCheck" aria-hidden="true">
                    <Icon name="check" size={12} strokeWidth={3} />
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>
    </Sheet>
  );
}
