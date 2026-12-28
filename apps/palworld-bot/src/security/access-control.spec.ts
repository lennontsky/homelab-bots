import { describe, expect, it } from 'vitest';
import { authorizeCommand, extractMemberRoleIds } from './access-control.js';

const baseConfig = {
  discordGuildId: 'guild-1',
  discordChannelId: 'channel-1',
  discordAllowedRoleIds: new Set(['role-admin']),
  discordAllowedUserIds: new Set(['user-owner']),
};

describe('authorizeCommand', () => {
  it('blocks commands executed outside the configured guild', () => {
    const decision = authorizeCommand(
      'status',
      {
        guildId: 'other-guild',
        channelId: 'channel-1',
        userId: 'user-owner',
        roleIds: ['role-admin'],
      },
      baseConfig,
    );

    expect(decision.allowed).toBe(false);
    if (!decision.allowed) {
      expect(decision.reason).toBe('wrong_guild');
    }
  });

  it('blocks commands executed outside the configured channel', () => {
    const decision = authorizeCommand(
      'ligar',
      {
        guildId: 'guild-1',
        channelId: 'other-channel',
        userId: 'user-owner',
        roleIds: ['role-admin'],
      },
      baseConfig,
    );

    expect(decision.allowed).toBe(false);
    if (!decision.allowed) {
      expect(decision.reason).toBe('wrong_channel');
    }
  });

  it('allows /status for any member inside the configured guild and channel', () => {
    const decision = authorizeCommand(
      'status',
      {
        guildId: 'guild-1',
        channelId: 'channel-1',
        userId: 'random-friend',
        roleIds: [],
      },
      baseConfig,
    );

    expect(decision).toEqual({ allowed: true });
  });

  it('allows /ligar and /desligar by allowed user ID even without allowed role', () => {
    const startDecision = authorizeCommand(
      'ligar',
      {
        guildId: 'guild-1',
        channelId: 'channel-1',
        userId: 'user-owner',
        roleIds: [],
      },
      baseConfig,
    );

    expect(startDecision).toEqual({ allowed: true });
  });

  it('allows /ligar and /desligar by allowed role ID even if user ID is not listed', () => {
    const stopDecision = authorizeCommand(
      'desligar',
      {
        guildId: 'guild-1',
        channelId: 'channel-1',
        userId: 'friend-moderator',
        roleIds: ['role-member', 'role-admin'],
      },
      baseConfig,
    );

    expect(stopDecision).toEqual({ allowed: true });
  });

  it('blocks /ligar and /desligar for unauthorized users inside the allowed channel', () => {
    const decision = authorizeCommand(
      'desligar',
      {
        guildId: 'guild-1',
        channelId: 'channel-1',
        userId: 'friend-regular',
        roleIds: ['role-member'],
      },
      baseConfig,
    );

    expect(decision.allowed).toBe(false);
    if (!decision.allowed) {
      expect(decision.reason).toBe('unauthorized');
    }
  });
});

describe('extractMemberRoleIds', () => {
  it('supports raw API member role arrays, GuildMemberRoleManager caches, and null', () => {
    expect(extractMemberRoleIds(null)).toEqual([]);
    expect(
      extractMemberRoleIds({
        roles: ['r1', 'r2'],
      } as never),
    ).toEqual(['r1', 'r2']);
    expect(
      extractMemberRoleIds({
        roles: { cache: new Map([['r3', {}], ['r4', {}]]) },
      } as never),
    ).toEqual(['r3', 'r4']);
  });
});
