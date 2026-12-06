# Envelopr — product plan

## Goal

An open-source, self-hosted envelope budgeting app (zero-based, YNAB-style) for a homelab.
Main use case: a couple sharing household money — both log in and have a shared budget with
identical full permissions; each can also have private budgets. Manual entry first; the data
model is ready for CSV import and, later, bank sync.

## Decisions (agreed with the owner)

| Area         | Decision                                                                                                                                                                                                                       |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Frontend     | React + Vite SPA (not Astro — the app is fully interactive behind login; Astro/Starlight is fine for a future docs site)                                                                                                       |
| Backend      | Node + TypeScript, Fastify, Drizzle, Zod shared with the frontend                                                                                                                                                              |
| Database     | PostgreSQL; embedded PGlite when `DATABASE_URL` is empty (dev, tests, tiny installs)                                                                                                                                           |
| Auth         | better-auth inside the app, no external providers. Email + password (scrypt), 90-day sliding sessions, invite links, no SMTP. Password reset by admin (UI) or CLI. Passkeys and TOTP with recovery codes. Later: optional OIDC |
| Currency     | One currency per budget, amounts in integer minor units                                                                                                                                                                        |
| Deploy       | One Docker image (API serves the SPA) + compose with Postgres; multi-arch (amd64 + arm64)                                                                                                                                      |
| License      | AGPL-3.0-or-later (confirmed)                                                                                                                                                                                                  |
| New budget   | Starts **empty** — no category template (confirmed)                                                                                                                                                                            |
| Credit cards | On-budget cards have a dedicated payment category. Existing debt can be funded directly in that category.                                                                                                                      |
| Language     | Polish UI by default, English available                                                                                                                                                                                        |

## Domain model

- **Users**: first registered user becomes instance admin. Registration is by invite link
  (single-use, optional email lock, 7 days) unless `ALLOW_REGISTRATION=true`.
- **Budget members** `(budget, user, role)`: `owner` (everything incl. members/delete; a budget
  can have several owners; the last owner is protected), `editor` (all data, no members),
  `viewer` (read-only). Per-account permissions are out of scope for now.
- **Accounts**: type, on-budget vs tracking (fixed at creation), closed (only at zero balance),
  starting balance booked as a cleared inflow to Ready to Assign, reconciliation (adjustment +
  lock cleared transactions).
- **Categories**: groups → categories, hidden flag, sort order. System group "Inflow" with the
  "Ready to Assign" category. Deleting a category can reassign its transactions.
- **Payees**: created from free text, case-insensitive unique; remember the last category.
- **Transactions**: date, amount (negative = outflow), payee, category, memo, cleared status
  (`uncleared` / `cleared` / `reconciled`), transfers (mirrored pair), splits (subtransactions),
  `created_by`, `source` + `import_id` (for future import de-duplication).
- **Audit log**: who changed what — important for a shared budget.

### Budget engine (phase 3 — computed, not stored)

- `category_months (category_id, month, assigned)` — the only new stored data.
- **Activity** (category, month) = sum of transactions + split lines in that category
  (already available: `GET /api/budgets/:id/months/:month/activity`).
- **Available** = positive available carried from the previous month + assigned + activity.
  Negative available (cash overspending) is not carried; it reduces Ready to Assign next month.
- **Ready to Assign** = all inflows to the Ready to Assign category up to the month
  − all assigned up to the month − cash overspending of previous months − money reserved for
  future months. The reservation is the largest running total, over later months, of
  (assigned − income) in those months, never below zero: a later month can take money from
  this one when its own income does not cover its assignments, but money it releases
  (unassigning, extra income) only becomes assignable in that later month. Other future
  transaction activity is excluded.
- Moving money between categories = changing assigned in two categories.
- Implement as pure functions with thorough unit tests (scenarios from YNAB docs).
- **3b – Credit cards**: each on-budget card has a payment category. Funded purchases
  reserve cash for payment and transfers from budget cash accounts draw down the reserve.
  Cash expenses take priority when a spending category is partly funded. Unfunded credit
  spending increases debt without reducing next month's Ready to Assign. A positive card
  balance is budget cash. Existing debt can be funded by assigning money to the payment category.

## Phases

- [x] **0 – Skeleton**: monorepo, Biome, Vitest, Drizzle migrations, Docker/compose, CI.
- [x] **1 – Auth & budgets**: first admin, login, long sessions, invite links, admin/CLI password
      reset, budgets CRUD, members and roles, permission guards.
- [x] **2 – Accounts & transactions**: accounts, basic categories (pulled forward from phase 3),
      payees, register (filters, search, pagination), transfers, splits, cleared + reconciliation,
      month activity per category, quick add (FAB / `N`), undo delete.
- [x] **3 – Budget engine**: monthly assigned amounts, Ready to Assign at the top, rollover,
      overspending, moving money, budget grid on the overview page (inline editing with calculator,
      Enter/Tab to next field, click Available to move money, `←/→` months). Optimistic concurrency /
      conflict toast for two people editing.
- [x] **3b – Credit cards.**
- [x] **4 – UX & reports**: passkeys, TOTP, reports (spending by category, income vs expense,
      net worth), category goals, PWA, audit log in the UI, category drag & drop, bulk actions.
- [x] **5 – Import/export**: CSV with column mapping (presets for Polish banks), de-dup by
      `import_id`; JSON/CSV export and backup.
- [ ] **6 – OIDC** (optional, deferred): Authentik / Authelia / Keycloak, link to existing account by email.
- [ ] **7 – Automation**
  - [x] Scheduled transactions (weekly, monthly, yearly).
  - [ ] Bank sync via a PSD2 aggregator (provider interface).
  - [ ] Live updates (SSE).
  - [x] Offline use of the installed app: saved data (TanStack Query persisted to IndexedDB),
        app files precached by the service worker, and an outbox for new transactions with
        client-generated ids (the API replays duplicates). Other edits stay online-only.
  - [ ] Auto-categorisation rules (deferred).
- [ ] **8 – AI assistant**
  - [x] MVP: provider connected by the instance admin (Claude via the Anthropic SDK, or any
        OpenAI-compatible Chat Completions API such as OpenCode Go, OpenRouter, Ollama), opt-in
        per budget by an owner, chat page with read tools and proposals applied with one click
        (+ undo).
  - [x] Receipt photos → transaction: a separate photo model (default Claude Haiku) transcribes
        the receipt, the chat model proposes the expense (split by category when mixed).
  - [x] Budget plans: new groups/categories, rename/move/hide, monthly goals and assignments
        in several months in one card (`propose_budget_changes`), applied in one transaction
        and undone on the server (`POST /assistant/undo`).
  - [ ] Categorising CSV imports, duplicate payees.
  - [ ] Monthly summary and reminders (proactive), MCP server for external clients.

### AI assistant (phase 8)

- **Settings** live in `instance_settings` (key `assistant`). The API key is encrypted with
  AES-256-GCM using a key derived from `AUTH_SECRET`; changing `AUTH_SECRET` means entering the
  key again. The key is never returned to the browser (only its last 4 characters).
- **Privacy**: a budget's data is sent to the provider only when an owner turned on
  `budgets.assistant_enabled`. The chat page says which provider and model receive the data.
- **The model never writes.** Tools call the budget's own API as the asking user (`app.inject`
  with their cookie), so guards, scoping and validation are the normal ones; viewers get no
  proposal tools. `propose_*` tools validate and return a proposal card; the person applies
  it via `POST /assistant/apply` (one DB transaction, audit entries with `via: "assistant"`),
  and undo deletes the transactions / restores the assignments.
- **Budget plans** never delete anything (hiding instead). Apply returns an undo description
  (previous names/groups/goals/assignments, ids it created); undo restores them and removes
  the created categories/groups only while nothing uses them (else 409, nothing changed).
  The tool estimates Ready to Assign after the plan per month (later months' assignments
  count against earlier months, as in the budget engine) and warns the model when negative.
- **Amounts**: tools exchange decimal strings ("-87.40"), parsed with `parseMoney`; the model
  never handles minor units. Totals come from the reports tool, not from the model adding up.
- **Receipt photos**: the browser downscales the photo to a ≤ 2000 px JPEG (drops EXIF) and
  sends it with the question; it is never stored (not on the server, not in sessionStorage).
  The photo model (`vision` in the settings; default `claude-haiku-5-5`, or a vision model on
  OpenCode Go such as Kimi K3) returns strict JSON (structured outputs on Claude); its
  transcription is appended to the question as data and kept in the chat history, so
  follow-ups don't resend the photo. Without its own key the photo model borrows the chat key,
  but only for the same provider and address — a key is never sent to another service.
- Guards against runaway cost: 10 model turns per question, 60 questions per person per hour.
- Claude Pro/Max subscriptions can't be used by third-party apps; an API key is required.

## UX / UI principles

1. Adding an expense on a phone takes < 5 s (today's date, last used account, category
   suggested from the payee).
2. "Ready to Assign" is the most important number — always visible at the top (phase 3).
3. Built for two: author initials on transactions/changes; later a "mine / partner's" filter.
4. Desktop: everything by keyboard (`N` new transaction, `/` search, `←/→` months, `?` help).
   Phone: one thumb (bottom nav: Budget · Transactions · [+] · Accounts · More; bottom sheets).
5. Calm UI, no gamification. Undo toasts instead of "are you sure?" for reversible actions.

Design: shadcn/ui + Tailwind, light/dark/system theme, amounts with `tabular-nums` formatted via
`Intl.NumberFormat` ("1 234,56 zł"). Available colours: green > 0, grey = 0, red < 0, yellow =
underfunded goal — never colour alone (icon/text too). WCAG AA, visible focus, reduced motion.

Onboarding (empty budget): add account → create categories → first transaction (implemented as
"Getting started"); later also invite partner and first assignment.

## Verification

- Unit tests for the budget engine (rollover, overspending, Ready to Assign, splits, transfers).
- API integration tests incl. permissions (viewer can't write, non-member gets 404, editor
  can't manage members, foreign ids rejected).
- E2E (Playwright) couple scenario: setup → shared budget → invite → partner on phone → both
  add transactions → both see the same data. CI runs it against real PostgreSQL.
- Not yet verified locally (no Docker on the dev machine): the Docker image and compose — CI
  builds the image.

## Frontend performance

- Route-level code splitting was pulled forward from phase 4. The production build reduced
  startup JavaScript from about 263 KB to 175 KB gzip before loading the requested screen.
