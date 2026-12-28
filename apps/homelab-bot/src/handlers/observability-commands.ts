import {
  EmbedBuilder,
  SlashCommandBuilder,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { isAuthorizedAlertsContext } from '../config.js';
import { checkBackupStatus } from '../services/backup-checker.js';
import type { ContainerSummary } from '../services/docker-client.js';
import {
  formatBytes,
  formatDuration,
  readCpuTemperature,
  readDiskUsage,
  readHostUptime,
  readLoadAvg,
  readMemoryMetrics,
  readSmartDrives,
} from '../services/host-metrics.js';
import { isIgnoredEphemeralContainer } from '../services/service-catalog.js';
import type { BotContext } from './receipt-flow.js';

export const observabilitySlashCommandsData = [
  new SlashCommandBuilder()
    .setName('status')
    .setDescription('Mostra o painel atual de saúde do servidor homelab')
    .toJSON(),
  new SlashCommandBuilder()
    .setName('logs')
    .setDescription('Mostra as últimas linhas de log de um container (somente leitura)')
    .addStringOption((opt) =>
      opt
        .setName('container')
        .setDescription('Nome do container Docker')
        .setRequired(true)
        .setAutocomplete(true),
    )
    .addIntegerOption((opt) =>
      opt
        .setName('linhas')
        .setDescription('Quantidade de linhas finais (padrão: 30)')
        .setMinValue(5)
        .setMaxValue(80)
        .setRequired(false),
    )
    .toJSON(),
];

const AUTOCOMPLETE_CACHE_TTL_MS = 15_000;
let cachedContainers: { at: number; items: ContainerSummary[] } | null = null;

async function getContainersForAutocomplete(ctx: BotContext): Promise<ContainerSummary[]> {
  if (!ctx.dockerClient) return [];
  const now = Date.now();
  if (cachedContainers && now - cachedContainers.at < AUTOCOMPLETE_CACHE_TTL_MS) {
    return cachedContainers.items;
  }

  try {
    const items = await ctx.dockerClient.listContainers(true);
    cachedContainers = { at: now, items };
    return items;
  } catch {
    return cachedContainers?.items ?? [];
  }
}

function formatCodeBlockLogs(containerName: string, rawLogs: string): string {
  const trimmed = rawLogs.trim();
  if (!trimmed) {
    return `📭 O container \`${containerName}\` não retornou linhas de log recentes.`;
  }

  const sanitized = trimmed.replace(/```/g, '´´´');
  const maxContentLength = 1850;
  let body = sanitized;
  let truncatedNote = '';

  if (body.length > maxContentLength) {
    body = body.slice(body.length - maxContentLength);
    const firstNewline = body.indexOf('\n');
    if (firstNewline !== -1 && firstNewline < 120) {
      body = body.slice(firstNewline + 1);
    }
    truncatedNote = ' *(exibindo apenas o trecho final para caber no Discord)*';
  }

  return `📋 **Logs de \`${containerName}\`**${truncatedNote}\n\`\`\`\n${body}\n\`\`\``;
}

function formatChannelRestrictionMessage(channelAlerts: string | null): string {
  if (!channelAlerts) {
    return '⛔ A observabilidade está desativada (`DISCORD_CHANNEL_ALERTS` não configurado).';
  }
  return `⛔ Use este comando apenas no canal de alertas (<#${channelAlerts}>).`;
}

/**
 * Trata autocomplete do comando /logs listando os containers do homelab.
 */
export async function handleObservabilityAutocomplete(
  interaction: AutocompleteInteraction,
  ctx: BotContext,
): Promise<boolean> {
  if (interaction.commandName !== 'logs') return false;

  if (
    !isAuthorizedAlertsContext(
      ctx.config,
      interaction.guildId,
      interaction.channelId,
      interaction.user.id,
    )
  ) {
    await interaction.respond([]);
    return true;
  }

  const query = interaction.options.getFocused().trim().toLowerCase();
  const containers = await getContainersForAutocomplete(ctx);

  const visible = containers.filter((c) => !isIgnoredEphemeralContainer(c.image, c.name));
  const pool = visible.length > 0 ? visible : containers;

  const choices = pool
    .filter((c) => !query || c.name.toLowerCase().includes(query))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, 25)
    .map((c) => ({
      name: `${c.name} (${c.state}${c.health !== 'none' ? ` · ${c.health}` : ''})`.slice(0, 100),
      value: c.name.slice(0, 100),
    }));

  await interaction.respond(choices);
  return true;
}

/**
 * Trata os slash commands /status e /logs para usuários autorizados no canal de alertas.
 */
export async function handleObservabilitySlashCommand(
  interaction: ChatInputCommandInteraction,
  ctx: BotContext,
): Promise<boolean> {
  if (interaction.commandName !== 'status' && interaction.commandName !== 'logs') {
    return false;
  }

  if (
    !isAuthorizedAlertsContext(
      ctx.config,
      interaction.guildId,
      interaction.channelId,
      interaction.user.id,
    )
  ) {
    await interaction.reply({
      content: formatChannelRestrictionMessage(ctx.config.channelAlerts),
      ephemeral: true,
    });
    return true;
  }

  await interaction.deferReply();

  if (interaction.commandName === 'status') {
    await replyWithStatusEmbed(interaction, ctx);
    return true;
  }

  const containerName = interaction.options.getString('container', true).trim();
  const lines = interaction.options.getInteger('linhas') ?? 30;

  if (!ctx.dockerClient) {
    await interaction.editReply('⚠️ Proxy Docker não configurado (`DOCKER_PROXY_URL`).');
    return true;
  }

  try {
    const containers = await ctx.dockerClient.listContainers(true);
    const exists = containers.some((c) => c.name === containerName || c.id.startsWith(containerName));
    if (!exists) {
      await interaction.editReply(`❌ Container \`${containerName}\` não encontrado no Docker.`);
      return true;
    }

    const logs = await ctx.dockerClient.getContainerLogs(containerName, lines);
    await interaction.editReply(formatCodeBlockLogs(containerName, logs));
  } catch (err) {
    await interaction.editReply(
      `❌ Erro ao consultar logs de \`${containerName}\`: ${err instanceof Error ? err.message : 'erro desconhecido'}`,
    );
  }

  return true;
}

/**
 * Trata o clique no botão "📋 Ver últimos logs" anexado aos alertas de containers.
 */
export async function handleObservabilityButton(
  interaction: ButtonInteraction,
  ctx: BotContext,
): Promise<boolean> {
  if (!interaction.customId.startsWith('obs:logs:')) {
    return false;
  }

  if (
    !isAuthorizedAlertsContext(
      ctx.config,
      interaction.guildId,
      interaction.channelId,
      interaction.user.id,
    )
  ) {
    await interaction.reply({
      content: '⛔ Usuário ou canal não autorizado para consultar logs.',
      ephemeral: true,
    });
    return true;
  }

  const containerName = interaction.customId.slice('obs:logs:'.length).trim();
  if (!containerName) return true;

  await interaction.deferReply({ ephemeral: true });

  if (!ctx.dockerClient) {
    await interaction.editReply('⚠️ Proxy Docker não configurado (`DOCKER_PROXY_URL`).');
    return true;
  }

  try {
    const logs = await ctx.dockerClient.getContainerLogs(containerName, 35);
    await interaction.editReply(formatCodeBlockLogs(containerName, logs));
  } catch (err) {
    await interaction.editReply(
      `❌ Erro ao buscar logs de \`${containerName}\`: ${err instanceof Error ? err.message : 'erro desconhecido'}`,
    );
  }

  return true;
}

async function replyWithStatusEmbed(
  interaction: ChatInputCommandInteraction,
  ctx: BotContext,
): Promise<void> {
  const { config, dockerClient } = ctx;
  const thresholds = config.alertThresholds;

  const [memory, uptimeSec, loadAvg, cpuTemp, rootDisk, storageDisk, smartDrives, backup, containers] =
    await Promise.all([
      readMemoryMetrics(config.hostProcDir),
      readHostUptime(config.hostProcDir),
      readLoadAvg(config.hostProcDir),
      readCpuTemperature(config.hostThermalDir),
      readDiskUsage(config.hostRootPath, '/'),
      readDiskUsage(config.hostStoragePath, '/mnt/storage'),
      readSmartDrives(config.hostSmartDir),
      checkBackupStatus(config.backupLogPath, config.backupMaxAgeHours),
      dockerClient ? dockerClient.listContainers(true).catch(() => null) : Promise.resolve(null),
    ]);

  let hasWarn = false;
  let hasCrit = false;

  // Resumo Host
  const hostLines: string[] = [];
  if (uptimeSec !== null) {
    hostLines.push(`**Uptime:** ${formatDuration(uptimeSec)}`);
  }
  if (loadAvg) {
    hostLines.push(`**Load:** ${loadAvg.map((v) => v.toFixed(2)).join(' / ')}`);
  }
  if (cpuTemp) {
    if (cpuTemp.celsius >= thresholds.cpuTempCritC) hasCrit = true;
    else if (cpuTemp.celsius >= thresholds.cpuTempWarnC) hasWarn = true;
    hostLines.push(`**Temp CPU:** ${cpuTemp.celsius.toFixed(1)} °C (\`${cpuTemp.zoneType}\`)`);
  }
  if (memory) {
    if (memory.usedPct >= thresholds.ramCritPct) hasCrit = true;
    else if (memory.usedPct >= thresholds.ramWarnPct) hasWarn = true;
    hostLines.push(
      `**RAM:** ${memory.usedPct.toFixed(1)}% (${formatBytes(memory.usedBytes)} / ${formatBytes(memory.totalBytes)})`,
    );
    if (memory.swapTotalBytes > 0) {
      if (memory.swapUsedPct >= thresholds.swapWarnPct) hasWarn = true;
      hostLines.push(
        `**Swap:** ${memory.swapUsedPct.toFixed(1)}% (${formatBytes(memory.swapUsedBytes)} / ${formatBytes(memory.swapTotalBytes)})`,
      );
    }
  }
  if (hostLines.length === 0) {
    hostLines.push('Métricas de `/host/proc` e `/host/thermal` indisponíveis.');
  }

  // Resumo Discos & SMART
  const diskLines: string[] = [];
  if (rootDisk) {
    if (rootDisk.usedPct >= thresholds.diskRootCritPct) hasCrit = true;
    else if (rootDisk.usedPct >= thresholds.diskRootWarnPct) hasWarn = true;
    diskLines.push(
      `\`/\`: **${rootDisk.usedPct.toFixed(1)}%** (${formatBytes(rootDisk.usedBytes)} / ${formatBytes(rootDisk.totalBytes)})`,
    );
  }
  if (storageDisk) {
    if (storageDisk.usedPct >= thresholds.diskStorageCritPct) hasCrit = true;
    else if (storageDisk.usedPct >= thresholds.diskStorageWarnPct) hasWarn = true;
    diskLines.push(
      `\`/mnt/storage\`: **${storageDisk.usedPct.toFixed(1)}%** (${formatBytes(storageDisk.usedBytes)} / ${formatBytes(storageDisk.totalBytes)})`,
    );
  }
  for (const drive of smartDrives) {
    if (drive.status === 'warn') hasWarn = true;
    const parts = [
      drive.status === 'ok' ? '🟢' : '🟡',
      `\`${drive.device}\``,
      drive.temperatureC !== null ? `${drive.temperatureC} °C` : null,
      drive.ssdLifeLeftPct !== null ? `vida ${drive.ssdLifeLeftPct}%` : null,
    ].filter(Boolean);
    diskLines.push(parts.join(' · '));
  }
  if (diskLines.length === 0) {
    diskLines.push('Leitura de discos indisponível.');
  }

  // Resumo Containers
  let containerText: string;
  if (containers === null) {
    hasWarn = true;
    containerText = dockerClient
      ? '⚠️ Não foi possível consultar `docker-socket-proxy`.'
      : '⚠️ `DOCKER_PROXY_URL` não configurado.';
  } else {
    const visible = containers.filter((c) => !isIgnoredEphemeralContainer(c.image, c.name));
    const runningOk = visible.filter((c) => c.state === 'running' && c.health !== 'unhealthy');
    const problematic = visible.filter((c) => c.state !== 'running' || c.health === 'unhealthy');

    if (problematic.length > 0) {
      hasCrit = true;
      const probList = problematic
        .slice(0, 10)
        .map((c) => `🔴 \`${c.name}\` (${c.state}${c.health === 'unhealthy' ? ', unhealthy' : ''})`)
        .join('\n');
      containerText = `**${runningOk.length}/${visible.length}** saudáveis\n${probList}`;
    } else {
      containerText = `🟢 **${runningOk.length}/${visible.length}** ativos e saudáveis`;
    }
  }

  // Resumo Backup
  if (backup.status === 'error' || backup.status === 'missing') hasCrit = true;
  else if (backup.status === 'warning') hasWarn = true;
  const backupIcon =
    backup.status === 'ok' ? '🟢' : backup.status === 'warning' ? '🟡' : '🔴';

  const color = hasCrit ? 0xef4444 : hasWarn ? 0xf59e0b : 0x10b981;
  const overallBadge = hasCrit ? '🔴 Atenção Crítica' : hasWarn ? '🟡 Alerta' : '🟢 Saudável';

  const embed = new EmbedBuilder()
    .setTitle(`🖥️ Status do ${config.homelabName} — ${overallBadge}`)
    .setColor(color)
    .addFields(
      { name: 'Host', value: hostLines.join('\n'), inline: false },
      { name: 'Discos & S.M.A.R.T.', value: diskLines.join('\n'), inline: false },
      { name: 'Containers Docker', value: containerText, inline: false },
      { name: 'Último Backup', value: `${backupIcon} ${backup.summary}`, inline: false },
    )
    .setTimestamp();

  await interaction.editReply({ embeds: [embed] });
}
