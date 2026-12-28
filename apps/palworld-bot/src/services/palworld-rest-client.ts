export class PalworldConnectionError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'PalworldConnectionError';
  }
}

export class PalworldAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PalworldAuthError';
  }
}

export class PalworldApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'PalworldApiError';
    this.status = status;
  }
}

export interface PalworldServerInfo {
  version: string;
  servername: string;
  description: string;
  worldguid?: string;
}

export interface PalworldPlayer {
  name: string;
  accountName?: string;
  playerId?: string;
  userId?: string;
  ip?: string;
  ping?: number;
  level?: number;
  location_x?: number;
  location_y?: number;
  building_count?: number;
}

export interface PalworldMetrics {
  serverfps: number;
  currentplayernum: number;
  serverframetime: number;
  maxplayernum: number;
  uptime: number;
  days?: number;
}

export interface PalworldRestClient {
  getInfo(): Promise<PalworldServerInfo>;
  getPlayers(): Promise<PalworldPlayer[]>;
  getMetrics(): Promise<PalworldMetrics>;
  announce(message: string): Promise<void>;
  save(): Promise<void>;
  shutdown(waittimeSeconds: number, message: string): Promise<void>;
  isReachable(): Promise<boolean>;
}

export interface HttpPalworldRestClientOptions {
  host: string;
  port: number;
  adminPassword: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * HTTP client for Palworld's native dedicated server REST API using Basic Auth.
 */
export class HttpPalworldRestClient implements PalworldRestClient {
  private readonly baseUrl: string;
  private readonly authHeader: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: HttpPalworldRestClientOptions) {
    this.baseUrl = `http://${options.host}:${options.port}/v1/api`;
    const credentials = Buffer.from(`admin:${options.adminPassword}`, 'utf8').toString('base64');
    this.authHeader = `Basic ${credentials}`;
    this.timeoutMs = options.timeoutMs ?? 5_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async getInfo(): Promise<PalworldServerInfo> {
    return this.request<PalworldServerInfo>('GET', '/info');
  }

  async getPlayers(): Promise<PalworldPlayer[]> {
    const response = await this.request<{ players?: PalworldPlayer[] }>('GET', '/players');
    return response.players ?? [];
  }

  async getMetrics(): Promise<PalworldMetrics> {
    return this.request<PalworldMetrics>('GET', '/metrics');
  }

  async announce(message: string): Promise<void> {
    await this.request<void>('POST', '/announce', { message });
  }

  async save(): Promise<void> {
    await this.request<void>('POST', '/save');
  }

  async shutdown(waittimeSeconds: number, message: string): Promise<void> {
    await this.request<void>('POST', '/shutdown', {
      waittime: Math.max(1, Math.trunc(waittimeSeconds)),
      message,
    });
  }

  /**
   * Probes whether the REST API responds. Throws PalworldAuthError if credentials are wrong
   * so misconfiguration is never silently reported as "offline".
   */
  async isReachable(): Promise<boolean> {
    try {
      await this.getInfo();
      return true;
    } catch (error) {
      if (error instanceof PalworldConnectionError) {
        return false;
      }
      if (error instanceof PalworldAuthError) {
        throw error;
      }
      return false;
    }
  }

  private async request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const headers: Record<string, string> = {
      Authorization: this.authHeader,
      Accept: 'application/json',
    };

    const init: RequestInit = {
      method,
      headers,
      signal: AbortSignal.timeout(this.timeoutMs),
    };

    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }

    let response: Response;
    try {
      response = await this.fetchImpl(url, init);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new PalworldConnectionError(`Falha ao conectar na REST API do Palworld (${url}): ${reason}`, {
        cause: error,
      });
    }

    if (response.status === 401 || response.status === 403) {
      throw new PalworldAuthError(
        'Falha de autenticação na REST API do Palworld. Confira PALWORLD_ADMIN_PASSWORD e AdminPassword no PalWorldSettings.ini.',
      );
    }

    const rawText = await response.text();
    if (!response.ok) {
      throw new PalworldApiError(
        response.status,
        `REST API do Palworld retornou HTTP ${response.status} em ${path}: ${rawText || response.statusText}`,
      );
    }

    if (rawText.trim().length === 0) {
      return undefined as T;
    }

    try {
      return JSON.parse(rawText) as T;
    } catch (error) {
      throw new PalworldApiError(
        response.status,
        `Resposta JSON inválida da REST API em ${path}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
