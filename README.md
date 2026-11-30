<!-- Banner: guarda la imagen en docs/banner.png y descomenta la línea siguiente. -->
<!-- <p align="center"><img src="docs/banner.png" alt="Ensayo de Obras" width="100%"></p> -->

<p align="center"><img src="public/brand/logo-mark-600.png" alt="" width="120"></p>

<h1 align="center">Ensayo de Obras</h1>

<p align="center">
  <strong>El guion de tu obra, en el bolsillo de cada actor.</strong><br>
  Escribe en Markdown, asigna cada línea a quien la dice y deja que el elenco ensaye desde el celular, incluso sin conexión.
</p>

<p align="center">
  <img alt="Next.js 16" src="https://img.shields.io/badge/Next.js-16-000?logo=nextdotjs">
  <img alt="React 19" src="https://img.shields.io/badge/React-19-149eca?logo=react&logoColor=white">
  <img alt="SQLite" src="https://img.shields.io/badge/SQLite-node%3Asqlite-003b57?logo=sqlite&logoColor=white">
  <img alt="Bun" src="https://img.shields.io/badge/Bun-CLI-f9f1e1?logo=bun&logoColor=black">
  <img alt="PWA" src="https://img.shields.io/badge/PWA-offline-5a0fc8?logo=pwa&logoColor=white">
  <img alt="Agent friendly" src="https://img.shields.io/badge/CLI-agent--friendly-ff7a59">
  <a href="LICENSE"><img alt="Licencia MIT" src="https://img.shields.io/badge/licencia-MIT-2ea44f"></a>
</p>

---

Ensayo de Obras es una app autohospedada para grupos de teatro escolares, parroquiales, comunitarios o de aficionados. La persona que dirige sube el guion y cada actor abre un enlace, elige su nombre y ve **sus partes resaltadas**: diálogos, acotaciones y entradas de sonido. No hace falta crear cuentas para el elenco, instalar nada ni imprimir veinte copias distintas.

Todo vive en **un solo proceso y un archivo SQLite**. No depende de servicios externos y puedes respaldarlo con un comando.

## ✨ Qué puede hacer

| | |
|---|---|
| 📝 **Guion en Markdown** | Encabezados por escena, `**PERSONAJE:**` para los diálogos, `*(acotaciones)*`, tablas, imágenes y audio. |
| 🎯 **Asignación por fragmento** | Selecciona cualquier texto y asígnalo a uno o varios actores. Si editas el guion, las asignaciones se reubican solas. |
| 🤖 **Asignación automática** | En guiones con formato estándar, cada diálogo va a su actor y cada acotación a los personajes que nombra, sin marcar a mano. |
| 📱 **Lectura móvil y offline** | Al abrir una obra se guarda sola en el teléfono (texto, imágenes y audios) y funciona sin señal. Se invita a instalar la app justo después, para que el sistema no borre la copia. Si la dirección cambia el guion, se baja en segundo plano y se muestra qué cambió en tus líneas. |
| 🎭 **Hecha para ensayar** | Navegación entre tus líneas, índice de escenas con cuántas líneas tienes en cada una, modo ensayo (ves el pie y adivinas tu línea), tema oscuro y pantalla siempre encendida. |
| 🔊 **Audio integrado** | Pistas y efectos dentro del guion, con reproducción y búsqueda que funcionan bien en el celular. |
| 🗳️ **Votaciones** | Bloques `[vote]` dentro del guion para que el elenco decida entre finales, canciones o vestuario. |
| 🖨️ **PDF por actor** | PDF en A4 con portada y reparto. Hay una versión por actor con sus partes resaltadas y marcadas en el margen. |
| ⭐ **Obra activa** | Marca una obra como la de portada: quien entra a `/` llega directo al guion que se está ensayando. |
| 🛠️ **CLI para humanos y agentes de IA** | `obras` gestiona todo desde la terminal con salida JSON y manifiestos YAML declarativos e idempotentes. |

## 🚀 Empezar en 2 minutos

Necesitas **[Bun](https://bun.sh)** y **Node.js ≥ 22.13** (usa `node:sqlite`). Para exportar PDF también necesitas Chrome o Chromium.

```bash
git clone https://github.com/invrnt/obras.git && cd obras
bun install

# 1. Crea el primer administrador (genera e imprime la contraseña una sola vez)
bun run obras admin create --username admin

# 2. Levanta la app
bun run build && bun run start        # http://127.0.0.1:3410
#   o en desarrollo:  bun dev
```

Entra a **`/admin`** con ese usuario y crea tu primera obra.

> [!TIP]
> Si eres un agente de IA (o lo prefieres así), usa `--password -` para pasar la contraseña por stdin: `printf '%s' "$PASS" | bun run obras admin create --username admin --password -`. Así no queda en el historial de la terminal. Para más administradores: `obras admin create`, `obras admin passwd <usuario>` y `obras admin remove <usuario> --yes`.

Los datos (base SQLite, archivos multimedia, caché de PDF y respaldos) se guardan en `./data`. Esa carpeta no se versiona.

## 🎬 Tu primera obra desde la terminal

El CLI `obras` usa manifiestos declarativos: describes cómo debe quedar la obra y `apply` calcula y aplica la diferencia.

```bash
bun run obras example > obra.yaml     # manifiesto de ejemplo comentado
bun run obras apply obra.yaml --dry-run
bun run obras apply obra.yaml
bun run obras deploy mi-obra          # publica, la hace visible y la deja en portada
```

```yaml
title: Romeo y Julieta — Versión escolar
slug: romeo-y-julieta
markdown_file: guion.md

actors:
  - Laura (Julieta)
  - Pablo (Romeo)
  - {name: Sofía (Nodriza), was: Sofía (Narradora)}   # renombra sin perder asignaciones ni votos

auto_assign:                 # **JULIETA:** … → Laura; las acotaciones que la nombran, también
  section: Guion
  characters:
    JULIETA: Laura (Julieta)
    ROMEO: Pablo (Romeo)
    NODRIZA: Sofía (Nodriza)

published: true
active: true
```

Todo se valida antes de escribir y los cambios se aplican en una sola transacción. Si vuelves a aplicar el mismo manifiesto, responde `"changed": false`. La referencia completa está en **[`cli/README.md`](cli/README.md)**.

### Pensado para agentes de IA

El CLI nunca hace preguntas interactivas, siempre responde JSON (`{"ok":true,…}` o `{"ok":false,"error":…}` con código de salida distinto de 0) y documenta cada comando con `obras <comando> --help`. Un agente puede tomar un guion de cualquier fuente, convertirlo en manifiesto, revisar el plan con `--dry-run`, aplicarlo y generar los PDF del elenco sin que nadie abra el panel. Para que un agente trabaje en este repo, [`AGENTS.md`](AGENTS.md) resume las reglas.

## ✍️ Sintaxis del guion

````markdown
## Guion

### Escena 1 — El balcón

*(Julieta aparece en el balcón. Romeo, escondido en el jardín.)*

**JULIETA:** ¡Oh, Romeo, Romeo! ¿Por qué eres tú Romeo?

**[PISTA 3 · Grillos]** Suena de fondo mientras Romeo se acerca.

{{embed:grillos}}

[vote]
---
Final clásico
---
Final feliz

````

- `{{embed:nombre}}` inserta una imagen o un reproductor de audio declarado en `media:`. `{{media:nombre}}` inserta solo la URL.
- `[vote]` abre una votación: cada opción va separada por `---` y el bloque termina con una línea vacía.
- El PDF y la vista del actor reconocen los diálogos, las acotaciones y las pistas de sonido, y les dan formato propio.

## 🏗️ Arquitectura

```text
           ┌───────────────── un solo proceso Next.js ─────────────────┐
 celular ──▶  /  /obras/<slug>   (lectura pública, PWA offline)          │
 admin   ──▶  /admin             (editor, actores, asignaciones, votos)  │──▶ data/obras.sqlite  (WAL)
 CLI     ──▶  cli/obras.ts  ── misma capa lib/ ───────────────────────── │──▶ data/media/        (Range + ETag)
           └────────────────────────────────────────────────────────────┘──▶ Chrome headless → PDF
```

- **Next.js 16 + React 19** en el frente y el panel. Las páginas leen SQLite en cada request, así que lo que escribe el CLI se ve al instante, sin recompilar.
- **SQLite** vía `node:sqlite` en modo WAL. El esquema se crea solo ([`lib/db.ts`](lib/db.ts), [`db/schema.sql`](db/schema.sql)).
- **Multimedia en disco**, servida en `/media/<key>` con soporte de Range (para buscar dentro del audio en el celular), ETag y caché `immutable`. Los archivos idénticos (sha256) no se duplican.
- **Admins en la base de datos**, con contraseñas en scrypt y sesiones firmadas con HMAC. Al cambiar la contraseña de un usuario se cierran sus sesiones.

| Carpeta | Contenido |
|---|---|
| `app/` | Rutas: lectura pública, `/admin`, API, `/media`, PDF y vista de impresión |
| `components/` | UI pública, panel de administración y renderizado Markdown compartido |
| `lib/` | Núcleo: DB, obras, asignaciones, auto-asignación, medios, PDF, auth |
| `cli/` | CLI `obras` y su referencia |

## ⚙️ Configuración

Ninguna variable es obligatoria.

| Variable | Por defecto | Para qué |
|---|---|---|
| `OBRAS_DATA_DIR` | `./data` | Base de datos, multimedia, caché y respaldos |
| `OBRAS_PUBLIC_URL` | `OBRAS_LOCAL_URL` | URL pública que muestran el CLI y la portada del PDF |
| `OBRAS_LOCAL_URL` | `http://127.0.0.1:3410` | Dónde el CLI encuentra el servidor (health, PDF) |
| `SESSION_SECRET` | aleatorio en `data/session-secret` | Firma de sesiones y de la vista de impresión |
| `OBRAS_ENV_FILE` | `~/.config/obras/server.env` | Archivo de entorno del servidor del que el CLI lee `SESSION_SECRET` |
| `OBRAS_CHROME_PATH` | `/usr/bin/google-chrome-stable` | Chrome o Chromium para generar PDF |
| `OBRAS_SERVICE` / `OBRAS_TUNNEL_SERVICE` | `obras.service` / `obras-tunnel.service` | Unidades de `systemctl --user` para `obras status`, `restart` y `logs` (opcionales) |

## 🌍 Publicarla en internet

La app escucha en `127.0.0.1:3410`. Cualquier proxy sirve para exponerla: Caddy, Nginx o un **Cloudflare Tunnel**, que no requiere abrir puertos. Una forma sencilla de dejarla corriendo es un servicio de usuario de systemd:

```ini
# ~/.config/systemd/user/obras.service
[Unit]
Description=Ensayo de Obras

[Service]
WorkingDirectory=/ruta/a/obras
EnvironmentFile=%h/.config/obras/server.env
ExecStart=/usr/bin/env node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3410
Restart=on-failure

[Install]
WantedBy=default.target
```

```bash
systemctl --user enable --now obras.service
bun run obras status          # salud del servicio y del sitio
bun run obras rebuild         # tras actualizar el código: build + restart
bun run obras backup          # SQLite (VACUUM INTO) + media en un .tar.gz
```

## 🤝 Contribuir

Los issues y pull requests son bienvenidos. Antes de enviar cambios:

```bash
bunx tsc --noEmit && bun run lint
OBRAS_DATA_DIR=$(mktemp -d) bun run obras apply obra.yaml   # prueba sin tocar tus datos
```

La interfaz y el CLI están en español. Si quieres ayudar a traducirlos, abre un issue.

## 📄 Licencia

[MIT](LICENSE) © 2026 Juan Camilo Grisales. Úsala, modifícala y compártela con tu grupo de teatro.
