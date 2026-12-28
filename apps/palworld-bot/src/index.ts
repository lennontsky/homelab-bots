import { installGracefulShutdown, sendToTextChannel } from '@homelab-bots/core';
import { Client, Events, GatewayIntentBits, MessageFlags } from 'discord.js';
import { registerGuildCommands } from './commands/definitions.js';
import { loadConfig } from './config.js';
import { handleSlashCommand } from './handlers/slash-commands.js';
import { InactivityMonitor } from './jobs/inactivity-monitor.js';
import { ZipBackupService } from './services/backup-service.js';
import { HttpPalworldRestClient } from './services/palworld-rest-client.js';
import { WindowsProcessMonitor } from './services/process-monitor.js';
import { ServerManager } from './services/server-manager.js';
import {
  buildAutoShutdownWarningEmbed,
  buildStopErrorEmbed,
  buildStoppedEmbed,
} from './utils/embeds.js';

async function main(): Promise<void> {
  const config = loadConfig();

  const restClient = new HttpPalworldRestClient({
    host: config.palworldRestHost,
    port: config.palworldRestPort,
    adminPassword: config.palworldAdminPassword,
  });

  const processMonitor = new WindowsProcessMonitor();

  const backupService = new ZipBackupService({
    savedDir: config.palworldSavedDir,
    backupDir: config.backupDir,
    retentionCount: config.backupRetentionCount,
  });

  const serverManager = new ServerManager({
    restClient,
    processMonitor,
    backupService,
    config,
  });

  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
  });

  const inactivityMonitor = new InactivityMonitor({
    serverManager,
    restClient,
    config,
    onWarning: async (remainingMinutes) => {
      await sendToTextChannel(
        client,
        config.discordChannelId,
        { embeds: [buildAutoShutdownWarningEmbed(remainingMinutes)] },
        '[palworld-bot]',
      );
    },
    onAutoShutdown: async (result) => {
      if (result.ok) {
        await sendToTextChannel(
          client,
          config.discordChannelId,
          { embeds: [buildStoppedEmbed(result, 'inactivity', 'Auto-Shutdown')] },
          '[palworld-bot]',
        );
      } else {
        await sendToTextChannel(
          client,
          config.discordChannelId,
          { embeds: [buildStopErrorEmbed(result)] },
          '[palworld-bot]',
        );
      }
    },
  });

  client.once(Events.ClientReady, async (readyClient) => {
    console.log(`[palworld-bot] Conectado ao Discord como ${readyClient.user.tag}`);

    try {
      await registerGuildCommands({
        token: config.discordToken,
        clientId: config.discordClientId,
        guildId: config.discordGuildId,
      });
      console.log(`[palworld-bot] Comandos slash sincronizados na guild ${config.discordGuildId}.`);
    } catch (error) {
      console.error('[palworld-bot] Aviso: falha ao sincronizar comandos slash:', error);
    }

    try {
      const state = await serverManager.reconcileState();
      console.log(`[palworld-bot] Estado inicial do servidor Palworld: ${state}`);
    } catch (error) {
      console.error('[palworld-bot] Aviso ao reconciliar estado inicial:', error);
    }

    inactivityMonitor.start();
    if (config.autoShutdownEnabled) {
      console.log(
        `[palworld-bot] Monitor de inatividade ativo (${config.autoShutdownIdleMinutes} min com 0 jogadores).`,
      );
    }
  });

  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) {
      return;
    }

    try {
      await handleSlashCommand(interaction, {
        config,
        serverManager,
        inactivityMonitor,
      });
    } catch (error) {
      console.error('[palworld-bot] Erro não tratado na interação:', error);
      const replyContent = '❌ Ocorreu um erro interno ao processar este comando. Veja o log do bot.';
      try {
        if (interaction.deferred || interaction.replied) {
          await interaction.editReply({ content: replyContent, embeds: [] });
        } else {
          await interaction.reply({ content: replyContent, flags: MessageFlags.Ephemeral });
        }
      } catch {
        // Ignora erro secundário caso o token de interação tenha expirado.
      }
    }
  });

  installGracefulShutdown({
    name: 'palworld-bot',
    client,
    shutdownNote: 'o servidor de Palworld não será fechado',
    onShutdown: () => {
      inactivityMonitor.stop();
    },
  });

  await client.login(config.discordToken);
}

main().catch((error) => {
  console.error('[palworld-bot] Erro fatal na inicialização:', error);
  process.exit(1);
});
