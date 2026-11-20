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
