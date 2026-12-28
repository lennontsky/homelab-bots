# ADR-001: Modular Monorepo with Shared Core and Isolated Runtimes

- **Status:** Accepted
- **Date:** 2026-12-28

## Context

The homelab ecosystem relies on Discord as a zero-exposure operational interface for distinct workloads:

1. **`homelab-bot`** — runs 24/7 on a Linux home server inside Docker, reading host telemetry (`/proc`, thermal sensors, `smartd`), watching containers via a strictly read-only `docker-socket-proxy` (`POST: 0`), and running local OCR on financial receipts over the private `homelab_net` network for a private family Discord guild.
2. **`palworld-bot`** — orchestrates a dedicated Palworld game server on demand (graceful REST API `save` → `shutdown`, player-online guard, idle auto-shutdown, and `.zip` save backups with retention) for a separate friends' Discord guild, initially on Windows with a clean adapter boundary (`ProcessMonitor`) for future Docker migration.

Both applications share the exact same TypeScript 5.7 / Node.js 22 / `discord.js` v14 / Zod / Vitest stack and duplicate core operational primitives (strict guild/channel/user/role access control, guild slash-command sync, Zod environment parsers, safe channel messaging, graceful shutdown hooks, and duration/byte formatters).

We needed a structure that eliminates code drift and unifies engineering standards (CI, testing, typing) **without** compromising security isolation between workloads.

## Decision

Adopt a **`pnpm` workspace monorepo** (`homelab-bots`) structured around:

- **`packages/bot-core` (`@homelab-bots/core`)**: shared, stateless primitives consumed at build time by all bots.
- **`apps/*`**: independently deployable bot runtimes, each owning its own:
  - Discord Application & bot token (never shared across guilds)
  - `.env` configuration and Zod schema
  - Execution host / container / OS privileges
  - Docker network and blast radius (`homelab_net` `:ro` vs game-server control)

## Considered Alternatives

### 1. Single Monolithic Discord Bot Runtime
- **Rejected.** Merging both workloads into one running process and one Discord token violates the principle of least privilege: a guild shared with friends would share a runtime boundary (and potentially Docker write permissions) with private family financial automation and read-only host observability.

### 2. Central Runtime Control Plane + Remote Host Agents
- **Rejected.** Introducing a custom RPC/WebSocket control plane over Tailscale to coordinate bots across Windows and Linux adds operational complexity, authentication surface, and offline-node state management that is unnecessary over-engineering for two self-hosted bots.

### 3. Separate Standalone Repositories
- **Rejected.** Keeping independent repositories causes gradual drift in access-control logic, Zod parsing helpers, TypeScript compiler flags, and GitHub Actions workflows, while fragmenting visibility of the interconnected homelab automation suite.

## Consequences

### Positive
- **Zero security compromise:** `homelab-bot` keeps `POST: 0` on `docker-socket-proxy` and remains isolated on `homelab_net`; `palworld-bot` keeps its own Discord token, guild whitelist, and host lifecycle.
- **Single source of truth for shared primitives:** access control, command registration, env parsing, and lifecycle management are tested once in `@homelab-bots/core` and reused everywhere.
- **Unified quality gate:** a single CI pipeline verifies build, strict typechecking (`strict` + `noUncheckedIndexedAccess`), and all unit tests across every workspace.
- **Low-friction extensibility:** adding a future bot — starting with the planned **`apps/dst-bot`** for on-demand **Don't Starve Together** (Master + Caves) server orchestration — is a new folder under `apps/` reusing `@homelab-bots/core` with zero boilerplate setup.

### Trade-offs
- Container builds for an app (e.g. `apps/homelab-bot/Dockerfile`) use the monorepo root as build context and rely on `pnpm --filter ... deploy --prod` to produce a minimal, self-contained production image.
