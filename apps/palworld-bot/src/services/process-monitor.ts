import { execFile, spawn } from 'node:child_process';
import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * Windows executable names created by SteamCMD Palworld Dedicated Server:
 * PalServer.exe is the launcher and PalServer-Win64-Shipping-Cmd.exe is the actual game server process.
 */
export const PALWORLD_PROCESS_NAMES = [
  'PalServer.exe',
  'PalServer-Win64-Shipping-Cmd.exe',
] as const;

const PROCESS_NAME_SET = new Set(PALWORLD_PROCESS_NAMES.map((name) => name.toLowerCase()));

export interface ProcessMonitor {
  isRunning(): Promise<boolean>;
  spawn(exePath: string, args: string[]): Promise<void>;
}

/**
 * Extracts process image names from `tasklist /FO CSV /NH` output.
 */
export function parseWindowsTasklistCsv(output: string): string[] {
  const names: string[] = [];
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('"')) {
      continue;
    }
    const closingQuote = line.indexOf('"', 1);
    if (closingQuote <= 1) {
      continue;
    }
    names.push(line.slice(1, closingQuote));
  }
  return names;
}

/**
 * Checks whether any known Palworld server executable is present in `tasklist` CSV output.
 */
export function hasPalworldProcess(tasklistCsvOutput: string): boolean {
  const names = parseWindowsTasklistCsv(tasklistCsvOutput);
  return names.some((name) => PROCESS_NAME_SET.has(name.toLowerCase()));
}

/**
 * Manages and inspects the Palworld Dedicated Server Windows process without ever force-killing it.
 */
export class WindowsProcessMonitor implements ProcessMonitor {
  async isRunning(): Promise<boolean> {
    const { stdout } = await execFileAsync('tasklist', ['/FO', 'CSV', '/NH'], {
      windowsHide: true,
      timeout: 10_000,
    });
    return hasPalworldProcess(stdout);
  }

  async spawn(exePath: string, args: string[]): Promise<void> {
    await fs.access(exePath, fsConstants.F_OK);

    await new Promise<void>((resolve, reject) => {
      const child = spawn(exePath, args, {
        cwd: path.dirname(exePath),
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });

      const onError = (error: Error) => {
        child.removeListener('spawn', onSpawn);
        reject(error);
      };

      const onSpawn = () => {
        child.removeListener('error', onError);
        child.unref();
        resolve();
      };

      child.once('error', onError);
      child.once('spawn', onSpawn);
    });
  }
}
