# AGENTS.md — instructions for coding agents

Envelopr is a self-hosted, YNAB-style envelope budgeting app for a household (the owner and
their partner share one budget with equal permissions). Product plan, phases and decisions:
**[docs/plan.md](docs/plan.md)** — read it before starting a phase.

## Working with the owner

- Communicate with the owner in **Polish**. Code, comments, commits and docs are in English.
- The owner makes git commits themselves — don't commit unless asked.
- Before starting a new phase, report what was done in the previous one and ask about open
  decisions listed in `docs/plan.md`.

## Commands

```sh
pnpm install
pnpm dev          # API :3000 + Vite :5173 (proxy /api). No config needed: embedded PGlite in ./data
pnpm lint         # Biome (format + lint). `pnpm exec biome check --write .` fixes
pnpm typecheck    # all packages
pnpm test         # Vitest: shared unit tests + API integration tests (in-memory PGlite)
pnpm e2e          # builds web, starts the prod server on :3100, runs Playwright (e2e/)
pnpm verify       # all of the above in order — run before deploying
pnpm --filter @envelopr/api db:generate --name <name>   # Drizzle migration after schema changes
```

Definition of done for a change: `pnpm verify` passes (lint, typecheck, test, e2e).
Money logic changes must keep `apps/api/test/invariants.test.ts` green: it replays seeded random
operation sequences and checks the envelope equation after every step (rerun one with
`LEDGER_SEED=<n>`); add new operations there when adding ledger features.
UI changes: look at the screenshots in `e2e/.results/screenshots/` (desktop + iPhone).

## Layout

- `packages/shared` — Zod schemas, DTO types, money/month/date helpers, roles, transaction rules.
  Consumed as TS source by both apps.
- `apps/api` — Fastify 5 + Drizzle (PostgreSQL / PGlite) + better-auth.
  - `src/db/schema.ts`, migrations in `drizzle/` (generated; custom SQL may be appended,
    see `0001_*` backfill).
  - `src/routes/*` — one plugin per area; `src/services/ledger.ts` — transaction/transfer/split logic.
  - `src/services/assistant/` — AI assistant: providers (Claude SDK / OpenAI-compatible), tools
    (read via the budget API as the user, `propose_*` never write), agent loop. Tests use a
    scripted model (`assistantModel` in `AppDeps`); e2e uses a mock in `e2e/assistant-mock.ts`.
  - `src/guards.ts` — `requireUser`, `requireInstanceAdmin`, `requireBudgetRole(min)`.
  - `test/` — integration tests via `app.inject` (`test/helpers.ts`).
- `apps/web` — React 19 + Vite + TanStack Router (code-based, `src/router.tsx`) + TanStack Query
  (`src/lib/queries.ts`) + Tailwind 4 + shadcn/ui (`src/components/ui`, add with
  `pnpm exec shadcn add <name>`; don't overwrite existing files) + i18next (`src/i18n/pl.ts` is the
  source of truth for keys, `en.ts` must match its type).
- `e2e/` — Playwright couple scenario. `docker/` — Dockerfile + compose. `docs/` — docs.

## Conventions (important)

- **Money = integer minor units** (grosze) everywhere, `bigint` in Postgres (`mode: "number"`).
  Never floats. Parse user input with `parseMoney`/`parseMoneyExpression`, format with `formatMoney`.
- Months are `"YYYY-MM"`, dates `"YYYY-MM-DD"` strings (no time zones).
- The API runs TypeScript directly via Node type stripping: **relative imports use `.ts`
  extensions**, only erasable syntax (no enums, namespaces, parameter properties). No build step.
- TypeScript 7: no `baseUrl`. Biome: 2-space indent, double quotes, line width 100.
- Every `/api/budgets/:budgetId/...` route uses `requireBudgetRole` — non-members get **404**
  (not 403), viewers get 403 on writes. Other `*Id` URL params must be UUIDs (checked in the guard).
  Always scope queries by `budgetId` and verify that referenced ids belong to the budget.
- Mutations that change data write to `audit_log` (`src/lib/audit.ts`) inside the same DB transaction.
- API error messages are Polish (shown in the UI); validation errors come from Zod schemas in shared.
- Ready to Assign is a **system category** (`systemKind: "inflow"`) in a system group, created
  with every budget. System payees: `starting_balance`, `reconciliation` (names translated in UI).
- Transfers are two mirrored rows (`transferAccountId` + `transferTransactionId`); edit/delete
  keeps both in sync. A transfer has a category only when it crosses the budget boundary
  (on-budget ↔ tracking), stored on the on-budget side.
- Splits: parent `categoryId` is null, subtransactions must sum to the amount (≥ 2 lines).
- Web: mutations that change money call `invalidateLedger()`; all UI strings go through `t()`;
  money via `<Money>` / `useMoney`; dialogs on phones are bottom sheets (`ResponsiveModal`).
- UX principles (see plan): adding an expense on a phone in < 5 s, undo instead of confirm
  dialogs for reversible actions, keyboard shortcuts on desktop, colour never the only signal.
