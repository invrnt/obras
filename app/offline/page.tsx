import Link from "next/link";
import { Icon } from "@/components/public/app/icons";
import { Logo } from "@/components/public/app/ui";

export default function OfflinePage() {
  return (
    <div className="e-app">
      <div className="e-column">
        <main
          className="e-screen"
          style={{ justifyContent: "center", gap: 24 }}
        >
          <Logo size={36} />
          <span
            className="e-tile"
            style={{ width: 64, height: 64, borderRadius: 20, color: "var(--e-muted)" }}
            aria-hidden="true"
          >
            <Icon name="wifiOff" size={30} />
          </span>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <p className="e-eyebrow">Sin conexión</p>
            <h1 className="e-h1">Esta pantalla no se guardó en tu teléfono</h1>
            <p className="e-lead">
              Las obras que ya abriste funcionan sin internet. Vuelve a Mis obras o al inicio.
            </p>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <Link className="e-btn e-btn--primary" href="/obras">
              <Icon name="library" size={20} />
              Mis obras
            </Link>
            <Link className="e-btn e-btn--outline" href="/">
              Ir al inicio
            </Link>
          </div>
        </main>
      </div>
    </div>
  );
}
