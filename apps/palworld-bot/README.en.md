# `palworld-bot`

<p><a href="./README.md" title="Português (Brasil)"><img src="../../assets/flags/br.svg" alt="Português (Brasil)" width="24" /></a> &nbsp; <a href="#" title="English (US)"><img src="../../assets/flags/us.svg" alt="English (US)" width="24" /></a></p>

Self-hosted Discord bot in **Node.js + TypeScript (`discord.js` v14)** to start, gracefully stop, monitor, and back up a **dedicated Palworld server** on demand — without keeping the game server burning RAM 24/7, without exposing the admin REST API to the internet, and without risking corrupted saves.

## Features

- **`/ligar` (start):** launches `PalServer.exe` while preventing duplicate instances (checks state lock, active Windows processes, and REST API readiness) and notifies Discord as soon as the world is ready to join.
- **`/desligar [forcar]` (stop):**
  - Blocks shutdown if players are online (listing who is connected), unless `forcar:True` is set — broadcasting an in-game warning and countdown before stopping.
  - **Never force-kills the process:** calls `POST /v1/api/save` → `POST /v1/api/shutdown`, waits for the OS process to exit cleanly, and only then runs the backup.
- **`/status`:** shows live state (`Online` / `Starting` / `Shutting down` / `Offline`), connection address (e.g., Playit.gg), connected players, uptime, server FPS, idle countdown, and latest backup.
- **Idle auto-shutdown:** automatically saves and stops the server after `AUTO_SHUTDOWN_IDLE_MINUTES` (default `30` min) with `0` players, sending a 5-minute warning beforehand.
- **Automatic `.zip` backups:** archives `Pal\Saved\SaveGames` and `PalWorldSettings.ini` after every safe shutdown (excluding `Logs/` and `Crashes/`) with configurable retention (`BACKUP_RETENTION_COUNT`).
- **Strict access control:** commands only respond inside the configured `DISCORD_GUILD_ID` and `DISCORD_CHANNEL_ID`; start/stop require a whitelisted role or User ID.

## Visual tour

**`/status` embed** — live state, connected players, server FPS, connection address, inactivity timer, and latest backup in one embed.

![palworld-bot /status embed on Discord](docs/images/tour-palworld-status.svg)

**Safe shutdown & rotating backups** — active-player guard, graceful REST API `save` → `shutdown` sequence (never force-killed), and rotating `.zip` world archives.

![Safe shutdown and rotating ZIP backup flow on Discord](docs/images/tour-palworld-shutdown.svg)

## How it works

- **Stack:** Node.js 22+ (ESM), TypeScript 5.7 (`strict` + `noUncheckedIndexedAccess`), `discord.js` v14, Zod, `archiver`, and a **35-test Vitest unit suite** (7 test files covering config validation, access control, REST client, process monitor, state machine/server manager, inactivity monitor, and ZIP backup service).
- **Decoupled architecture:** orchestration (`ServerManager` and `InactivityMonitor`) interacts with the host through a `ProcessMonitor` interface, ready for a Linux Docker adapter without changing business logic or Discord commands.
- **Windows background runner:** ready-to-use scripts in [`scripts/`](./scripts/) (`register-task.ps1`, `start-bot.ps1`, `launch-hidden.vbs`) with Task Scheduler registration, PID/WMI duplicate-instance protection, and log rotation.

## Requirements & Guides

- **Node.js >= 22** and **pnpm**
- **Palworld Dedicated Server** on Windows with `RESTAPIEnabled=True` in `PalWorldSettings.ini`
- Full Windows setup guide (SteamCMD, `PalWorldSettings.ini`, Playit.gg, Discord, and background scheduling — PT-BR): [`docs/setup-windows.md`](./docs/setup-windows.md)
- Linux + Docker migration blueprint (PT-BR): [`docs/migracao-linux-docker.md`](./docs/migracao-linux-docker.md)

## Quickstart

```powershell
Copy-Item .env.example .env
# Fill in Discord tokens/IDs and Palworld paths

pnpm install
pnpm typecheck
pnpm test
pnpm build
pnpm start
```

### Available scripts

| Command | Description |
| --- | --- |
| `pnpm dev` | Run bot in development mode with live reload (`tsx watch`) |
| `pnpm build` | Compile TypeScript to `dist/` |
| `pnpm start` | Run the compiled build (`dist/index.js`) |
| `pnpm typecheck` | Run strict type-checking (`tsc --noEmit`) |
| `pnpm test` | Run unit tests (`vitest run`) |
| `pnpm register` | Manually sync slash commands in the configured guild |

## Security

- Keep the **REST API** (`8212/tcp`) bound to `127.0.0.1` — never forward port `8212` through Playit.gg or your router (only `8211/udp` for gameplay).
- Environment config is validated at startup with **Zod** (fails fast if whitelist or credentials are missing).
- `.env` is ignored via `.gitignore` and must never be committed.

## License

Released under the [MIT License](../../LICENSE).
