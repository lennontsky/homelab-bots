export type ServiceCriticality = 'critical' | 'important' | 'secondary';

const CONTAINER_CRITICALITY: Record<string, ServiceCriticality> = {
  finance_tracker_app: 'critical',
  homelab_postgres: 'critical',
  vaultwarden: 'critical',
  vaultwarden_proxy: 'critical',
  health_tracker_app: 'critical',
  health_tracker_db: 'critical',
  health_tracker_proxy: 'critical',
  immich_server: 'critical',
  immich_postgres: 'critical',

  homelab_bot: 'important',
  homelab_docker_proxy: 'important',
  immich_redis: 'important',
  homeassistant: 'important',
  homepage: 'important',
  homepage_proxy: 'important',
  'rustdesk-hbbs': 'important',
  'rustdesk-hbbr': 'important',

  immich_machine_learning: 'secondary',
  jellyfin: 'secondary',
  'tab-finder': 'secondary',
};

const EPHEMERAL_IMAGE_PREFIXES = ['python:3-alpine', 'alpine:latest', 'alpine:'];

/**
 * Retorna a criticidade configurada para um container do homelab.
 */
export function getContainerCriticality(name: string): ServiceCriticality {
  return CONTAINER_CRITICALITY[name] ?? 'important';
}

/**
 * Indica se o container é efêmero (ex.: snapshots do backup às 03:00 ou buildx) e deve ser ignorado nos alertas.
 */
export function isIgnoredEphemeralContainer(image: string, name: string): boolean {
  const normalizedImage = image.trim().toLowerCase();
  const normalizedName = name.trim().toLowerCase();

  if (normalizedName.startsWith('buildx_buildkit')) {
    return true;
  }

  if (normalizedImage === 'alpine') {
    return true;
  }

  return EPHEMERAL_IMAGE_PREFIXES.some((prefix) => normalizedImage.startsWith(prefix));
}

/**
 * Define se um alerta desse nível de criticidade deve mencionar o usuário primário no Discord.
 */
export function shouldMentionOnAlert(criticality: ServiceCriticality): boolean {
  return criticality === 'critical';
}
