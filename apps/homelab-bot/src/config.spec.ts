import { describe, expect, it } from 'vitest';
import {
  getMemberIdForUser,
  getScopeForChannel,
  getUserLabel,
  isAuthorizedAlertsContext,
  isAuthorizedContext,
  loadConfig,
} from './config.js';

const BASE_ENV: NodeJS.ProcessEnv = {
  DISCORD_TOKEN: 'test-token',
  DISCORD_CLIENT_ID: '100000000000000001',
  DISCORD_GUILD_ID: '200000000000000001',
  DISCORD_CHANNEL_PF: '300000000000000001',
  DISCORD_CHANNEL_PJ: '300000000000000002',
  DISCORD_CHANNEL_ALERTS: '300000000000000003',
  DISCORD_USER_PRIMARY: '400000000000000001',
  FINANCE_MEMBER_PRIMARY: '00000000-0000-4000-8000-000000000001',
};

describe('config', () => {
  it('loads minimal required env with generic defaults for single-user mode', () => {
    const config = loadConfig(BASE_ENV);

    expect(config.homelabName).toBe('homelab');
    expect(config.userPrimary).toBe('400000000000000001');
    expect(config.userSecondary).toBeNull();
    expect(config.userPrimaryLabel).toBe('Member A');
    expect(config.userSecondaryLabel).toBe('Member B');
    expect(config.memberPrimary).toBe('00000000-0000-4000-8000-000000000001');
    expect(config.memberSecondary).toBeNull();
  });

  it('loads custom homelab name, secondary member, and display labels', () => {
    const config = loadConfig({
      ...BASE_ENV,
      HOMELAB_NAME: 'my-node',
      DISCORD_USER_SECONDARY: '400000000000000002',
      DISCORD_USER_PRIMARY_LABEL: 'Operator A',
      DISCORD_USER_SECONDARY_LABEL: 'Operator B',
      FINANCE_MEMBER_SECONDARY: '00000000-0000-4000-8000-000000000002',
    });

    expect(config.homelabName).toBe('my-node');
    expect(config.userSecondary).toBe('400000000000000002');
    expect(config.userPrimaryLabel).toBe('Operator A');
    expect(config.userSecondaryLabel).toBe('Operator B');
    expect(config.memberSecondary).toBe('00000000-0000-4000-8000-000000000002');
  });

  it('rejects invalid UUIDs for primary and secondary finance member IDs', () => {
    expect(() =>
      loadConfig({ ...BASE_ENV, FINANCE_MEMBER_PRIMARY: 'not-a-uuid' }),
    ).toThrow(/FINANCE_MEMBER_PRIMARY/);

    expect(() =>
      loadConfig({ ...BASE_ENV, FINANCE_MEMBER_SECONDARY: 'also-invalid' }),
    ).toThrow(/FINANCE_MEMBER_SECONDARY/);
  });

  it('enforces guild/channel/user authorization in single-user and dual-user setups', () => {
    const singleUserConfig = loadConfig(BASE_ENV);

    expect(
      isAuthorizedContext(
        singleUserConfig,
        singleUserConfig.discordGuildId,
        singleUserConfig.channelPf,
        singleUserConfig.userPrimary,
      ),
    ).toBe(true);
    expect(
      isAuthorizedContext(
        singleUserConfig,
        singleUserConfig.discordGuildId,
        singleUserConfig.channelPj,
        '400000000000000099',
      ),
    ).toBe(false);
    expect(
      isAuthorizedContext(
        singleUserConfig,
        '999999999999999999',
        singleUserConfig.channelPf,
        singleUserConfig.userPrimary,
      ),
    ).toBe(false);
    expect(
      isAuthorizedAlertsContext(
        singleUserConfig,
        singleUserConfig.discordGuildId,
        singleUserConfig.channelAlerts,
        singleUserConfig.userPrimary,
      ),
    ).toBe(true);
    expect(
      isAuthorizedAlertsContext(
        singleUserConfig,
        singleUserConfig.discordGuildId,
        singleUserConfig.channelPf,
        singleUserConfig.userPrimary,
      ),
    ).toBe(false);
    expect(getUserLabel(singleUserConfig, '400000000000000099')).toBe('Desconhecido');
    expect(getMemberIdForUser(singleUserConfig, '400000000000000099')).toBeNull();

    const dualUserConfig = loadConfig({
      ...BASE_ENV,
      DISCORD_USER_SECONDARY: '400000000000000002',
      FINANCE_MEMBER_SECONDARY: '00000000-0000-4000-8000-000000000002',
    });

    expect(
      isAuthorizedContext(
        dualUserConfig,
        dualUserConfig.discordGuildId,
        dualUserConfig.channelPj,
        '400000000000000002',
      ),
    ).toBe(true);
    expect(
      isAuthorizedAlertsContext(
        dualUserConfig,
        dualUserConfig.discordGuildId,
        dualUserConfig.channelAlerts,
        '400000000000000002',
      ),
    ).toBe(true);
    expect(getScopeForChannel(dualUserConfig, dualUserConfig.channelPf)).toBe('personal');
    expect(getScopeForChannel(dualUserConfig, dualUserConfig.channelPj)).toBe('business');
    expect(getScopeForChannel(dualUserConfig, dualUserConfig.channelAlerts)).toBeNull();
    expect(getMemberIdForUser(dualUserConfig, dualUserConfig.userPrimary)).toBe(
      '00000000-0000-4000-8000-000000000001',
    );
    expect(getMemberIdForUser(dualUserConfig, '400000000000000002')).toBe(
      '00000000-0000-4000-8000-000000000002',
    );
    expect(getUserLabel(dualUserConfig, dualUserConfig.userPrimary)).toBe('Member A');
    expect(getUserLabel(dualUserConfig, '400000000000000002')).toBe('Member B');
  });
});
