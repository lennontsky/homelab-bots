import http from 'node:http';
import https from 'node:https';

const REDIRECT_STATUS_CODES = new Set([301, 302, 307, 308]);

type ErrorWithCauseAndCode = Error & {
  code?: unknown;
  cause?: unknown;
};

/**
 * Formata erros de rede incluindo `code` e `cause` aninhado para evitar logs opacos como "fetch failed".
 */
export function formatNetworkError(err: unknown): string {
  if (!(err instanceof Error)) {
    return String(err);
  }

  const parts: string[] = [];
  const typed = err as ErrorWithCauseAndCode;
  const ownCode = typeof typed.code === 'string' && typed.code ? typed.code : null;
  parts.push(ownCode ? `${err.message} [${ownCode}]` : err.message);

  if (typed.cause instanceof Error) {
    const cause = typed.cause as ErrorWithCauseAndCode;
    const causeCode = typeof cause.code === 'string' && cause.code ? cause.code : null;
    parts.push(`causa: ${causeCode ? `${cause.message} [${causeCode}]` : cause.message}`);
  } else if (typed.cause !== undefined) {
    parts.push(`causa: ${String(typed.cause)}`);
  }

  return parts.join(' — ');
}

/**
 * Executa GET HTTP/HTTPS forçando IPv4 (`family: 4`) e conexão limpa (`agent: false`, `Connection: close`).
 */
export function pingUrlIpv4(
  url: string,
  timeoutMs = 10_000,
  redirectsLeft = 2,
): Promise<number> {
  return new Promise((resolve, reject) => {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch (err) {
      reject(err);
      return;
    }

    const transport = parsed.protocol === 'http:' ? http : parsed.protocol === 'https:' ? https : null;
    if (!transport) {
      reject(new Error(`Protocolo não suportado no heartbeat: ${parsed.protocol}`));
      return;
    }

    let settled = false;
    const finishResolve = (status: number) => {
      if (settled) return;
      settled = true;
      resolve(status);
    };
    const finishReject = (err: Error) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    const req = transport.request(
      parsed,
      {
        method: 'GET',
        family: 4,
        agent: false,
        timeout: timeoutMs,
        headers: {
          Connection: 'close',
          'User-Agent': 'homelab-bot/1.0',
        },
      },
      (res) => {
        res.resume();
        const statusCode = res.statusCode ?? 0;

        if (
          REDIRECT_STATUS_CODES.has(statusCode) &&
          typeof res.headers.location === 'string' &&
          redirectsLeft > 0
        ) {
          const nextUrl = new URL(res.headers.location, parsed).toString();
          pingUrlIpv4(nextUrl, timeoutMs, redirectsLeft - 1).then(finishResolve, finishReject);
          return;
        }

        if (statusCode >= 200 && statusCode < 300) {
          finishResolve(statusCode);
        } else {
          finishReject(new Error(`HTTP ${statusCode}`));
        }
      },
    );

    req.on('timeout', () => {
      req.destroy(new Error(`timeout após ${timeoutMs}ms`));
    });

    req.on('error', (err) => {
      finishReject(err instanceof Error ? err : new Error(String(err)));
    });

    req.end();
  });
}

export type SendHeartbeatOptions = {
  timeoutMs?: number;
  retryDelayMs?: number;
  pingFn?: (url: string, timeoutMs: number) => Promise<number>;
};

/**
 * Envia o ping de heartbeat com 1 retry rápido em caso de falha transitória.
 */
export async function sendHeartbeatPing(
  url: string,
  options: SendHeartbeatOptions = {},
): Promise<void> {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const retryDelayMs = options.retryDelayMs ?? 2_000;
  const pingFn = options.pingFn ?? ((targetUrl, ms) => pingUrlIpv4(targetUrl, ms));

  try {
    await pingFn(url, timeoutMs);
  } catch {
    if (retryDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    }
    await pingFn(url, timeoutMs);
  }
}
