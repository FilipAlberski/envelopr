# Self-hosting Envelopr

## Requirements

Docker with Compose. ~150 MB RAM for Envelopr plus PostgreSQL. Works on amd64 and arm64 (Raspberry Pi 4/5).

## Install

```sh
cd docker
cp .env.example .env
openssl rand -base64 48   # paste as AUTH_SECRET
docker compose up -d
docker compose logs -f envelopr
```

Visit `APP_URL` and create the admin account.

## Reverse proxy (HTTPS)

Set `APP_URL` to the public HTTPS URL. Envelopr trusts `X-Forwarded-*` headers from the proxy.

**Caddy**

```caddy
budget.example.com {
  reverse_proxy envelopr:3000
}
```

**Traefik labels**

```yaml
labels:
  - traefik.enable=true
  - traefik.http.routers.envelopr.rule=Host(`budget.example.com`)
  - traefik.http.routers.envelopr.tls.certresolver=letsencrypt
  - traefik.http.services.envelopr.loadbalancer.server.port=3000
```

If you only use it on your LAN or over Tailscale/WireGuard, plain HTTP works — but HTTPS is
strongly recommended (session cookies are only marked `Secure` on HTTPS).

Passkeys require a secure context (HTTPS or local development on localhost). Open Envelopr
using the hostname configured in `APP_URL` because WebAuthn credentials are bound to that
hostname. For a homelab opened at an address like `http://192.168.1.10`, configure HTTPS
and use the matching hostname in both `APP_URL` and the browser.

## Import and export a budget

From **Budget settings**, editors can upload a statement in CSV format, choose an existing
account, map the date and signed amount columns, and review the preview. The mBank and iPKO
presets match common column names, and the mapping can be adjusted. The file must use the
budget currency.

A statement row that has the same amount as a transaction already in that account, entered by
hand or posted by a schedule and not yet matched, with dates at most 10 days apart, confirms
that transaction instead of creating a new one: it is marked cleared and keeps its own date,
payee and category. The closest date wins. Other rows are added as cleared transactions
without a category.

Envelopr uses the statement's bank transaction ID when mapped. Otherwise it identifies rows
by their date, amount, payee and memo, preserving repeated identical rows within the same
file. Without a bank transaction ID, identical rows across overlapping statements can be
indistinguishable.

Members can export transactions as CSV or the budget data as JSON. Owners can also download a
versioned budget backup as JSON, which includes the membership and audit history for that
budget. For full-instance recovery, including login data, use a PostgreSQL backup.

## Scheduled transactions

In **Budget settings**, editors can schedule income or expenses weekly, monthly, or yearly.
The server checks for due entries at startup and every minute using its local calendar date
(set `TZ`, e.g. `TZ=Europe/Warsaw`, if the container should follow your time zone). If the
server was down, it posts the missed occurrences with their scheduled dates. Occurrences that
fall while a schedule is paused are skipped when it is resumed. A start date in the past posts
the occurrences up to today on save; the form shows how many. Monthly and yearly schedules use
the last day in shorter months, and return to the original day when it is available. Posted
entries are uncleared until a statement import matches them (see above).

## Backups

Everything lives in PostgreSQL:

```sh
# backup
docker exec envelopr-db pg_dump -U envelopr -Fc envelopr > envelopr-$(date +%F).dump
# restore into an empty database
docker exec -i envelopr-db pg_restore -U envelopr -d envelopr --clean < envelopr-2026-11-20.dump
```

Schedule the backup with cron and copy the files off the machine.

## Updates

```sh
git pull
docker compose up -d --build
```

Database migrations run automatically on start.

## Locked out?

```sh
docker exec -it envelopr envelopr reset-password you@example.com
```

If you lose your authenticator and recovery codes and have no usable passkey, ask an
instance admin to open **Administration**, find your account, and confirm **Disable 2FA**.
If there is no signed-in admin, run this on the host:

```sh
docker exec -it envelopr envelopr disable-2fa you@example.com
```

Either action clears TOTP and revokes all sessions for that account. Sign in with your
password and re-enable 2FA in **Settings**. Reset the password separately if you also lost it.

## Embedded database (no PostgreSQL)

For a single-container setup, omit `DATABASE_URL` and mount a volume at `/data`. Envelopr then
uses embedded PGlite. Fine for a couple of users; PostgreSQL is recommended for anything else.
