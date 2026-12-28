import { describe, expect, it } from 'vitest';
import type { APIInteractionGuildMember, GuildMember } from 'discord.js';
import {
  evaluateGuildAccess,
  extractMemberRoleIds,
  isAllowedGuildChannelUser,
} from './access.js';

describe('bot-core discord/access helpers', () => {
  it('extracts role IDs from raw API members and cached GuildMembers', () => {
    const rawMember = { roles: ['r1', 'r2'] } as unknown as APIInteractionGuildMember;
    const cachedMember = {
      roles: { cache: new Map([['r3', {}], ['r4', {}]]) },
    } as unknown as GuildMember;

    expect(extractMemberRoleIds(rawMember)).toEqual(['r1', 'r2']);
    expect(extractMemberRoleIds(cachedMember)).toEqual(['r3', 'r4']);
    expect(extractMemberRoleIds(null)).toEqual([]);
  });

  it('enforces guild + channel + user allow-lists', () => {
    const policy = {
      guildId: 'g1',
      allowedChannelIds: ['c1', 'c2'],
      allowedUserIds: ['u1'],
    };

    expect(isAllowedGuildChannelUser(policy, 'g1', 'c1', 'u1')).toBe(true);
    expect(isAllowedGuildChannelUser(policy, 'g1', 'c2', 'u1')).toBe(true);
    expect(isAllowedGuildChannelUser(policy, 'g2', 'c1', 'u1')).toBe(false);
    expect(isAllowedGuildChannelUser(policy, 'g1', 'c3', 'u1')).toBe(false);
    expect(isAllowedGuildChannelUser(policy, 'g1', 'c1', 'u2')).toBe(false);
    expect(isAllowedGuildChannelUser(policy, null, 'c1', 'u1')).toBe(false);
  });

  it('evaluates guild/channel isolation and role/user whitelist policies', () => {
    const policy = {
      guildId: 'g1',
      channelId: 'c1',
      allowedUserIds: new Set(['u-admin']),
      allowedRoleIds: new Set(['r-ops']),
    };

    expect(
      evaluateGuildAccess({ guildId: 'g-other', channelId: 'c1', userId: 'u-admin', roleIds: [] }, policy),
    ).toEqual({ allowed: false, reason: 'wrong_guild' });

    expect(
      evaluateGuildAccess({ guildId: 'g1', channelId: 'c-other', userId: 'u-admin', roleIds: [] }, policy),
    ).toEqual({ allowed: false, reason: 'wrong_channel' });

    expect(
      evaluateGuildAccess({ guildId: 'g1', channelId: 'c1', userId: 'u-random', roleIds: [] }, policy),
    ).toEqual({ allowed: false, reason: 'unauthorized' });

    expect(
      evaluateGuildAccess({ guildId: 'g1', channelId: 'c1', userId: 'u-admin', roleIds: [] }, policy),
    ).toEqual({ allowed: true });

    expect(
      evaluateGuildAccess({ guildId: 'g1', channelId: 'c1', userId: 'u-member', roleIds: ['r-ops'] }, policy),
    ).toEqual({ allowed: true });

    expect(
      evaluateGuildAccess(
        { guildId: 'g1', channelId: 'c1', userId: 'u-random', roleIds: [] },
        { ...policy, allowAnyChannelMember: true },
      ),
    ).toEqual({ allowed: true });
  });
});
