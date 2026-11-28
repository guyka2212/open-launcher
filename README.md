<p align="center">
  <img src="assets/branding/logo-dark.svg" alt="Open Launcher" width="360">
</p>

<p align="center">A free, open-source game launcher and store. Anyone can publish a game from a GitHub release, and anyone can play it for free.</p>

> Work in progress. Phases 1-2 are done: database, API with GitHub login, and the desktop store (home, search with filters, game pages, developer pages). See [PLAN.md](PLAN.md) for the roadmap.

## Repository layout

| Path | What it is |
|---|---|
| `apps/api` | Hono API on Cloudflare Workers. The only thing that talks to Turso. |
| `apps/desktop` | Tauri 2 desktop + Android app (from Phase 2) |
| `packages/shared` | zod schemas, constants, GitHub-link parsing, shared helpers |
| `packages/db` | Drizzle schema, SQL migrations (incl. FTS5 search), seed |

## Development setup

Requirements: Node 22+, Rust (for the desktop app), and the Turso CLI.

```powershell
# pnpm via corepack (no admin needed)
corepack enable pnpm --install-directory "$env:APPDATA\npm"
pnpm install
```

### Database (Turso CLI in WSL)

The Turso CLI lives in the `Fedoralinux-44` WSL distro and is only on `PATH` in a login shell, so wrap commands in `bash -lc`:

```powershell
wsl -d Fedoralinux-44 -- bash -lc "turso auth login"
wsl -d Fedoralinux-44 -- bash -lc "turso db create open-launcher"
wsl -d Fedoralinux-44 -- bash -lc "turso db show open-launcher --url"
wsl -d Fedoralinux-44 -- bash -lc "turso db tokens create open-launcher"
```

Copy `apps/api/.dev.vars.example` to `apps/api/.dev.vars` and fill in the URL and token. Then:

```powershell
pnpm db:migrate    # apply migrations in packages/db/migrations
pnpm db:seed       # 10 sample games, 4 demo users (re-runnable; touches only "seed_" rows)
pnpm db:generate   # after editing packages/db/src/schema, create a new migration
```

### GitHub login

Create an OAuth App at GitHub > Settings > Developer settings > OAuth Apps:

- Homepage URL: `http://127.0.0.1:8787`
- Authorization callback URL: `http://127.0.0.1:8787/v1/auth/github/callback`

Put the Client ID and a generated Client Secret in `apps/api/.dev.vars`.

### Run the API

```powershell
pnpm dev:api       # http://127.0.0.1:8787/v1/health
```

### Run the desktop app

Requires the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) (on Windows: WebView2, which ships with Windows 11, and the MSVC build tools).

```powershell
pnpm dev:api       # terminal 1: the API
pnpm app           # terminal 2: builds and opens the desktop app
```

`pnpm dev:web` runs only the UI at http://localhost:1420 in a browser (sign-in is disabled there; it needs the desktop app).

The API URL is set at build time: `VITE_API_URL` for the UI (see `apps/desktop/.env.example`) and `OPEN_LAUNCHER_API_URL` for the Rust side. Both default to `http://127.0.0.1:8787`.

### Checks

```powershell
pnpm typecheck
pnpm lint
pnpm test
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
```

## How sign-in works

1. The launcher generates a PKCE verifier, opens the browser at `/v1/auth/github/start?code_challenge=…&redirect_port=<local port>` (Android uses `redirect_app=android`).
2. After GitHub login the API redirects to `http://127.0.0.1:<port>/callback?code=…` (or `openlauncher://auth?code=…`).
3. The app exchanges the one-time code plus verifier at `POST /v1/auth/token` for a 15-minute access token and a 30-day refresh token, stored in the OS keychain.
4. `POST /v1/auth/refresh` rotates the refresh token. Reusing an old one revokes every token from that login.

## License

[MIT](LICENSE)
