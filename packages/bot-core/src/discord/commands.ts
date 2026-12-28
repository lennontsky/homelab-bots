import { REST, Routes, type RESTPostAPIChatInputApplicationCommandsJSONBody } from 'discord.js';

export interface RegisterGuildCommandsParams {
  token: string;
  clientId: string;
  guildId: string;
  commands: readonly RESTPostAPIChatInputApplicationCommandsJSONBody[];
}

/**
 * Synchronizes guild-scoped slash commands via Discord REST API v10.
 */
export async function registerGuildCommands({
  token,
  clientId,
  guildId,
  commands,
}: RegisterGuildCommandsParams): Promise<void> {
  const rest = new REST({ version: '10' }).setToken(token);
  await rest.put(Routes.applicationGuildCommands(clientId, guildId), {
    body: commands,
  });
}
