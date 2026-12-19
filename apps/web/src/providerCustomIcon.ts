const MAX_REMOTE_ICON_URL_LENGTH = 2_048;
const MAX_PROVIDER_CUSTOM_ICON_LENGTH = 300_000;

const REMOTE_ICON_URL_PATTERN = /^https?:\/\/\S+$/i;
const DATA_ICON_URL_PATTERN = /^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/]+={0,2}$/i;

export function normalizeProviderCustomIcon(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed || trimmed.length > MAX_PROVIDER_CUSTOM_ICON_LENGTH) return undefined;
  if (trimmed.length <= MAX_REMOTE_ICON_URL_LENGTH && REMOTE_ICON_URL_PATTERN.test(trimmed)) {
    return trimmed;
  }
  if (DATA_ICON_URL_PATTERN.test(trimmed)) return trimmed;
  return undefined;
}
