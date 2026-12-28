import 'dotenv/config';
import {
  formatZodIssues,
  isAllowedGuildChannelUser,
  optionalHttpUrl,
  optionalTrimmedString,
} from '@homelab-bots/core';
import { z } from 'zod';
import type { FinanceScope } from './services/finance-api.js';

const optionalUuid = (message: string) =>
  optionalTrimmedString.refine(
    (val) => val === null || z.string().uuid().safeParse(val).success,
    { message },
  );

const envSchema = z.object({
  HOMELAB_NAME: z.string().trim().min(1).default('homelab'),
  DISCORD_TOKEN: z.string().min(1, 'DISCORD_TOKEN é obrigatório'),
  DISCORD_CLIENT_ID: z.string().min(1, 'DISCORD_CLIENT_ID é obrigatório'),
  DISCORD_GUILD_ID: z.string().min(1, 'DISCORD_GUILD_ID é obrigatório'),
  DISCORD_CHANNEL_PF: z.string().min(1, 'DISCORD_CHANNEL_PF é obrigatório'),
  DISCORD_CHANNEL_PJ: z.string().min(1, 'DISCORD_CHANNEL_PJ é obrigatório'),
  DISCORD_CHANNEL_ALERTS: optionalTrimmedString,
  DISCORD_USER_PRIMARY: z.string().min(1, 'DISCORD_USER_PRIMARY é obrigatório'),
  DISCORD_USER_SECONDARY: optionalTrimmedString,
  DISCORD_USER_PRIMARY_LABEL: z.string().trim().min(1).default('Member A'),
  DISCORD_USER_SECONDARY_LABEL: z.string().trim().min(1).default('Member B'),
  FINANCE_MEMBER_PRIMARY: z.string().uuid('FINANCE_MEMBER_PRIMARY deve ser um UUID válido'),
  FINANCE_MEMBER_SECONDARY: optionalUuid('FINANCE_MEMBER_SECONDARY deve ser um UUID válido'),
  FINANCE_API_URL: z.string().url().default('http://finance_tracker_app:4343'),
  RECEIPTS_DIR: z.string().min(1).default('/data/comprovantes'),
  TESSERACT_BIN: z.string().min(1).default('tesseract'),
  TZ: z.string().min(1).default('America/Sao_Paulo'),
  REMINDER_CRON: z.string().min(1).default('0 8 * * *'),
  REMINDER_DAYS_AHEAD: z.coerce.number().int().min(0).max(30).default(3),
  DOCKER_PROXY_URL: z
    .string()
    .optional()
    .transform((val) => {
      if (val === undefined) return 'http://homelab_docker_proxy:2375';
      const trimmed = val.trim();
      return trimmed.length > 0 ? trimmed.replace(/\/+$/, '') : null;
    })
    .refine(
      (val) => {
        if (val === null) return true;
        try {
          const parsed = new URL(val);
          return parsed.protocol === 'http:' || parsed.protocol === 'https:';
        } catch {
          return false;
        }
      },
      { message: 'DOCKER_PROXY_URL deve ser uma URL http:// ou https:// válida' },
    ),
  HEARTBEAT_URL: optionalHttpUrl,
  HEARTBEAT_INTERVAL_SEC: z.coerce.number().int().min(30).max(3600).default(60),
  HOST_PROC_DIR: z.string().min(1).default('/host/proc'),
  HOST_THERMAL_DIR: z.string().min(1).default('/host/thermal'),
  HOST_SMART_DIR: z.string().min(1).default('/host/smartmontools'),
  HOST_ROOT_PATH: z.string().min(1).default('/'),
  HOST_STORAGE_PATH: optionalTrimmedString,
  BACKUP_LOG_PATH: z.string().min(1).default('/host/backup-cron.log'),
  BACKUP_CHECK_CRON: z.string().min(1).default('30 3 * * *'),
  BACKUP_MAX_AGE_HOURS: z.coerce.number().int().min(1).max(168).default(26),
  BOT_STATE_DIR: z.string().min(1).default('/data/state'),
  MONITOR_POLL_INTERVAL_SEC: z.coerce.number().int().min(15).max(600).default(60),
  ALERT_RAM_WARN_PCT: z.coerce.number().min(1).max(100).default(85),
  ALERT_RAM_CRIT_PCT: z.coerce.number().min(1).max(100).default(93),
  ALERT_SWAP_WARN_PCT: z.coerce.number().min(1).max(100).default(65),
  ALERT_DISK_ROOT_WARN_PCT: z.coerce.number().min(1).max(100).default(75),
  ALERT_DISK_ROOT_CRIT_PCT: z.coerce.number().min(1).max(100).default(85),
  ALERT_DISK_STORAGE_WARN_PCT: z.coerce.number().min(1).max(100).default(80),
  ALERT_DISK_STORAGE_CRIT_PCT: z.coerce.number().min(1).max(100).default(90),
  ALERT_CPU_TEMP_WARN_C: z.coerce.number().min(30).max(110).default(75),
  ALERT_CPU_TEMP_CRIT_C: z.coerce.number().min(30).max(115).default(85),
  ALERT_CONSECUTIVE_BREACHES: z.coerce.number().int().min(1).max(20).default(3),
  ALERT_COOLDOWN_MINUTES: z.coerce.number().int().min(1).max(1440).default(30),
});

export type AlertThresholds = {
  ramWarnPct: number;
  ramCritPct: number;
  swapWarnPct: number;
  diskRootWarnPct: number;
  diskRootCritPct: number;
  diskStorageWarnPct: number;
  diskStorageCritPct: number;
  cpuTempWarnC: number;
  cpuTempCritC: number;
  consecutiveBreaches: number;
  cooldownMinutes: number;
};

export type AppConfig = {
  homelabName: string;
  discordToken: string;
  discordClientId: string;
  discordGuildId: string;
  channelPf: string;
  channelPj: string;
  channelAlerts: string | null;
  userPrimary: string;
  userSecondary: string | null;
  userPrimaryLabel: string;
  userSecondaryLabel: string;
  memberPrimary: string;
  memberSecondary: string | null;
  financeApiUrl: string;
  receiptsDir: string;
  tesseractBin: string;
  tz: string;
  reminderCron: string;
  reminderDaysAhead: number;
  dockerProxyUrl: string | null;
  heartbeatUrl: string | null;
  heartbeatIntervalSec: number;
  hostProcDir: string;
  hostThermalDir: string;
  hostSmartDir: string;
  hostRootPath: string;
  hostStoragePath: string;
  backupLogPath: string;
  backupCheckCron: string;
  backupMaxAgeHours: number;
  botStateDir: string;
  monitorPollIntervalSec: number;
  alertThresholds: AlertThresholds;
};

/**
 * Carrega e valida as variáveis de ambiente obrigatórias e opcionais do bot.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Configuração de ambiente inválida:\n${formatZodIssues(parsed.error)}`);
  }

  const d = parsed.data;
  return {
    homelabName: d.HOMELAB_NAME,
    discordToken: d.DISCORD_TOKEN,
    discordClientId: d.DISCORD_CLIENT_ID,
    discordGuildId: d.DISCORD_GUILD_ID,
    channelPf: d.DISCORD_CHANNEL_PF,
    channelPj: d.DISCORD_CHANNEL_PJ,
    channelAlerts: d.DISCORD_CHANNEL_ALERTS,
    userPrimary: d.DISCORD_USER_PRIMARY,
    userSecondary: d.DISCORD_USER_SECONDARY,
    userPrimaryLabel: d.DISCORD_USER_PRIMARY_LABEL,
    userSecondaryLabel: d.DISCORD_USER_SECONDARY_LABEL,
    memberPrimary: d.FINANCE_MEMBER_PRIMARY,
    memberSecondary: d.FINANCE_MEMBER_SECONDARY,
    financeApiUrl: d.FINANCE_API_URL.replace(/\/+$/, ''),
    receiptsDir: d.RECEIPTS_DIR,
    tesseractBin: d.TESSERACT_BIN,
    tz: d.TZ,
    reminderCron: d.REMINDER_CRON,
    reminderDaysAhead: d.REMINDER_DAYS_AHEAD,
    dockerProxyUrl: d.DOCKER_PROXY_URL,
    heartbeatUrl: d.HEARTBEAT_URL,
    heartbeatIntervalSec: d.HEARTBEAT_INTERVAL_SEC,
    hostProcDir: d.HOST_PROC_DIR,
    hostThermalDir: d.HOST_THERMAL_DIR,
    hostSmartDir: d.HOST_SMART_DIR,
    hostRootPath: d.HOST_ROOT_PATH,
    hostStoragePath: d.HOST_STORAGE_PATH ?? d.RECEIPTS_DIR,
    backupLogPath: d.BACKUP_LOG_PATH,
    backupCheckCron: d.BACKUP_CHECK_CRON,
    backupMaxAgeHours: d.BACKUP_MAX_AGE_HOURS,
    botStateDir: d.BOT_STATE_DIR,
    monitorPollIntervalSec: d.MONITOR_POLL_INTERVAL_SEC,
    alertThresholds: {
      ramWarnPct: d.ALERT_RAM_WARN_PCT,
      ramCritPct: d.ALERT_RAM_CRIT_PCT,
      swapWarnPct: d.ALERT_SWAP_WARN_PCT,
      diskRootWarnPct: d.ALERT_DISK_ROOT_WARN_PCT,
      diskRootCritPct: d.ALERT_DISK_ROOT_CRIT_PCT,
      diskStorageWarnPct: d.ALERT_DISK_STORAGE_WARN_PCT,
      diskStorageCritPct: d.ALERT_DISK_STORAGE_CRIT_PCT,
      cpuTempWarnC: d.ALERT_CPU_TEMP_WARN_C,
      cpuTempCritC: d.ALERT_CPU_TEMP_CRIT_C,
      consecutiveBreaches: d.ALERT_CONSECUTIVE_BREACHES,
      cooldownMinutes: d.ALERT_COOLDOWN_MINUTES,
    },
  };
}

/**
 * Verifica se a interação/mensagem pertence ao servidor, canais financeiros e usuários autorizados.
 */
export function isAuthorizedContext(
  config: AppConfig,
  guildId: string | null | undefined,
  channelId: string | null | undefined,
  userId: string | null | undefined,
): boolean {
  const allowedUserIds = config.userSecondary
    ? [config.userPrimary, config.userSecondary]
    : [config.userPrimary];

  return isAllowedGuildChannelUser(
    {
      guildId: config.discordGuildId,
      allowedChannelIds: [config.channelPf, config.channelPj],
      allowedUserIds,
    },
    guildId,
    channelId,
    userId,
  );
}

/**
 * Verifica se a interação pertence ao servidor, canal de alertas e usuários autorizados.
 */
export function isAuthorizedAlertsContext(
  config: AppConfig,
  guildId: string | null | undefined,
  channelId: string | null | undefined,
  userId: string | null | undefined,
): boolean {
  if (!config.channelAlerts) return false;

  const allowedUserIds = config.userSecondary
    ? [config.userPrimary, config.userSecondary]
    : [config.userPrimary];

  return isAllowedGuildChannelUser(
    {
      guildId: config.discordGuildId,
      allowedChannelIds: [config.channelAlerts],
      allowedUserIds,
    },
    guildId,
    channelId,
    userId,
  );
}

/**
 * Retorna o escopo do Finance Tracker correspondente ao canal do Discord.
 */
export function getScopeForChannel(
  config: AppConfig,
  channelId: string | null | undefined,
): FinanceScope | null {
  if (channelId === config.channelPf) return 'personal';
  if (channelId === config.channelPj) return 'business';
  return null;
}

/**
 * Retorna o ID do membro no Finance Tracker associado ao usuário do Discord.
 */
export function getMemberIdForUser(config: AppConfig, userId: string): string | null {
  if (userId === config.userPrimary) return config.memberPrimary;
  if (config.userSecondary !== null && userId === config.userSecondary) {
    return config.memberSecondary;
  }
  return null;
}

/**
 * Retorna o nome amigável do usuário autorizado.
 */
export function getUserLabel(config: AppConfig, userId: string): string {
  if (userId === config.userPrimary) return config.userPrimaryLabel;
  if (config.userSecondary !== null && userId === config.userSecondary) {
    return config.userSecondaryLabel;
  }
  return 'Desconhecido';
}
