# Envelopr

Self-hosted **envelope budgeting** (zero-based, YNAB-style) for households — built to run on your homelab.

- 👫 **Made for sharing** — a budget can have several owners with identical permissions. Keep a shared household budget plus private ones.
- 🔐 **No external providers** — local accounts, passkeys, TOTP with recovery codes, long sliding sessions and invite links. No SMTP, no cloud, no telemetry.
- 🏠 **One container** — the API serves the web app; PostgreSQL alongside (or embedded PGlite for tiny setups).
- 📱 **Mobile first** — quick entry from your phone, installable as a PWA on HTTPS or localhost.
- 🇵🇱 / 🇬🇧 Polish and English UI.

> **Status: early development.** Shared budgets include monthly assignments, credit card
> reserves, category goals, reports, change history and CSV import/export.
> See the [roadmap](#roadmap) and [product plan](docs/plan.md).

## Quick start (Docker)

```sh
git clone <this repo> envelopr && cd envelopr/docker
cp .env.example .env
# edit .env: set AUTH_SECRET (openssl rand -base64 48), POSTGRES_PASSWORD and APP_URL
docker compose up -d
```

Open `APP_URL` — the first account you create becomes the **instance admin**. Invite others from
**Administration → Invites** and send them the link via any messenger.

See [docs/self-hosting.md](docs/self-hosting.md) for reverse proxy, backups and updates.

On a secure origin (HTTPS or localhost), install Envelopr from your browser menu or use
**Add to Home Screen** on iOS. Budget data requires a connection to the server. Passkeys are
bound to the public hostname in `APP_URL`. Configure passkeys and TOTP under **Settings** and
keep the recovery codes when enabling TOTP.

## Configuration

| Variable             | Default                      | Description                                                       |
| -------------------- | ---------------------------- | ----------------------------------------------------------------- |
| `APP_URL`            | `http://localhost:3000`      | Public URL (cookies, invite links, CSRF origin check)             |
| `AUTH_SECRET`        | — (required in production)   | Session signing secret, ≥ 32 chars                                |
| `DATABASE_URL`       | —                            | `postgres://…`. When empty, embedded PGlite in `DATA_DIR` is used |
| `DATA_DIR`           | `./data` (`/data` in Docker) | Embedded database location                                        |
| `ALLOW_REGISTRATION` | `false`                      | Allow sign-up without an invite                                   |
| `SESSION_DAYS`       | `90`                         | Sliding session lifetime                                          |
| `TRUSTED_ORIGINS`    | —                            | Extra allowed origins, comma separated                            |
| `PORT` / `HOST`      | `3000` / `0.0.0.0`           | Listen address                                                    |
| `LOG_LEVEL`          | `info`                       | `fatal`…`trace`, `silent`                                         |

## Admin CLI

```sh
docker exec -it envelopr envelopr reset-password you@example.com   # prompts or generates
docker exec -it envelopr envelopr create-invite partner@example.com
docker exec -it envelopr envelopr make-admin someone@example.com
```

## Development

Requires Node ≥ 24 and pnpm.

```sh
pnpm install
pnpm dev          # API on :3000 (embedded PGlite in apps/api/data) + Vite on :5173
pnpm test         # unit + API integration tests (in-memory PGlite)
pnpm e2e          # builds the web app and runs Playwright
pnpm lint && pnpm typecheck
```

| Path               | What                                                                               |
| ------------------ | ---------------------------------------------------------------------------------- |
| `apps/api`         | Fastify + Drizzle + better-auth. Runs TypeScript directly via Node type stripping. |
| `apps/web`         | React + Vite SPA, TanStack Router/Query, Tailwind + shadcn/ui, i18next             |
| `packages/shared`  | Zod schemas, money (integer minor units), months, roles — shared by both           |
| `apps/api/drizzle` | SQL migrations (`pnpm --filter @envelopr/api db:generate` after schema changes)    |

Money is **always** an integer number of minor units (grosze/cents). Never floats.

## Roadmap

- [x] **0 – Skeleton**: monorepo, CI, Docker
- [x] **1 – Auth & budgets**: first-run setup, login, invites, budgets, owner/editor/viewer roles, admin CLI
- [x] **2 – Accounts & transactions**: accounts, categories, payees, register, transfers, splits, reconciliation
- [x] **3 – Budget engine**: monthly assignments, Ready to Assign, rollover, overspending, moving money
- [x] **3b – Credit cards**: payment categories
- [x] **4 – UX & reports**: passkeys, 2FA, PWA, reports, goals, activity log
- [x] **5 – Import/export**: CSV import (Polish bank presets, matching manual entries), JSON/CSV export (no restore yet — back up with `pg_dump`)
- [ ] **6 – OIDC** (optional, deferred): Authentik / Authelia / Keycloak
- [ ] **7 – Automation**: scheduled transactions are available. Bank sync, rules and live updates remain planned.

## License

[AGPL-3.0-or-later](LICENSE)
