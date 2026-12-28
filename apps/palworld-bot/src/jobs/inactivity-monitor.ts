import type { AppConfig } from '../config.js';
import type { PalworldRestClient } from '../services/palworld-rest-client.js';
import type { InactivityHint, ServerManager, StopResult } from '../services/server-manager.js';

export interface InactivityMonitorOptions {
  serverManager: ServerManager;
  restClient: PalworldRestClient;
  config: Pick<AppConfig, 'autoShutdownEnabled' | 'autoShutdownIdleMinutes'>;
  onWarning: (remainingMinutes: number) => Promise<void> | void;
  onAutoShutdown: (result: StopResult) => Promise<void> | void;
  checkIntervalMs?: number;
  now?: () => number;
}

/**
 * Periodically checks connected players and gracefully shuts down an empty Palworld server.
 */
export class InactivityMonitor {
  private readonly serverManager: ServerManager;
  private readonly restClient: PalworldRestClient;
  private readonly config: InactivityMonitorOptions['config'];
  private readonly onWarning: InactivityMonitorOptions['onWarning'];
  private readonly onAutoShutdown: InactivityMonitorOptions['onAutoShutdown'];
  private readonly checkIntervalMs: number;
  private readonly now: () => number;

  private timer: NodeJS.Timeout | null = null;
  private isTicking = false;
  private idleSince: number | null = null;
  private warningSent = false;

  constructor(options: InactivityMonitorOptions) {
    this.serverManager = options.serverManager;
    this.restClient = options.restClient;
    this.config = options.config;
    this.onWarning = options.onWarning;
    this.onAutoShutdown = options.onAutoShutdown;
    this.checkIntervalMs = options.checkIntervalMs ?? 60_000;
    this.now = options.now ?? (() => Date.now());
  }

  start(): void {
    if (!this.config.autoShutdownEnabled || this.timer) {
      return;
    }

    this.timer = setInterval(() => {
      void this.tick();
    }, this.checkIntervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.resetIdle();
  }

  getStatus(): InactivityHint {
    if (!this.config.autoShutdownEnabled || this.idleSince === null) {
      return {
        enabled: this.config.autoShutdownEnabled,
        idleMinutes: this.config.autoShutdownIdleMinutes,
        idleElapsedSeconds: null,
        remainingSeconds: null,
      };
    }

    const elapsedSeconds = Math.max(0, Math.floor((this.now() - this.idleSince) / 1_000));
    const totalLimitSeconds = this.config.autoShutdownIdleMinutes * 60;
    const remainingSeconds = Math.max(0, totalLimitSeconds - elapsedSeconds);

    return {
      enabled: true,
      idleMinutes: this.config.autoShutdownIdleMinutes,
      idleElapsedSeconds: elapsedSeconds,
      remainingSeconds,
    };
  }

  async tick(): Promise<void> {
    if (!this.config.autoShutdownEnabled || this.isTicking) {
      return;
    }

    this.isTicking = true;
    try {
      if (this.serverManager.getState() !== 'online') {
        this.resetIdle();
        return;
      }

      let players;
      try {
        players = await this.restClient.getPlayers();
      } catch {
        return;
      }

      if (players.length > 0) {
        this.resetIdle();
        return;
      }

      const currentTime = this.now();
      if (this.idleSince === null) {
        this.idleSince = currentTime;
      }

      const elapsedMinutes = (currentTime - this.idleSince) / 60_000;

      if (
        !this.warningSent &&
        this.config.autoShutdownIdleMinutes >= 10 &&
        elapsedMinutes >= this.config.autoShutdownIdleMinutes - 5 &&
        elapsedMinutes < this.config.autoShutdownIdleMinutes
      ) {
        this.warningSent = true;
        const remainingMinutes = Math.max(
          1,
          Math.ceil(this.config.autoShutdownIdleMinutes - elapsedMinutes),
        );
        await this.onWarning(remainingMinutes);
      }

      if (elapsedMinutes >= this.config.autoShutdownIdleMinutes) {
        let recheck;
        try {
          recheck = await this.restClient.getPlayers();
        } catch {
          return;
        }

        if (recheck.length > 0) {
          this.resetIdle();
          return;
        }

        this.resetIdle();
        const result = await this.serverManager.stop({
          force: false,
          requestedBy: 'Auto-Shutdown',
          reason: 'inactivity',
        });
        await this.onAutoShutdown(result);
      }
    } finally {
      this.isTicking = false;
    }
  }

  private resetIdle(): void {
    this.idleSince = null;
    this.warningSent = false;
  }
}
