import { describe, expect, it, vi } from 'vitest';
import { formatNetworkError, sendHeartbeatPing } from './heartbeat.js';

describe('heartbeat', () => {
  it('formata Error incluindo code e cause aninhado', () => {
    const cause = Object.assign(new Error('connect ENETUNREACH 2606:4700::1:443'), {
      code: 'ENETUNREACH',
    });
    const err = new Error('fetch failed', { cause });

    expect(formatNetworkError(err)).toBe(
      'fetch failed — causa: connect ENETUNREACH 2606:4700::1:443 [ENETUNREACH]',
    );

    const direct = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
    expect(formatNetworkError(direct)).toBe('read ECONNRESET [ECONNRESET]');
  });

  it('envia ping com sucesso na primeira tentativa sem acionar retry', async () => {
    const pingFn = vi.fn().mockResolvedValue(200);

    await sendHeartbeatPing('https://hc-ping.com/test', {
      retryDelayMs: 0,
      pingFn,
    });

    expect(pingFn).toHaveBeenCalledTimes(1);
    expect(pingFn).toHaveBeenCalledWith('https://hc-ping.com/test', 10_000);
  });

  it('recupera no retry após uma falha transitória e propaga se ambas falharem', async () => {
    const recoverPing = vi
      .fn()
      .mockRejectedValueOnce(new Error('ECONNRESET'))
      .mockResolvedValueOnce(200);

    await sendHeartbeatPing('https://hc-ping.com/test', {
      retryDelayMs: 0,
      pingFn: recoverPing,
    });
    expect(recoverPing).toHaveBeenCalledTimes(2);

    const failingPing = vi
      .fn()
      .mockRejectedValueOnce(new Error('first fail'))
      .mockRejectedValueOnce(new Error('second fail'));

    await expect(
      sendHeartbeatPing('https://hc-ping.com/test', {
        retryDelayMs: 0,
        pingFn: failingPing,
      }),
    ).rejects.toThrow('second fail');
    expect(failingPing).toHaveBeenCalledTimes(2);
  });
});
