import { evaluateGuildAccess, extractMemberRoleIds } from '@homelab-bots/core';
import type { AppConfig } from '../config.js';

export { extractMemberRoleIds };

export type CommandName = 'ligar' | 'desligar' | 'status';

export interface AccessContext {
  guildId: string | null;
  channelId: string | null;
  userId: string;
  roleIds: string[];
}

export type AccessDecision =
  | { allowed: true }
  | {
      allowed: false;
      reason: 'wrong_guild' | 'wrong_channel' | 'unauthorized';
      message: string;
    };

/**
 * Enforces strict guild/channel isolation and role/user whitelist checks for Palworld commands.
 */
export function authorizeCommand(
  command: CommandName,
  ctx: AccessContext,
  config: Pick<
    AppConfig,
    'discordGuildId' | 'discordChannelId' | 'discordAllowedRoleIds' | 'discordAllowedUserIds'
  >,
): AccessDecision {
  const result = evaluateGuildAccess(ctx, {
    guildId: config.discordGuildId,
    channelId: config.discordChannelId,
    allowedUserIds: config.discordAllowedUserIds,
    allowedRoleIds: config.discordAllowedRoleIds,
    allowAnyChannelMember: command === 'status',
  });

  if (result.allowed) {
    return result;
  }

  if (result.reason === 'wrong_guild') {
    return {
      allowed: false,
      reason: 'wrong_guild',
      message: 'Este comando não está autorizado neste servidor do Discord.',
    };
  }

  if (result.reason === 'wrong_channel') {
    return {
      allowed: false,
      reason: 'wrong_channel',
      message: `Use este comando apenas no canal <#${config.discordChannelId}>.`,
    };
  }

  return {
    allowed: false,
    reason: 'unauthorized',
    message: 'Você não tem permissão para ligar ou desligar o servidor de Palworld.',
  };
}
