import type { TeamSide } from '../types/Draft.ts';

export interface DraftPickTurnSummary {
  teamId: string;
  side: TeamSide;
  gameNumber: number;
  turnIndex: number;
  opportunities: number;
  weightedOpportunities: number;
  blockedChampionCounts: Record<number, number>;
  weightedBlockedChampionCounts: Record<number, number>;
  pickedChampionCounts: Record<number, number>;
  weightedPickedChampionCounts: Record<number, number>;
  unknownAvailabilityPicks: Record<number, number>;
  latestPickDates: Record<number, string>;
  patches: Record<number, string[]>;
}

export interface DraftTurnHistoryIndex {
  version: 2;
  generatedAt: string;
  latestPatch?: string;
  completedGames?: number;
  indexedGames?: number;
  patchesByRecency: string[];
  turns: Record<string, DraftPickTurnSummary>;
}

export interface DraftPickEvidence {
  opportunities: number;
  picks: number;
  weightedOpportunities: number;
  weightedPicks: number;
  unknownAvailabilityPicks: number;
  latestDate?: string;
  patches: string[];
}

export type DraftPickEvidenceMap = Record<string, Record<number, DraftPickEvidence>>;

const AGE_HALF_LIFE_DAYS = 45;
const DAY_MS = 86_400_000;

export function getDraftTurnEvidenceKey(teamId: string, side: TeamSide, turnIndex: number, gameNumber: number) {
  return `${teamId}:${side}:${gameNumber}:${turnIndex}`;
}

export function buildDraftPickEvidence(
  index: DraftTurnHistoryIndex | undefined,
  teamIds: Partial<Record<TeamSide, string>>,
  gameNumber: number,
  championIds: number[],
  referenceTime = Date.now(),
): DraftPickEvidenceMap {
  const result: DraftPickEvidenceMap = {};
  if (!index) return result;

  const championIdSet = new Set(championIds);
  const generatedAt = Date.parse(index.generatedAt);
  const laterAgeWeight = Number.isFinite(generatedAt)
    ? Math.pow(0.5, Math.max(0, (referenceTime - generatedAt) / DAY_MS) / AGE_HALF_LIFE_DAYS)
    : 1;

  for (const side of ['blue', 'red'] as const) {
    const teamId = teamIds[side];
    if (!teamId) continue;
    for (let turnIndex = 0; turnIndex < 20; turnIndex += 1) {
      const key = getDraftTurnEvidenceKey(teamId, side, turnIndex, gameNumber);
      const summary = index.turns[key];
      if (!summary) continue;
      const turnEvidence = result[key] || (result[key] = {});

      for (const championId of championIdSet) {
        const opportunities = Math.max(0, summary.opportunities - (summary.blockedChampionCounts[championId] || 0));
        const weightedOpportunities = Math.max(0, summary.weightedOpportunities - (summary.weightedBlockedChampionCounts[championId] || 0)) * laterAgeWeight;
        turnEvidence[championId] = {
          opportunities,
          picks: summary.pickedChampionCounts[championId] || 0,
          weightedOpportunities,
          weightedPicks: (summary.weightedPickedChampionCounts[championId] || 0) * laterAgeWeight,
          unknownAvailabilityPicks: summary.unknownAvailabilityPicks[championId] || 0,
          latestDate: summary.latestPickDates[championId],
          patches: summary.patches[championId] || [],
        };
      }
    }
  }

  return result;
}

export function getDraftPickSignal(evidence?: DraftPickEvidence) {
  return evidence && evidence.weightedOpportunities > 0
    ? evidence.weightedPicks / (evidence.weightedOpportunities + 2)
    : 0;
}

export function describeDraftPickEvidence(
  evidence: DraftPickEvidence | undefined,
  teamName: string,
  championName: string,
  gameNumber: number,
): string | undefined {
  if (!evidence) return undefined;
  if (evidence.opportunities > 0) {
    const sample = `In comparable Game ${gameNumber} drafts, ${teamName} chose ${championName} ${evidence.picks} of ${evidence.opportunities} times at this pick when it had not already been picked or banned`;
    const date = evidence.latestDate ? `; the latest example was ${evidence.latestDate.slice(0, 10)}` : '';
    return `${sample}${date}. That shows observed priority, not a verified legal opportunity or a winning matchup.`;
  }
  if (evidence.unknownAvailabilityPicks > 0) {
    return `${teamName} picked ${championName} at this slot in ${evidence.unknownAvailabilityPicks} Game ${gameNumber} draft${evidence.unknownAvailabilityPicks === 1 ? '' : 's'}, but prior-game Fearless availability is not verified, so there is no reliable opportunity rate.`;
  }
  return undefined;
}