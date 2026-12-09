import type { TeamSide } from '../types/Draft.ts';
import type { DraftTurnHistoryIndex } from './DraftTurnHistory.ts';
import type { DraftMacroGame, DraftTacticalEvidence } from './DraftTacticalAnalysis.ts';

export interface SideRecord {
  games: number;
  wins: number;
}

export interface TeamDraftProfile {
  matches: number;
  sideRecord: Record<TeamSide, SideRecord>;
  championPicks: Record<number, number>;
  playerChampionPicks: Record<string, Record<number, number>>;
  weightedChampionPicks?: Record<number, number>;
  weightedPlayerChampionPicks?: Record<string, Record<number, number>>;
  weightedPlayerGames?: Record<string, number>;
  playerGameCounts?: Record<string, number>;
  playerNames?: Record<string, string>;
  recentChampionPicks?: Record<number, number>;
  recentPlayerChampionPicks?: Record<string, Record<number, number>>;
  recentGames?: number;
  latestPatch?: string;
  latestPlayedAt?: string;
}

export interface DraftInsights {
  games: number;
  observations?: number;
  weightedObservations?: number;
  currentPatch?: string;
  currentPatchPickCounts?: Record<number, number>;
  currentPatchObservations?: number;
  dateRange?: { first: string; last: string };
  patchGames?: Record<string, number>;
  championPickCounts: Record<number, number>;
  weightedChampionPickCounts?: Record<number, number>;
  draftTurnIndex?: DraftTurnHistoryIndex;
  draftTacticalEvidence?: DraftTacticalEvidence;
  macroGames?: DraftMacroGame[];
  teams: Record<string, TeamDraftProfile>;
}