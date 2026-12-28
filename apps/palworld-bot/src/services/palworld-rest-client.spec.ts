import { describe, expect, it, vi } from 'vitest';
import {
  HttpPalworldRestClient,
  PalworldApiError,
  PalworldAuthError,
  PalworldConnectionError,
} from './palworld-rest-client.js';

function createClient(fetchImpl: typeof fetch) {
  return new HttpPalworldRestClient({
    host: '127.0.0.1',
    port: 8212,
    adminPassword: 'secret-pass',
    fetchImpl,
  });
}

describe('HttpPalworldRestClient', () => {
  it('sends HTTP Basic Auth header and parses server info, players, and metrics', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const headers = init?.headers as Record<string, string>;
      expect(headers.Authorization).toBe(
        `Basic ${Buffer.from('admin:secret-pass', 'utf8').toString('base64')}`,
      );

      const url = String(input);
      if (url.endsWith('/info')) {
        return new Response(
          JSON.stringify({ version: 'v0.4.11', servername: 'Ilha dos Amigos', description: 'BR' }),
          { status: 200 },
        );
      }
      if (url.endsWith('/players')) {
        return new Response(
          JSON.stringify({ players: [{ name: 'Lennon', ping: 24, level: 42 }] }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          serverfps: 60,
          currentplayernum: 1,
          serverframetime: 16.5,
          maxplayernum: 32,
          uptime: 3600,
        }),
        { status: 200 },
      );
    });

    const client = createClient(fetchMock);
    const info = await client.getInfo();
    const players = await client.getPlayers();
    const metrics = await client.getMetrics();

    expect(info.servername).toBe('Ilha dos Amigos');
    expect(players).toEqual([{ name: 'Lennon', ping: 24, level: 42 }]);
    expect(metrics.uptime).toBe(3600);
  });

  it('sends save and shutdown requests with lowercase waittime and handles empty 200 responses', async () => {
    const calls: Array<{ url: string; method?: string; body?: string }> = [];
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      calls.push({
        url: String(input),
        method: init?.method,
        body: typeof init?.body === 'string' ? init.body : undefined,
      });
      return new Response('', { status: 200 });
    });

    const client = createClient(fetchMock);
    await client.save();
    await client.shutdown(30, 'Desligando em 30s');

    expect(calls[0]).toEqual({
      url: 'http://127.0.0.1:8212/v1/api/save',
      method: 'POST',
      body: undefined,
    });
    expect(calls[1]).toEqual({
      url: 'http://127.0.0.1:8212/v1/api/shutdown',
      method: 'POST',
      body: JSON.stringify({ waittime: 30, message: 'Desligando em 30s' }),
    });
  });

  it('throws PalworldAuthError on HTTP 401 and rethrows it in isReachable()', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response('Unauthorized', { status: 401 }));
    const client = createClient(fetchMock);

    await expect(client.getInfo()).rejects.toBeInstanceOf(PalworldAuthError);
    await expect(client.isReachable()).rejects.toBeInstanceOf(PalworldAuthError);
  });

  it('throws PalworldConnectionError on network failure and returns false in isReachable()', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => {
      throw new TypeError('fetch failed: ECONNREFUSED');
    });
    const client = createClient(fetchMock);

    await expect(client.getInfo()).rejects.toBeInstanceOf(PalworldConnectionError);
    await expect(client.isReachable()).resolves.toBe(false);
  });

  it('throws PalworldApiError on non-401 HTTP failures', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response('Server error', { status: 500 }));
    const client = createClient(fetchMock);

    await expect(client.save()).rejects.toBeInstanceOf(PalworldApiError);
  });
});
