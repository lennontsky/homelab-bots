import { describe, expect, it } from 'vitest';
import { parseConfig } from './config.js';

function createBaseEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return {
    DISCORD_TOKEN: 'token-123',
    DISCORD_CLIENT_ID: 'client-123',
    DISCORD_GUILD_ID: 'guild-123',
    DISCORD_CHANNEL_ID: 'channel-123',
    DISCORD_ALLOWED_ROLE_IDS: 'role-1, role-2',
    DISCORD_ALLOWED_USER_IDS: 'user-1',
    PALWORLD_SERVER_EXE: 'C:\\palworld-server\\PalServer.exe',
    PALWORLD_SAVED_DIR: 'C:\\palworld-server\\Pal\\Saved',
    PALWORLD_ADMIN_PASSWORD: 'super-secret-password',
    ...overrides,
  };
}

describe('parseConfig', () => {
  it('parses valid environment variables and applies defaults', () => {
    const config = parseConfig(createBaseEnv());

    expect(config.discordGuildId).toBe('guild-123');
    expect(config.discordAllowedRoleIds).toEqual(new Set(['role-1', 'role-2']));
    expect(config.discordAllowedUserIds).toEqual(new Set(['user-1']));
    expect(config.palworldServerArgs).toEqual([
      '-useperfthreads',
      '-NoAsyncLoadingThread',
      '-UseMultithreadForDS',
    ]);
    expect(config.palworldRestHost).toBe('127.0.0.1');
    expect(config.palworldRestPort).toBe(8212);
    expect(config.autoShutdownEnabled).toBe(true);
    expect(config.autoShutdownIdleMinutes).toBe(30);
    expect(config.backupEnabled).toBe(true);
    expect(config.backupDir).toBe('./backups');
    expect(config.backupRetentionCount).toBe(10);
  });

  it('parses boolean string "false" accurately instead of coercing to true', () => {
    const config = parseConfig(
      createBaseEnv({
        AUTO_SHUTDOWN_ENABLED: 'false',
        BACKUP_ENABLED: '0',
      }),
    );

    expect(config.autoShutdownEnabled).toBe(false);
    expect(config.backupEnabled).toBe(false);
  });

  it('throws when both role and user whitelists are empty', () => {
    expect(() =>
      parseConfig(
        createBaseEnv({
          DISCORD_ALLOWED_ROLE_IDS: '  ',
          DISCORD_ALLOWED_USER_IDS: '',
        }),
      ),
    ).toThrow(/DISCORD_ALLOWED_ROLE_IDS|DISCORD_ALLOWED_USER_IDS/);
  });

  it('normalizes empty PALWORLD_PUBLIC_ADDRESS to undefined and splits custom args', () => {
    const config = parseConfig(
      createBaseEnv({
        PALWORLD_PUBLIC_ADDRESS: '   ',
        PALWORLD_SERVER_ARGS: '  -port=8211   -players=8  ',
      }),
    );

    expect(config.palworldPublicAddress).toBeUndefined();
    expect(config.palworldServerArgs).toEqual(['-port=8211', '-players=8']);
  });
});
