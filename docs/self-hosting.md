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

Use HTTPS even on a private network: browsers only install the app (PWA), keep it working
offline and allow passkeys in a secure context, and session cookies are only marked `Secure`
on HTTPS. Plain `http://192.168.x.x` works in a browser tab, without those features.

### Wildcard certificate on a private network

With your own domain you can get a free Let's Encrypt wildcard certificate (e.g.
`*.example.com`) through a DNS-01 challenge: the proxy proves ownership with a TXT record via
your DNS provider's API, so no router ports are opened and no public A records are needed.
Resolve `envelopr.example.com` to the proxy on the LAN (Pi-hole/router DNS) and, away from
home, through Tailscale split DNS. Point the proxy at the host and `ENVELOPR_PORT`, set
`APP_URL=https://envelopr.example.com`, and don't publish the database port. Envelopr trusts
`X-Forwarded-*` headers from the proxy.

### Plain HTTP on a private network

Envelopr also works over plain HTTP in the browser, e.g. at `http://192.168.1.10:3000` or at
the Tailscale address `http://<machine>:3000`. Set `APP_URL` to exactly the address you type
(scheme, host and port); logins from another address are rejected unless it is listed in
`TRUSTED_ORIGINS` (comma-separated). Without HTTPS, passkeys and the installed app are not
available; new transactions are still queued while the page stays open and the connection
drops, and sent when it returns.

### Private access with Tailscale (recommended for a household)

Tailscale keeps Envelopr off the public internet while your phones reach it from anywhere,
and gives it an HTTPS name:

1. Install Tailscale on the server and on both phones, signed in to the same tailnet.
2. In the Tailscale admin console enable **MagicDNS** and **HTTPS certificates**.
3. On the server: `tailscale serve --bg 3000` — Envelopr is now at
   `https://<machine>.<tailnet>.ts.net`.
4. Set `APP_URL` to that address and restart Envelopr.
5. Open the address on each phone and add it to the home screen (Safari: Share → Add to Home
   Screen; Chrome: Install app).

Passkeys require a secure context (HTTPS or local development on localhost). Open Envelopr
using the hostname configured in `APP_URL` because WebAuthn credentials are bound to that
hostname. For a homelab opened at an address like `http://192.168.1.10`, configure HTTPS
and use the matching hostname in both `APP_URL` and the browser.

## Offline use

The installed app keeps its files and the last loaded budget data on the device for 30 days
(cleared on logout), so it opens without a connection to the server and shows the saved
numbers with a notice. New transactions added offline wait on the device and are sent
automatically when the server is reachable again (or with **Send now**); each carries its own
id, so a retry never creates a duplicate. Editing, deleting, assigning money and other changes
need a connection. iOS may delete the data of a home-screen app that has not been opened for
several weeks.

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
