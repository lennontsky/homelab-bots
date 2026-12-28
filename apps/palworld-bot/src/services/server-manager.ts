import type { AppConfig } from '../config.js';
import type { BackupMetadata, BackupResult, BackupService } from './backup-service.js';
import {
  PalworldAuthError,
  type PalworldMetrics,
  type PalworldPlayer,
  type PalworldRestClient,
  type PalworldServerInfo,
} from './palworld-rest-client.js';
import type { ProcessMonitor } from './process-monitor.js';

export type ServerState = 'offline' | 'starting' | 'online' | 'stopping';
export type StopReason = 'manual' | 'inactivity';
export type StopProgressPhase = 'saving' | 'shutting_down' | 'backing_up';

export interface StopProgressDetails {
  waitTime?: number;
  playerCount?: number;
}

export interface InactivityHint {
  enabled: boolean;
  idleMinutes: number;
  idleElapsedSeconds: number | null;
  remainingSeconds: number | null;
}

export type StartResult =
  | {
      ok: true;
      info: PalworldServerInfo;
      startedAt: number;
    }
  | {
      ok: false;
      code:
        | 'already_starting'
        | 'already_online'
        | 'currently_stopping'
        | 'process_already_running'
        | 'spawn_failed'
        | 'auth_error'
        | 'process_exited_early'
        | 'start_timeout_exited'
        | 'start_timeout_still_running';
      message: string;
    };

export type StopResult =
  | {
      ok: true;
      forced: boolean;
      playerCountAtShutdown: number;
      waitTime: number;
      backup?: BackupResult;
      backupError?: string;
    }
  | {
      ok: false;
      code:
        | 'already_stopping'
        | 'currently_starting'
        | 'already_offline'
        | 'players_online'
        | 'rest_error'
        | 'shutdown_timeout';
      message: string;
      players?: PalworldPlayer[];
    };

export interface ServerStatusSnapshot {
  state: ServerState;
  processRunning: boolean;
  restReachable: boolean;
  authError?: string;
  info?: PalworldServerInfo;
  metrics?: PalworldMetrics;
  players: PalworldPlayer[];
  startedAt: number | null;
  latestBackup: BackupMetadata | null;
  inactivity?: InactivityHint;
}

export interface ServerManagerOptions {
  restClient: PalworldRestClient;
  processMonitor: ProcessMonitor;
  backupService: BackupService;
  config: Pick<
    AppConfig,
    | 'palworldServerExe'
    | 'palworldServerArgs'
    | 'startTimeoutSeconds'
    | 'forceShutdownWaitSeconds'
    | 'shutdownExitGraceSeconds'
    | 'backupEnabled'
  >;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  startPollIntervalMs?: number;
  startProcessGraceMs?: number;
  shutdownPollIntervalMs?: number;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Coordinates Palworld lifecycle transitions with single-flight concurrency locks and save safety.
 */
export class ServerManager {
  private readonly restClient: PalworldRestClient;
  private readonly processMonitor: ProcessMonitor;
  private readonly backupService: BackupService;
  private readonly config: ServerManagerOptions['config'];
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly startPollIntervalMs: number;
  private readonly startProcessGraceMs: number;
  private readonly shutdownPollIntervalMs: number;

  private state: ServerState = 'offline';
  private transitionLock: 'starting' | 'stopping' | null = null;
  private startedAt: number | null = null;

  constructor(options: ServerManagerOptions) {
    this.restClient = options.restClient;
    this.processMonitor = options.processMonitor;
    this.backupService = options.backupService;
    this.config = options.config;
    this.sleep = options.sleep ?? defaultSleep;
    this.now = options.now ?? (() => Date.now());
    this.startPollIntervalMs = options.startPollIntervalMs ?? 3_000;
    this.startProcessGraceMs = options.startProcessGraceMs ?? 10_000;
    this.shutdownPollIntervalMs = options.shutdownPollIntervalMs ?? 2_000;
  }

  getState(): ServerState {
    return this.state;
  }

  /**
   * Synchronizes internal state with the actual OS process and REST API when not in an active transition.
   */
  async reconcileState(): Promise<ServerState> {
    if (this.state === 'starting' || this.state === 'stopping') {
      return this.state;
    }

    const [restReachable, processRunning] = await Promise.all([
      this.restClient.isReachable(),
      this.processMonitor.isRunning(),
    ]);

    if (restReachable) {
      this.state = 'online';
      this.startedAt ??= this.now();
      return this.state;
    }

    if (!processRunning) {
      this.state = 'offline';
      this.startedAt = null;
      return this.state;
    }

    // External Palworld process is alive, but REST API is not accepting requests yet.
    this.state = 'offline';
    return 'starting';
  }

  async start(requestedBy: string): Promise<StartResult> {
    if (this.state === 'starting' || this.transitionLock === 'starting') {
      return {
        ok: false,
        code: 'already_starting',
        message: 'O servidor já está sendo iniciado no momento. Aguarde a conclusão.',
      };
    }

    if (this.state === 'stopping' || this.transitionLock === 'stopping') {
      return {
        ok: false,
        code: 'currently_stopping',
        message: 'O servidor está em processo de desligamento. Aguarde concluir antes de ligar novamente.',
      };
    }

    if (this.state === 'online') {
      return {
        ok: false,
        code: 'already_online',
        message: 'O servidor de Palworld já está online.',
      };
    }

    this.transitionLock = 'starting';
    try {
      let restReachable = false;
      try {
        restReachable = await this.restClient.isReachable();
      } catch (error) {
        if (error instanceof PalworldAuthError) {
          this.state = 'online';
          return {
            ok: false,
            code: 'auth_error',
            message: error.message,
          };
        }
        throw error;
      }

      if (restReachable) {
        this.state = 'online';
        this.startedAt ??= this.now();
        return {
          ok: false,
          code: 'already_online',
          message: 'O servidor de Palworld já estava online no host.',
        };
      }

      if (await this.processMonitor.isRunning()) {
        return {
          ok: false,
          code: 'process_already_running',
          message:
            'Um processo do Palworld já está aberto no Windows (ainda carregando ou sem REST API ativa). Não abrirei uma segunda instância.',
        };
      }

      this.state = 'starting';
      const launchTimestamp = this.now();

      try {
        await this.processMonitor.spawn(this.config.palworldServerExe, this.config.palworldServerArgs);
      } catch (error) {
        this.state = 'offline';
        const detail = error instanceof Error ? error.message : String(error);
        return {
          ok: false,
          code: 'spawn_failed',
          message: `Não foi possível iniciar "${this.config.palworldServerExe}" (solicitado por ${requestedBy}): ${detail}`,
        };
      }

      const deadline = launchTimestamp + this.config.startTimeoutSeconds * 1_000;

      while (this.now() < deadline) {
        try {
          const info = await this.restClient.getInfo();
          this.state = 'online';
          this.startedAt = this.now();
          return {
            ok: true,
            info,
            startedAt: this.startedAt,
          };
        } catch (error) {
          if (error instanceof PalworldAuthError) {
            this.state = 'online';
            this.startedAt = this.now();
            return {
              ok: false,
              code: 'auth_error',
              message: `${error.message} (O processo do servidor subiu, mas a senha da REST API não bate.)`,
            };
          }
        }

        if (this.now() - launchTimestamp >= this.startProcessGraceMs) {
          const alive = await this.processMonitor.isRunning();
          if (!alive) {
            this.state = 'offline';
            this.startedAt = null;
            return {
              ok: false,
              code: 'process_exited_early',
              message:
                'O processo do servidor de Palworld fechou logo após iniciar. Verifique os logs em Pal\\Saved\\Logs.',
            };
          }
        }

        await this.sleep(this.startPollIntervalMs);
      }

      const stillRunning = await this.processMonitor.isRunning();
      this.state = 'offline';
      if (!stillRunning) {
        this.startedAt = null;
        return {
          ok: false,
          code: 'start_timeout_exited',
          message: 'Tempo limite de inicialização esgotado e o processo não está mais ativo.',
        };
      }

      return {
        ok: false,
        code: 'start_timeout_still_running',
        message:
          'O processo foi iniciado, mas a REST API (porta 8212) não respondeu dentro do tempo limite. Confira se RESTAPIEnabled=True está ativo no PalWorldSettings.ini.',
      };
    } finally {
      this.transitionLock = null;
    }
  }

  async stop(
    options: { force: boolean; requestedBy: string; reason: StopReason },
    onProgress?: (phase: StopProgressPhase, details?: StopProgressDetails) => Promise<void> | void,
  ): Promise<StopResult> {
    if (this.state === 'stopping' || this.transitionLock === 'stopping') {
      return {
        ok: false,
        code: 'already_stopping',
        message: 'O servidor já está em processo de desligamento.',
      };
    }

    if (this.state === 'starting' || this.transitionLock === 'starting') {
      return {
        ok: false,
        code: 'currently_starting',
        message: 'O servidor ainda está iniciando. Aguarde ele ficar online antes de desligar.',
      };
    }

    this.transitionLock = 'stopping';
    try {
      if (this.state === 'offline') {
        let liveState: ServerState;
        try {
          liveState = await this.reconcileState();
        } catch (error) {
          if (error instanceof PalworldAuthError) {
            return {
              ok: false,
              code: 'rest_error',
              message: error.message,
            };
          }
          throw error;
        }

        if (liveState === 'starting') {
          return {
            ok: false,
            code: 'currently_starting',
            message:
              'O processo do Palworld está rodando no Windows, mas a REST API ainda não respondeu. Aguarde antes de desligar.',
          };
        }

        if (liveState !== 'online') {
          return {
            ok: false,
            code: 'already_offline',
            message: 'O servidor já está offline.',
          };
        }
      }

      let players: PalworldPlayer[];
      try {
        players = await this.restClient.getPlayers();
      } catch (error) {
        if (error instanceof PalworldAuthError) {
          return { ok: false, code: 'rest_error', message: error.message };
        }
        const stillRunning = await this.processMonitor.isRunning();
        if (!stillRunning) {
          this.state = 'offline';
          this.startedAt = null;
          return {
            ok: false,
            code: 'already_offline',
            message: 'O servidor já está offline.',
          };
        }
        return {
          ok: false,
          code: 'rest_error',
          message: `Não foi possível consultar os jogadores online na REST API: ${
            error instanceof Error ? error.message : String(error)
          }`,
        };
      }

      if (players.length > 0 && !options.force) {
        return {
          ok: false,
          code: 'players_online',
          message: `Há ${players.length} jogador(es) conectado(s) no momento. Use /desligar forcar:True se precisar encerrar mesmo assim.`,
          players,
        };
      }

      this.state = 'stopping';
      const waitTime = players.length > 0 && options.force ? this.config.forceShutdownWaitSeconds : 5;
      const ingameMessage =
        players.length > 0 && options.force
          ? `Servidor sera desligado em ${waitTime}s por ${options.requestedBy}.`
          : 'Servidor salvando e encerrando com seguranca.';

      try {
        await onProgress?.('saving');
        await this.restClient.save();

        await onProgress?.('shutting_down', { waitTime, playerCount: players.length });
        await this.restClient.shutdown(waitTime, ingameMessage);
      } catch (error) {
        const stillReachable = await this.restClient.isReachable().catch(() => false);
        const stillRunning = await this.processMonitor.isRunning();
        if (stillReachable) {
          this.state = 'online';
        } else if (!stillRunning) {
          this.state = 'offline';
          this.startedAt = null;
        } else {
          this.state = 'offline';
        }

        return {
          ok: false,
          code: 'rest_error',
          message: `Falha ao enviar save/shutdown pela REST API (nenhum processo foi morto à força): ${
            error instanceof Error ? error.message : String(error)
          }`,
        };
      }

      const exitDeadline = this.now() + (waitTime + this.config.shutdownExitGraceSeconds) * 1_000;
      let exited = false;

      while (this.now() < exitDeadline) {
        const running = await this.processMonitor.isRunning();
        if (!running) {
          exited = true;
          break;
        }
        await this.sleep(this.shutdownPollIntervalMs);
      }

      if (!exited) {
        const stillReachable = await this.restClient.isReachable().catch(() => false);
        this.state = stillReachable ? 'online' : 'offline';
        return {
          ok: false,
          code: 'shutdown_timeout',
          message:
            'O comando de shutdown gracioso foi enviado, mas o processo do Palworld ainda não encerrou no prazo esperado. Por segurança do save, o processo NÃO foi morto à força — verifique o console do servidor.',
        };
      }

      let backup: BackupResult | undefined;
      let backupError: string | undefined;

      if (this.config.backupEnabled) {
        await onProgress?.('backing_up');
        try {
          backup = await this.backupService.createBackup();
        } catch (error) {
          backupError = error instanceof Error ? error.message : String(error);
        }
      }

      this.state = 'offline';
      this.startedAt = null;

      return {
        ok: true,
        forced: options.force && players.length > 0,
        playerCountAtShutdown: players.length,
        waitTime,
        backup,
        backupError,
      };
    } finally {
      this.transitionLock = null;
    }
  }

  async getStatusSnapshot(inactivity?: InactivityHint): Promise<ServerStatusSnapshot> {
    let effectiveState: ServerState = this.state;
    let authError: string | undefined;

    if (effectiveState !== 'starting' && effectiveState !== 'stopping') {
      try {
        effectiveState = await this.reconcileState();
      } catch (error) {
        if (error instanceof PalworldAuthError) {
          effectiveState = 'online';
          authError = error.message;
        } else {
          throw error;
        }
      }
    }

    const [processRunning, latestBackup] = await Promise.all([
      this.processMonitor.isRunning(),
      this.backupService.getLatestBackup().catch(() => null),
    ]);

    if (effectiveState !== 'online' || authError) {
      return {
        state: effectiveState,
        processRunning,
        restReachable: Boolean(authError),
        authError,
        players: [],
        startedAt: this.startedAt,
        latestBackup,
        inactivity,
      };
    }

    const [info, metrics, players] = await Promise.all([
      this.restClient.getInfo().catch(() => undefined),
      this.restClient.getMetrics().catch(() => undefined),
      this.restClient.getPlayers().catch(() => []),
    ]);

    return {
      state: effectiveState,
      processRunning,
      restReachable: Boolean(info || metrics),
      info,
      metrics,
      players,
      startedAt: this.startedAt,
      latestBackup,
      inactivity,
    };
  }
}
