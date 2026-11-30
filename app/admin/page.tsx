import { countAdminUsers } from "@/lib/admin-users";
import { redirectIfAdmin } from "@/lib/auth";

import { LoginForm } from "@/components/admin/login-form";
import "@/components/admin/login.css";

export const dynamic = "force-dynamic";

export default async function AdminLoginPage() {
  await redirectIfAdmin();
  const hasAdmins = countAdminUsers() > 0;

  return (
    <main className="a-login">
      <section className="a-login-brand" aria-label="Ensayo">
        <div className="a-login-brandInner">
          <div className="a-login-logo">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/logo-mark-600.png" alt="" aria-hidden="true" width={180} height={156} />
          </div>
          <p className="a-login-product">Ensayo</p>
          <p className="a-login-tagline">Panel de obras</p>
          <p className="a-login-pitch">Escribe el guion, reparte las líneas y publica la obra para tu elenco.</p>
        </div>
      </section>

      <section className="a-login-side">
        <div className="a-login-card">
          {hasAdmins ? (
            <>
              <div className="a-login-head">
                <h1 className="a-login-title">Iniciar sesión</h1>
                <p className="a-login-sub">Entra con tu usuario de administrador.</p>
              </div>
              <LoginForm />
            </>
          ) : (
            <div className="a-login-setup">
              <div className="a-login-head">
                <h1 className="a-login-title">Primer acceso</h1>
                <p className="a-login-sub">
                  Todavía no hay usuarios administradores. Crea el primero desde la terminal del servidor:
                </p>
              </div>
              <pre className="a-login-code">
                <code>
                  <span className="a-login-prompt" aria-hidden="true">
                    ${" "}
                  </span>
                  bun run obras admin create --username admin
                </code>
              </pre>
              <p className="a-login-note">
                El comando imprime una contraseña generada (o usa <code>--password -</code> para escribir la tuya).
                Luego recarga esta página.
              </p>
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
