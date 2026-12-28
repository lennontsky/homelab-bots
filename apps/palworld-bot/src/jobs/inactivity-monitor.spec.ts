import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PalworldRestClient } from '../services/palworld-rest-client.js';
import type { ServerManager, ServerState, StopResult } from '../services/server-manager.js';
import { InactivityMonitor } from './inactivity-monitor.js';

describe('InactivityMonitor', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-13T20:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function createHarness(overrides?: {
    autoShutdownEnabled?: boolean;
    autoShutdownIdleMinutes?: number;
    state?: ServerState;
  }) {
    let state: ServerState = overrides?.state ?? 'online';
    const playersMock = vi.fn(async () => [] as Array<{ name: string }>);
    const stopMock = vi.fn(
      async (): Promise<StopResult> => ({
        ok: true,
        forced: false,
        playerCountAtShutdown: 0,
        waitTime: 5,
      }),
    );

    const serverManager = {
      getState: () => state,
      stop: stopMock,
    } as unknown as ServerManager;

    const restClient = {
      getPlayers: playersMock,
    } as unknown as PalworldRestClient;

    const onWarning = vi.fn();
    const onAutoShutdown = vi.fn();

    const monitor = new InactivityMonitor({
      serverManager,
      restClient,
      config: {
        autoShutdownEnabled: overrides?.autoShutdownEnabled ?? true,
        autoShutdownIdleMinutes: overrides?.autoShutdownIdleMinutes ?? 30,
      },
      onWarning,
      onAutoShutdown,
      checkIntervalMs: 60_000,
    });

    return {
      monitor,
      playersMock,
      stopMock,
      onWarning,
      onAutoShutdown,
      setState: (next: ServerState) => {
        state = next;
      },
    };
  }

  it('sends a single 5-minute warning and triggers auto-shutdown after 30 idle minutes', async () => {
    const { monitor, stopMock, onWarning, onAutoShutdown } = createHarness();

    await monitor.tick(); // t=0 (idle starts)
    expect(onWarning).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(25 * 60_000); // t=25m
    await monitor.tick();
    expect(onWarning).toHaveBeenCalledTimes(1);
    expect(onWarning).toHaveBeenCalledWith(5);

    await vi.advanceTimersByTimeAsync(2 * 60_000); // t=27m
    await monitor.tick();
    expect(onWarning).toHaveBeenCalledTimes(1);
    expect(stopMock).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(3 * 60_000); // t=30m
    await monitor.tick();
    expect(stopMock).toHaveBeenCalledWith({
      force: false,
      requestedBy: 'Auto-Shutdown',
      reason: 'inactivity',
    });
    expect(onAutoShutdown).toHaveBeenCalledTimes(1);
  });

  it('resets idle timer whenever at least one player connects', async () => {
    const { monitor, playersMock, stopMock, onWarning } = createHarness();

    await monitor.tick(); // t=0
    await vi.advanceTimersByTimeAsync(20 * 60_000); // t=20m
    playersMock.mockResolvedValueOnce([{ name: 'Lennon' }]);
    await monitor.tick();

    expect(monitor.getStatus().idleElapsedSeconds).toBeNull();

    await vi.advanceTimersByTimeAsync(20 * 60_000); // t=40m (only 0 min since empty again)
    await monitor.tick();
    expect(onWarning).not.toHaveBeenCalled();
    expect(stopMock).not.toHaveBeenCalled();
  });

  it('aborts auto-shutdown if a player connects during the final re-check', async () => {
    const { monitor, playersMock, stopMock, onAutoShutdown } = createHarness({
      autoShutdownIdleMinutes: 10,
    });

    await monitor.tick(); // t=0
    await vi.advanceTimersByTimeAsync(10 * 60_000); // t=10m
    playersMock
      .mockResolvedValueOnce([]) // first check at 10m
      .mockResolvedValueOnce([{ name: 'Amigo' }]); // final recheck

    await monitor.tick();

    expect(stopMock).not.toHaveBeenCalled();
    expect(onAutoShutdown).not.toHaveBeenCalled();
    expect(monitor.getStatus().idleElapsedSeconds).toBeNull();
  });

  it('does nothing when disabled or when server is offline', async () => {
    const disabled = createHarness({ autoShutdownEnabled: false });
    await disabled.monitor.tick();
    expect(disabled.playersMock).not.toHaveBeenCalled();

    const offline = createHarness({ state: 'offline' });
    await offline.monitor.tick();
    expect(offline.playersMock).not.toHaveBeenCalled();
  });
});
