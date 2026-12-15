import type { TeamSide } from '../types/Draft.ts';
import type { DraftTurnHistoryIndex } from './DraftTurnHistory.ts';
import type { DraftMacroGame, DraftTacticalEvidence } from './DraftTacticalAnalysis.ts';
import type { RosterIntelligence } from './rosterResolver.ts';

export interface SideRecord {
  games: number;
  wins: number;
}

export interface ChampionOutcomeRecord extends SideRecord {
  weightedGames: number;
  weightedWins: number;
}

export interface TeamDraftProfile {
  matches: number;
  sideRecord: Record<TeamSide, SideRecord>;
  weightedSideRecord?: Record<TeamSide, SideRecord>;
  championPicks: Record<number, number>;
  championOutcomes?: Record<number, ChampionOutcomeRecord>;
  recentChampionOutcomes?: Record<number, SideRecord>;
  championRoleGames?: Record<number, Record<string, number>>;
  /** Per-game slice of championRoleGames (gameId -> championId -> lane -> games) for window-restricted scouting tallies. */
  championRoleGamesByGame?: Record<string, Record<number, Record<string, number>>>;
  playerChampionPicks: Record<string, Record<number, number>>;
  weightedChampionPicks?: Record<number, number>;
  weightedPlayerChampionPicks?: Record<string, Record<number, number>>;
  weightedPlayerGames?: Record<string, number>;
  playerGameCounts?: Record<string, number>;
  playerNames?: Record<string, string>;
  recentChampionPicks?: Record<number, number>;
  recentPlayerChampionPicks?: Record<string, Record<number, number>>;
  recentPlayerGameCounts?: Record<string, number>;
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
  rosterIntelligence?: RosterIntelligence;
  patchMetaByChampion?: import('../core/patchMeta.ts').PatchMetaWindow;
  matchupMatrix?: import('../core/patchMeta.ts').PatchMatchupMatrix;
  teams: Record<string, TeamDraftProfile>;
}