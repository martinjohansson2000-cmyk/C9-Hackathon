export interface CanonicalGameIdentity {
  gameId?: string | null;
  seriesId?: string | null;
  gameNumber?: number | string | null;
  startedAt?: string | null;
}

/**
 * Canonical identity for a confirmed pro game across ingestion, hub, and
 * scouting surfaces. Prefers the GRID game id; falls back to
 * series + game number + start time so id-less rows still dedupe
 * deterministically instead of collapsing into one another.
 */
export function canonicalGameKey(game: CanonicalGameIdentity, occurrenceIndex = 0): string {
  const gameId = typeof game.gameId === 'string' ? game.gameId.trim() : '';
  if (gameId) return `id:${gameId}`;
  const seriesId = String(game.seriesId ?? '').trim();
  const gameNumber = String(game.gameNumber ?? '').trim();
  const startedAt = String(game.startedAt ?? '').trim();
  if (seriesId || gameNumber || startedAt) return `fallback:${seriesId}:${gameNumber}:${startedAt}`;
  return `row:${occurrenceIndex}`;
}

/** Cross-source identity: same calendar date, same two teams, same game number. */
export function crossSourceGameKey(game: {
  startedAt?: string | null;
  teamNames?: readonly (string | null | undefined)[];
  gameNumber?: number | string | null;
}): string {
  const date = String(game.startedAt ?? '').slice(0, 10);
  const teams = (game.teamNames ?? [])
    .map((name) => String(name ?? '').toLowerCase().replace(/[^a-z0-9]/g, ''))
    .filter(Boolean)
    .sort()
    .join('|');
  return `${date}|${teams}|${Number(game.gameNumber) || ''}`;
}

/** Normalized champion-name key for cross-source name resolution (apostrophes/spacing ignored). */
export function normalizeChampionNameKey(name: string | null | undefined): string {
  return String(name ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Stable negative placeholder id for champions missing from the catalog (never collides with real ids). */
export function fallbackChampionIdForName(name: string | null | undefined): number {
  const key = normalizeChampionNameKey(name) || 'unknown';
  let hash = 5381;
  for (const ch of key) hash = ((hash * 33) ^ ch.codePointAt(0)!) >>> 0;
  return -(hash % 900000 + 1);
}

/** Parse a possibly-blank numeric CSV cell; blank/non-finite becomes null (rendered as —). */
export function parseNullableNumber(value: string | null | undefined): number | null {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** First occurrence wins for each canonical game key. */
export function dedupeGamesByCanonicalKey<T extends CanonicalGameIdentity>(games: readonly T[]): T[] {
  const seen = new Set<string>();
  const deduped: T[] = [];
  games.forEach((game, index) => {
    const key = canonicalGameKey(game, index);
    if (seen.has(key)) return;
    seen.add(key);
    deduped.push(game);
  });
  return deduped;
}
