import { describe, expect, it } from 'vitest';
import { hasPalworldProcess, parseWindowsTasklistCsv } from './process-monitor.js';

describe('parseWindowsTasklistCsv', () => {
  it('extracts process image names from Windows tasklist CSV lines', () => {
    const sample = [
      '"System Idle Process","0","Services","0","8 K"',
      '"node.exe","1234","Console","1","45,200 K"',
      '"PalServer-Win64-Shipping-Cmd.exe","9876","Console","1","6,120,000 K"',
    ].join('\r\n');

    expect(parseWindowsTasklistCsv(sample)).toEqual([
      'System Idle Process',
      'node.exe',
      'PalServer-Win64-Shipping-Cmd.exe',
    ]);
  });

  it('ignores informational lines when no tasks match', () => {
    expect(parseWindowsTasklistCsv('INFO: No tasks are running which match the specified criteria.\r\n')).toEqual([]);
    expect(parseWindowsTasklistCsv('INFORMAÇÕES: nenhuma tarefa em execução corresponde aos critérios especificados.\r\n')).toEqual([]);
  });
});

describe('hasPalworldProcess', () => {
  it('detects PalServer.exe and PalServer-Win64-Shipping-Cmd.exe case-insensitively', () => {
    expect(hasPalworldProcess('"palserver.exe","111","Console","1","10,000 K"')).toBe(true);
    expect(
      hasPalworldProcess('"PalServer-Win64-Shipping-Cmd.exe","222","Console","1","5,000,000 K"'),
    ).toBe(true);
  });

  it('returns false when only unrelated processes are running', () => {
    const sample = [
      '"explorer.exe","400","Console","1","80,000 K"',
      '"node.exe","1234","Console","1","50,000 K"',
    ].join('\r\n');

    expect(hasPalworldProcess(sample)).toBe(false);
    expect(hasPalworldProcess('')).toBe(false);
  });
});
