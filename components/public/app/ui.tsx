"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

import { Icon, type IconName } from "@/components/public/app/icons";

/* ---------- Bottom sheet ---------- */

type SheetProps = {
  open: boolean;
  onClose: () => void;
  title?: string;
  /** Visually hide the title (still used as the accessible name). */
  hideTitle?: boolean;
  children: ReactNode;
  /** Sticky footer (buttons). */
  footer?: ReactNode;
  className?: string;
};

/** Modal bottom sheet: backdrop click / Escape close it; locks page scroll while open. */
export function Sheet({ open, onClose, title, hideTitle = false, children, footer, className = "" }: SheetProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    panelRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="e-sheetLayer">
      <button type="button" className="e-backdrop" aria-label="Cerrar" onClick={onClose} />
      <div
        ref={panelRef}
        className={`e-sheet ${className}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
      >
        <div className="e-grabber" aria-hidden="true" />
        {title ? (
          <div className={hideTitle ? "e-srOnly" : "e-sheetHead"}>
            <h2 id={titleId} className="e-disp e-sheetTitle">
              {title}
            </h2>
            {hideTitle ? null : (
              <button type="button" className="e-iconBtn e-iconBtn--soft" aria-label="Cerrar" onClick={onClose}>
                <Icon name="close" size={18} />
              </button>
            )}
          </div>
        ) : null}
        <div className="e-sheetBody">{children}</div>
        {footer ? <div className="e-sheetFoot">{footer}</div> : null}
      </div>
    </div>
  );
}

/* ---------- Tab bar ---------- */

export type AppTab = "guion" | "escenas" | "ensayar" | "mas";

const TABS: Array<{ id: AppTab; label: string; icon: IconName }> = [
  { id: "guion", label: "Guion", icon: "script" },
  { id: "escenas", label: "Escenas", icon: "list" },
  { id: "ensayar", label: "Ensayar", icon: "mic" },
  { id: "mas", label: "Más", icon: "more" },
];

export function TabBar({ tab, onChange }: { tab: AppTab; onChange: (tab: AppTab) => void }) {
  return (
    <nav className="e-tabbar" aria-label="Secciones">
      {TABS.map((item) => (
        <button
          key={item.id}
          type="button"
          className={`e-tab ${tab === item.id ? "is-on" : ""}`}
          aria-current={tab === item.id ? "page" : undefined}
          onClick={() => onChange(item.id)}
        >
          <Icon name={item.icon} size={24} />
          <span>{item.label}</span>
        </button>
      ))}
    </nav>
  );
}

/* ---------- Switch (checkbox) ---------- */

type SwitchRowProps = {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
};

export function SwitchRow({ label, description, checked, onChange }: SwitchRowProps) {
  return (
    <label className="e-switchRow">
      <span className="e-switchText">
        <span className="e-switchLabel">{label}</span>
        {description ? <span className="e-muted e-small">{description}</span> : null}
      </span>
      <input
        type="checkbox"
        role="switch"
        className="e-switch"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  );
}

/* ---------- Segmented control (radio group) ---------- */

type SegmentedProps<T extends string> = {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
};

export function Segmented<T extends string>({ label, value, options, onChange }: SegmentedProps<T>) {
  const name = useId();
  return (
    <div className="e-segmented" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <label key={option.value} className={`e-segment ${option.value === value ? "is-on" : ""}`}>
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={option.value === value}
            onChange={() => onChange(option.value)}
          />
          <span>{option.label}</span>
        </label>
      ))}
    </div>
  );
}

/* ---------- Misc ---------- */

export function Avatar({ text, active = false, size = 42 }: { text: string; active?: boolean; size?: number }) {
  return (
    <span className={`e-avatar ${active ? "is-on" : ""}`} style={{ width: size, height: size }} aria-hidden="true">
      {text}
    </span>
  );
}

const LOGO_SRC = "/brand/logo-mark.png";
/** Width / height of the logo mark (public/brand/logo-mark.png, transparent background). */
const LOGO_RATIO = 949 / 825;

/**
 * Brand logo. "mark" = the curtain mark alone, `size` px tall (headers).
 * "tile" = the home-screen app icon look: mark centred on a cream rounded square, `size` px wide.
 */
export function Logo({ size = 36, variant = "mark" }: { size?: number; variant?: "mark" | "tile" }) {
  if (variant === "tile") {
    const markWidth = Math.round(size * 0.74);
    return (
      <span className="e-logo e-logo--tile" style={{ width: size, height: size }} aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={LOGO_SRC} alt="" width={markWidth} height={Math.round(markWidth / LOGO_RATIO)} decoding="async" />
      </span>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      className="e-logo"
      src={LOGO_SRC}
      alt=""
      aria-hidden="true"
      width={Math.round(size * LOGO_RATIO)}
      height={size}
      decoding="async"
    />
  );
}

export function ProgressBar({ value, label }: { value: number; label?: string }) {
  const percent = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <div className="e-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label={label}>
      <div className="e-progressFill" style={{ width: `${percent}%` }} />
    </div>
  );
}

/** Small transient message above the tab bar. */
export function Toast({ children, icon, action }: { children: ReactNode; icon?: IconName; action?: ReactNode }) {
  return (
    <div className="e-toast" role="status">
      {icon ? <Icon name={icon} size={20} /> : null}
      <span className="e-toastText">{children}</span>
      {action}
    </div>
  );
}
