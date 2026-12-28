import { describe, expect, it } from 'vitest';
import {
  formatBytes,
  formatDuration,
  parseLoadAvg,
  parseMemInfo,
  parseSmartAtaState,
  parseUptime,
} from './host-metrics.js';

describe('host-metrics', () => {
  it('faz o parse correto de /proc/meminfo incluindo RAM disponível e Swap', () => {
    const sample = [
      'MemTotal:        8000000 kB',
      'MemFree:         1000000 kB',
      'MemAvailable:    4000000 kB',
      'Buffers:          500000 kB',
      'Cached:          2500000 kB',
      'SwapTotal:       4000000 kB',
      'SwapFree:        3000000 kB',
    ].join('\n');

    const mem = parseMemInfo(sample);
    expect(mem).not.toBeNull();
    expect(mem?.usedPct).toBeCloseTo(50, 1);
    expect(mem?.swapUsedPct).toBeCloseTo(25, 1);
  });

  it('faz o parse de /proc/uptime e /proc/loadavg', () => {
    expect(parseUptime('76680.42 301200.10\n')).toBeCloseTo(76680.42, 2);
    expect(parseUptime('invalid')).toBeNull();

    expect(parseLoadAvg('0.21 0.23 0.25 1/412 12345\n')).toEqual([0.21, 0.23, 0.25]);
    expect(parseLoadAvg('0.21 0.23')).toBeNull();
  });

  it('extrai métricas de arquivo *.ata.state do smartd (HDD saudável vs SSD com aviso)', () => {
    const hddState = [
      'ata-smart-attribute.5.val = 100',
      'ata-smart-attribute.5.raw = 0',
      'ata-smart-attribute.9.val = 79',
      'ata-smart-attribute.9.raw = 18929',
      'ata-smart-attribute.194.val = 35',
      'ata-smart-attribute.194.raw = 193275215907',
      'ata-smart-attribute.197.raw = 0',
      'ata-smart-attribute.198.raw = 0',
    ].join('\n');

    const hdd = parseSmartAtaState('SATA_HDD_3TB-MOCK0001.ata.state', hddState);
    expect(hdd.device).toBe('SATA_HDD_3TB');
    expect(hdd.temperatureC).toBe(35);
    expect(hdd.powerOnHours).toBe(18929);
    expect(hdd.status).toBe('ok');

    const failingDrive = [
      'ata-smart-attribute.5.raw = 2',
      'ata-smart-attribute.231.val = 92',
      'temperature = 29',
    ].join('\n');

    const ssd = parseSmartAtaState('SATA_SSD_480G-MOCK0002.ata.state', failingDrive);
    expect(ssd.device).toBe('SATA_SSD_480G');
    expect(ssd.ssdLifeLeftPct).toBe(92);
    expect(ssd.temperatureC).toBe(29);
    expect(ssd.status).toBe('warn');
  });

  it('mapeia corretamente atributos S.M.A.R.T. indexados por slot com campo .id e remove prefixo smartd.', () => {
    const healthySlotFormat = [
      'temperature-min = 29',
      'temperature-max = 38',
      'ata-smart-attribute.1.id = 9',
      'ata-smart-attribute.1.val = 100',
      'ata-smart-attribute.1.raw = 7517',
      'ata-smart-attribute.5.id = 7',
      'ata-smart-attribute.5.val = 100',
      'ata-smart-attribute.5.raw = 987654',
      'ata-smart-attribute.6.id = 5',
      'ata-smart-attribute.6.val = 100',
      'ata-smart-attribute.15.id = 194',
      'ata-smart-attribute.15.val = 33',
      'ata-smart-attribute.15.raw = 68722491425',
      'ata-smart-attribute.17.id = 231',
      'ata-smart-attribute.17.val = 92',
    ].join('\n');

    const healthy = parseSmartAtaState(
      'smartd.SATA_SSD_480G-MOCK0003.ata.state',
      healthySlotFormat,
    );
    expect(healthy.device).toBe('SATA_SSD_480G');
    expect(healthy.powerOnHours).toBe(7517);
    expect(healthy.reallocatedSectors).toBe(0);
    expect(healthy.temperatureC).toBe(33);
    expect(healthy.ssdLifeLeftPct).toBe(92);
    expect(healthy.status).toBe('ok');

    const failingSlotFormat = [
      'ata-smart-attribute.2.id = 5',
      'ata-smart-attribute.2.val = 99',
      'ata-smart-attribute.2.raw = 3',
      'ata-smart-attribute.4.id = 194',
      'ata-smart-attribute.4.raw = 36',
    ].join('\n');

    const failing = parseSmartAtaState(
      'smartd.SATA_HDD_3TB-MOCK0004.ata.state',
      failingSlotFormat,
    );
    expect(failing.device).toBe('SATA_HDD_3TB');
    expect(failing.reallocatedSectors).toBe(3);
    expect(failing.temperatureC).toBe(36);
    expect(failing.status).toBe('warn');
  });

  it('formata bytes e durações de forma legível', () => {
    expect(formatBytes(512 * 1024 ** 2)).toBe('512 MiB');
    expect(formatBytes(7.6 * 1024 ** 3)).toBe('7.6 GiB');
    expect(formatDuration(90061)).toBe('1d 1h 1m');
    expect(formatDuration(3660)).toBe('1h 1m');
    expect(formatDuration(300)).toBe('5m');
  });
});
