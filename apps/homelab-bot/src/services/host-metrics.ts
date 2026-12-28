import { access, readdir, readFile, statfs } from 'node:fs/promises';
import path from 'node:path';

export type MemoryMetrics = {
  totalBytes: number;
  availableBytes: number;
  usedBytes: number;
  usedPct: number;
  swapTotalBytes: number;
  swapUsedBytes: number;
  swapUsedPct: number;
};

export type DiskUsageMetrics = {
  label: string;
  path: string;
  totalBytes: number;
  usedBytes: number;
  availableBytes: number;
  usedPct: number;
};

export type CpuTemperatureMetrics = {
  celsius: number;
  zoneType: string;
};

export type SmartDriveStatus = {
  device: string;
  temperatureC: number | null;
  powerOnHours: number | null;
  reallocatedSectors: number | null;
  pendingSectors: number | null;
  uncorrectableSectors: number | null;
  ssdLifeLeftPct: number | null;
  status: 'ok' | 'warn';
};

/**
 * Faz o parse do conteúdo de /proc/meminfo retornando uso de RAM e Swap.
 */
export function parseMemInfo(content: string): MemoryMetrics | null {
  const fields = new Map<string, number>();

  for (const line of content.split(/\r?\n/)) {
    const match = /^([A-Za-z0-9_()]+):\s+(\d+)\s+kB/.exec(line.trim());
    if (!match) continue;
    const key = match[1];
    const kb = Number(match[2]);
    if (key && Number.isFinite(kb)) {
      fields.set(key, kb * 1024);
    }
  }

  const totalBytes = fields.get('MemTotal');
  if (!totalBytes || totalBytes <= 0) return null;

  const memAvailable = fields.get('MemAvailable');
  const memFree = fields.get('MemFree') ?? 0;
  const buffers = fields.get('Buffers') ?? 0;
  const cached = fields.get('Cached') ?? 0;
  const availableBytes = Math.min(totalBytes, memAvailable ?? memFree + buffers + cached);
  const usedBytes = Math.max(0, totalBytes - availableBytes);
  const usedPct = (usedBytes / totalBytes) * 100;

  const swapTotalBytes = fields.get('SwapTotal') ?? 0;
  const swapFreeBytes = fields.get('SwapFree') ?? swapTotalBytes;
  const swapUsedBytes = Math.max(0, swapTotalBytes - swapFreeBytes);
  const swapUsedPct = swapTotalBytes > 0 ? (swapUsedBytes / swapTotalBytes) * 100 : 0;

  return {
    totalBytes,
    availableBytes,
    usedBytes,
    usedPct,
    swapTotalBytes,
    swapUsedBytes,
    swapUsedPct,
  };
}

/**
 * Faz o parse do primeiro campo de /proc/uptime (segundos ligado).
 */
export function parseUptime(content: string): number | null {
  const first = content.trim().split(/\s+/)[0];
  if (!first) return null;
  const seconds = Number(first);
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  return seconds;
}

/**
 * Faz o parse dos 3 valores de load average em /proc/loadavg.
 */
export function parseLoadAvg(content: string): [number, number, number] | null {
  const parts = content.trim().split(/\s+/);
  if (parts.length < 3) return null;
  const l1 = Number(parts[0]);
  const l5 = Number(parts[1]);
  const l15 = Number(parts[2]);
  if (!Number.isFinite(l1) || !Number.isFinite(l5) || !Number.isFinite(l15)) {
    return null;
  }
  return [l1, l5, l15];
}

function extractDeviceNameFromStateFile(fileName: string): string {
  const base = path.basename(fileName);
  const stripped = base.replace(/^smartd\./i, '').replace(/\.ata\.state$/i, '');
  if (stripped.includes('-')) {
    const modelPart = stripped.split('-')[0];
    if (modelPart && modelPart.length > 0) return modelPart;
  }
  return stripped || base;
}

/**
 * Faz o parse de um arquivo *.ata.state mantido pelo smartd em /var/lib/smartmontools.
 */
export function parseSmartAtaState(fileName: string, content: string): SmartDriveStatus {
  const slots = new Map<number, { id?: number; value: number; raw: number }>();
  let hasExplicitIds = false;
  let explicitTemp: number | null = null;
  let explicitPowerOnHours: number | null = null;

  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const attrMatch = /^ata-smart-attribute\.(\d+)\.(id|val|raw)\s*=\s*(-?\d+)/.exec(trimmed);
    if (attrMatch) {
      const slotIdx = Number(attrMatch[1]);
      const field = attrMatch[2];
      const num = Number(attrMatch[3]);
      if (Number.isFinite(slotIdx) && Number.isFinite(num)) {
        const current = slots.get(slotIdx) ?? { value: 0, raw: 0 };
        if (field === 'id') {
          current.id = num;
          hasExplicitIds = true;
        }
        if (field === 'val') current.value = num;
        if (field === 'raw') current.raw = num;
        slots.set(slotIdx, current);
      }
      continue;
    }

    const tempMatch = /^temperature\s*=\s*(\d+)/.exec(trimmed);
    if (tempMatch) {
      const temp = Number(tempMatch[1]);
      if (Number.isFinite(temp) && temp > 0 && temp < 120) {
        explicitTemp = temp;
      }
      continue;
    }

    const hoursMatch = /^power-on-hours\s*=\s*(\d+)/.exec(trimmed);
    if (hoursMatch) {
      const hrs = Number(hoursMatch[1]);
      if (Number.isFinite(hrs)) {
        explicitPowerOnHours = hrs;
      }
    }
  }

  const attributes = new Map<number, { value: number; raw: number }>();
  if (hasExplicitIds) {
    for (const slot of slots.values()) {
      if (slot.id !== undefined) {
        attributes.set(slot.id, { value: slot.value, raw: slot.raw });
      }
    }
  } else {
    for (const [slotIdx, slot] of slots.entries()) {
      attributes.set(slotIdx, { value: slot.value, raw: slot.raw });
    }
  }

  let temperatureC = explicitTemp;
  if (temperatureC === null) {
    const tempAttr = attributes.get(194) ?? attributes.get(190);
    if (tempAttr && tempAttr.raw > 0) {
      // Alguns firmwares empacotam min/max nos bytes altos do raw value de temperatura
      const lowByte = Math.trunc(tempAttr.raw) % 256;
      if (lowByte > 0 && lowByte < 120) {
        temperatureC = lowByte;
      }
    }
  }

  const powerOnHours =
    explicitPowerOnHours ?? (attributes.has(9) ? (attributes.get(9)?.raw ?? null) : null);
  const reallocatedSectors = attributes.has(5) ? (attributes.get(5)?.raw ?? null) : null;
  const pendingSectors = attributes.has(197) ? (attributes.get(197)?.raw ?? null) : null;
  const uncorrectableSectors = attributes.has(198) ? (attributes.get(198)?.raw ?? null) : null;
  const ssdLifeLeftPct = attributes.has(231) ? (attributes.get(231)?.value ?? null) : null;

  const hasSectorErrors =
    (reallocatedSectors !== null && reallocatedSectors > 0) ||
    (pendingSectors !== null && pendingSectors > 0) ||
    (uncorrectableSectors !== null && uncorrectableSectors > 0);
  const lowSsdLife = ssdLifeLeftPct !== null && ssdLifeLeftPct <= 15;
  const highTemp = temperatureC !== null && temperatureC >= 52;

  return {
    device: extractDeviceNameFromStateFile(fileName),
    temperatureC,
    powerOnHours,
    reallocatedSectors,
    pendingSectors,
    uncorrectableSectors,
    ssdLifeLeftPct,
    status: hasSectorErrors || lowSsdLife || highTemp ? 'warn' : 'ok',
  };
}

/**
 * Formata bytes para exibição compacta (MiB, GiB, TiB).
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  const gib = 1024 ** 3;
  const mib = 1024 ** 2;
  const tib = 1024 ** 4;
  if (bytes >= tib) return `${(bytes / tib).toFixed(2)} TiB`;
  if (bytes >= gib) return `${(bytes / gib).toFixed(1)} GiB`;
  if (bytes >= mib) return `${Math.round(bytes / mib)} MiB`;
  return `${Math.round(bytes / 1024)} KiB`;
}

/**
 * Formata uma duração em segundos para formato humano compacto (ex.: "2d 5h 12m").
 */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);

  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

async function safeReadText(filePath: string): Promise<string | null> {
  try {
    return await readFile(filePath, 'utf8');
  } catch {
    return null;
  }
}

export async function readMemoryMetrics(procDir: string): Promise<MemoryMetrics | null> {
  const raw = await safeReadText(path.join(procDir, 'meminfo'));
  return raw ? parseMemInfo(raw) : null;
}

export async function readHostUptime(procDir: string): Promise<number | null> {
  const raw = await safeReadText(path.join(procDir, 'uptime'));
  return raw ? parseUptime(raw) : null;
}

export async function readLoadAvg(procDir: string): Promise<[number, number, number] | null> {
  const raw = await safeReadText(path.join(procDir, 'loadavg'));
  return raw ? parseLoadAvg(raw) : null;
}

export async function readBootId(procDir: string): Promise<string | null> {
  const direct = await safeReadText(path.join(procDir, 'boot_id'));
  if (direct && direct.trim().length > 0) {
    return direct.trim();
  }
  const nested = await safeReadText(path.join(procDir, 'sys', 'kernel', 'random', 'boot_id'));
  return nested && nested.trim().length > 0 ? nested.trim() : null;
}

/**
 * Lê a temperatura da CPU a partir das zonas térmicas montadas do host (/sys/devices/virtual/thermal).
 */
export async function readCpuTemperature(thermalDir: string): Promise<CpuTemperatureMetrics | null> {
  try {
    const entries = await readdir(thermalDir, { withFileTypes: true });
    const zones = entries.filter((e) => e.isDirectory() && e.name.startsWith('thermal_zone'));

    const readings: CpuTemperatureMetrics[] = [];
    for (const zone of zones) {
      const zonePath = path.join(thermalDir, zone.name);
      const [typeRaw, tempRaw] = await Promise.all([
        safeReadText(path.join(zonePath, 'type')),
        safeReadText(path.join(zonePath, 'temp')),
      ]);
      if (!tempRaw) continue;
      const milliC = Number(tempRaw.trim());
      if (!Number.isFinite(milliC)) continue;
      const celsius = milliC > 200 ? milliC / 1000 : milliC;
      if (celsius <= 0 || celsius > 130) continue;

      readings.push({
        celsius,
        zoneType: typeRaw?.trim() || zone.name,
      });
    }

    if (readings.length === 0) return null;

    const pkg = readings.find((r) => r.zoneType === 'x86_pkg_temp');
    if (pkg) return pkg;

    readings.sort((a, b) => b.celsius - a.celsius);
    return readings[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * Lê o uso de espaço de um ponto de montagem via statfs nativo do Node.
 */
export async function readDiskUsage(
  targetPath: string,
  label: string,
): Promise<DiskUsageMetrics | null> {
  try {
    await access(targetPath);
    const stats = await statfs(targetPath);
    const totalBytes = stats.blocks * stats.bsize;
    const freeBytes = stats.bfree * stats.bsize;
    const availableBytes = stats.bavail * stats.bsize;
    const usedBytes = Math.max(0, totalBytes - freeBytes);
    const nonRootTotal = usedBytes + availableBytes;
    const usedPct = nonRootTotal > 0 ? (usedBytes / nonRootTotal) * 100 : 0;

    return {
      label,
      path: targetPath,
      totalBytes,
      usedBytes,
      availableBytes,
      usedPct,
    };
  } catch {
    return null;
  }
}

/**
 * Lê o estado S.M.A.R.T. contínuo dos arquivos *.ata.state gerados pelo smartd.
 */
export async function readSmartDrives(smartDir: string): Promise<SmartDriveStatus[]> {
  try {
    const entries = await readdir(smartDir, { withFileTypes: true });
    const stateFiles = entries.filter((e) => e.isFile() && e.name.endsWith('.ata.state'));

    const results: SmartDriveStatus[] = [];
    for (const file of stateFiles) {
      const content = await safeReadText(path.join(smartDir, file.name));
      if (!content) continue;
      results.push(parseSmartAtaState(file.name, content));
    }

    results.sort((a, b) => a.device.localeCompare(b.device));
    return results;
  } catch {
    return [];
  }
}
