import { describe, expect, it, vi } from 'vitest';
import type { BackupResult, BackupService } from './backup-service.js';
import { PalworldAuthError, PalworldConnectionError, type PalworldRestClient } from './palworld-rest-client.js';
import type { ProcessMonitor } from './process-monitor.js';
import { ServerManager } from './server-manager.js';

function createConfig() {
  return {
    palworldServerExe: 'C:\\palworld-server\\PalServer.exe',
    palworldServerArgs: ['-useperfthreads'],
    startTimeoutSeconds: 30,
    forceShutdownWaitSeconds: 30,
    shutdownExitGraceSeconds: 30,
    backupEnabled: true,
  };
}

function createFakeClock(stepMs = 1_000) {
  let current = 1_000_000;
  return {
    now: () => current,
    sleep: async (ms: number) => {
      current += Math.max(ms, stepMs);
    },
  };
}

function createMocks() {
  const restClient: PalworldRestClient = {
    getInfo: vi.fn(async () => ({
      version: 'v0.4.11',
      servername: 'Ilha BR',
      description: '',
    })),
    getPlayers: vi.fn(async () => []),
    getMetrics: vi.fn(async () => ({
      serverfps: 60,
      currentplayernum: 0,
      serverframetime: 16,
      maxplayernum: 32,
      uptime: 120,
    })),
    announce: vi.fn(async () => undefined),
    save: vi.fn(async () => undefined),
    shutdown: vi.fn(async () => undefined),
    isReachable: vi.fn(async () => false),
  };

  const processMonitor: ProcessMonitor = {
    isRunning: vi.fn(async () => false),
    spawn: vi.fn(async () => undefined),
  };

  const backupResult: BackupResult = {
    filename: 'palworld-backup-2026-12-13_20-00-00.zip',
    fullPath: 'C:\\palworld-backups\\palworld-backup-2026-12-13_20-00-00.zip',
    sizeBytes: 1024 * 512,
    createdAt: new Date('2026-12-13T20:00:00'),
    prunedCount: 0,
    totalBackups: 1,
  };

  const backupService: BackupService = {
    createBackup: vi.fn(async () => backupResult),
    getLatestBackup: vi.fn(async () => null),
  };

  return { restClient, processMonitor, backupService, backupResult };
}

describe('ServerManager', () => {
  it('blocks concurrent /ligar calls while already starting and prevents double spawn', async () => {
    const { restClient, processMonitor, backupService } = createMocks();
    const clock = createFakeClock();
    let resolveSecondPoll!: () => void;
    let pollCount = 0;

    vi.mocked(restClient.getInfo).mockImplementation(async () => {
      pollCount += 1;
      if (pollCount === 1) {
        await new Promise<void>((resolve) => {
          resolveSecondPoll = resolve;
        });
      }
      return { version: 'v0.4.11', servername: 'Ilha BR', description: '' };
    });

    let running = false;
    vi.mocked(processMonitor.spawn).mockImplementation(async () => {
      running = true;
    });
    vi.mocked(processMonitor.isRunning).mockImplementation(async () => running);

    const manager = new ServerManager({
      restClient,
      processMonitor,
      backupService,
      config: createConfig(),
      now: clock.now,
      sleep: clock.sleep,
      startPollIntervalMs: 100,
    });

    const firstStartPromise = manager.start('Lennon');
    await Promise.resolve();
    await Promise.resolve();

    const concurrentResult = await manager.start('Amigo');
    expect(concurrentResult.ok).toBe(false);
    if (!concurrentResult.ok) {
      expect(concurrentResult.code).toBe('already_starting');
    }

    resolveSecondPoll();
    const firstResult = await firstStartPromise;
    expect(firstResult.ok).toBe(true);
    expect(processMonitor.spawn).toHaveBeenCalledTimes(1);
    expect(manager.getState()).toBe('online');
  });

  it('refuses to spawn a duplicate instance if a Palworld process is already running externally', async () => {
    const { restClient, processMonitor, backupService } = createMocks();
    vi.mocked(restClient.isReachable).mockResolvedValue(false);
    vi.mocked(processMonitor.isRunning).mockResolvedValue(true);

    const manager = new ServerManager({
      restClient,
      processMonitor,
      backupService,
      config: createConfig(),
    });

    const result = await manager.start('Lennon');

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('process_already_running');
    }
    expect(processMonitor.spawn).not.toHaveBeenCalled();
  });

  it('fails fast on /ligar if the spawned process exits before REST API comes up', async () => {
    const { restClient, processMonitor, backupService } = createMocks();
    const clock = createFakeClock(5_000);
    let running = false;

    vi.mocked(processMonitor.spawn).mockImplementation(async () => {
      running = true;
    });
    vi.mocked(processMonitor.isRunning).mockImplementation(async () => running);
    vi.mocked(restClient.getInfo).mockImplementation(async () => {
      running = false;
      throw new PalworldConnectionError('ECONNREFUSED');
    });

    const manager = new ServerManager({
      restClient,
      processMonitor,
      backupService,
      config: createConfig(),
      now: clock.now,
      sleep: clock.sleep,
      startPollIntervalMs: 1_000,
      startProcessGraceMs: 0,
    });

    const result = await manager.start('Lennon');

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('process_exited_early');
    }
    expect(manager.getState()).toBe('offline');
  });

  it('blocks normal /desligar when players are online', async () => {
    const { restClient, processMonitor, backupService } = createMocks();
    vi.mocked(restClient.isReachable).mockResolvedValue(true);
    vi.mocked(processMonitor.isRunning).mockResolvedValue(true);
    vi.mocked(restClient.getPlayers).mockResolvedValue([{ name: 'Lennon', level: 30 }]);

    const manager = new ServerManager({
      restClient,
      processMonitor,
      backupService,
      config: createConfig(),
    });

    const result = await manager.stop({
      force: false,
      requestedBy: 'Amigo',
      reason: 'manual',
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('players_online');
      expect(result.players).toHaveLength(1);
    }
    expect(restClient.save).not.toHaveBeenCalled();
    expect(restClient.shutdown).not.toHaveBeenCalled();
    expect(manager.getState()).toBe('online');
  });

  it('executes save -> shutdown -> wait process exit -> backup on /desligar forcar:true', async () => {
    const { restClient, processMonitor, backupService, backupResult } = createMocks();
    const clock = createFakeClock();
    const callOrder: string[] = [];
    let processAlive = true;
    let polls = 0;

    vi.mocked(restClient.isReachable).mockResolvedValue(true);
    vi.mocked(restClient.getPlayers).mockResolvedValue([{ name: 'Lennon' }]);
    vi.mocked(restClient.save).mockImplementation(async () => {
      callOrder.push('save');
    });
    vi.mocked(restClient.shutdown).mockImplementation(async () => {
      callOrder.push('shutdown');
    });
    vi.mocked(processMonitor.isRunning).mockImplementation(async () => {
      polls += 1;
      if (polls >= 3) {
        processAlive = false;
      }
      return processAlive;
    });
    vi.mocked(backupService.createBackup).mockImplementation(async () => {
      callOrder.push('backup');
      expect(processAlive).toBe(false);
      return backupResult;
    });

    const manager = new ServerManager({
      restClient,
      processMonitor,
      backupService,
      config: createConfig(),
      now: clock.now,
      sleep: clock.sleep,
      shutdownPollIntervalMs: 500,
    });

    const phases: string[] = [];
    const result = await manager.stop(
      { force: true, requestedBy: 'Lennon', reason: 'manual' },
      (phase) => {
        phases.push(phase);
      },
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.forced).toBe(true);
      expect(result.waitTime).toBe(30);
      expect(result.backup?.filename).toBe(backupResult.filename);
    }
    expect(callOrder).toEqual(['save', 'shutdown', 'backup']);
    expect(phases).toEqual(['saving', 'shutting_down', 'backing_up']);
    expect(manager.getState()).toBe('offline');
  });

  it('never kills the process and returns shutdown_timeout if Palworld stays open past grace window', async () => {
    const { restClient, processMonitor, backupService } = createMocks();
    const clock = createFakeClock(20_000);

    vi.mocked(restClient.isReachable).mockResolvedValue(true);
    vi.mocked(restClient.getPlayers).mockResolvedValue([]);
    vi.mocked(processMonitor.isRunning).mockResolvedValue(true);

    const manager = new ServerManager({
      restClient,
      processMonitor,
      backupService,
      config: createConfig(),
      now: clock.now,
      sleep: clock.sleep,
      shutdownPollIntervalMs: 20_000,
    });

    const result = await manager.stop({
      force: false,
      requestedBy: 'Lennon',
      reason: 'manual',
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('shutdown_timeout');
    }
    expect(backupService.createBackup).not.toHaveBeenCalled();
  });

  it('transitions to offline and preserves backupError if backup fails after clean exit', async () => {
    const { restClient, processMonitor, backupService } = createMocks();
    const clock = createFakeClock();
    let running = true;

    vi.mocked(restClient.isReachable).mockResolvedValue(true);
    vi.mocked(restClient.getPlayers).mockResolvedValue([]);
    vi.mocked(restClient.shutdown).mockImplementation(async () => {
      running = false;
    });
    vi.mocked(processMonitor.isRunning).mockImplementation(async () => running);
    vi.mocked(backupService.createBackup).mockRejectedValue(new Error('Disk full'));

    const manager = new ServerManager({
      restClient,
      processMonitor,
      backupService,
      config: createConfig(),
      now: clock.now,
      sleep: clock.sleep,
    });

    const result = await manager.stop({
      force: false,
      requestedBy: 'Lennon',
      reason: 'manual',
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.backup).toBeUndefined();
      expect(result.backupError).toContain('Disk full');
    }
    expect(manager.getState()).toBe('offline');
  });

  it('surfaces PalworldAuthError in status snapshot instead of hiding misconfigured password', async () => {
    const { restClient, processMonitor, backupService } = createMocks();
    vi.mocked(restClient.isReachable).mockRejectedValue(new PalworldAuthError('Senha incorreta'));
    vi.mocked(processMonitor.isRunning).mockResolvedValue(true);

    const manager = new ServerManager({
      restClient,
      processMonitor,
      backupService,
      config: createConfig(),
    });

    const snapshot = await manager.getStatusSnapshot();
    expect(snapshot.state).toBe('online');
    expect(snapshot.authError).toContain('Senha incorreta');
  });
});
