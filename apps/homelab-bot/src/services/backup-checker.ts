import { readFile, stat } from 'node:fs/promises';

export type BackupStatusKind = 'ok' | 'warning' | 'error' | 'missing';

export type BackupStatus = {
  status: BackupStatusKind;
  lastRunAt: Date | null;
  ageHours: number | null;
  isStale: boolean;
  okCount: number;
  errorCount: number;
  durationText: string | null;
  failedLines: string[];
  warningLines: string[];
  summary: string;
};

const TIMESTAMP_RE = /(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/;
const RUN_START_RE = /^(?:={3,}|-{3,}|.*(?:iniciando\s+backup|starting\s+backup))/i;

function parseLogTimestamp(line: string): Date | null {
  const match = TIMESTAMP_RE.exec(line);
  if (!match) return null;
  const isoLocal = `${match[1]}T${match[2]}`;
  const dt = new Date(isoLocal);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function extractLatestRunLines(content: string): string[] {
  const trimmed = content.trim();
  if (!trimmed) return [];

  const lines = trimmed.split(/\r?\n/);

  // Se houver marcadores claros de início de execução, pega a partir do último bloco
  let lastBoundaryIdx = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (
      /^={3,}/.test(line.trim()) ||
      RUN_START_RE.test(line) ||
      /iniciando backup/i.test(line)
    ) {
      lastBoundaryIdx = i;
    }
  }

  if (lastBoundaryIdx > 0) {
    return lines.slice(lastBoundaryIdx);
  }

  // Fallback por janela de data do último timestamp registrado
  let lastTimestamp: Date | null = null;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const dt = parseLogTimestamp(lines[i] ?? '');
    if (dt) {
      lastTimestamp = dt;
      break;
    }
  }

  if (!lastTimestamp) {
    return lines.slice(-40);
  }

  const windowStartMs = lastTimestamp.getTime() - 30 * 60 * 1000;
  let firstInWindowIdx = 0;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const dt = parseLogTimestamp(lines[i] ?? '');
    if (dt && dt.getTime() < windowStartMs) {
      firstInWindowIdx = i + 1;
      break;
    }
  }

  return lines.slice(firstInWindowIdx);
}

/**
 * Faz o parse do log de backup (homelab-backup.sh) e avalia frescor, erros e avisos.
 */
export function parseBackupLog(
  content: string,
  now: Date,
  maxAgeHours: number,
  fallbackMtime?: Date,
): BackupStatus {
  const latestLines = extractLatestRunLines(content);
  if (latestLines.length === 0) {
    return {
      status: 'missing',
      lastRunAt: fallbackMtime ?? null,
      ageHours: fallbackMtime ? (now.getTime() - fallbackMtime.getTime()) / 3_600_000 : null,
      isStale: true,
      okCount: 0,
      errorCount: 0,
      durationText: null,
      failedLines: [],
      warningLines: [],
      summary: 'Log de backup vazio.',
    };
  }

  let lastRunAt: Date | null = null;
  let okCount = 0;
  let explicitErrorCount: number | null = null;
  let durationText: string | null = null;
  const failedLines: string[] = [];
  const warningLines: string[] = [];

  for (const rawLine of latestLines) {
    const line = rawLine.trim();
    if (!line) continue;

    const dt = parseLogTimestamp(line);
    if (dt) {
      lastRunAt = dt;
    }

    if (line.includes('✅')) {
      okCount += 1;
    }

    if (line.includes('❌') || /\bfalhou\b|\berro fatal\b/i.test(line)) {
      failedLines.push(line);
    } else if (line.includes('⚠') || /\bfalha ao enviar notifica/i.test(line)) {
      warningLines.push(line);
    }

    const errorsMatch = /erros?:\s*(\d+)/i.exec(line);
    if (errorsMatch && errorsMatch[1] !== undefined) {
      explicitErrorCount = Number(errorsMatch[1]);
    }

    const durationMatch = /dura[çc][ãa]o:?\s*([0-9]+(?:[.,][0-9]+)?\s*[smh])/i.exec(line);
    if (durationMatch && durationMatch[1]) {
      durationText = durationMatch[1];
    }
  }

  const effectiveTime = lastRunAt ?? fallbackMtime ?? null;
  const ageHours = effectiveTime
    ? Math.max(0, (now.getTime() - effectiveTime.getTime()) / 3_600_000)
    : null;
  const isStale = ageHours === null || ageHours > maxAgeHours;
  const errorCount = Math.max(explicitErrorCount ?? 0, failedLines.length);

  let status: BackupStatusKind = 'ok';
  if (isStale || errorCount > 0) {
    status = 'error';
  } else if (warningLines.length > 0) {
    status = 'warning';
  }

  const ageLabel = ageHours !== null ? `${ageHours.toFixed(1)}h atrás` : 'sem data';
  let summary = `OK (${okCount} serviço(s), ${ageLabel}${durationText ? `, ${durationText}` : ''})`;
  if (status === 'error') {
    summary = isStale
      ? `Atrasado/ausente (${ageLabel}, limite ${maxAgeHours}h)`
      : `Falha detectada (${errorCount} erro(s), ${okCount} ok, ${ageLabel})`;
  } else if (status === 'warning') {
    summary = `Concluído com avisos (${okCount} ok, ${warningLines.length} aviso(s), ${ageLabel})`;
  }

  return {
    status,
    lastRunAt: effectiveTime,
    ageHours,
    isStale,
    okCount,
    errorCount,
    durationText,
    failedLines,
    warningLines,
    summary,
  };
}

/**
 * Lê o arquivo de log de backup no caminho configurado e retorna o status consolidado.
 */
export async function checkBackupStatus(
  logPath: string,
  maxAgeHours: number,
  now = new Date(),
): Promise<BackupStatus> {
  try {
    const [content, fileStat] = await Promise.all([
      readFile(logPath, 'utf8'),
      stat(logPath),
    ]);
    return parseBackupLog(content, now, maxAgeHours, fileStat.mtime);
  } catch {
    return {
      status: 'missing',
      lastRunAt: null,
      ageHours: null,
      isStale: true,
      okCount: 0,
      errorCount: 0,
      durationText: null,
      failedLines: [],
      warningLines: [],
      summary: `Arquivo de log não encontrado em ${logPath}.`,
    };
  }
}
