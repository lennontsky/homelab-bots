import { booleanEnv, parseArgs, parseIdSet } from '@homelab-bots/core';
import dotenv from 'dotenv';
import { z } from 'zod';

/**
 * Validated runtime configuration for palworld-bot.
 */
export interface AppConfig {
  discordToken: string;
  discordClientId: string;
  discordGuildId: string;
  discordChannelId: string;
  discordAllowedRoleIds: Set<string>;
  discordAllowedUserIds: Set<string>;
  palworldServerExe: string;
  palworldServerArgs: string[];
  palworldSavedDir: string;
  palworldPublicAddress: string | undefined;
  palworldRestHost: string;
  palworldRestPort: number;
  palworldAdminPassword: string;
  startTimeoutSeconds: number;
  forceShutdownWaitSeconds: number;
  shutdownExitGraceSeconds: number;
  autoShutdownEnabled: boolean;
  autoShutdownIdleMinutes: number;
  backupEnabled: boolean;
  backupDir: string;
  backupRetentionCount: number;
}

const envSchema = z
  .object({
    DISCORD_TOKEN: z.string().trim().min(1, 'DISCORD_TOKEN é obrigatório'),
    DISCORD_CLIENT_ID: z.string().trim().min(1, 'DISCORD_CLIENT_ID é obrigatório'),
    DISCORD_GUILD_ID: z.string().trim().min(1, 'DISCORD_GUILD_ID é obrigatório'),
    DISCORD_CHANNEL_ID: z.string().trim().min(1, 'DISCORD_CHANNEL_ID é obrigatório'),
    DISCORD_ALLOWED_ROLE_IDS: z.string().optional(),
    DISCORD_ALLOWED_USER_IDS: z.string().optional(),
    PALWORLD_SERVER_EXE: z.string().trim().min(1, 'PALWORLD_SERVER_EXE é obrigatório'),
    PALWORLD_SERVER_ARGS: z
      .string()
      .optional()
      .default('-useperfthreads -NoAsyncLoadingThread -UseMultithreadForDS'),
    PALWORLD_SAVED_DIR: z.string().trim().min(1, 'PALWORLD_SAVED_DIR é obrigatório'),
    PALWORLD_PUBLIC_ADDRESS: z.string().optional(),
    PALWORLD_REST_HOST: z.string().trim().min(1).default('127.0.0.1'),
    PALWORLD_REST_PORT: z.coerce.number().int().min(1).max(65535).default(8212),
    PALWORLD_ADMIN_PASSWORD: z.string().trim().min(1, 'PALWORLD_ADMIN_PASSWORD é obrigatório'),
    START_TIMEOUT_SECONDS: z.coerce.number().int().min(10).max(900).default(180),
    FORCE_SHUTDOWN_WAIT_SECONDS: z.coerce.number().int().min(5).max(300).default(30),
    SHUTDOWN_EXIT_GRACE_SECONDS: z.coerce.number().int().min(10).max(300).default(60),
    AUTO_SHUTDOWN_ENABLED: booleanEnv(true),
    AUTO_SHUTDOWN_IDLE_MINUTES: z.coerce.number().int().min(1).max(1440).default(30),
    BACKUP_ENABLED: booleanEnv(true),
    BACKUP_DIR: z.string().optional().default('./backups'),
    BACKUP_RETENTION_COUNT: z.coerce.number().int().min(1).max(100).default(10),
  })
  .superRefine((data, ctx) => {
    const roles = parseIdSet(data.DISCORD_ALLOWED_ROLE_IDS);
    const users = parseIdSet(data.DISCORD_ALLOWED_USER_IDS);
    if (roles.size === 0 && users.size === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['DISCORD_ALLOWED_USER_IDS'],
        message:
          'Configure ao menos um ID em DISCORD_ALLOWED_ROLE_IDS ou DISCORD_ALLOWED_USER_IDS.',
      });
    }

    if (data.BACKUP_ENABLED && data.BACKUP_DIR.trim().length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['BACKUP_DIR'],
        message: 'BACKUP_DIR não pode ser vazio quando BACKUP_ENABLED=true.',
      });
    }
  });

/**
 * Parses and validates environment variables into a typed AppConfig without reading .env files.
 */
export function parseConfig(env: NodeJS.ProcessEnv): AppConfig {
  const parsed = envSchema.parse(env);
  const publicAddress = parsed.PALWORLD_PUBLIC_ADDRESS?.trim();

  return {
    discordToken: parsed.DISCORD_TOKEN,
    discordClientId: parsed.DISCORD_CLIENT_ID,
    discordGuildId: parsed.DISCORD_GUILD_ID,
    discordChannelId: parsed.DISCORD_CHANNEL_ID,
    discordAllowedRoleIds: parseIdSet(parsed.DISCORD_ALLOWED_ROLE_IDS),
    discordAllowedUserIds: parseIdSet(parsed.DISCORD_ALLOWED_USER_IDS),
    palworldServerExe: parsed.PALWORLD_SERVER_EXE,
    palworldServerArgs: parseArgs(parsed.PALWORLD_SERVER_ARGS),
    palworldSavedDir: parsed.PALWORLD_SAVED_DIR,
    palworldPublicAddress: publicAddress && publicAddress.length > 0 ? publicAddress : undefined,
    palworldRestHost: parsed.PALWORLD_REST_HOST,
    palworldRestPort: parsed.PALWORLD_REST_PORT,
    palworldAdminPassword: parsed.PALWORLD_ADMIN_PASSWORD,
    startTimeoutSeconds: parsed.START_TIMEOUT_SECONDS,
    forceShutdownWaitSeconds: parsed.FORCE_SHUTDOWN_WAIT_SECONDS,
    shutdownExitGraceSeconds: parsed.SHUTDOWN_EXIT_GRACE_SECONDS,
    autoShutdownEnabled: parsed.AUTO_SHUTDOWN_ENABLED,
    autoShutdownIdleMinutes: parsed.AUTO_SHUTDOWN_IDLE_MINUTES,
    backupEnabled: parsed.BACKUP_ENABLED,
    backupDir: parsed.BACKUP_DIR.trim() || './backups',
    backupRetentionCount: parsed.BACKUP_RETENTION_COUNT,
  };
}

/**
 * Loads `.env` from the current working directory and returns validated configuration.
 */
export function loadConfig(): AppConfig {
  dotenv.config();
  return parseConfig(process.env);
}
