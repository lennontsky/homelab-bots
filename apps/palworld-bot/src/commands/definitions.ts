import { registerGuildCommands as registerDiscordGuildCommands } from '@homelab-bots/core';
import { SlashCommandBuilder } from 'discord.js';

export function buildCommandDefinitions() {
  const ligar = new SlashCommandBuilder()
    .setName('ligar')
    .setDescription('Inicia o servidor dedicado de Palworld e avisa quando estiver pronto para conexão');

  const desligar = new SlashCommandBuilder()
    .setName('desligar')
    .setDescription('Salva o mundo e desliga o servidor de Palworld com segurança')
    .addBooleanOption((option) =>
      option
        .setName('forcar')
        .setDescription('Envia contagem regressiva no jogo e desliga mesmo com jogadores online')
        .setRequired(false),
    );

  const status = new SlashCommandBuilder()
    .setName('status')
    .setDescription('Mostra o estado atual do servidor de Palworld, jogadores conectados e uptime');

  return [ligar.toJSON(), desligar.toJSON(), status.toJSON()];
}

export async function registerGuildCommands(params: {
  token: string;
  clientId: string;
  guildId: string;
}): Promise<void> {
  await registerDiscordGuildCommands({
    ...params,
    commands: buildCommandDefinitions(),
  });
}
