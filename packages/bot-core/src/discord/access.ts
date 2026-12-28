import type { APIInteractionGuildMember, GuildMember } from 'discord.js';

/**
 * Extracts role IDs uniformly from either a cached GuildMember or a raw APIInteractionGuildMember.
 */
export function extractMemberRoleIds(
  member: GuildMember | APIInteractionGuildMember | null | undefined,
): string[] {
  if (!member) {
    return [];
  }
  if (Array.isArray(member.roles)) {
    return member.roles;
  }
  return Array.from(member.roles.cache.keys());
}

export interface GuildChannelUserPolicy {
  guildId: string;
  allowedChannelIds: Iterable<string>;
  allowedUserIds: Iterable<string>;
}

/**
 * Returns true when guild, channel, and user all match the configured allow-lists.
 */
export function isAllowedGuildChannelUser(
  policy: GuildChannelUserPolicy,
  guildId: string | null | undefined,
  channelId: string | null | undefined,
  userId: string | null | undefined,
): boolean {
  if (!guildId || !channelId || !userId) return false;
  if (guildId !== policy.guildId) return false;

  const channels = new Set(policy.allowedChannelIds);
  if (!channels.has(channelId)) return false;

  const users = new Set(policy.allowedUserIds);
  return users.has(userId);
}

export interface GuildAccessInput {
  guildId: string | null;
  channelId: string | null;
  userId: string;
  roleIds: string[];
}

export interface GuildAccessPolicy {
  guildId: string;
  channelId: string;
  allowedUserIds: ReadonlySet<string>;
  allowedRoleIds: ReadonlySet<string>;
  allowAnyChannelMember?: boolean;
}

export type GuildAccessResult =
  | { allowed: true }
  | { allowed: false; reason: 'wrong_guild' | 'wrong_channel' | 'unauthorized' };

/**
 * Evaluates strict guild/channel isolation plus optional user/role whitelist enforcement.
 */
export function evaluateGuildAccess(
  input: GuildAccessInput,
  policy: GuildAccessPolicy,
): GuildAccessResult {
  if (input.guildId !== policy.guildId) {
    return { allowed: false, reason: 'wrong_guild' };
  }

  if (input.channelId !== policy.channelId) {
    return { allowed: false, reason: 'wrong_channel' };
  }

  if (policy.allowAnyChannelMember) {
    return { allowed: true };
  }

  const isAllowedUser = policy.allowedUserIds.has(input.userId);
  const hasAllowedRole = input.roleIds.some((roleId) => policy.allowedRoleIds.has(roleId));

  if (!isAllowedUser && !hasAllowedRole) {
    return { allowed: false, reason: 'unauthorized' };
  }

  return { allowed: true };
}
