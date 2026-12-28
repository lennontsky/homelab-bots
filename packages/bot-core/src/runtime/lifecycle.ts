import type { Client } from 'discord.js';

export interface GracefulShutdownOptions {
  name: string;
  client: Pick<Client, 'destroy'>;
  onShutdown?: () => void;
  shutdownNote?: string;
}

/**
 * Installs SIGINT and SIGTERM handlers that run cleanup hooks and destroy the Discord client.
 */
export function installGracefulShutdown({
  name,
  client,
  onShutdown,
  shutdownNote,
}: GracefulShutdownOptions): void {
  let shuttingDown = false;

  const handle = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;

    const note = shutdownNote ? ` (${shutdownNote})` : '';
    console.log(`[${name}] Recebido ${signal}, encerrando${note}...`);

    try {
      onShutdown?.();
    } finally {
      client.destroy();
      process.exit(0);
    }
  };

  process.once('SIGINT', () => handle('SIGINT'));
  process.once('SIGTERM', () => handle('SIGTERM'));
}
