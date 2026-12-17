import type { TeamSide } from '../types/Draft.ts';
import { getDraftSequence } from '../core/draftCore.ts';
import type { DraftMacroGame } from './DraftTacticalAnalysis.ts';

export const LEGACY_DRAFT_TURN_INDEX_VERSION = 3 as const;
export const PREVIOUS_DRAFT_TURN_INDEX_VERSION = 4 as const;
export const DRAFT_TURN_INDEX_VERSION = 5 as const;

export interface DraftScoutingAction {
  sequenceNumber: number;
  teamId: string;
  side: TeamSide;
  type: 'pick' | 'ban';
  championId: number;
  pickSlot?: number;
}

export interface DraftScoutingItemParticipant {
  championId: number;
  hasItemData: boolean;
  itemIds: string[];
  itemNames: string[];
  source?: 'grid' | 'leaguepedia';
}

export interface DraftScoutingGame {
  seriesId: string;
  gameId: string;
  gameNumber: number;
  source?: 'grid' | 'oracles_elixir';
  team1Id?: string;
  team2Id?: string;
  team1Name?: string;
  team2Name?: string;
  event?: string;
  patch?: string;
  startedAt?: string;
  winnerTeamId?: string;
  /** Calendar season year of the game (from its start date), when known. */
  seasonYear?: number;
  /** Fearless-era flag: seasonYear >= 2025. */
  isFearlessEra?: boolean;
  /** True only when actions carry real sequential pick/ban order (not reconstructed). */
  hasExactPickOrder?: boolean;
  /** True when this game's source records at least one participant inventory snapshot. */
  hasItemData?: boolean;
  itemParticipants?: DraftScoutingItemParticipant[];
  actions: DraftScoutingAction[];
}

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
  version: typeof DRAFT_TURN_INDEX_VERSION | typeof PREVIOUS_DRAFT_TURN_INDEX_VERSION | typeof LEGACY_DRAFT_TURN_INDEX_VERSION;
  generatedAt: string;
  latestPatch?: string;
  completedGames: number;
  indexedGames: number;
  patchesByRecency: string[];
  turns: Record<string, DraftPickTurnSummary>;
  objectiveGames: DraftMacroGame[];
  scoutingGames?: DraftScoutingGame[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isCountRecord(value: unknown, integerOnly: boolean): value is Record<number, number> {
  return isRecord(value) && Object.entries(value).every(([key, count]) => {
    const championId = Number(key);
    return Number.isSafeInteger(championId) && championId > 0
      && isNonNegativeNumber(count)
      && (!integerOnly || Number.isSafeInteger(count));
  });
}

function isDraftPickTurnSummary(value: unknown): value is DraftPickTurnSummary {
  if (!isRecord(value)) return false;
  return typeof value.teamId === 'string'
    && value.teamId.length > 0
    && (value.side === 'blue' || value.side === 'red')
    && typeof value.gameNumber === 'number'
    && Number.isSafeInteger(value.gameNumber)
    && value.gameNumber >= 1
    && value.gameNumber <= 5
    && typeof value.turnIndex === 'number'
    && Number.isSafeInteger(value.turnIndex)
    && value.turnIndex >= 0
    && value.turnIndex < 20
    && typeof value.opportunities === 'number'
    && Number.isSafeInteger(value.opportunities)
    && value.opportunities >= 0
    && isNonNegativeNumber(value.weightedOpportunities)
    && isCountRecord(value.blockedChampionCounts, true)
    && isCountRecord(value.weightedBlockedChampionCounts, false)
    && isCountRecord(value.pickedChampionCounts, true)
    && isCountRecord(value.weightedPickedChampionCounts, false)
    && isCountRecord(value.unknownAvailabilityPicks, true)
    && isRecord(value.latestPickDates)
    && Object.entries(value.latestPickDates).every(([key, date]) =>
      Number.isSafeInteger(Number(key)) && Number(key) > 0
        && typeof date === 'string' && Number.isFinite(Date.parse(date)))
    && isRecord(value.patches)
    && Object.entries(value.patches).every(([key, patches]) =>
      Number.isSafeInteger(Number(key)) && Number(key) > 0
        && Array.isArray(patches) && patches.every((patch) => typeof patch === 'string'));
}

function isDraftMacroGame(value: unknown): value is DraftMacroGame {
  if (!isRecord(value)) return false;
  const isSide = (side: unknown): side is TeamSide => side === 'blue' || side === 'red';
  const validObjectives = Array.isArray(value.objectives) && value.objectives.every((objective) => {
    if (!isRecord(objective)) return false;
    return ['dragon', 'herald', 'void-grubs', 'baron', 'atakhan', 'tower'].includes(String(objective.kind))
      && typeof objective.teamId === 'string'
      && isNonNegativeNumber(objective.atSeconds)
      && (objective.playerId === undefined || typeof objective.playerId === 'string');
  });
  const validChampionLists = value.teamChampionIds === undefined || (isRecord(value.teamChampionIds)
    && Object.values(value.teamChampionIds).every((ids) => Array.isArray(ids)
      && ids.every((id) => typeof id === 'number' && Number.isSafeInteger(id) && id > 0)));

  return typeof value.gameId === 'string'
    && value.gameId.length > 0
    && typeof value.winnerTeamId === 'string'
    && value.winnerTeamId.length > 0
    && typeof value.team1Id === 'string'
    && value.team1Id.length > 0
    && isSide(value.team1Side)
    && typeof value.team2Id === 'string'
    && value.team2Id.length > 0
    && isSide(value.team2Side)
    && value.team1Side !== value.team2Side
    && isNonNegativeNumber(value.weight)
    && (value.seriesId === undefined || typeof value.seriesId === 'string')
    && (value.gameNumber === undefined || (typeof value.gameNumber === 'number' && Number.isSafeInteger(value.gameNumber)))
    && (value.startedAt === undefined || typeof value.startedAt === 'string')
    && (value.patch === undefined || typeof value.patch === 'string')
    && validObjectives
    && validChampionLists;
}

function isDraftScoutingGame(value: unknown): value is DraftScoutingGame {
  if (!isRecord(value) || !Array.isArray(value.actions)) return false;
  if (typeof value.seriesId !== 'string' || value.seriesId.length === 0
    || typeof value.gameId !== 'string' || value.gameId.length === 0
    || typeof value.gameNumber !== 'number' || !Number.isSafeInteger(value.gameNumber)
    || value.gameNumber < 1 || value.gameNumber > 5
    || (value.source !== undefined && value.source !== 'grid' && value.source !== 'oracles_elixir')
    || (value.team1Id !== undefined && typeof value.team1Id !== 'string')
    || (value.team2Id !== undefined && typeof value.team2Id !== 'string')
    || (value.team1Name !== undefined && typeof value.team1Name !== 'string')
    || (value.team2Name !== undefined && typeof value.team2Name !== 'string')
    || (value.patch !== undefined && typeof value.patch !== 'string')
    || (value.startedAt !== undefined && (typeof value.startedAt !== 'string' || !Number.isFinite(Date.parse(value.startedAt))))
    || (value.winnerTeamId !== undefined && (typeof value.winnerTeamId !== 'string' || value.winnerTeamId.length === 0))
    || (value.event !== undefined && (typeof value.event !== 'string' || value.event.length === 0))
    || (value.seasonYear !== undefined && (!Number.isSafeInteger(value.seasonYear) || (value.seasonYear as number) < 2000 || (value.seasonYear as number) > 2100))
    || (value.isFearlessEra !== undefined && typeof value.isFearlessEra !== 'boolean')
    || (value.hasExactPickOrder !== undefined && typeof value.hasExactPickOrder !== 'boolean')
    || (value.hasItemData !== undefined && typeof value.hasItemData !== 'boolean')
    || (value.itemParticipants !== undefined && (!Array.isArray(value.itemParticipants) || !value.itemParticipants.every((participant) =>
      isRecord(participant)
      && typeof participant.championId === 'number' && Number.isSafeInteger(participant.championId) && participant.championId > 0
      && typeof participant.hasItemData === 'boolean'
      && Array.isArray(participant.itemIds) && participant.itemIds.every((itemId) => typeof itemId === 'string' && itemId.length > 0)
      && Array.isArray(participant.itemNames) && participant.itemNames.every((itemName) => typeof itemName === 'string' && itemName.trim().length > 0)
      && (participant.source === undefined || participant.source === 'grid' || participant.source === 'leaguepedia'))))
    || value.actions.length !== 20) return false;

  const teamBySide = new Map<TeamSide, string>();
  const championIds = new Set<number>();
  const firstPickSide = isRecord(value.actions[6]) ? value.actions[6].side : undefined;
  if (firstPickSide !== 'blue' && firstPickSide !== 'red') return false;
  const expectedSequence = getDraftSequence(firstPickSide);
  let pickSlot = 0;
  for (const [index, action] of value.actions.entries()) {
    if (!isRecord(action)
      || action.sequenceNumber !== index + 1
      || typeof action.teamId !== 'string' || action.teamId.length === 0
      || (action.side !== 'blue' && action.side !== 'red')
      || (action.type !== 'pick' && action.type !== 'ban')
      || action.type !== expectedSequence[index].type
      || action.side !== expectedSequence[index].side
      || typeof action.championId !== 'number' || !Number.isSafeInteger(action.championId) || action.championId <= 0
      || championIds.has(action.championId)) return false;

    const mappedTeam = teamBySide.get(action.side);
    if (mappedTeam !== undefined && mappedTeam !== action.teamId) return false;
    teamBySide.set(action.side, action.teamId);
    championIds.add(action.championId);

    if (action.type === 'pick') {
      pickSlot += 1;
      if (action.pickSlot !== pickSlot) return false;
    } else if (action.pickSlot !== undefined) {
      return false;
    }
  }
  return pickSlot === 10 && teamBySide.size === 2 && new Set(teamBySide.values()).size === 2;
}

export function isDraftTurnHistoryIndex(value: unknown): value is DraftTurnHistoryIndex {
  if (!isRecord(value)) return false;
  const hasScoutingGames = Array.isArray(value.scoutingGames)
    && value.scoutingGames.every(isDraftScoutingGame)
    && new Set(value.scoutingGames.map((game) => (game as DraftScoutingGame).gameId)).size === value.scoutingGames.length;
  const validScoutingVersion = value.version === DRAFT_TURN_INDEX_VERSION
    ? hasScoutingGames
    : value.version === PREVIOUS_DRAFT_TURN_INDEX_VERSION
      ? hasScoutingGames
      : value.version === LEGACY_DRAFT_TURN_INDEX_VERSION
        && (value.scoutingGames === undefined || hasScoutingGames);

  return validScoutingVersion
    && typeof value.generatedAt === 'string'
    && Number.isFinite(Date.parse(value.generatedAt))
    && (value.latestPatch === undefined || typeof value.latestPatch === 'string')
    && typeof value.completedGames === 'number'
    && Number.isSafeInteger(value.completedGames)
    && value.completedGames >= 0
    && typeof value.indexedGames === 'number'
    && Number.isSafeInteger(value.indexedGames)
    && value.indexedGames >= 0
    && value.indexedGames <= value.completedGames
    && Array.isArray(value.patchesByRecency)
    && value.patchesByRecency.every((patch) => typeof patch === 'string')
    && isRecord(value.turns)
    && Object.entries(value.turns).every(([key, summary]) => isDraftPickTurnSummary(summary)
      && key === `${summary.teamId}:${summary.side}:${summary.gameNumber}:${summary.turnIndex}`)
    && Array.isArray(value.objectiveGames)
    && value.objectiveGames.every(isDraftMacroGame);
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