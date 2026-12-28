# homelab-bots

<p><a href="./README.md" title="Português (Brasil)"><img src="assets/flags/br.svg" alt="Português (Brasil)" width="24" /></a> &nbsp; <a href="#" title="English (US)"><img src="assets/flags/us.svg" alt="English (US)" width="24" /></a></p>

Modular **Node.js 22 + TypeScript (`pnpm workspaces`)** monorepo housing the self-hosted Discord bots I run to operate my homelab without exposing admin dashboards to the internet — combining **read-only Linux observability**, **100% offline financial receipt OCR**, and **on-demand Palworld dedicated server orchestration**.

Every bot shares infrastructure primitives from `@homelab-bots/core` at build time while running with **strictly isolated runtimes, Discord tokens, networks, and OS privileges** (see [ADR-001](docs/adr/001-modular-monorepo-isolated-runtimes.md)).

## Architecture

```mermaid
flowchart TB
  Core["packages/bot-core<br/>(@homelab-bots/core)<br/>Zod env · Access Control · Slash Sync · Lifecycle"]

  subgraph Homelab["Runtime 1 · Linux Home Server (Docker · homelab_net)"]
    HB["apps/homelab-bot<br/>Private guild & token"]
    Proxy["docker-socket-proxy<br/>POST: 0 (read-only)"]
    Host["/proc · thermal · smartd (:ro)"]
    FT["finance-tracker API<br/>(private network)"]
    HB --> Proxy
    HB --> Host
    HB -->|local PDF/Image OCR| FT
  end

  subgraph GameHost["Runtime 2 · Game Server Host (Windows / future Docker)"]
    PB["apps/palworld-bot<br/>Friends' guild & separate token"]
    Pal["PalServer Dedicated<br/>REST API 127.0.0.1:8212"]
    Zip["Rotating .zip<br/>world backups"]
    PB -->|save → shutdown / status| Pal
    PB -->|after graceful exit| Zip
  end

  subgraph DSTHost["Runtime 3 · Roadmap (Planned)"]
    DST["apps/dst-bot<br/>Don't Starve Together<br/>On-demand Master + Caves"]
  end

  Core -. "build-time workspace dep" .-> HB
  Core -. "build-time workspace dep" .-> PB
  Core -. "planned" .-> DST
  style DSTHost stroke-dasharray: 5 5
```

## Workspaces

| Package / App | Role | Status | Technical highlights | Docs |
| --- | --- | --- | --- | --- |
| [`packages/bot-core`](packages/bot-core) | Shared core (`@homelab-bots/core`) | Active | Zod env parsers, guild/channel/role/user access control, Discord REST v10 slash-command sync, safe channel dispatch, graceful shutdown hooks, and formatters | — |
| [`apps/homelab-bot`](apps/homelab-bot) | Linux observability + receipt OCR | Production | Hysteresis alerting (`alert-state`), reboot detection via `boot_id`, dead-man's switch for backups & external heartbeats, `:ro` Docker proxy (`POST: 0`), 100% offline OCR (`unpdf` + `tesseract` without shell) | [README](apps/homelab-bot/README.en.md) · [Architecture](apps/homelab-bot/docs/homelab-architecture.md) |
| [`apps/palworld-bot`](apps/palworld-bot) | On-demand Palworld server orchestration | Production | `/ligar`, `/desligar [forcar]`, `/status`, active-player shutdown guard, graceful REST API `save` → `shutdown`, idle auto-shutdown, rotating `.zip` save backups, and a decoupled `ProcessMonitor` interface ready for Docker | [README](apps/palworld-bot/README.en.md) · [Windows Setup (PT-BR)](apps/palworld-bot/docs/setup-windows.md) · [Linux/Docker Migration (PT-BR)](apps/palworld-bot/docs/migracao-linux-docker.md) |
| `apps/dst-bot` *(Don't Starve Together)* | On-demand DST dedicated server orchestration | Roadmap | Next planned bot built on `@homelab-bots/core`: on-demand **Master + Caves** cluster lifecycle via Discord, graceful save/shutdown, idle auto-shutdown, and automated world backups | Planned |

## Visual tour

### `homelab-bot` — Linux observability & offline OCR

![/status embed on Discord](apps/homelab-bot/docs/images/tour-status.svg)

![Hysteresis incident alerts and log tail](apps/homelab-bot/docs/images/tour-alerts-logs.svg)

![100% offline receipt OCR flow on Discord](apps/homelab-bot/docs/images/tour-receipt-ocr.svg)

### `palworld-bot` — On-demand game server orchestration

![palworld-bot /status embed on Discord](apps/palworld-bot/docs/images/tour-palworld-status.svg)

![Active-player shutdown guard, graceful REST save/shutdown, and rotating ZIP backup](apps/palworld-bot/docs/images/tour-palworld-shutdown.svg)

## Engineering & security highlights

- **Blast-radius isolation ([ADR-001](docs/adr/001-modular-monorepo-isolated-runtimes.md)):** shared code at build time, zero shared tokens, networks, or privileges at runtime — the friends' game-server bot (`palworld-bot`) never touches the private finance network (`homelab_net`) or read-only host mounts.
- **Least privilege by default:** `homelab-bot` runs in a non-root Alpine container (`USER node`, `256m` cap) talking to `tecnativa/docker-socket-proxy` with `POST: 0`; `palworld-bot` keeps the Palworld REST API (`8212/tcp`) bound strictly to `127.0.0.1` and never force-kills the game server process.
- **CI quality gate:** TypeScript 5.7 (`strict` + `noUncheckedIndexedAccess`), fail-fast **Zod** env validation at boot, and **72 Vitest unit tests** (18 suites) executed on every push and PR via GitHub Actions.

## Quickstart (Development & Verification)

```bash
git clone https://github.com/lennontsky/homelab-bots.git
cd homelab-bots

pnpm install --frozen-lockfile
pnpm verify        # build + typecheck + unit tests across all workspaces
```

### Root scripts

| Command | Description |
| --- | --- |
| `pnpm build` | Builds `@homelab-bots/core` and every bot under `apps/` |
| `pnpm typecheck` | Runs strict type-checking (`tsc --noEmit`) across the monorepo |
| `pnpm test` | Runs the full Vitest suite (`bot-core`, `homelab-bot`, `palworld-bot`) |
| `pnpm verify` | Full verification pipeline (`build` + `typecheck` + `test`) |
| `pnpm dev:homelab` | Starts `apps/homelab-bot` in watch mode |
| `pnpm dev:palworld` | Starts `apps/palworld-bot` in watch mode |

For production deployment instructions (Linux Docker Compose or Windows Task Scheduler), see each app's README:
- [`apps/homelab-bot/README.en.md`](apps/homelab-bot/README.en.md)
- [`apps/palworld-bot/README.en.md`](apps/palworld-bot/README.en.md)

## License

Released under the [MIT License](LICENSE).
