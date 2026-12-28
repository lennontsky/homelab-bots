import { registerGuildCommands as registerDiscordGuildCommands } from '@homelab-bots/core';
import { loadConfig, type AppConfig } from './config.js';
import { observabilitySlashCommandsData } from './handlers/observability-commands.js';
import { slashCommandsData } from './handlers/slash-commands.js';

export const allGuildCommandsData = [...slashCommandsData, ...observabilitySlashCommandsData];

/**
 * Registra os comandos slash (/gasto, /receita, /status, /logs) no servidor privado do Discord.
 */
export async function registerGuildCommands(config: AppConfig): Promise<void> {
  await registerDiscordGuildCommands({
    token: config.discordToken,
    clientId: config.discordClientId,
    guildId: config.discordGuildId,
    commands: allGuildCommandsData,
  });
}

// Permite execução direta via `pnpm register`
const isDirectRun = process.argv[1]?.endsWith('register-commands.ts') ||
  process.argv[1]?.endsWith('register-commands.js');

if (isDirectRun) {
  const config = loadConfig();
  registerGuildCommands(config)
    .then(() => {
      console.log(`✅ Comandos slash registrados na guild ${config.discordGuildId}`);
    })
    .catch((err) => {
      console.error('❌ Erro ao registrar comandos slash:', err);
      process.exitCode = 1;
    });
}
