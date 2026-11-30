import { countAdminUsers } from "@/lib/admin-users";
import { redirectIfAdmin } from "@/lib/auth";

import { LoginForm } from "@/components/admin/login-form";

export const dynamic = "force-dynamic";

export default async function AdminLoginPage() {
  await redirectIfAdmin();
  const hasAdmins = countAdminUsers() > 0;

  return (
    <main className="adminLoginPage">
      <section className="loginCard stackMd">
        <div className="stackXs">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/logo-mark.png" alt="" aria-hidden="true" width={64} height={56} style={{ display: "block" }} />
          <p className="eyebrow">Acceso interno</p>
          <h1>Panel de obras</h1>
          <p className="leadText smallLead">
            Carga guiones, actores, audios y define qué obra queda activa.
          </p>
        </div>

        {hasAdmins ? (
          <LoginForm />
        ) : (
          <div className="stackXs">
            <p className="feedback">Todavía no hay usuarios administradores. Crea el primero en el servidor:</p>
            <pre>
              <code>bun run obras admin create --username admin</code>
            </pre>
            <p className="mutedText">Imprime una contraseña generada (o usa --password -). Luego recarga esta página.</p>
          </div>
        )}
      </section>
    </main>
  );
}
