import { installGracefulShutdown } from '@homelab-bots/core';
import { Client, Events, GatewayIntentBits } from 'discord.js';
import { loadConfig } from './config.js';
import {
  handleObservabilityAutocomplete,
  handleObservabilityButton,
  handleObservabilitySlashCommand,
} from './handlers/observability-commands.js';
import {
  handleReceiptInteraction,
  handleReceiptMessage,
  type BotContext,
} from './handlers/receipt-flow.js';
import {
  handleQuickTxInteraction,
  handleSlashCommand,
} from './handlers/slash-commands.js';
import { scheduleDueBillsReminder } from './jobs/due-bills-reminder.js';
import {
  startObservabilityMonitor,
  type ObservabilityHandle,
} from './jobs/observability-monitor.js';
import { registerGuildCommands } from './register-commands.js';
import { DockerClient } from './services/docker-client.js';
import { FinanceApiClient } from './services/finance-api.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const financeApi = new FinanceApiClient(config.financeApiUrl);
  const dockerClient = config.dockerProxyUrl ? new DockerClient(config.dockerProxyUrl) : null;
  const ctx: BotContext = { config, financeApi, dockerClient };

  try {
    const health = await financeApi.health();
    console.log(`[startup] Finance Tracker conectado (${config.financeApiUrl}): ${health.status}`);
  } catch (err) {
    console.warn(
      `[startup] Aviso: Finance Tracker ainda não respondeu em ${config.financeApiUrl}:`,
      err instanceof Error ? err.message : err,
    );
  }

  if (dockerClient) {
    const proxyOk = await dockerClient.ping();
    if (proxyOk) {
      console.log(`[startup] Docker proxy conectado (${config.dockerProxyUrl}).`);
    } else {
      console.warn(
        `[startup] Aviso: Docker proxy ainda não respondeu em ${config.dockerProxyUrl}.`,
      );
    }
  }

  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
  });

  let reminderTask: ReturnType<typeof scheduleDueBillsReminder> | null = null;
  let observabilityMonitor: ObservabilityHandle | null = null;

  client.once(Events.ClientReady, async (readyClient) => {
    console.log(`[discord] Conectado como ${readyClient.user.tag}`);

    try {
      await registerGuildCommands(config);
      console.log('[discord] Slash commands (/gasto, /receita, /status, /logs) sincronizados.');
    } catch (err) {
      console.error('[discord] Falha ao registrar slash commands:', err);
    }

    reminderTask = scheduleDueBillsReminder(readyClient, ctx);
    console.log(
      `[cron] Lembretes de vencimento agendados (${config.reminderCron} · ${config.tz} · janela ${config.reminderDaysAhead}d).`,
    );

    if (config.channelAlerts) {
      observabilityMonitor = startObservabilityMonitor(readyClient, ctx);
      console.log(
        `[observability] Monitoramento ativo (canal ${config.channelAlerts} · poll ${config.monitorPollIntervalSec}s · backup ${config.backupCheckCron}).`,
      );
    } else {
      console.log(
        '[observability] Desativado (DISCORD_CHANNEL_ALERTS não configurado).',
      );
    }
  });

  client.on(Events.MessageCreate, (message) => {
    handleReceiptMessage(message, ctx).catch((err) => {
      console.error('[receipt-flow] Erro ao processar mensagem:', err);
    });
  });

  client.on(Events.InteractionCreate, async (interaction) => {
    try {
      if (interaction.isAutocomplete()) {
        await handleObservabilityAutocomplete(interaction, ctx);
        return;
      }

      if (interaction.isChatInputCommand()) {
        if (await handleObservabilitySlashCommand(interaction, ctx)) return;
        await handleSlashCommand(interaction, ctx);
        return;
      }

      if (interaction.isButton() && (await handleObservabilityButton(interaction, ctx))) return;
      if (await handleReceiptInteraction(interaction, ctx)) return;
      if (await handleQuickTxInteraction(interaction, ctx)) return;
    } catch (err) {
      console.error('[interaction] Erro ao processar interação:', err);
      if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
        await interaction
          .reply({ content: '❌ Erro ao processar ação no servidor.', ephemeral: true })
          .catch(() => {});
      }
    }
  });

  installGracefulShutdown({
    name: 'homelab-bot',
    client,
    onShutdown: () => {
      observabilityMonitor?.stop();
      reminderTask?.stop();
    },
  });

  await client.login(config.discordToken);
}

main().catch((err) => {
  console.error('❌ Erro fatal ao iniciar homelab-bot:', err);
  process.exit(1);
});
