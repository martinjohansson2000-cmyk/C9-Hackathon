import type { TeamSide } from '../types/Draft.ts';

export interface HubDraftActionSummary {
  sequenceNumber: number;
  type: 'pick' | 'ban';
  side: TeamSide;
  championId: number;
  /** Recorded champion name for catalog-missing champions (rendered as-is). */
  championName?: string;
  pickSlot?: number;
}

/** One recorded draft action as carried by a replay bundle or the scouting index. */
export interface HubDraftActionInput {
  sequenceNumber: number;
  type: 'pick' | 'ban';
  teamId: string;
  side?: string;
  championId: string | number;
  championName?: string;
  pickSlot?: number;
}

/**
 * Resolves recorded draft actions to hub summaries in exact
 * `sequenceNumber` order. Series-State bundles carry GRID UUID champion
 * ids, so the numeric Data Dragon id is recovered only from the explicit
 * recorded `championName` (never from slot order or champion metadata);
 * actions whose champion cannot be resolved by either explicit id or
 * explicit name are dropped rather than guessed. Side comes from the
 * recorded side when present, else from the action's team id matched
 * against the game's two teams.
 */
export function resolveHubDraftActions(
  actions: readonly HubDraftActionInput[],
  sides: { blueTeamId: string; redTeamId: string },
  championIdByName: ReadonlyMap<string, number>,
): HubDraftActionSummary[] {
  const sideOf = (teamId: string, side?: string): TeamSide | undefined => (
    side === 'blue' || side === 'red' ? side
      : teamId === sides.blueTeamId ? 'blue'
        : teamId === sides.redTeamId ? 'red'
          : undefined
  );
  const resolved: HubDraftActionSummary[] = [];
  for (const action of actions) {
    const side = sideOf(action.teamId, action.side);
    if (!side) continue;
    const numericId = Number(action.championId);
    const championId = Number.isSafeInteger(numericId)
      ? numericId
      : (action.championName ? championIdByName.get(action.championName.trim().toLowerCase()) : undefined);
    if (championId === undefined || !Number.isSafeInteger(championId)) continue;
    resolved.push({
      sequenceNumber: action.sequenceNumber,
      type: action.type,
      side,
      championId,
      ...(action.pickSlot !== undefined ? { pickSlot: action.pickSlot } : {}),
    });
  }
  return resolved.sort((left, right) => left.sequenceNumber - right.sequenceNumber);
}
