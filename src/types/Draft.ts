import { Champion } from './Champion';

export type GameNumber = 1 | 2 | 3 | 4 | 5;
export type TeamSide = 'blue' | 'red';
export type DraftPhase = 'setup' | 'ban' | 'pick' | 'complete';
export type SeriesLength = 1 | 3 | 5;
export type SeriesGameStatus = 'pending' | 'drafting' | 'complete';

export interface DraftPick {
  order: number;
  championId: number;
  slot: number;
}

export interface DraftState {
  draftSchemaVersion?: number;
  gameNumber: GameNumber;
  phase: DraftPhase;
  side: TeamSide;
  userSide: TeamSide;
  firstSide: TeamSide;
  firstSideKnown?: boolean;
  bans: { blue: number[]; red: number[] };
  picks: {
    blue: DraftPick[];
    red: DraftPick[];
  };
  fearlessPool: number[] | null;
  history: DraftAction[];
  redoStack: DraftAction[];
  slotHistory: DraftSlotSwap[];
  slotRedoStack: DraftSlotSwap[];
  currentBanIndex: number;
  currentPickIndex: number;
}

export interface SeriesTeamAssignment {
  id: string;
  name: string;
  region: string;
}

export interface SeriesGameTeamSides {
  blue: SeriesTeamAssignment;
  red: SeriesTeamAssignment;
}

export interface SeriesGameState extends Omit<DraftState, 'userSide' | 'firstSide'> {
  index: number;
  firstPickSide: TeamSide;
  status: SeriesGameStatus;
  winner?: TeamSide;
  /** Per-game team-to-side assignment (next game only); defaults to setup teams. */
  teamSides?: SeriesGameTeamSides;
  /** User-adjusted champion roles for a completed draft, keyed by canonical role per side. */
  completedRoleAssignments?: Record<TeamSide, Record<string, number | null>>;
}

export interface DraftSlotSwap {
  side: TeamSide;
  firstSlot: number;
  secondSlot: number;
}

export interface DraftAction {
  type: 'pick' | 'ban';
  side: TeamSide;
  championId: number;
  slot?: number;
  timestamp: number;
}

export interface BanOrderEntry {
  side: TeamSide;
  count: number;
}

export interface PickOrderEntry {
  side: TeamSide;
  count: number;
}

export interface SelectedTeam {
  teamId: string;
  name?: string;
  region?: string;
  logoUrl?: string;
  lastSeen?: string;
  players?: SelectedPlayer[];
}

export interface SelectedPlayer {
  playerId: string;
  name: string;
  role: string;
}

export interface GridDraftLoadContext {
  blueTeam: SelectedTeam;
  redTeam: SelectedTeam;
  firstSide?: TeamSide;
  firstSideKnown?: boolean;
}

export interface CompletedSeriesGame {
  matchupId: string;
  gameNumber: GameNumber;
  picks: number[];
  sidePicks?: { blue: number[]; red: number[] };
  teamNames?: { blue: string; red: string };
}

export interface GridTeam {
  teamId: string;
  name: string;
  region: string;
  logoUrl?: string;
  lastSeen?: string;
}

export interface DraftStoreState extends DraftState {
  seriesLength: SeriesLength;
  seriesFirstSide: TeamSide;
  activeGameIndex: number;
  games: SeriesGameState[];
  champions: Champion[];
  searchQuery: string;
  selectedChampion: number | null;
  blueTeam: SelectedTeam | null;
  redTeam: SelectedTeam | null;
  teams: GridTeam[];
  completedSeriesGames: CompletedSeriesGame[];
}
