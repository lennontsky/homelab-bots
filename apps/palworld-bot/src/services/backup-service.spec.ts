import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ZipBackupService } from './backup-service.js';

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'palworld-backup-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe('ZipBackupService', () => {
  it('creates a valid zip archive containing SaveGames and PalWorldSettings.ini while excluding Logs', async () => {
    const root = await createTempDir();
    const savedDir = path.join(root, 'Saved');
    const backupDir = path.join(root, 'backups');

    await fs.mkdir(path.join(savedDir, 'SaveGames', '0', 'World1'), { recursive: true });
    await fs.mkdir(path.join(savedDir, 'Config', 'WindowsServer'), { recursive: true });
    await fs.mkdir(path.join(savedDir, 'Logs'), { recursive: true });

    await fs.writeFile(path.join(savedDir, 'SaveGames', '0', 'World1', 'Level.sav'), 'SAVE_DATA_MARKER');
    await fs.writeFile(
      path.join(savedDir, 'Config', 'WindowsServer', 'PalWorldSettings.ini'),
      'RESTAPIEnabled=True',
    );
    await fs.writeFile(path.join(savedDir, 'Logs', 'Pal.log'), 'SHOULD_NOT_BE_BACKED_UP');

    const service = new ZipBackupService({
      savedDir,
      backupDir,
      retentionCount: 3,
      now: () => new Date(2026, 11, 13, 19, 30, 0),
    });

    const result = await service.createBackup();

    expect(result.filename).toBe('palworld-backup-2026-12-13_19-30-00.zip');
    expect(result.sizeBytes).toBeGreaterThan(0);
    expect(result.prunedCount).toBe(0);
    expect(result.totalBackups).toBe(1);

    const zipBytes = await fs.readFile(result.fullPath);
    expect(zipBytes.subarray(0, 2).toString('utf8')).toBe('PK');
    expect(zipBytes.includes(Buffer.from('Level.sav'))).toBe(true);
    expect(zipBytes.includes(Buffer.from('PalWorldSettings.ini'))).toBe(true);
    expect(zipBytes.includes(Buffer.from('Pal.log'))).toBe(false);
  });

  it('prunes older backups beyond retentionCount and returns the newest via getLatestBackup()', async () => {
    const root = await createTempDir();
    const savedDir = path.join(root, 'Saved');
    const backupDir = path.join(root, 'backups');

    await fs.mkdir(path.join(savedDir, 'SaveGames'), { recursive: true });
    await fs.writeFile(path.join(savedDir, 'SaveGames', 'Level.sav'), 'DATA');

    const timestamps = [
      new Date(2026, 11, 13, 10, 0, 0),
      new Date(2026, 11, 13, 11, 0, 0),
      new Date(2026, 11, 13, 12, 0, 0),
    ];
    let index = 0;

    const service = new ZipBackupService({
      savedDir,
      backupDir,
      retentionCount: 2,
      now: () => timestamps[index++] ?? new Date(),
    });

    expect(await service.getLatestBackup()).toBeNull();

    await service.createBackup();
    await service.createBackup();
    const third = await service.createBackup();

    expect(third.prunedCount).toBe(1);
    expect(third.totalBackups).toBe(2);

    const remaining = await fs.readdir(backupDir);
    expect(remaining.sort()).toEqual([
      'palworld-backup-2026-12-13_11-00-00.zip',
      'palworld-backup-2026-12-13_12-00-00.zip',
    ]);

    const latest = await service.getLatestBackup();
    expect(latest?.filename).toBe('palworld-backup-2026-12-13_12-00-00.zip');
  });

  it('throws a clear error when SaveGames directory does not exist', async () => {
    const root = await createTempDir();
    const service = new ZipBackupService({
      savedDir: path.join(root, 'MissingSaved'),
      backupDir: path.join(root, 'backups'),
      retentionCount: 5,
    });

    await expect(service.createBackup()).rejects.toThrow(/SaveGames/);
  });
});
