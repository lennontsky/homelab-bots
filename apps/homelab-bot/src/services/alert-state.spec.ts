import { describe, expect, it } from 'vitest';
import { AlertStateTracker } from './alert-state.js';

describe('alert-state', () => {
  it('exige leituras consecutivas para disparar, notifica escalonamento e recuperação com histerese', () => {
    const tracker = new AlertStateTracker({
      consecutiveBreaches: 3,
      recoverySuccesses: 2,
      cooldownMs: 60_000,
    });

    // Leituras isoladas não devem gerar ruído
    expect(tracker.evaluate('ram', 'warn')).toBeNull();
    expect(tracker.evaluate('ram', 'warn')).toBeNull();
    expect(tracker.evaluate('ram', 'ok')).toBeNull();

    // 3 leituras consecutivas disparam warn
    expect(tracker.evaluate('ram', 'warn')).toBeNull();
    expect(tracker.evaluate('ram', 'warn')).toBeNull();
    expect(tracker.evaluate('ram', 'warn')).toEqual({
      kind: 'fired',
      level: 'warn',
      previousLevel: 'ok',
    });

    // Não repete enquanto continua em warn
    expect(tracker.evaluate('ram', 'warn')).toBeNull();

    // Escala warn -> crit após 3 leituras críticas
    expect(tracker.evaluate('ram', 'crit')).toBeNull();
    expect(tracker.evaluate('ram', 'crit')).toBeNull();
    expect(tracker.evaluate('ram', 'crit')).toEqual({
      kind: 'escalated',
      level: 'crit',
      previousLevel: 'warn',
    });

    // Recuperação exige 2 leituras ok seguidas
    expect(tracker.evaluate('ram', 'ok')).toBeNull();
    expect(tracker.evaluate('ram', 'ok')).toEqual({
      kind: 'recovered',
      level: 'ok',
      previousLevel: 'crit',
    });
    expect(tracker.isActive('ram')).toBe(false);
  });

  it('aplica cooldown para eventos repetidos', () => {
    const tracker = new AlertStateTracker({
      consecutiveBreaches: 2,
      cooldownMs: 30_000,
    });

    expect(tracker.shouldNotifyEvent('crash:immich', 1_000)).toBe(true);
    expect(tracker.shouldNotifyEvent('crash:immich', 10_000)).toBe(false);
    expect(tracker.shouldNotifyEvent('crash:immich', 32_000)).toBe(true);
  });
});
