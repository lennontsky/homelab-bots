export type ContainerHealthStatus = 'healthy' | 'unhealthy' | 'starting' | 'none';

export type ContainerSummary = {
  id: string;
  name: string;
  image: string;
  state: string;
  status: string;
  health: ContainerHealthStatus;
};

export type ContainerInspect = {
  id: string;
  name: string;
  image: string;
  running: boolean;
  status: string;
  health: ContainerHealthStatus;
  exitCode: number;
  oomKilled: boolean;
  restartCount: number;
  restartPolicy: string;
  startedAt: string | null;
  finishedAt: string | null;
};

export type DockerContainerEvent = {
  action: string;
  containerId: string;
  containerName: string;
  image: string;
  exitCode: number | null;
  healthStatus: string | null;
  time: number;
};

const ANSI_ESCAPE_RE = /\u001b\[[0-9;]*[a-zA-Z]/g;

function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPE_RE, '');
}

function parseHealthFromStatusText(statusText: string): ContainerHealthStatus {
  const lower = statusText.toLowerCase();
  if (lower.includes('(unhealthy)')) return 'unhealthy';
  if (lower.includes('(healthy)')) return 'healthy';
  if (lower.includes('(health: starting)') || lower.includes('(starting)')) return 'starting';
  return 'none';
}

function normalizeContainerName(rawName: string | undefined): string {
  if (!rawName) return 'unknown';
  return rawName.startsWith('/') ? rawName.slice(1) : rawName;
}

/**
 * Decodifica stream multiplexado de logs do Docker Engine (cabeçalho de 8 bytes por frame)
 * ou faz fallback limpo para texto UTF-8 direto (ex.: containers com TTY habilitado).
 */
export function demuxDockerLogStream(raw: Uint8Array): string {
  if (raw.length === 0) return '';

  const decoder = new TextDecoder('utf-8');
  const chunks: string[] = [];
  let offset = 0;
  let validFrames = 0;

  while (offset + 8 <= raw.length) {
    const streamType = raw[offset];
    const b1 = raw[offset + 1];
    const b2 = raw[offset + 2];
    const b3 = raw[offset + 3];

    if (
      (streamType !== 0 && streamType !== 1 && streamType !== 2) ||
      b1 !== 0 ||
      b2 !== 0 ||
      b3 !== 0
    ) {
      if (validFrames === 0) {
        return stripAnsi(decoder.decode(raw));
      }
      chunks.push(decoder.decode(raw.subarray(offset)));
      return stripAnsi(chunks.join(''));
    }

    const view = new DataView(raw.buffer, raw.byteOffset + offset + 4, 4);
    const frameSize = view.getUint32(0, false);
    const payloadStart = offset + 8;
    const payloadEnd = payloadStart + frameSize;

    if (payloadEnd > raw.length) {
      if (validFrames === 0) {
        return stripAnsi(decoder.decode(raw));
      }
      chunks.push(decoder.decode(raw.subarray(payloadStart)));
      break;
    }

    chunks.push(decoder.decode(raw.subarray(payloadStart, payloadEnd)));
    validFrames += 1;
    offset = payloadEnd;
  }

  if (offset < raw.length) {
    chunks.push(decoder.decode(raw.subarray(offset)));
  }

  return stripAnsi(chunks.join(''));
}

type RawContainerJson = {
  Id?: string;
  Names?: string[];
  Image?: string;
  State?: string;
  Status?: string;
};

type RawInspectJson = {
  Id?: string;
  Name?: string;
  Config?: { Image?: string };
  State?: {
    Status?: string;
    Running?: boolean;
    OOMKilled?: boolean;
    ExitCode?: number;
    StartedAt?: string;
    FinishedAt?: string;
    Health?: { Status?: string };
  };
  RestartCount?: number;
  HostConfig?: {
    RestartPolicy?: { Name?: string };
  };
};

type RawEventJson = {
  Type?: string;
  Action?: string;
  id?: string;
  time?: number;
  Actor?: {
    ID?: string;
    Attributes?: Record<string, string>;
  };
};

/**
 * Cliente HTTP somente leitura para a API do Docker via docker-socket-proxy.
 */
export class DockerClient {
  private readonly baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  private async fetchJson<T>(path: string, timeoutMs = 8_000): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Docker API ${res.status} em ${path}: ${body.slice(0, 200)}`);
    }

    return (await res.json()) as T;
  }

  /**
   * Verifica se o proxy Docker está respondendo ao endpoint /_ping.
   */
  async ping(): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/_ping`, {
        signal: AbortSignal.timeout(5_000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  /**
   * Lista containers Docker (ativos e, opcionalmente, parados).
   */
  async listContainers(all = true): Promise<ContainerSummary[]> {
    const data = await this.fetchJson<RawContainerJson[]>(
      `/containers/json?all=${all ? 'true' : 'false'}`,
    );

    return data.map((item) => {
      const status = item.Status ?? '';
      return {
        id: item.Id ?? '',
        name: normalizeContainerName(item.Names?.[0]),
        image: item.Image ?? '',
        state: (item.State ?? 'unknown').toLowerCase(),
        status,
        health: parseHealthFromStatusText(status),
      };
    });
  }

  /**
   * Inspeciona detalhes de estado, ExitCode, OOMKilled e RestartCount de um container.
   */
  async inspectContainer(idOrName: string): Promise<ContainerInspect> {
    const raw = await this.fetchJson<RawInspectJson>(
      `/containers/${encodeURIComponent(idOrName)}/json`,
    );

    const rawHealth = raw.State?.Health?.Status?.toLowerCase();
    let health: ContainerHealthStatus = 'none';
    if (rawHealth === 'healthy' || rawHealth === 'unhealthy' || rawHealth === 'starting') {
      health = rawHealth;
    }

    return {
      id: raw.Id ?? idOrName,
      name: normalizeContainerName(raw.Name),
      image: raw.Config?.Image ?? '',
      running: Boolean(raw.State?.Running),
      status: (raw.State?.Status ?? 'unknown').toLowerCase(),
      health,
      exitCode: raw.State?.ExitCode ?? 0,
      oomKilled: Boolean(raw.State?.OOMKilled),
      restartCount: raw.RestartCount ?? 0,
      restartPolicy: raw.HostConfig?.RestartPolicy?.Name ?? '',
      startedAt: raw.State?.StartedAt ?? null,
      finishedAt: raw.State?.FinishedAt ?? null,
    };
  }

  /**
   * Obtém as últimas linhas de log (stdout + stderr) de um container.
   */
  async getContainerLogs(idOrName: string, tail = 35): Promise<string> {
    const clampedTail = Math.min(Math.max(1, Math.floor(tail)), 200);
    const res = await fetch(
      `${this.baseUrl}/containers/${encodeURIComponent(idOrName)}/logs?stdout=true&stderr=true&tail=${clampedTail}&timestamps=true`,
      { signal: AbortSignal.timeout(10_000) },
    );

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Falha ao buscar logs (${res.status}): ${body.slice(0, 200)}`);
    }

    const buffer = await res.arrayBuffer();
    return demuxDockerLogStream(new Uint8Array(buffer)).trim();
  }

  /**
   * Abre um stream contínuo de eventos de containers Docker via NDJSON.
   */
  async streamContainerEvents(
    onEvent: (event: DockerContainerEvent) => void,
    signal: AbortSignal,
  ): Promise<void> {
    const filters = encodeURIComponent(JSON.stringify({ type: ['container'] }));
    const res = await fetch(`${this.baseUrl}/events?filters=${filters}`, { signal });

    if (!res.ok || !res.body) {
      throw new Error(`Falha ao abrir stream de eventos Docker (${res.status})`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    try {
      while (!signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        if (!value) continue;

        buffer += decoder.decode(value, { stream: true });
        let newlineIdx = buffer.indexOf('\n');

        while (newlineIdx !== -1) {
          const line = buffer.slice(0, newlineIdx).trim();
          buffer = buffer.slice(newlineIdx + 1);

          if (line.length > 0) {
            try {
              const parsed = JSON.parse(line) as RawEventJson;
              const event = parseRawContainerEvent(parsed);
              if (event) {
                onEvent(event);
              }
            } catch {
              // Ignora linha malformada sem derrubar o stream
            }
          }

          newlineIdx = buffer.indexOf('\n');
        }
      }
    } finally {
      reader.releaseLock();
    }
  }
}

const RELEVANT_ACTIONS = new Set([
  'die',
  'oom',
  'start',
  'health_status',
  'health_status: unhealthy',
  'health_status: healthy',
]);

function parseRawContainerEvent(raw: RawEventJson): DockerContainerEvent | null {
  if (raw.Type !== 'container' || !raw.Action) return null;

  const action = raw.Action;
  const isHealthAction = action.startsWith('health_status');
  if (!RELEVANT_ACTIONS.has(action) && !isHealthAction) {
    return null;
  }

  const attrs = raw.Actor?.Attributes ?? {};
  const exitCodeRaw = attrs.exitCode;
  const exitCode =
    exitCodeRaw !== undefined && exitCodeRaw !== '' && !Number.isNaN(Number(exitCodeRaw))
      ? Number(exitCodeRaw)
      : null;

  let healthStatus: string | null = attrs.health_status ?? null;
  if (!healthStatus && action.startsWith('health_status:')) {
    healthStatus = action.slice('health_status:'.length).trim();
  }

  return {
    action,
    containerId: raw.Actor?.ID ?? raw.id ?? '',
    containerName: normalizeContainerName(attrs.name),
    image: attrs.image ?? '',
    exitCode,
    healthStatus,
    time: raw.time ?? Math.floor(Date.now() / 1000),
  };
}
