import { isGameReplayBundle, type GameReplayBundle } from '../domain/replay/ReplayBundle.ts';

export type ReplayBundleLoadResult =
  | { status: 'ready'; bundle: GameReplayBundle }
  | { status: 'unavailable'; reason: 'missing' | 'unreachable' | 'invalid' };

/**
 * Loads one normalized replay bundle over HTTP. Every failure mode —
 * missing bundle (404), unreachable/network/HTTP errors, malformed JSON,
 * schema-invalid payloads, and series/game identity mismatches — resolves
 * to a clean `unavailable` result instead of throwing. There is deliberately
 * no static-fixture fallback: an unavailable bundle stays unavailable.
 * The dual-path lookup (public export first, private `.draft-lab` bundles in
 * dev/preview middleware) is handled by the server serving `basePath`.
 */
export async function loadReplayBundle({
  seriesId,
  gameId,
  basePath = '/grid-data',
  fetchImpl = globalThis.fetch,
}: {
  seriesId: string;
  gameId: string;
  basePath?: string;
  fetchImpl?: typeof fetch;
}): Promise<ReplayBundleLoadResult> {
  let response: Response;
  try {
    response = await fetchImpl(`${basePath}/replays/${encodeURIComponent(gameId)}.json`);
  } catch {
    return { status: 'unavailable', reason: 'unreachable' };
  }
  if (response.status === 404) return { status: 'unavailable', reason: 'missing' };
  if (!response.ok) return { status: 'unavailable', reason: 'unreachable' };
  let bundle: unknown;
  try {
    bundle = await response.json();
  } catch {
    return { status: 'unavailable', reason: 'invalid' };
  }
  if (!isGameReplayBundle(bundle) || bundle.seriesId !== seriesId || bundle.gameId !== gameId) {
    return { status: 'unavailable', reason: 'invalid' };
  }
  return { status: 'ready', bundle };
}
