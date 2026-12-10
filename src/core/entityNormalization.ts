function normalizedAsciiName(value: unknown): string {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export function normalizeEntityName(value: unknown): string {
  return normalizedAsciiName(value).replace(/[^a-z0-9]/g, '');
}

export function slugifyEntityName(value: unknown): string {
  return normalizedAsciiName(value).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}