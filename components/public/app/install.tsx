"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { useInstallState } from "@/components/public/app/hooks";
import { Icon, type IconName } from "@/components/public/app/icons";
import { Logo, Sheet } from "@/components/public/app/ui";
import { promptInstall, type InstallPlatform } from "@/lib/client/install";

import "./install.css";

type InstallPanelProps = {
  variant: "ready" | "sheet";
  onDone: () => void;
  onSkip?: () => void;
};

type View = "offer" | "steps" | "installed";

const BENEFITS: Array<{ icon: IconName; title: string; sub: string }> = [
  { icon: "wifiOff", title: "Funciona en el ensayo sin internet", sub: "Aunque el lugar no tenga señal." },
  { icon: "phone", title: "Un toque desde tu pantalla de inicio", sub: "Abre directo en tus líneas." },
  { icon: "shield", title: "El teléfono no borra tu guion", sub: "El navegador sí puede hacerlo si no se instala." },
];

/** Install offer → native prompt / manual steps → success. Used in ReadyScreen ("ready") and InstallSheet ("sheet"). */
export function InstallPanel({ variant, onDone, onSkip }: InstallPanelProps) {
  const install = useInstallState();
  const [view, setView] = useState<View>("offer");
  const [busy, setBusy] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const previousViewRef = useRef<string | null>(null);

  const effectiveView: View | "standalone" = install.standalone
    ? "standalone"
    : install.justInstalled
      ? "installed"
      : view;

  // Move focus to the new heading when the view changes (not on first render).
  useEffect(() => {
    const previous = previousViewRef.current;
    previousViewRef.current = effectiveView;
    if (previous !== null && previous !== effectiveView) headingRef.current?.focus();
  }, [effectiveView]);

  async function handleInstall() {
    if (!install.canPrompt) {
      setView("steps");
      return;
    }
    setBusy(true);
    try {
      const outcome = await promptInstall();
      if (outcome === "accepted") setView("installed");
      else if (outcome === "unavailable") setView("steps");
    } catch {
      setView("steps");
    } finally {
      setBusy(false);
    }
  }

  const className = `e-in e-in--${variant}`;
  const closeButton =
    variant === "sheet" ? (
      <button type="button" className="e-iconBtn e-iconBtn--soft e-in-close" aria-label="Cerrar" onClick={onDone}>
        <Icon name="close" size={18} />
      </button>
    ) : null;

  if (effectiveView === "standalone") {
    return (
      <div className={className}>
        <div className="e-in-done">
          <span className="e-in-okTile">
            <Icon name="check" size={26} strokeWidth={2.6} />
          </span>
          <div className="e-in-head">
            <h2 ref={headingRef} tabIndex={-1} className="e-h2 e-in-title">
              La app ya está instalada
            </h2>
            <p className="e-lead">La estás usando desde tu pantalla de inicio, con o sin internet.</p>
          </div>
        </div>
        <div className="e-in-actions">
          <button type="button" className="e-btn e-btn--primary" onClick={onDone}>
            Listo
          </button>
        </div>
      </div>
    );
  }

  if (effectiveView === "installed") {
    return (
      <div className={className}>
        <div className="e-in-home" aria-hidden="true">
          {Array.from({ length: 5 }, (_, index) => (
            <span key={`a${index}`} className="e-in-homeApp" />
          ))}
          <span className="e-in-homeMine">
            <span className="e-in-ring">
              <Logo size={52} variant="tile" />
            </span>
            <span className="e-in-homeLabel">Ensayo</span>
          </span>
          {Array.from({ length: 2 }, (_, index) => (
            <span key={`b${index}`} className="e-in-homeApp" />
          ))}
        </div>
        <div className="e-in-head">
          <p className="e-eyebrow e-in-eyebrowOk">Instalada</p>
          <h2 ref={headingRef} tabIndex={-1} className="e-h1 e-in-title e-in-title--big">
            Ensayo ya está en tu pantalla de inicio
          </h2>
          <p className="e-lead">Ábrela desde ese ícono: entra directo a tus líneas, con o sin internet.</p>
        </div>
        <div className="e-card e-in-note">
          <Icon name="shieldCheck" size={22} className="e-in-noteIcon" />
          <span>Guardado protegido: el sistema no borrará la obra para liberar espacio.</span>
        </div>
        <div className="e-in-actions">
          <button type="button" className="e-btn e-btn--primary" onClick={onDone}>
            Listo
          </button>
        </div>
      </div>
    );
  }

  if (effectiveView === "steps") {
    const platform = install.platform;
    const showArrow = platform === "ios-safari" && variant === "sheet";
    return (
      <div className={`${className}${showArrow ? " e-in--arrow" : ""}`}>
        <div className="e-in-head">
          <h2 ref={headingRef} tabIndex={-1} className="e-h2 e-in-title">
            {stepsTitle(platform)}
          </h2>
          <p className="e-lead">Así tu guion no se borra y abre sin internet.</p>
          {closeButton}
        </div>
        <Steps platform={platform} />
        <div className="e-in-actions">
          <button type="button" className="e-btn e-btn--outline" onClick={onDone}>
            Entendido
          </button>
          <button type="button" className="e-btn e-btn--ghost" onClick={() => setView("offer")}>
            Volver
          </button>
        </div>
        {showArrow ? (
          <div className="e-in-arrow" aria-hidden="true">
            <svg width="40" height="52" viewBox="0 0 40 52" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 4v40" />
              <path d="m8 32 12 12 12-12" />
            </svg>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className={className}>
      <div className="e-in-head">
        <h2 ref={headingRef} tabIndex={-1} className="e-h2 e-in-title">
          Instala la app para ensayar sin señal
        </h2>
        <p className="e-lead">Ocupa menos que una foto y no pasa por ninguna tienda.</p>
        {closeButton}
      </div>
      <ul className="e-in-benefits">
        {BENEFITS.map((benefit) => (
          <li key={benefit.icon} className="e-in-benefit">
            <span className="e-in-benefitIcon">
              <Icon name={benefit.icon} size={20} />
            </span>
            <span className="e-in-benefitText">
              <span className="e-in-benefitTitle">{benefit.title}</span>
              <span className="e-in-benefitSub">{benefit.sub}</span>
            </span>
          </li>
        ))}
      </ul>
      <div className="e-in-actions">
        <button type="button" className="e-btn e-btn--primary" onClick={handleInstall} disabled={busy} aria-busy={busy}>
          <Icon name="download" size={20} />
          Instalar la app
        </button>
        {onSkip ? (
          <button type="button" className="e-btn e-btn--ghost" onClick={onSkip}>
            Ahora no, ir a mis líneas
          </button>
        ) : null}
      </div>
    </div>
  );
}

function stepsTitle(platform: InstallPlatform) {
  if (platform === "ios-safari" || platform === "ios-other") return "Instálala en tu iPhone";
  if (platform === "desktop") return "Instálala en este equipo";
  return "Instálala en tu teléfono";
}

function Chip({ icon, children, iconClass }: { icon?: IconName; children?: ReactNode; iconClass?: string }) {
  return (
    <span className="e-in-chip">
      {icon ? <Icon name={icon} size={16} className={iconClass} /> : null}
      {children}
    </span>
  );
}

function Steps({ platform }: { platform: InstallPlatform }) {
  if (platform === "ios-safari") {
    return (
      <>
        <ol className="e-in-steps">
          <li className="e-in-step">
            <span className="e-in-num" aria-hidden="true">1</span>
            <span className="e-in-stepText">
              Toca <Chip icon="share" iconClass="e-in-shareIcon">Compartir</Chip> abajo en Safari
            </span>
          </li>
          <li className="e-in-step">
            <span className="e-in-num" aria-hidden="true">2</span>
            <span className="e-in-stepText">
              Elige <Chip icon="plusSquare">Agregar a inicio</Chip>
            </span>
          </li>
          <li className="e-in-step">
            <span className="e-in-num" aria-hidden="true">3</span>
            <span className="e-in-stepText">
              Toca <Chip>Agregar</Chip> arriba a la derecha
            </span>
          </li>
        </ol>
        <p className="e-small e-muted e-in-hint">¿No ves Compartir? Desliza un poco hacia arriba para mostrar la barra.</p>
      </>
    );
  }

  if (platform === "ios-other") {
    return (
      <div className="e-in-step">
        <span className="e-in-stepIcon">
          <Icon name="share" size={20} />
        </span>
        <span className="e-in-stepText">
          Toca el botón Compartir o el menú del navegador y elige «Agregar a inicio». Si no aparece, abre esta página en Safari.
        </span>
      </div>
    );
  }

  return (
    <div className="e-in-step">
      <span className="e-in-stepIcon">
        <Icon name="download" size={20} />
      </span>
      <span className="e-in-stepText">
        Abre el menú del navegador{" "}
        <Chip icon="more" iconClass="e-in-kebab">
          <span className="e-srOnly">(tres puntos)</span>
        </Chip>{" "}
        y elige «Instalar app» o «Agregar a la pantalla principal».
      </span>
    </div>
  );
}

export function InstallSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null;
  return (
    <Sheet open={open} onClose={onClose} title="Instalar la app" hideTitle className="e-in-sheet">
      <InstallPanel variant="sheet" onDone={onClose} />
    </Sheet>
  );
}
