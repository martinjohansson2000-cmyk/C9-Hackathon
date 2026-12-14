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
