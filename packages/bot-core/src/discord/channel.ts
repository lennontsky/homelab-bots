import type { Client } from 'discord.js';

type SendableChannel = Extract<
  Awaited<ReturnType<Client['channels']['fetch']>>,
  { send: (...args: never[]) => unknown }
>;

export type ChannelMessagePayload = Parameters<SendableChannel['send']>[0];

/**
 * Safely fetches a Discord channel and posts a message if it supports text output.
 */
export async function sendToTextChannel(
  client: Client,
  channelId: string,
  payload: ChannelMessagePayload,
  logPrefix = '[bot-core]',
): Promise<boolean> {
  try {
    const channel = await client.channels.fetch(channelId);
    if (channel && channel.isTextBased() && 'send' in channel) {
      await channel.send(payload);
      return true;
    }
    return false;
  } catch (error) {
    console.error(`${logPrefix} Falha ao enviar mensagem no canal ${channelId}:`, error);
    return false;
  }
}
