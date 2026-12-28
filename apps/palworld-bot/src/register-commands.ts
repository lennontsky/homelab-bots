import { registerGuildCommands } from './commands/definitions.js';
import { loadConfig } from './config.js';

async function main(): Promise<void> {
  const config = loadConfig();
  await registerGuildCommands({
    token: config.discordToken,
    clientId: config.discordClientId,
    guildId: config.discordGuildId,
  });
  console.log(
    `[palworld-bot] Comandos /ligar, /desligar e /status sincronizados na guild ${config.discordGuildId}.`,
  );
}

main().catch((error) => {
  console.error('[palworld-bot] Erro ao registrar comandos:', error);
  process.exit(1);
});
