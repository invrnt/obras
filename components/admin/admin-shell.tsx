"use client";

import { useTransition, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { logoutAction } from "@/app/admin/actions";
import { Icon } from "@/components/public/app/icons";
import { ADMIN_BASE_PATH, ADMIN_PANEL_PATH } from "@/lib/constants";
import type { AdminPlaySummary } from "@/lib/types";

type AdminShellProps = {
  plays: AdminPlaySummary[];
  /** Play being edited (highlighted in the sidebar); omit on the dashboard. */
  currentPlayId?: string;
  children: ReactNode;
};

function playDot(play: AdminPlaySummary) {
  if (!play.published) return { className: "a-dot a-dot--draft", label: "Borrador" };
  if (play.hidden) return { className: "a-dot a-dot--hidden", label: "Oculta" };
  return { className: "a-dot a-dot--live", label: "Publicada" };
}

/** Desktop admin frame: dark sidebar (brand, plays, site link, logout) + main column. */
export function AdminShell({ plays, currentPlayId, children }: AdminShellProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function logout() {
    startTransition(async () => {
      await logoutAction();
      router.push(ADMIN_BASE_PATH);
      router.refresh();
    });
  }

  return (
    <div className="a-app">
      <aside className="a-sidebar" aria-label="Navegación del panel">
        <Link className="a-brand" href={ADMIN_PANEL_PATH}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/logo-mark.png" alt="" width={37} height={32} />
          <span className="a-brandName">
            Ensayo
            <span className="a-brandSub">Panel de obras</span>
          </span>
        </Link>

        <nav className="a-nav" aria-label="Principal">
          <Link className={`a-navItem ${currentPlayId ? "" : "is-on"}`} href={ADMIN_PANEL_PATH} aria-current={currentPlayId ? undefined : "page"}>
            <Icon name="library" size={18} />
            <span className="a-navText">Todas las obras</span>
          </Link>
        </nav>

        {plays.length ? (
          <div className="a-playNav">
            <p className="a-navLabel">Tus obras</p>
            <nav className="a-nav" aria-label="Obras">
              {plays.map((play) => {
                const dot = playDot(play);
                const isOn = play.id === currentPlayId;
                return (
                  <Link
                    key={play.id}
                    className={`a-navItem ${isOn ? "is-on" : ""}`}
                    href={`${ADMIN_BASE_PATH}/obras/${play.id}`}
                    aria-current={isOn ? "page" : undefined}
                    title={`${play.title} · ${dot.label}${play.isActive ? " · Activa" : ""}`}
                  >
                    <span className={dot.className} aria-hidden="true" />
                    <span className="a-navText">{play.title}</span>
                    {play.isActive ? (
                      <span className="a-star" aria-label="Obra activa">
                        ★
                      </span>
                    ) : null}
                  </Link>
                );
              })}
            </nav>
          </div>
        ) : null}

        <div className="a-sidebarFoot">
          <a className="a-navItem" href="/" target="_blank" rel="noreferrer">
            <Icon name="phone" size={18} />
            <span className="a-navText">Ver sitio público</span>
          </a>
          <button type="button" className="a-navItem" onClick={logout} disabled={isPending}>
            <Icon name="user" size={18} />
            <span className="a-navText">{isPending ? "Cerrando…" : "Cerrar sesión"}</span>
          </button>
        </div>
      </aside>

      <div className="a-main">{children}</div>
    </div>
  );
}
