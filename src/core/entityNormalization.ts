function normalizedAsciiName(value: unknown): string {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export function normalizePlayerName(value: unknown): string {
  return String(value ?? '').trim();
}

export function isTestOrPlaceholderPlayerName(value: unknown): boolean {
  const name = normalizePlayerName(value);
  return /test\d*$/i.test(name)
    || /placeholder|observer/i.test(name)
    || /^(?:ref(?:eree)?)(?:[\s_-]?\d*)?$/i.test(name);
}

export function normalizeEntityName(value: unknown): string {
  return normalizedAsciiName(value).replace(/[^a-z0-9]/g, '');
}

export function slugifyEntityName(value: unknown): string {
  return normalizedAsciiName(value).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}