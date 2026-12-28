import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  Events,
  type Client,
  type TextBasedChannel,
} from 'discord.js';
import cron from 'node-cron';
import type { BotContext } from '../handlers/receipt-flow.js';
import { AlertStateTracker, BotStateStore, type AlertLevel } from '../services/alert-state.js';
import { checkBackupStatus } from '../services/backup-checker.js';
import type { DockerContainerEvent } from '../services/docker-client.js';
import { formatNetworkError, sendHeartbeatPing } from '../services/heartbeat.js';
import {
  formatBytes,
  formatDuration,
  readBootId,
  readCpuTemperature,
  readDiskUsage,
  readHostUptime,
  readMemoryMetrics,
} from '../services/host-metrics.js';
import {
  getContainerCriticality,
  isIgnoredEphemeralContainer,
  shouldMentionOnAlert,
} from '../services/service-catalog.js';

export type ObservabilityHandle = {
  stop: () => void;
};

type SendableChannel = TextBasedChannel & {
  send: (opts: {
    content?: string;
    embeds?: EmbedBuilder[];
    components?: ActionRowBuilder<ButtonBuilder>[];
  }) => Promise<unknown>;
};

const COLOR_OK = 0x10b981;
const COLOR_WARN = 0xf59e0b;
const COLOR_CRIT = 0xef4444;
const COLOR_INFO = 0x3b82f6;

function buildLogsButtonRow(containerName: string): ActionRowBuilder<ButtonBuilder> {
  const safeName = containerName.slice(0, 90);
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`obs:logs:${safeName}`)
      .setLabel('Ver últimos logs')
      .setEmoji('📋')
      .setStyle(ButtonStyle.Secondary),
  );
}

function formatDateTimeBr(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date);
}

async function sendToAlertsChannel(
  client: Client,
  channelId: string,
  payload: {
    content?: string;
    embeds: EmbedBuilder[];
    components?: ActionRowBuilder<ButtonBuilder>[];
  },
): Promise<void> {
  try {
    const channel = await client.channels.fetch(channelId);
    if (channel && channel.isTextBased() && 'send' in channel) {
      await (channel as SendableChannel).send(payload);
    }
  } catch (err) {
    console.error(
      '[observability] Falha ao enviar mensagem no canal de alertas:',
      err instanceof Error ? err.message : err,
    );
  }
}

/**
 * Inicia os monitores de observabilidade do homelab (containers, host, backup, reboot e heartbeat).
 */
export function startObservabilityMonitor(client: Client, ctx: BotContext): ObservabilityHandle {
  const { config, dockerClient } = ctx;
  const channelId = config.channelAlerts;
  if (!channelId) {
    return { stop: () => {} };
  }

  let stopped = false;
  const abortController = new AbortController();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const intervals = new Set<ReturnType<typeof setInterval>>();

  const thresholds = config.alertThresholds;
  const tracker = new AlertStateTracker({
    consecutiveBreaches: thresholds.consecutiveBreaches,
    recoverySuccesses: 2,
    cooldownMs: thresholds.cooldownMinutes * 60 * 1000,
  });
  const stateStore = new BotStateStore(config.botStateDir);

  const alertedContainers = new Map<string, { reason: string; alertedAt: number }>();
  const crashTimestamps = new Map<string, number[]>();
  const pendingConfirmTimers = new Map<string, ReturnType<typeof setTimeout>>();

  let disconnectedAtMs: number | null = null;
  let lastHeartbeatOk: boolean | null = null;
  let backupTask: cron.ScheduledTask | null = null;

  const scheduleTimeout = (fn: () => void, ms: number): ReturnType<typeof setTimeout> => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (!stopped) fn();
    }, ms);
    timers.add(timer);
    return timer;
  };

  const notifyContainerRecovery = async (containerName: string): Promise<void> => {
    const active = alertedContainers.get(containerName);
    if (!active) return;
    alertedContainers.delete(containerName);

    const elapsedSec = Math.max(1, Math.round((Date.now() - active.alertedAt) / 1000));
    const embed = new EmbedBuilder()
      .setTitle(`🟢 Container recuperado: \`${containerName}\``)
      .setColor(COLOR_OK)
      .setDescription(`Voltou ao estado saudável após **${formatDuration(elapsedSec)}** (motivo anterior: ${active.reason}).`)
      .setTimestamp();

    await sendToAlertsChannel(client, channelId, { embeds: [embed] });
  };

  const notifyContainerIssue = async (params: {
    containerName: string;
    title: string;
    description: string;
    reason: string;
    forceMention?: boolean;
    color?: number;
  }): Promise<void> => {
    const { containerName, title, description, reason, forceMention = false, color = COLOR_CRIT } = params;
    const criticality = getContainerCriticality(containerName);

    if (criticality === 'secondary' && !forceMention) {
      return;
    }

    const shouldMention = forceMention || shouldMentionOnAlert(criticality);
    const mentionText = shouldMention ? `<@${config.userPrimary}>` : undefined;

    alertedContainers.set(containerName, { reason, alertedAt: Date.now() });

    const embed = new EmbedBuilder()
      .setTitle(title)
      .setColor(color)
      .setDescription(description)
      .addFields({ name: 'Criticidade', value: criticality, inline: true })
      .setTimestamp();

    await sendToAlertsChannel(client, channelId, {
      content: mentionText,
      embeds: [embed],
      components: [buildLogsButtonRow(containerName)],
    });
  };

  // 1. Detecção de reboot via boot_id persistido
  void (async () => {
    const currentBootId = await readBootId(config.hostProcDir);
    const saved = await stateStore.load();

    if (currentBootId && saved.lastBootId && saved.lastBootId !== currentBootId && !stopped) {
      const [uptimeSec, rootDisk, storageDisk, containers] = await Promise.all([
        readHostUptime(config.hostProcDir),
        readDiskUsage(config.hostRootPath, '/'),
        readDiskUsage(config.hostStoragePath, '/mnt/storage'),
        dockerClient ? dockerClient.listContainers(true).catch(() => null) : Promise.resolve(null),
      ]);

      const downCritical = (containers ?? []).filter(
        (c) =>
          !isIgnoredEphemeralContainer(c.image, c.name) &&
          getContainerCriticality(c.name) === 'critical' &&
          (c.state !== 'running' || c.health === 'unhealthy'),
      );

      const diskText = [rootDisk, storageDisk]
        .filter((d): d is NonNullable<typeof d> => d !== null)
        .map((d) => `${d.label}: ${d.usedPct.toFixed(0)}%`)
        .join(' · ') || 'indisponível';

      const criticalText =
        containers === null
          ? 'Docker proxy ainda indisponível'
          : downCritical.length === 0
            ? 'Todos os serviços críticos ativos'
            : `Atenção: ${downCritical.map((c) => `\`${c.name}\` (${c.state})`).join(', ')}`;

      const embed = new EmbedBuilder()
        .setTitle(`⚡ ${config.homelabName} foi reiniciado`)
        .setColor(COLOR_WARN)
        .setDescription('Detectada mudança de `boot_id` do kernel (reboot real ou queda de energia).')
        .addFields(
          { name: 'Uptime atual', value: uptimeSec !== null ? formatDuration(uptimeSec) : 'N/D', inline: true },
          { name: 'Discos', value: diskText, inline: true },
          { name: 'Serviços críticos', value: criticalText, inline: false },
        )
        .setTimestamp();

      await sendToAlertsChannel(client, channelId, {
        content: `<@${config.userPrimary}>`,
        embeds: [embed],
      });
    }

    await stateStore.save({
      lastBootId: currentBootId ?? saved.lastBootId,
      lastSeenOnlineAt: new Date().toISOString(),
    });
  })();

  // 2. Detecção de queda/retorno de internet via eventos do Gateway Discord
  const onShardDisconnect = () => {
    if (disconnectedAtMs === null) {
      disconnectedAtMs = Date.now();
    }
  };

  const onShardReconnect = () => {
    if (disconnectedAtMs === null || stopped) return;
    const downStarted = disconnectedAtMs;
    const elapsedMs = Date.now() - downStarted;
    disconnectedAtMs = null;

    if (elapsedMs < 60_000) return;

    const embed = new EmbedBuilder()
      .setTitle(`🌐 Conexão restabelecida em ${config.homelabName}`)
      .setColor(COLOR_OK)
      .setDescription(`O bot voltou a se comunicar com o Discord após **${formatDuration(elapsedMs / 1000)}**.`)
      .addFields(
        { name: 'Queda estimada', value: formatDateTimeBr(new Date(downStarted), config.tz), inline: true },
        { name: 'Retorno', value: formatDateTimeBr(new Date(), config.tz), inline: true },
      )
      .setTimestamp();

    void sendToAlertsChannel(client, channelId, { embeds: [embed] });
  };

  client.on(Events.ShardDisconnect, onShardDisconnect);
  client.on(Events.ShardResume, onShardReconnect);
  client.on(Events.ShardReady, onShardReconnect);

  // 3. Heartbeat externo opcional (ex.: Healthchecks.io)
  if (config.heartbeatUrl) {
    const heartbeatUrl = config.heartbeatUrl;
    const sendHeartbeat = async () => {
      if (stopped) return;
      try {
        await sendHeartbeatPing(heartbeatUrl);
        if (lastHeartbeatOk === false) {
          console.log('[heartbeat] Ping externo restabelecido.');
        }
        lastHeartbeatOk = true;
      } catch (err) {
        if (lastHeartbeatOk !== false) {
          console.warn(`[heartbeat] Falha ao enviar ping externo: ${formatNetworkError(err)}`);
        }
        lastHeartbeatOk = false;
      }
    };

    void sendHeartbeat();
    const hbInterval = setInterval(() => {
      void sendHeartbeat();
    }, config.heartbeatIntervalSec * 1000);
    intervals.add(hbInterval);
  }

  // 4. Stream de eventos Docker com reconexão automática
  const handleDockerEvent = async (ev: DockerContainerEvent): Promise<void> => {
    if (stopped || !dockerClient) return;
    if (isIgnoredEphemeralContainer(ev.image, ev.containerName)) return;

    const name = ev.containerName;

    if (ev.action === 'start' || ev.action === 'health_status: healthy' || ev.healthStatus === 'healthy') {
      const pending = pendingConfirmTimers.get(name);
      if (pending) {
        clearTimeout(pending);
        pendingConfirmTimers.delete(name);
      }

      if (ev.action === 'health_status: healthy' || ev.healthStatus === 'healthy') {
        await notifyContainerRecovery(name);
      } else if (alertedContainers.has(name)) {
        // Verifica se possui healthcheck antes de declarar recuperado só pelo start
        const info = await dockerClient.inspectContainer(name).catch(() => null);
        if (info && info.running && info.health !== 'unhealthy' && info.health !== 'starting') {
          await notifyContainerRecovery(name);
        }
      }
      return;
    }

    if (ev.action === 'health_status: unhealthy' || ev.healthStatus === 'unhealthy') {
      if (pendingConfirmTimers.has(`unhealthy:${name}`)) return;
      const timer = scheduleTimeout(() => {
        pendingConfirmTimers.delete(`unhealthy:${name}`);
        void (async () => {
          const info = await dockerClient.inspectContainer(name).catch(() => null);
          if (!info || info.health !== 'unhealthy') return;
          if (!tracker.shouldNotifyEvent(`unhealthy:${name}`)) return;

          await notifyContainerIssue({
            containerName: name,
            title: `🟡 Container não saudável (unhealthy): \`${name}\``,
            description: `O healthcheck de \`${name}\` permanece falhando há pelo menos 30s.`,
            reason: 'unhealthy',
            color: COLOR_WARN,
          });
        })();
      }, 30_000);
      pendingConfirmTimers.set(`unhealthy:${name}`, timer);
      return;
    }

    if (ev.action === 'oom') {
      if (!tracker.shouldNotifyEvent(`oom:${name}`)) return;
      await notifyContainerIssue({
        containerName: name,
        title: `🔴 OOMKilled detectado: \`${name}\``,
        description: `O kernel encerrou \`${name}\` por falta de memória (Out Of Memory).`,
        reason: 'OOMKilled',
        forceMention: true,
        color: COLOR_CRIT,
      });
      return;
    }

    if (ev.action === 'die') {
      const info = await dockerClient.inspectContainer(name).catch(() => null);
      if (!info) return;

      if (info.oomKilled) {
        if (!tracker.shouldNotifyEvent(`oom:${name}`)) return;
        await notifyContainerIssue({
          containerName: name,
          title: `🔴 OOMKilled detectado: \`${name}\``,
          description: `O container \`${name}\` foi morto por falta de memória (ExitCode ${info.exitCode}).`,
          reason: 'OOMKilled',
          forceMention: true,
          color: COLOR_CRIT,
        });
        return;
      }

      if (info.exitCode === 0) {
        return;
      }

      const now = Date.now();
      const recent = (crashTimestamps.get(name) ?? []).filter((ts) => now - ts <= 5 * 60 * 1000);
      recent.push(now);
      crashTimestamps.set(name, recent);

      if (recent.length >= 2) {
        if (!tracker.shouldNotifyEvent(`crashloop:${name}`)) return;
        await notifyContainerIssue({
          containerName: name,
          title: `🔴 Restart loop em \`${name}\``,
          description: `O container caiu **${recent.length}x** nos últimos 5 minutos (último ExitCode: \`${info.exitCode}\`).`,
          reason: `restart loop (exit ${info.exitCode})`,
          color: COLOR_CRIT,
        });
        return;
      }

      if (pendingConfirmTimers.has(name)) return;
      const timer = scheduleTimeout(() => {
        pendingConfirmTimers.delete(name);
        void (async () => {
          const latest = await dockerClient.inspectContainer(name).catch(() => null);
          if (!latest || latest.running) return;
          if (!tracker.shouldNotifyEvent(`down:${name}`)) return;

          await notifyContainerIssue({
            containerName: name,
            title: `🔴 Container fora do ar: \`${name}\``,
            description: `O container encerrou com \`ExitCode ${latest.exitCode}\` e não voltou após 20s.`,
            reason: `exit ${latest.exitCode}`,
            color: COLOR_CRIT,
          });
        })();
      }, 20_000);
      pendingConfirmTimers.set(name, timer);
    }
  };

  if (dockerClient) {
    const startEventLoop = async () => {
      let backoffMs = 5_000;
      while (!stopped && !abortController.signal.aborted) {
        try {
          const ok = await dockerClient.ping();
          if (!ok) {
            throw new Error('docker-socket-proxy não respondeu ao ping');
          }
          backoffMs = 5_000;
          await dockerClient.streamContainerEvents((ev) => {
            void handleDockerEvent(ev);
          }, abortController.signal);
        } catch (err) {
          if (stopped || abortController.signal.aborted) break;
          console.warn(
            `[observability] Stream de eventos Docker interrompido (${err instanceof Error ? err.message : err}); reconectando em ${Math.round(backoffMs / 1000)}s.`,
          );
          await new Promise((resolve) => scheduleTimeout(() => resolve(undefined), backoffMs));
          backoffMs = Math.min(60_000, backoffMs * 2);
        }
      }
    };

    void startEventLoop();
  }

  // 5. Polling periódico de host, discos e fallback de containers
  const evaluateHostMetric = async (params: {
    key: string;
    label: string;
    level: AlertLevel;
    detail: string;
    mentionOnCrit?: boolean;
  }): Promise<void> => {
    const transition = tracker.evaluate(params.key, params.level);
    if (!transition) return;

    if (transition.kind === 'recovered') {
      const embed = new EmbedBuilder()
        .setTitle(`🟢 Normalizado: ${params.label}`)
        .setColor(COLOR_OK)
        .setDescription(params.detail)
        .setTimestamp();
      await sendToAlertsChannel(client, channelId, { embeds: [embed] });
      return;
    }

    const isCrit = transition.level === 'crit';
    const icon = isCrit ? '🔴' : '🟡';
    const actionLabel = transition.kind === 'escalated' ? 'Agravamento' : isCrit ? 'Crítico' : 'Atenção';
    const embed = new EmbedBuilder()
      .setTitle(`${icon} ${actionLabel}: ${params.label}`)
      .setColor(isCrit ? COLOR_CRIT : COLOR_WARN)
      .setDescription(params.detail)
      .setTimestamp();

    await sendToAlertsChannel(client, channelId, {
      content: isCrit && params.mentionOnCrit ? `<@${config.userPrimary}>` : undefined,
      embeds: [embed],
    });
  };

  const runPoll = async (): Promise<void> => {
    if (stopped) return;

    const [memory, cpuTemp, rootDisk, storageDisk, containers] = await Promise.all([
      readMemoryMetrics(config.hostProcDir),
      readCpuTemperature(config.hostThermalDir),
      readDiskUsage(config.hostRootPath, '/'),
      readDiskUsage(config.hostStoragePath, '/mnt/storage'),
      dockerClient ? dockerClient.listContainers(true).catch(() => null) : Promise.resolve(null),
    ]);

    if (memory) {
      const ramLevel: AlertLevel =
        memory.usedPct >= thresholds.ramCritPct
          ? 'crit'
          : memory.usedPct >= thresholds.ramWarnPct
            ? 'warn'
            : 'ok';
      await evaluateHostMetric({
        key: 'host:ram',
        label: `Uso de RAM em ${config.homelabName}`,
        level: ramLevel,
        mentionOnCrit: true,
        detail: `RAM em **${memory.usedPct.toFixed(1)}%** (${formatBytes(memory.usedBytes)} / ${formatBytes(memory.totalBytes)}, disponível: ${formatBytes(memory.availableBytes)}).`,
      });

      if (memory.swapTotalBytes > 0) {
        const swapLevel: AlertLevel = memory.swapUsedPct >= thresholds.swapWarnPct ? 'warn' : 'ok';
        await evaluateHostMetric({
          key: 'host:swap',
          label: `Uso de Swap em ${config.homelabName}`,
          level: swapLevel,
          detail: `Swap em **${memory.swapUsedPct.toFixed(1)}%** (${formatBytes(memory.swapUsedBytes)} / ${formatBytes(memory.swapTotalBytes)}).`,
        });
      }
    }

    if (cpuTemp) {
      const tempLevel: AlertLevel =
        cpuTemp.celsius >= thresholds.cpuTempCritC
          ? 'crit'
          : cpuTemp.celsius >= thresholds.cpuTempWarnC
            ? 'warn'
            : 'ok';
      await evaluateHostMetric({
        key: 'host:cpu_temp',
        label: 'Temperatura da CPU',
        level: tempLevel,
        mentionOnCrit: true,
        detail: `Sensor \`${cpuTemp.zoneType}\` em **${cpuTemp.celsius.toFixed(1)} °C**.`,
      });
    }

    if (rootDisk) {
      const rootLevel: AlertLevel =
        rootDisk.usedPct >= thresholds.diskRootCritPct
          ? 'crit'
          : rootDisk.usedPct >= thresholds.diskRootWarnPct
            ? 'warn'
            : 'ok';
      await evaluateHostMetric({
        key: 'host:disk_root',
        label: 'Espaço em disco (`/`)',
        level: rootLevel,
        mentionOnCrit: true,
        detail: `SSD \`/\` em **${rootDisk.usedPct.toFixed(1)}%** (${formatBytes(rootDisk.usedBytes)} usados, ${formatBytes(rootDisk.availableBytes)} livres).`,
      });
    }

    if (storageDisk) {
      const storageLevel: AlertLevel =
        storageDisk.usedPct >= thresholds.diskStorageCritPct
          ? 'crit'
          : storageDisk.usedPct >= thresholds.diskStorageWarnPct
            ? 'warn'
            : 'ok';
      await evaluateHostMetric({
        key: 'host:disk_storage',
        label: 'Espaço em disco (`/mnt/storage`)',
        level: storageLevel,
        mentionOnCrit: true,
        detail: `HDD \`/mnt/storage\` em **${storageDisk.usedPct.toFixed(1)}%** (${formatBytes(storageDisk.usedBytes)} usados, ${formatBytes(storageDisk.availableBytes)} livres).`,
      });
    }

    if (containers && dockerClient) {
      const visible = containers.filter((c) => !isIgnoredEphemeralContainer(c.image, c.name));
      for (const c of visible) {
        const isHealthyRunning = c.state === 'running' && c.health !== 'unhealthy';
        if (isHealthyRunning && alertedContainers.has(c.name)) {
          await notifyContainerRecovery(c.name);
          continue;
        }

        if (c.state === 'restarting' && !alertedContainers.has(c.name)) {
          if (tracker.shouldNotifyEvent(`poll:restarting:${c.name}`)) {
            await notifyContainerIssue({
              containerName: c.name,
              title: `🔴 Container reiniciando em loop: \`${c.name}\``,
              description: `Estado atual reportado pelo Docker: \`${c.status}\`.`,
              reason: 'restarting',
              color: COLOR_CRIT,
            });
          }
        } else if (c.health === 'unhealthy' && !alertedContainers.has(c.name)) {
          if (tracker.shouldNotifyEvent(`poll:unhealthy:${c.name}`)) {
            await notifyContainerIssue({
              containerName: c.name,
              title: `🟡 Container não saudável (unhealthy): \`${c.name}\``,
              description: `Estado atual reportado pelo Docker: \`${c.status}\`.`,
              reason: 'unhealthy',
              color: COLOR_WARN,
            });
          }
        } else if (c.state === 'exited' && !alertedContainers.has(c.name)) {
          const inspect = await dockerClient.inspectContainer(c.name).catch(() => null);
          if (inspect && inspect.exitCode !== 0 && tracker.shouldNotifyEvent(`poll:exited:${c.name}`)) {
            await notifyContainerIssue({
              containerName: c.name,
              title: `🔴 Container parado inesperadamente: \`${c.name}\``,
              description: `Estado: \`${c.status}\` (ExitCode: \`${inspect.exitCode}\`${inspect.oomKilled ? ', OOMKilled' : ''}).`,
              reason: inspect.oomKilled ? 'OOMKilled' : `exit ${inspect.exitCode}`,
              forceMention: inspect.oomKilled,
              color: COLOR_CRIT,
            });
          }
        }
      }
    }
  };

  const pollInterval = setInterval(() => {
    void runPoll().catch((err) => {
      console.error('[observability] Erro no polling de métricas:', err);
    });
  }, config.monitorPollIntervalSec * 1000);
  intervals.add(pollInterval);

  // 6. Cron dead-man's switch do backup diário
  if (cron.validate(config.backupCheckCron)) {
    backupTask = cron.schedule(
      config.backupCheckCron,
      () => {
        void (async () => {
          const result = await checkBackupStatus(config.backupLogPath, config.backupMaxAgeHours);
          if (result.status === 'ok') return;

          if (result.status === 'warning') {
            const embed = new EmbedBuilder()
              .setTitle('🟡 Backup diário concluído com avisos')
              .setColor(COLOR_WARN)
              .setDescription(result.summary)
              .addFields({
                name: 'Avisos encontrados',
                value: result.warningLines.slice(0, 5).join('\n').slice(0, 1024) || 'Verifique o log.',
              })
              .setTimestamp();

            await sendToAlertsChannel(client, channelId, { embeds: [embed] });
            return;
          }

          const details =
            result.failedLines.length > 0
              ? result.failedLines.slice(0, 5).join('\n').slice(0, 1024)
              : 'Nenhuma execução recente bem-sucedida encontrada no log.';

          const embed = new EmbedBuilder()
            .setTitle('🔴 Falha ou ausência no backup diário')
            .setColor(COLOR_CRIT)
            .setDescription(result.summary)
            .addFields({ name: 'Detalhes', value: details })
            .setTimestamp();

          await sendToAlertsChannel(client, channelId, {
            content: `<@${config.userPrimary}>`,
            embeds: [embed],
          });
        })();
      },
      { timezone: config.tz },
    );
  } else {
    console.warn(`[observability] Expressão BACKUP_CHECK_CRON inválida: ${config.backupCheckCron}`);
  }

  return {
    stop: () => {
      stopped = true;
      abortController.abort();
      backupTask?.stop();
      for (const t of timers) clearTimeout(t);
      timers.clear();
      for (const t of pendingConfirmTimers.values()) clearTimeout(t);
      pendingConfirmTimers.clear();
      for (const i of intervals) clearInterval(i);
      intervals.clear();
      client.off(Events.ShardDisconnect, onShardDisconnect);
      client.off(Events.ShardResume, onShardReconnect);
      client.off(Events.ShardReady, onShardReconnect);
    },
  };
}
