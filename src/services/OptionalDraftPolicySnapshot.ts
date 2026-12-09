import { POLICY_FEATURE_COUNT } from '../core/draftCore.ts';
import type { DraftPolicySnapshot } from '../core/draftCore.ts';

export interface OptionalDraftPolicySnapshotLoadResult {
  snapshot?: DraftPolicySnapshot;
  status: 'ready' | 'unavailable' | 'invalid';
  reason: string;
}

export function isDraftPolicySnapshot(value: unknown, championIds: number[]): value is DraftPolicySnapshot {
  if (!value || typeof value !== 'object') return false;
  const snapshot = value as DraftPolicySnapshot;
  const catalogIds = new Set(championIds);
  const snapshotIds = Array.isArray(snapshot.ids) ? snapshot.ids : [];

  return snapshot.schemaVersion === 1
    && typeof snapshot.cutoffDate === 'string'
    && Number.isFinite(Date.parse(snapshot.cutoffDate))
    && Number.isInteger(snapshot.cutoffDay)
    && typeof snapshot.latestPatch === 'string'
    && snapshotIds.length === championIds.length
    && new Set(snapshotIds).size === snapshotIds.length
    && snapshotIds.every((id) => Number.isInteger(id) && catalogIds.has(id))
    && snapshot.roles !== null
    && typeof snapshot.roles === 'object'
    && snapshotIds.every((id) => Array.isArray(snapshot.roles[id]) && snapshot.roles[id].every((role) => typeof role === 'string'))
    && Array.isArray(snapshot.weights)
    && snapshot.weights.length === 2 * POLICY_FEATURE_COUNT + 25 * snapshotIds.length
    && snapshot.weights.every(Number.isFinite)
    && snapshot.counts !== null
    && typeof snapshot.counts === 'object'
    && Object.values(snapshot.counts).every((count) => Number.isFinite(count) && count >= 0)
    && Array.isArray(snapshot.teams)
    && snapshot.teams.every((team) => typeof team === 'string')
    && Array.isArray(snapshot.players)
    && snapshot.players.every((player) => typeof player === 'string');
}

export async function loadOptionalDraftPolicySnapshot(
  championIds: number[],
  path = '/grid-data/draft-policy.json',
  fetcher: typeof fetch = fetch,
): Promise<OptionalDraftPolicySnapshotLoadResult> {
  try {
    const response = await fetcher(path);
    if (!response.ok) {
      return { status: 'unavailable', reason: 'No publicly deployed historical draft-policy snapshot is available.' };
    }
    const value: unknown = await response.json();
    if (!isDraftPolicySnapshot(value, championIds)) {
      return { status: 'invalid', reason: 'The historical draft-policy snapshot does not match the current champion catalog or schema.' };
    }
    return {
      status: 'ready',
      snapshot: value,
      reason: 'Historical policy snapshot loaded for likely-opponent replies; its relative shares are not calibrated choice odds.',
    };
  } catch {
    return { status: 'unavailable', reason: 'No publicly deployed historical draft-policy snapshot is available.' };
  }
}