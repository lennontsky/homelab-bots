import { describe, expect, it } from 'vitest';
import { parseBackupLog } from './backup-checker.js';

describe('backup-checker', () => {
  it('identifica backup recente e 100% bem-sucedido como ok', () => {
    const log = [
      '=== 2026-12-12 03:00:01 Iniciando backup ===',
      '❌ Erro antigo que não pertence à execução de hoje',
      '=== 2026-12-13 03:00:02 Iniciando backup ===',
      '✅ health-tracker',
      '✅ finance-tracker',
      '✅ vaultwarden',
      '2026-12-13 03:00:13 Backup concluído · duração: 10s · erros: 0',
    ].join('\n');

    const now = new Date('2026-12-13T03:30:00');
    const result = parseBackupLog(log, now, 26);

    expect(result.status).toBe('ok');
    expect(result.isStale).toBe(false);
    expect(result.okCount).toBe(3);
    expect(result.errorCount).toBe(0);
    expect(result.durationText).toBe('10s');
  });

  it('classifica como warning quando o backup conclui mas o webhook do Discord falha', () => {
    const log = [
      '=== 2026-12-13 03:00:02 Iniciando backup ===',
      '✅ finance-tracker',
      '⚠ Falha ao enviar notificação para o Discord',
      '2026-12-13 03:00:13 Resumo: erros: 0',
    ].join('\n');

    const now = new Date('2026-12-13T08:00:00');
    const result = parseBackupLog(log, now, 26);

    expect(result.status).toBe('warning');
    expect(result.warningLines).toHaveLength(1);
    expect(result.errorCount).toBe(0);
  });

  it('classifica como error quando há erro explícito ou execução atrasada (stale)', () => {
    const staleLog = [
      '=== 2026-12-11 03:00:02 Iniciando backup ===',
      '✅ finance-tracker',
      '2026-12-11 03:00:10 Resumo: erros: 0',
    ].join('\n');

    const stale = parseBackupLog(staleLog, new Date('2026-12-13T03:30:00'), 26);
    expect(stale.status).toBe('error');
    expect(stale.isStale).toBe(true);

    const failedLog = [
      '=== 2026-12-13 03:00:02 Iniciando backup ===',
      '✅ finance-tracker',
      '❌ immich: falha no pg_dumpall',
      '2026-12-13 03:00:15 Resumo: erros: 1',
    ].join('\n');

    const failed = parseBackupLog(failedLog, new Date('2026-12-13T03:30:00'), 26);
    expect(failed.status).toBe('error');
    expect(failed.errorCount).toBe(1);
    expect(failed.failedLines).toHaveLength(1);
  });
});
