import { formatBytes, formatDuration } from '@homelab-bots/core';
import { EmbedBuilder } from 'discord.js';

export { formatBytes, formatDuration };
import type { AppConfig } from '../config.js';
import type { PalworldPlayer, PalworldServerInfo } from '../services/palworld-rest-client.js';
import type {
  ServerStatusSnapshot,
  StartResult,
  StopProgressDetails,
  StopProgressPhase,
  StopReason,
  StopResult,
} from '../services/server-manager.js';

const COLOR_ONLINE = 0x2ecc71;
const COLOR_OFFLINE = 0x95a5a6;
const COLOR_TRANSITION = 0xf1c40f;
const COLOR_WARNING = 0xe67e22;
const COLOR_ERROR = 0xe74c3c;

function formatBackupSummary(
  backup: { filename: string; sizeBytes: number; createdAt: Date } | null,
): string {
  if (!backup) {
    return 'Nenhum backup registrado ainda';
  }
  const unix = Math.floor(backup.createdAt.getTime() / 1_000);
  return `\`${backup.filename}\` (${formatBytes(backup.sizeBytes)}) • <t:${unix}:R>`;
}

export function buildStatusEmbed(
  snapshot: ServerStatusSnapshot,
  config: Pick<AppConfig, 'palworldPublicAddress'>,
): EmbedBuilder {
  const embed = new EmbedBuilder().setTimestamp();

  if (snapshot.state === 'online') {
    embed.setColor(COLOR_ONLINE).setTitle('🟢 Palworld — Online');
  } else if (snapshot.state === 'starting') {
    embed.setColor(COLOR_TRANSITION).setTitle('🟡 Palworld — Iniciando...');
  } else if (snapshot.state === 'stopping') {
    embed.setColor(COLOR_TRANSITION).setTitle('🟠 Palworld — Desligando com segurança...');
  } else {
    embed.setColor(COLOR_OFFLINE).setTitle('🔴 Palworld — Offline');
  }

  if (snapshot.authError) {
    embed.setDescription(
      `⚠️ O processo está rodando, mas a REST API retornou erro de autenticação:\n${snapshot.authError}`,
    );
  } else if (snapshot.info) {
    embed.setDescription(`**${snapshot.info.servername}** (${snapshot.info.version})`);
  }

  if (snapshot.state === 'online' && !snapshot.authError) {
    const maxPlayers = snapshot.metrics?.maxplayernum ?? 32;
    const playerCount = snapshot.players.length;
    const playerList =
      playerCount > 0
        ? snapshot.players
            .map((p) => `• **${p.name}**${p.level ? ` (Nv. ${p.level})` : ''}`)
            .join('\n')
        : 'Nenhum jogador conectado';

    const uptimeSeconds =
      snapshot.metrics?.uptime ??
      (snapshot.startedAt ? Math.floor((Date.now() - snapshot.startedAt) / 1_000) : 0);

    embed.addFields(
      {
        name: `Jogadores (${playerCount}/${maxPlayers})`,
        value: playerList.slice(0, 1024),
        inline: false,
      },
      {
        name: 'Tempo ligado',
        value: formatDuration(uptimeSeconds),
        inline: true,
      },
    );

    if (snapshot.metrics) {
      embed.addFields({
        name: 'FPS do Servidor',
        value: `${snapshot.metrics.serverfps} FPS`,
        inline: true,
      });
    }
  }

  if (config.palworldPublicAddress) {
    embed.addFields({
      name: 'Endereço para conexão',
      value: `\`${config.palworldPublicAddress}\``,
      inline: false,
    });
  }

  if (snapshot.state === 'online' && snapshot.inactivity?.enabled) {
    const inactivityText =
      snapshot.inactivity.remainingSeconds !== null
        ? `Auto-shutdown em **${formatDuration(snapshot.inactivity.remainingSeconds)}** se permanecer vazio`
        : `Ativo (${snapshot.inactivity.idleMinutes} min sem jogadores)`;

    embed.addFields({
      name: 'Inatividade',
      value: inactivityText,
      inline: false,
    });
  }

  embed.addFields({
    name: 'Último backup',
    value: formatBackupSummary(snapshot.latestBackup),
    inline: false,
  });

  return embed;
}

export function buildStartingEmbed(requestedBy: string): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(COLOR_TRANSITION)
    .setTitle('🟡 Iniciando servidor de Palworld...')
    .setDescription(
      `Solicitado por **${requestedBy}**.\nAguardando o servidor carregar o mundo e responder na REST API. Isso pode levar até alguns minutos.`,
    )
    .setTimestamp();
}

export function buildStartedEmbed(
  info: PalworldServerInfo,
  config: Pick<AppConfig, 'palworldPublicAddress' | 'autoShutdownEnabled' | 'autoShutdownIdleMinutes'>,
  requestedBy: string,
): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(COLOR_ONLINE)
    .setTitle('🟢 Servidor de Palworld Online!')
    .setDescription(`**${info.servername}** (${info.version}) pronto para conexão.\nIniciado por **${requestedBy}**.`)
    .setTimestamp();

  if (config.palworldPublicAddress) {
    embed.addFields({
      name: 'Endereço para conectar',
      value: `\`${config.palworldPublicAddress}\``,
      inline: false,
    });
  }

  if (config.autoShutdownEnabled) {
    embed.setFooter({
      text: `Auto-shutdown ativo: desliga após ${config.autoShutdownIdleMinutes} min com 0 jogadores.`,
    });
  }

  return embed;
}

export function buildStartErrorEmbed(result: Extract<StartResult, { ok: false }>): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(COLOR_ERROR)
    .setTitle('❌ Não foi possível iniciar o servidor')
    .setDescription(result.message)
    .setTimestamp();
}

export function buildStoppingEmbed(
  phase: StopProgressPhase,
  details?: StopProgressDetails,
): EmbedBuilder {
  let description = 'Iniciando desligamento seguro...';
  if (phase === 'saving') {
    description = '💾 Salvando o mundo no disco (`/v1/api/save`)...';
  } else if (phase === 'shutting_down') {
    const wait = details?.waitTime ?? 5;
    description = `🛑 Shutdown gracioso enviado (aguardando **${wait}s** e encerramento completo do processo)...`;
  } else if (phase === 'backing_up') {
    description = '📦 Processo encerrado com segurança! Gerando backup `.zip` da pasta `Saved`...';
  }

  return new EmbedBuilder()
    .setColor(COLOR_TRANSITION)
    .setTitle('🟠 Desligando servidor de Palworld...')
    .setDescription(description)
    .setTimestamp();
}

export function buildStoppedEmbed(
  result: Extract<StopResult, { ok: true }>,
  reason: StopReason,
  requestedBy: string,
): EmbedBuilder {
  const title =
    reason === 'inactivity'
      ? '🌙 Servidor desligado automaticamente por inatividade'
      : '🔴 Servidor de Palworld desligado com segurança';

  const summary =
    reason === 'inactivity'
      ? 'Nenhum jogador conectado durante o período configurado. Mundo salvo e encerrado graciosamente.'
      : result.forced
        ? `Desligamento forçado com contagem regressiva de **${result.waitTime}s** solicitado por **${requestedBy}** (${result.playerCountAtShutdown} jogador(es) no momento).`
        : `Mundo salvo e servidor encerrado graciosamente por **${requestedBy}**.`;

  const embed = new EmbedBuilder()
    .setColor(COLOR_OFFLINE)
    .setTitle(title)
    .setDescription(summary)
    .setTimestamp();

  if (result.backup) {
    embed.addFields({
      name: 'Backup automático',
      value: `✅ \`${result.backup.filename}\` (${formatBytes(result.backup.sizeBytes)}) • ${result.backup.totalBackups} backup(s) mantido(s)`,
      inline: false,
    });
  } else if (result.backupError) {
    embed.addFields({
      name: 'Backup automático',
      value: `⚠️ Servidor encerrado com sucesso, mas o backup falhou: ${result.backupError}`,
      inline: false,
    });
  }

  return embed;
}

export function buildStopErrorEmbed(result: Extract<StopResult, { ok: false }>): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(COLOR_ERROR)
    .setTitle('❌ Falha ao desligar o servidor')
    .setDescription(result.message)
    .setTimestamp();
}

export function buildPlayersOnlineBlockedEmbed(players: PalworldPlayer[]): EmbedBuilder {
  const list = players.map((p) => `• **${p.name}**`).join('\n');
  return new EmbedBuilder()
    .setColor(COLOR_WARNING)
    .setTitle('⚠️ Há jogadores conectados no momento')
    .setDescription(
      `Desligamento bloqueado para evitar derrubar alguém no meio do jogo.\n\n**Conectados (${players.length}):**\n${list}\n\nSe precisar encerrar mesmo assim, use \`/desligar forcar:True\` para enviar aviso com contagem regressiva dentro do jogo.`,
    )
    .setTimestamp();
}

export function buildAutoShutdownWarningEmbed(remainingMinutes: number): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(COLOR_WARNING)
    .setTitle('⏳ Aviso de inatividade')
    .setDescription(
      `O servidor está com **0 jogadores** conectados e será salvo e desligado automaticamente em aproximadamente **${remainingMinutes} minuto(s)** se ninguém entrar.`,
    )
    .setTimestamp();
}
