import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import archiver from 'archiver';

export interface BackupMetadata {
  filename: string;
  fullPath: string;
  sizeBytes: number;
  createdAt: Date;
}

export interface BackupResult extends BackupMetadata {
  prunedCount: number;
  totalBackups: number;
}

export interface BackupService {
  createBackup(): Promise<BackupResult>;
  getLatestBackup(): Promise<BackupMetadata | null>;
}

const BACKUP_PREFIX = 'palworld-backup-';
const BACKUP_SUFFIX = '.zip';

function formatLocalTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const year = date.getFullYear();
  const month = pad(date.getMonth() + 1);
  const day = pad(date.getDate());
  const hours = pad(date.getHours());
  const minutes = pad(date.getMinutes());
  const seconds = pad(date.getSeconds());
  return `${year}-${month}-${day}_${hours}-${minutes}-${seconds}`;
}

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

function isManagedBackupFile(name: string): boolean {
  return name.startsWith(BACKUP_PREFIX) && name.endsWith(BACKUP_SUFFIX);
}

/**
 * Creates atomic `.zip` archives of Palworld `SaveGames` and `PalWorldSettings.ini`,
 * skipping `Logs` and `Crashes` while enforcing retention.
 */
export class ZipBackupService implements BackupService {
  private readonly savedDir: string;
  private readonly backupDir: string;
  private readonly retentionCount: number;
  private readonly now: () => Date;

  constructor(options: {
    savedDir: string;
    backupDir: string;
    retentionCount: number;
    now?: () => Date;
  }) {
    this.savedDir = options.savedDir;
    this.backupDir = options.backupDir;
    this.retentionCount = Math.max(1, options.retentionCount);
    this.now = options.now ?? (() => new Date());
  }

  async createBackup(): Promise<BackupResult> {
    const saveGamesDir = path.join(this.savedDir, 'SaveGames');
    const settingsIni = path.join(this.savedDir, 'Config', 'WindowsServer', 'PalWorldSettings.ini');

    const hasSaveGames = await pathExists(saveGamesDir);
    if (!hasSaveGames) {
      throw new Error(
        `Pasta SaveGames não encontrada em "${saveGamesDir}". Confira PALWORLD_SAVED_DIR no .env.`,
      );
    }

    await fs.mkdir(this.backupDir, { recursive: true });

    const createdAt = this.now();
    const filename = `${BACKUP_PREFIX}${formatLocalTimestamp(createdAt)}${BACKUP_SUFFIX}`;
    const finalPath = path.join(this.backupDir, filename);
    const tmpPath = `${finalPath}.tmp`;

    try {
      await this.writeZipArchive(tmpPath, saveGamesDir, settingsIni);
      await fs.rename(tmpPath, finalPath);
    } catch (error) {
      await fs.rm(tmpPath, { force: true }).catch(() => undefined);
      throw error;
    }

    const stat = await fs.stat(finalPath);
    const { prunedCount, totalBackups } = await this.pruneOldBackups();

    return {
      filename,
      fullPath: finalPath,
      sizeBytes: stat.size,
      createdAt,
      prunedCount,
      totalBackups,
    };
  }

  async getLatestBackup(): Promise<BackupMetadata | null> {
    const files = await this.listManagedBackupNames();
    const latestName = files[0];
    if (!latestName) {
      return null;
    }

    const fullPath = path.join(this.backupDir, latestName);
    const stat = await fs.stat(fullPath);
    return {
      filename: latestName,
      fullPath,
      sizeBytes: stat.size,
      createdAt: stat.mtime,
    };
  }

  private async writeZipArchive(
    outputPath: string,
    saveGamesDir: string,
    settingsIni: string,
  ): Promise<void> {
    const hasSettingsIni = await pathExists(settingsIni);

    await new Promise<void>((resolve, reject) => {
      const output = createWriteStream(outputPath);
      const archive = archiver('zip', { zlib: { level: 6 } });

      let settled = false;
      const fail = (error: unknown) => {
        if (settled) {
          return;
        }
        settled = true;
        output.destroy();
        reject(error instanceof Error ? error : new Error(String(error)));
      };

      output.once('close', () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      });

      output.once('error', fail);
      archive.once('error', fail);

      archive.pipe(output);
      archive.directory(saveGamesDir, 'SaveGames');

      if (hasSettingsIni) {
        archive.file(settingsIni, { name: 'Config/WindowsServer/PalWorldSettings.ini' });
      }

      void archive.finalize().catch(fail);
    });
  }

  private async listManagedBackupNames(): Promise<string[]> {
    let entries: string[];
    try {
      entries = await fs.readdir(this.backupDir);
    } catch {
      return [];
    }

    // Filenames use YYYY-MM-DD_HH-mm-ss, so descending lexicographical order is newest-first.
    return entries.filter(isManagedBackupFile).sort((a, b) => b.localeCompare(a));
  }

  private async pruneOldBackups(): Promise<{ prunedCount: number; totalBackups: number }> {
    const files = await this.listManagedBackupNames();
    const toDelete = files.slice(this.retentionCount);

    for (const filename of toDelete) {
      await fs.unlink(path.join(this.backupDir, filename));
    }

    return {
      prunedCount: toDelete.length,
      totalBackups: files.length - toDelete.length,
    };
  }
}
