import { MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import type { AppConfig } from '../config.js';
import type { InactivityMonitor } from '../jobs/inactivity-monitor.js';
import {
  authorizeCommand,
  extractMemberRoleIds,
  type CommandName,
} from '../security/access-control.js';
import type { ServerManager } from '../services/server-manager.js';
import {
  buildPlayersOnlineBlockedEmbed,
  buildStartedEmbed,
  buildStartErrorEmbed,
  buildStartingEmbed,
  buildStatusEmbed,
  buildStopErrorEmbed,
  buildStoppedEmbed,
  buildStoppingEmbed,
} from '../utils/embeds.js';

export interface SlashCommandDeps {
  config: AppConfig;
  serverManager: ServerManager;
  inactivityMonitor: InactivityMonitor;
}

function isSupportedCommand(name: string): name is CommandName {
  return name === 'ligar' || name === 'desligar' || name === 'status';
}

export async function handleSlashCommand(
  interaction: ChatInputCommandInteraction,
  deps: SlashCommandDeps,
): Promise<void> {
  if (!isSupportedCommand(interaction.commandName)) {
    return;
  }

  const access = authorizeCommand(
    interaction.commandName,
    {
      guildId: interaction.guildId,
      channelId: interaction.channelId,
      userId: interaction.user.id,
      roleIds: extractMemberRoleIds(interaction.member),
    },
    deps.config,
  );

  if (!access.allowed) {
    await interaction.reply({
      content: `⛔ ${access.message}`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const requestedBy = interaction.user.displayName || interaction.user.username;

  if (interaction.commandName === 'status') {
    await interaction.deferReply();
    const snapshot = await deps.serverManager.getStatusSnapshot(deps.inactivityMonitor.getStatus());
    await interaction.editReply({
      embeds: [buildStatusEmbed(snapshot, deps.config)],
    });
    return;
  }

  if (interaction.commandName === 'ligar') {
    const currentState = deps.serverManager.getState();
    if (currentState === 'starting') {
      await interaction.reply({
        content: '⏳ O servidor já está sendo iniciado no momento. Aguarde a conclusão.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (currentState === 'stopping') {
      await interaction.reply({
        content: '🟠 O servidor está desligando no momento. Aguarde antes de iniciar novamente.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (currentState === 'online') {
      await interaction.reply({
        content: '🟢 O servidor de Palworld já está online! Use `/status` para ver os detalhes.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply();
    await interaction.editReply({
      embeds: [buildStartingEmbed(requestedBy)],
    });

    const result = await deps.serverManager.start(requestedBy);
    if (!result.ok) {
      await interaction.editReply({
        embeds: [buildStartErrorEmbed(result)],
      });
      return;
    }

    await interaction.editReply({
      embeds: [buildStartedEmbed(result.info, deps.config, requestedBy)],
    });
    return;
  }

  // /desligar
  const force = interaction.options.getBoolean('forcar') ?? false;
  const currentState = deps.serverManager.getState();

  if (currentState === 'stopping') {
    await interaction.reply({
      content: '🟠 O servidor já está sendo desligado no momento.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (currentState === 'starting') {
    await interaction.reply({
      content: '🟡 O servidor ainda está iniciando. Aguarde ele ficar online antes de desligar.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply();

  const result = await deps.serverManager.stop(
    { force, requestedBy, reason: 'manual' },
    async (phase, details) => {
      await interaction.editReply({
        embeds: [buildStoppingEmbed(phase, details)],
      });
    },
  );

  if (!result.ok) {
    if (result.code === 'players_online' && result.players) {
      await interaction.editReply({
        embeds: [buildPlayersOnlineBlockedEmbed(result.players)],
      });
      return;
    }

    await interaction.editReply({
      embeds: [buildStopErrorEmbed(result)],
    });
    return;
  }

  await interaction.editReply({
    embeds: [buildStoppedEmbed(result, 'manual', requestedBy)],
  });
}
