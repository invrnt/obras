"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { loginAction } from "@/app/admin/actions";
import { ADMIN_PANEL_PATH } from "@/lib/constants";

export function LoginForm() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [isPending, startTransition] = useTransition();

  function handleSubmit(formData: FormData) {
    setError("");

    startTransition(async () => {
      const result = await loginAction(formData);

      if (!result.ok) {
        setError(result.error || "No se pudo iniciar sesión.");
        return;
      }

      router.push(ADMIN_PANEL_PATH);
      router.refresh();
    });
  }

  return (
    <form action={handleSubmit} className="a-login-form">
      <label className="a-field">
        <span className="a-label">Usuario</span>
        <input
          className="a-input"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          required
          aria-invalid={error ? true : undefined}
        />
      </label>

      <label className="a-field">
        <span className="a-label">Contraseña</span>
        <input
          className="a-input"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          aria-invalid={error ? true : undefined}
        />
      </label>

      {error ? (
        <p className="a-login-error" role="alert">
          {error}
        </p>
      ) : null}

      <button className="a-btn a-btn--primary a-login-submit" type="submit" disabled={isPending}>
        {isPending ? "Entrando…" : "Entrar"}
      </button>
    </form>
  );
}
