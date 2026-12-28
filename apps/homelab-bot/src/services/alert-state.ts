import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

export type AlertLevel = 'ok' | 'warn' | 'crit';

export type AlertTransition = {
  kind: 'fired' | 'escalated' | 'recovered';
  level: AlertLevel;
  previousLevel: AlertLevel;
};

type MetricState = {
  activeLevel: AlertLevel;
  pendingLevel: AlertLevel;
  pendingCount: number;
};

export type AlertStateTrackerOptions = {
  consecutiveBreaches: number;
  recoverySuccesses?: number;
  cooldownMs: number;
};

const LEVEL_WEIGHT: Record<AlertLevel, number> = {
  ok: 0,
  warn: 1,
  crit: 2,
};

/**
 * Máquina de estados com histerese para evitar falsos positivos e spam de alertas.
 */
export class AlertStateTracker {
  private readonly consecutiveBreaches: number;
  private readonly recoverySuccesses: number;
  private readonly cooldownMs: number;
  private readonly metricStates = new Map<string, MetricState>();
  private readonly lastEventNotifiedAt = new Map<string, number>();

  constructor(options: AlertStateTrackerOptions) {
    this.consecutiveBreaches = Math.max(1, options.consecutiveBreaches);
    this.recoverySuccesses = Math.max(1, options.recoverySuccesses ?? 2);
    this.cooldownMs = Math.max(0, options.cooldownMs);
  }

  /**
   * Avalia uma leitura de métrica e retorna uma transição apenas quando confirmada.
   */
  evaluate(key: string, level: AlertLevel): AlertTransition | null {
    const state = this.metricStates.get(key) ?? {
      activeLevel: 'ok',
      pendingLevel: 'ok',
      pendingCount: 0,
    };

    if (level === state.activeLevel) {
      state.pendingLevel = level;
      state.pendingCount = 0;
      this.metricStates.set(key, state);
      return null;
    }

    if (state.pendingLevel === level) {
      state.pendingCount += 1;
    } else {
      state.pendingLevel = level;
      state.pendingCount = 1;
    }

    const requiredCount = level === 'ok' ? this.recoverySuccesses : this.consecutiveBreaches;
    if (state.pendingCount < requiredCount) {
      this.metricStates.set(key, state);
      return null;
    }

    const previousLevel = state.activeLevel;
    state.activeLevel = level;
    state.pendingLevel = level;
    state.pendingCount = 0;
    this.metricStates.set(key, state);

    if (level === 'ok') {
      return { kind: 'recovered', level, previousLevel };
    }

    if (LEVEL_WEIGHT[level] > LEVEL_WEIGHT[previousLevel] && previousLevel !== 'ok') {
      return { kind: 'escalated', level, previousLevel };
    }

    if (previousLevel === 'ok') {
      return { kind: 'fired', level, previousLevel };
    }

    // Rebaixamento (crit -> warn) não gera novo alerta até recuperar para ok
    return null;
  }

  /**
   * Verifica se uma chave já está em estado de alerta ativo.
   */
  isActive(key: string): boolean {
    const state = this.metricStates.get(key);
    return state !== undefined && state.activeLevel !== 'ok';
  }

  /**
   * Aplica cooldown para notificações baseadas em eventos repetidos (ex.: restart loop).
   */
  shouldNotifyEvent(key: string, nowMs = Date.now()): boolean {
    const last = this.lastEventNotifiedAt.get(key);
    if (last !== undefined && nowMs - last < this.cooldownMs) {
      return false;
    }
    this.lastEventNotifiedAt.set(key, nowMs);
    return true;
  }
}

export type PersistedBotState = {
  lastBootId?: string;
  lastSeenOnlineAt?: string;
};

/**
 * Persistência simples em JSON para lembrar o boot_id entre reinícios do container.
 */
export class BotStateStore {
  private readonly filePath: string;

  constructor(stateDir: string) {
    this.filePath = path.join(stateDir, 'observability-state.json');
  }

  async load(): Promise<PersistedBotState> {
    try {
      const raw = await readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== 'object') return {};
      const record = parsed as Record<string, unknown>;
      return {
        lastBootId: typeof record.lastBootId === 'string' ? record.lastBootId : undefined,
        lastSeenOnlineAt:
          typeof record.lastSeenOnlineAt === 'string' ? record.lastSeenOnlineAt : undefined,
      };
    } catch {
      return {};
    }
  }

  async save(state: PersistedBotState): Promise<void> {
    try {
      await mkdir(path.dirname(this.filePath), { recursive: true });
      await writeFile(this.filePath, JSON.stringify(state, null, 2), 'utf8');
    } catch (err) {
      console.warn(
        '[observability] Não foi possível salvar estado persistente:',
        err instanceof Error ? err.message : err,
      );
    }
  }
}
