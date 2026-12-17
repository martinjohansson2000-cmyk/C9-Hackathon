export interface MatchParticipant {
  summonerName: string;
  championId: number;
  role: string;
  team: 'blue' | 'red';
}

export interface MatchBan {
  championId: number;
  team: 'blue' | 'red';
  pickTurn: number;
}

export interface MatchPick {
  championId: number;
  team: 'blue' | 'red';
  pickTurn: number;
}

export interface MatchData {
  matchId: string;
  gameNumber: number;
  patch: string;
  region: string;
  tier: string;
  teams: {
    blue: string;
    red: string;
  };
  participants: MatchParticipant[];
  bans: MatchBan[];
  picks: MatchPick[];
  winner: 'blue' | 'red';
  duration: number;
  timestamp: number;
}

export interface ImportedMatchData {
  matches: MatchData[];
  source: string;
  importDate: string;
  quarantinedRecords?: Array<{ index: number; issues: string[] }>;
}

export interface GridSeries {
  seriesId: string;
  event: string;
  stage: string;
  scheduledStart: string;
  teams: string;
  file: string;
  tier?: 'tier1' | 'tier2_plus';
}

export interface GridGame {
  seriesId: string;
  gameId: string;
  riotMatchId?: string;
  gameNumber: number;
  map: string;
  patch: string;
  startedAt: string;
  finished: boolean;
  winnerTeamId: string;
  team1Id: string;
  team1Name: string;
  team1Side: 'blue' | 'red';
  team1Score: number;
  team2Id: string;
  team2Name: string;
  team2Side: 'blue' | 'red';
  team2Score: number;
}

export interface GridDraft {
  seriesId: string;
  gameNumber: number;
  bluePicks: { championId: number; playerName: string; gridId: string }[];
  redPicks: { championId: number; playerName: string; gridId: string }[];
  blueBans: number[];
  redBans: number[];
}

export interface GridDraftRosterPick {
  championId: number;
  /** Recorded champion name when the champion has no catalog entry (negative fallback id). */
  championName?: string;
  playerId: string;
  playerName: string;
  role: string;
  /** Verified GRID Central Data profile roles (non-match provenance; never a per-game lane assignment by itself). */
  profileRoles?: string[];
  /** Curated manual role override (human-verified file; never presented as GRID API data). */
  manualRoles?: string[];
}

export interface GridDraftLineup {
  blue: GridDraftRosterPick[];
  red: GridDraftRosterPick[];
}

export interface RecordedGameItemBuild {
  itemNames: string[];
  source: 'grid-inventory' | 'leaguepedia-cargo';
}

/** Per-player stats for an imported Oracle's Elixir game (null = not recorded). */
export interface OraclesPlayerGameStats {
  playerId: string;
  side: 'blue' | 'red';
  role: string | null;
  kills: number | null;
  deaths: number | null;
  assists: number | null;
  gold: number | null;
  cs: number | null;
  damage: number | null;
  vision: number | null;
  goldDiff10: number | null;
  goldDiff15: number | null;
  wardsPlaced: number | null;
  wardsKilled: number | null;
  controlWardsBought: number | null;
}

export interface OraclesTeamGameStats {
  kills: number | null;
  deaths: number | null;
  opponentDragons: number | null;
  elementalDrakes: number | null;
  elders: number | null;
  turretPlates: number | null;
  opponentGrubs: number | null;
  opponentHeralds: number | null;
  opponentBarons: number | null;
  opponentTowers: number | null;
  opponentInhibitors: number | null;
}

/** Per-game stats for an imported Oracle's Elixir game (null = not recorded). */
export interface OraclesGameStats {
  durationSec: number | null;
  /** Blue-side aggregate of the five player-vs-opponent gold differences. */
  goldDiff10: number | null;
  goldDiff15: number | null;
  teamGoldDiff10BySide: { blue: number | null; red: number | null };
  teamGoldDiff15BySide: { blue: number | null; red: number | null };
  firstBloodSide: 'blue' | 'red' | null;
  firstDragonSide: 'blue' | 'red' | null;
  firstTowerSide: 'blue' | 'red' | null;
  firstBaronSide: 'blue' | 'red' | null;
  firstHeraldSide: 'blue' | 'red' | null;
  objectives: Array<{ key: string; label: string; blue: number | null; red: number | null }>;
  teams: { blue: OraclesTeamGameStats; red: OraclesTeamGameStats };
  players: OraclesPlayerGameStats[];
}
