# Reference Homelab Architecture

> Architectural blueprint for running `homelab-bot` on a memory-constrained, single-node Linux homelab with strict network isolation and read-only observability.
>
> All addresses, hostnames, and identifiers in this document are sanitized placeholders (`100.64.0.10`, `192.168.1.10`, `homelab.example.ts.net`). Never commit real IPs, credentials, `.env` secrets, webhook URLs, or hardware serial numbers.

---

## 1. Reference Host Profile

`homelab-bot` is designed to coexist cleanly alongside self-hosted databases, media apps, and home automation on modest hardware:

- **Form factor & architecture:** Single-node Linux server (`x86_64`), running `systemd` and Docker Engine.
- **Memory budget:** Designed for hosts with ~`8 GiB` total RAM and a `4 GiB` swap file. The bot enforces a hard `mem_limit: 256m` (typically ~`40 MiB` RSS at idle), and the Docker socket proxy enforces `mem_limit: 32m`.
- **Dual-tier storage layout:**
  - **OS & containers (`/`):** SATA/NVMe SSD holding the OS, `/opt/<service>` compose stacks, and Docker volumes/images.
  - **Bulk data (`/mnt/storage`):** Larger HDD holding `/mnt/storage/backups`, `/mnt/storage/comprovantes` (receipt archive), and media libraries.
- **Available host sensors (read-only):**
  - CPU package temperature via `/sys/devices/virtual/thermal` (`thermal_zone*`).
  - Memory, swap, uptime, load average, and kernel boot ID via `/proc`.
  - Continuous disk health and temperature via `smartd` state files in `/var/lib/smartmontools/*.ata.state` (avoiding `sudo` or elevated privileges inside the container).
- **Power management:** Sleep/suspend/hibernate targets masked so the host remains continuously available.

---

## 2. Network Isolation & Remote Access

No application port for `homelab-bot` or `docker-socket-proxy` is published on the host or the public internet.

| Layer | Placeholder Address / Domain | Purpose |
| --- | --- | --- |
| **LAN** | `192.168.1.10/24` | Local management and home network connectivity |
| **Overlay VPN (Tailscale)** | `100.64.0.10` / `homelab.example.ts.net` | Zero-trust remote access and automatic TLS certificates via Tailscale |
| **Internal Docker Network** | `homelab_net` | Service-to-service communication (`homelab_bot`, `homelab_docker_proxy`, `finance_tracker_app`, shared PostgreSQL) |

### Reverse Proxy Pattern

- Services intended for browser/mobile access sit behind a Caddy reverse proxy (`caddy:2-alpine`) terminating TLS with certificates issued via Tailscale (tailnet-only, no public ingress).
- `homelab-bot` communicates outbound with Discord's Gateway over HTTPS/WSS and internally with `finance_tracker_app:4343` and `homelab_docker_proxy:2375` over `homelab_net`.

---

## 3. Read-Only Observability Design

Running a Discord bot with direct `/var/run/docker.sock` access is equivalent to granting root on the Docker host. This architecture separates concerns with minimal blast radius:

1. **Docker Socket Proxy (`tecnativa/docker-socket-proxy`):**
   - Mounts `/var/run/docker.sock:/var/run/docker.sock:ro` on an isolated sidecar container capped at `32m` RAM.
   - Enables strictly read-only flags: `CONTAINERS: 1`, `EVENTS: 1`, `INFO: 1`, `PING: 1`, and explicitly sets **`POST: 0`**.
   - Only reachable by containers attached to `homelab_net` (`http://homelab_docker_proxy:2375`).
2. **Host Telemetry Bind Mounts (`:ro`):**
   - `/proc/meminfo:/host/proc/meminfo:ro`
   - `/proc/uptime:/host/proc/uptime:ro`
   - `/proc/loadavg:/host/proc/loadavg:ro`
   - `/proc/sys/kernel/random/boot_id:/host/proc/boot_id:ro`
   - `/sys/devices/virtual/thermal:/host/thermal:ro`
   - `/var/lib/smartmontools:/host/smartmontools:ro`
   - `/mnt/storage/backups/backup-cron.log:/host/backup-cron.log:ro`
3. **Filesystem Usage:** Collected via Node.js native `fs.promises.statfs` against `/` and the mounted storage path — no shell calls or privileged binaries required.

---

## 4. Alerting Strategy & Noise Suppression

To keep alerts actionable instead of noisy, `homelab-bot` applies four reliability patterns commonly used in production/LiveOps monitoring:

### Service Criticality Tiers (`src/services/service-catalog.ts`)

| Tier | Example Services | Alert Behavior |
| --- | --- | --- |
| **`critical`** | Databases, finance/health apps, password vault, reverse proxies protecting core apps | Immediate alert with primary operator mention (`<@DISCORD_USER_PRIMARY>`) |
| **`important`** | Bot itself, socket proxy, Redis/Valkey, home automation, dashboard, remote access | Alert posted to `DISCORD_CHANNEL_ALERTS` without mention |
| **`secondary`** | ML workers, media streaming, personal PWAs | Suppressed from push alerts; still visible in `/status` and `/logs` |

### Hysteresis, Cooldowns & Flapping Protection (`src/services/alert-state.ts`)

- Threshold metrics (RAM, Swap, CPU temperature, disk usage) require **3 consecutive breaches** (`ALERT_CONSECUTIVE_BREACHES`) before firing and **2 consecutive healthy readings** before posting a recovery (`🟢`) notice.
- Escalations (`warn → crit`) notify immediately once confirmed; downgrades (`crit → warn`) stay silent until full recovery.
- Repeated Docker event alerts (such as crash loops) respect a configurable per-key cooldown (`ALERT_COOLDOWN_MINUTES`, default `30m`).
- Single non-zero exits wait `20s` (and `unhealthy` events wait `30s`) for confirmation before alerting, avoiding false positives during planned restarts.

### Maintenance Windows & Ephemeral Containers

- Scheduled backup jobs (`03:00` daily) spin up short-lived containers (`alpine`, `python:3-alpine`) for SQLite snapshots and archive creation. Those prefixes — along with `buildx_buildkit*` — are filtered out of event alerts and `/logs` autocomplete.
- Daily backup log inspection (`BACKUP_CHECK_CRON`, default `03:30`) acts as a **dead-man's switch**, detecting both explicit errors and stale/missing runs older than `BACKUP_MAX_AGE_HOURS` (`26h`).

### Reboot & Outage Detection

- **Reboot detection:** Persists the kernel's `/proc/sys/kernel/random/boot_id` in the `homelab_bot_state` volume (`/data/state/observability-state.json`). A mismatch on startup triggers a post-boot summary listing uptime, disk usage, and any down critical services.
- **External dead-man's switch (`HEARTBEAT_URL`):** Because a bot running on the monitored host cannot alert during a total power or ISP outage, it supports periodic outbound pings to an external monitor (e.g., Healthchecks.io) using IPv4 with `agent: false` and `Connection: close` plus bounded retry (`src/services/heartbeat.ts`).

---

## 5. Operational Hardening & Conventions

- **Non-root container execution:** Multi-stage Alpine build running as `USER node` (UID/GID `1000:1000`). Match host ownership on the receipts volume (`chown -R 1000:1000 /mnt/storage/comprovantes`).
- **Least-privilege secrets:** Store `.env` files outside Git with `chmod 600`.
- **Docker log rotation:** Configure `max-size` and `max-file` in `/etc/docker/daemon.json` so `json-file` logs cannot exhaust the OS SSD.
- **Memory guardrails:** Set explicit `mem_limit` values across co-located stacks on RAM-constrained nodes to reduce OOM risk.
- **Host security baseline:** Enable a host firewall (`ufw`/`nftables`), harden SSH (key-only auth, rate limiting / `fail2ban`), and keep unattended security upgrades enabled.
- **Backup 3-2-1:** Pair local nightly dumps with automated encrypted offsite replication (e.g., `restic` / `rclone` / `borg`) and include bot configuration and receipt archives. Consider `systemd` timers with `Persistent=true` so missed jobs run after boot.
- **Power resilience:** A UPS with NUT monitoring reduces unsafe SSD shutdowns during power cuts.
