import type { DraftState, TeamSide } from '../types/Draft.ts';

export interface LiveDraftPreview {
  championId: number;
  actionType: 'pick' | 'ban';
  side: TeamSide;
  availableChampionCount: number;
  phaseTwoAlertChampionIds: number[];
}

/**
 * Computes what a hypothetical pick/ban would leave behind without touching
 * draft state: pool pruning, and which Phase-2 ban alerts would still be
 * open afterwards (counter-protection alerts whose paired lock is secured by
 * the previewed pick included).
 */
export function buildLiveDraftPreview(
  state: DraftState,
  championId: number,
  availableChampionTotal: number,
  banCandidates: ReadonlyArray<{ banChampionId: number; banType: string; pairedTargetChampionId?: number }> = [],
): LiveDraftPreview {
  const actionType: 'pick' | 'ban' = state.phase === 'ban' ? 'ban' : 'pick';
  const taken = new Set([
    ...state.bans.blue, ...state.bans.red,
    ...state.picks.blue.map((pick) => pick.championId),
    ...state.picks.red.map((pick) => pick.championId),
    championId,
  ]);
  const locked = new Set(state.picks[state.userSide].map((pick) => pick.championId));
  if (actionType === 'pick') locked.add(championId);
  const phaseTwoAlertChampionIds = banCandidates
    .filter((entry) => !taken.has(entry.banChampionId)
      && (entry.banType !== 'COUNTER_PROTECTION' || !entry.pairedTargetChampionId || locked.has(entry.pairedTargetChampionId)))
    .map((entry) => entry.banChampionId);
  return {
    championId,
    actionType,
    side: state.userSide,
    availableChampionCount: Math.max(0, availableChampionTotal - taken.size),
    phaseTwoAlertChampionIds,
  };
}
