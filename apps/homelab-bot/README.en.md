# homelab-bot

<p><a href="./README.md" title="Português (Brasil)"><img src="../../assets/flags/br.svg" alt="Português (Brasil)" width="24" /></a> &nbsp; <a href="#" title="English (US)"><img src="../../assets/flags/us.svg" alt="English (US)" width="24" /></a></p>

I built `homelab-bot` to keep an eye on my Linux home server from Discord without exposing admin dashboards to the internet, burning RAM on a heavy monitoring stack, or mounting `/var/run/docker.sock` directly into the bot. In the same process, it also parses financial receipts 100% locally — no PDFs or images ever leave the host — before posting them to `finance-tracker`.

![homelab-bot](docs/images/hero-banner.svg)

### What the bot does

**Server observability (`DISCORD_CHANNEL_ALERTS`)**
- `/status` — single embed with uptime, load average, CPU temperature, RAM/Swap, disk (`/` and `/mnt/storage`), S.M.A.R.T. (`smartd`), container health, and latest backup status.
- `/logs <container>` + **Ver últimos logs** button on alerts — read-only log tail with autocomplete (filtering out ephemeral containers).
- Continuous monitor with hysteresis (`alert-state.ts`, no alert spam), crash loop / `unhealthy` / `OOMKilled` detection, host reboot detection via `boot_id`, dead-man's-switch backup check, and optional external heartbeat ping.

**Finance automation (`#pf` / `#pj`)**
- PDF or image receipt upload: archives the file to the local volume, extracts amount, date, and recipient offline (`unpdf` + `tesseract` via `execFile`, no shell), suggests the matching pending bill in [`finance-tracker`](https://github.com/lennontsky/finance-tracker), and offers native buttons to confirm, edit, log ad-hoc, or cancel.
- `/gasto` and `/receita` slash commands, plus a daily reminder for upcoming/overdue bills.

## Visual tour

**`/status` dashboard** — host metrics, S.M.A.R.T., containers, and latest backup in a single embed.

![/status embed in Discord](docs/images/tour-status.svg)

**Alerts & on-demand logs** — hysteresis-driven incident alerts, automatic recovery notices, and ephemeral ANSI-stripped log tails.

![Incident alerts and log tail in Discord](docs/images/tour-alerts-logs.svg)

**100% offline receipts** — local OCR, automatic matching against pending bills, and native Discord confirmation controls.

![Local receipt OCR workflow in Discord](docs/images/tour-receipt-ocr.svg)

## How it works

- **Stack:** Node.js 22, TypeScript 5.7 (`strict`), `discord.js` v14, Zod, `node-cron`, `unpdf`, `tesseract-ocr`, and Vitest.
- **Isolation & security:** non-root Alpine container (`USER node`, `256m` memory cap, ~40 MiB idle), zero published host ports, and read-only Docker access through `tecnativa/docker-socket-proxy` (`POST: 0`, `32m` cap, `:ro` socket mount).
- **Authorization & reliability:** strict guild/channel/user whitelist validated with Zod on startup, 1- or 2-user support, and internal communication with `finance-tracker` over the `homelab_net` Docker network.
- **Read-only host telemetry:** reads `/proc`, thermal zones, `smartd` state files, and the backup log from `:ro` mounts, persisting only `boot_id` in a dedicated volume to tell real host reboots apart from container redeploys.

## Running locally

Create an application in the [Discord Developer Portal](https://discord.com/developers/applications), enable **`Message Content Intent`** under *Bot → Privileged Gateway Intents*, and invite it with the `bot` and `applications.commands` scopes. All environment variables and optional alert thresholds are documented in [`.env.example`](.env.example).

**Production (Docker Compose)**

```bash
git clone https://github.com/lennontsky/homelab-bots.git
cd homelab-bots/apps/homelab-bot
cp .env.example .env
chmod 600 .env
docker network create homelab_net || true
docker compose up -d --build
```

**Development & tests**

```bash
pnpm install --frozen-lockfile
pnpm typecheck && pnpm build && pnpm test
pnpm dev
pnpm register   # optional: manually sync slash commands
```

## Documentation & sister projects

- [Homelab architecture (`docs/homelab-architecture.md`)](./docs/homelab-architecture.md)

Sister projects running alongside it on the same server:
- [`health-tracker`](https://github.com/lennontsky/health-tracker) — local-first app for family health, habits, routines, and shared calendar.
- [`finance-tracker`](https://github.com/lennontsky/finance-tracker) — personal (PF) and business (PJ) finances connected over the internal Docker network.
- [`tab-finder`](https://github.com/lennontsky/tab-finder) — local tool to search and open Guitar Pro and TuxGuitar tablatures.
