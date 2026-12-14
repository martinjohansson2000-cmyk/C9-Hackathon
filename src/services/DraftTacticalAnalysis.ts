import type { Champion } from '../types/Champion.ts';
import type { TeamSide } from '../types/Draft.ts';

export interface DraftRelationshipEvidence {
  games: number;
  wins: number;
  weightedGames: number;
  weightedWins: number;
  weightedGamesSquared?: number;
}

export interface DraftLaneEvidence extends DraftRelationshipEvidence {
  blueWins: number;
  weightedBlueWins: number;
}

export interface DraftTacticalEvidence {
  championPairs: Record<string, DraftRelationshipEvidence>;
  laneMatchups: Record<string, DraftLaneEvidence>;
  playerChampions: Record<string, DraftRelationshipEvidence>;
  players: Record<string, DraftRelationshipEvidence>;
  playerNames: Record<string, string>;
  champions?: Record<string, DraftRelationshipEvidence>;
}

export function effectiveSampleSize(evidence?: Partial<DraftRelationshipEvidence> | null) {
  if (!evidence) return 0;
  const weightedGames = evidence.weightedGames || 0;
  const weightedGamesSquared = evidence.weightedGamesSquared || 0;
  if (weightedGames > 0 && weightedGamesSquared > 0) return (weightedGames * weightedGames) / weightedGamesSquared;
  return weightedGames > 0 ? weightedGames : evidence.games || 0;
}

export interface TacticalParticipant {
  gameId: string;
  teamId: string;
  championId: number;
  playerId?: string;
  playerName?: string;
}

export interface TacticalGame {
  gameId: string;
  winnerTeamId: string;
  team1Id: string;
  team1Side: TeamSide;
  team2Id: string;
  team2Side: TeamSide;
  weight: number;
  teamWeights?: Record<string, number>;
}

export type DraftObjectiveKind = 'dragon' | 'herald' | 'void-grubs' | 'baron' | 'atakhan' | 'tower';

export interface DraftObjectiveEvent {
  kind: DraftObjectiveKind;
  teamId: string;
  atSeconds: number;
  playerId?: string;
}

export interface DraftMacroGame extends TacticalGame {
  seriesId?: string;
  gameNumber?: number;
  startedAt?: string;
  patch?: string;
  objectives: DraftObjectiveEvent[];
  teamChampionIds?: Record<string, number[]>;
}

export type DraftMacroState = 'first-dragon' | 'dragon-grub-split';

export interface DraftMacroChampionStateSummary {
  championId: number;
  games: number;
  gamesReached: number;
  winsAfterReached: number;
  gamesNotReached: number;
  winsNotReached: number;
  weightedGames: number;
  weightedGamesReached: number;
  weightedWinsAfterReached: number;
  weightedGamesNotReached: number;
  weightedWinsNotReached: number;
  reachRate: number;
  weightedReachRate: number;
  winRateWhenReached: number;
  weightedWinRateWhenReached: number;
  winRateWhenNotReached: number;
  weightedWinRateWhenNotReached: number;
}

export interface DraftMacroChampionStateComparison {
  state: DraftMacroState;
  side: TeamSide;
  patch?: string;
  lockedAllyChampionIds: number[];
  champions: [DraftMacroChampionStateSummary, DraftMacroChampionStateSummary];
  seriesConsistency: 'champion-a' | 'champion-b' | 'mixed' | 'no-clear-edge' | 'insufficient';
  earlier?: { champions: [DraftMacroChampionStateSummary, DraftMacroChampionStateSummary] };
  later?: { champions: [DraftMacroChampionStateSummary, DraftMacroChampionStateSummary] };
}

export interface DraftMacroObjectiveSummary {
  kind: DraftObjectiveKind;
  label: string;
  gamesWhenSecured: number;
  winsWhenSecured: number;
  gamesWhenNotSecured: number;
  winsWhenNotSecured: number;
  winRateWhenSecured: number;
  winRateWhenNotSecured: number;
  weightedWinRateWhenSecured: number;
  weightedWinRateWhenNotSecured: number;
  weightedGamesWhenSecured: number;
  weightedGamesWhenNotSecured: number;
  medianCaptureSeconds?: number;
  supported: boolean;
}

export interface DraftMacroPlan {
  basis: 'draft-champions' | 'side-history' | 'unavailable';
  games: number;
  draftMatchedGames: number;
  objectives: DraftMacroObjectiveSummary[];
  primary?: DraftMacroObjectiveSummary;
}

export interface DraftMacroRiverCheck {
  kind: 'dragon' | 'top-river';
  label: string;
  roles: { role: string; player?: string }[];
}

export interface DraftMacroHandoff {
  caller: string;
  primary?: DraftMacroObjectiveSummary;
  confirmRoles: { role: string; player?: string }[];
  goCondition: string;
  abortCondition: string;
  summary: string;
  riverChecks: DraftMacroRiverCheck[];
}

export interface AssignedChampion {
  role: string;
  championId: number;
  slot?: number;
  playerId?: string;
  playerName?: string;
}

export interface DraftTacticalReview {
  laneMatchups: {
    role: string;
    blueChampionId?: number;
    redChampionId?: number;
    games: number;
    blueWins: number;
    weightedGames: number;
    weightedGamesSquared?: number;
    weightedBlueWinRate: number;
    explanation: string;
  }[];
  botDuos: {
    side: TeamSide;
    botChampionId: number;
    supportChampionId: number;
    games: number;
    wins: number;
    explanation: string;
  }[];
  playerSpecialties: {
    side: TeamSide;
    role: string;
    championId: number;
    playerName: string;
    games: number;
    wins: number;
    baselineGames: number;
    baselineWins: number;
    nEff: number;
    baselineNEff: number;
    explanation: string;
  }[];
  macroPlan: DraftMacroPlan;
}

const ROLES = ['Top', 'Jungle', 'Mid', 'Bot', 'Support'];

function normalizedRole(role: string) {
  return role === 'ADC' ? 'Bot' : role;
}

function uniqueRole(champion: Champion | undefined) {
  if (!champion) return undefined;
  const roles = [...new Set(champion.roles.map(normalizedRole).filter((role) => ROLES.includes(role)))];
  return roles.length === 1 ? roles[0] : undefined;
}

function pairKey(firstId: number, secondId: number) {
  return firstId < secondId ? `${firstId}:${secondId}` : `${secondId}:${firstId}`;
}

function playerChampionKey(playerId: string, championId: number) {
  return `${playerId}:${championId}`;
}

function laneKey(role: string, blueChampionId: number, redChampionId: number) {
  return `${role}:${blueChampionId}:${redChampionId}`;
}

function addPairObservation(
  evidence: Record<string, DraftRelationshipEvidence>,
  firstId: number,
  secondId: number,
  won: boolean,
  weight: number,
) {
  const key = pairKey(firstId, secondId);
  addObservation(evidence, key, won, weight);
}

function addObservation(
  evidence: Record<string, DraftRelationshipEvidence>,
  key: string,
  won: boolean,
  weight: number,
) {
  const row = evidence[key] || { games: 0, wins: 0, weightedGames: 0, weightedWins: 0, weightedGamesSquared: 0 };
  row.games += 1;
  row.wins += Number(won);
  row.weightedGames += weight;
  row.weightedWins += won ? weight : 0;
  row.weightedGamesSquared = (row.weightedGamesSquared || 0) + weight * weight;
  evidence[key] = row;
}

export function buildDraftTacticalEvidence(
  participants: TacticalParticipant[],
  games: TacticalGame[],
  champions: Champion[],
): DraftTacticalEvidence {
  const championById = new Map(champions.map((champion) => [champion.id, champion]));
  const participantsByGame = new Map<string, Map<string, Set<number>>>();
  participants.forEach(({ gameId, teamId, championId }) => {
    const teams = participantsByGame.get(gameId) || new Map<string, Set<number>>();
    const picks = teams.get(teamId) || new Set<number>();
    picks.add(championId);
    teams.set(teamId, picks);
    participantsByGame.set(gameId, teams);
  });

  const championPairs: Record<string, DraftRelationshipEvidence> = {};
  const laneMatchups: Record<string, DraftLaneEvidence> = {};
  const playerChampions: Record<string, DraftRelationshipEvidence> = {};
  const players: Record<string, DraftRelationshipEvidence> = {};
  const playerNames: Record<string, string> = {};
  const championResults: Record<string, DraftRelationshipEvidence> = {};
  const gameById = new Map(games.map((game) => [game.gameId, game]));
  participants.forEach(({ gameId, teamId, championId, playerId, playerName }) => {
    if (!playerId) return;
    const game = gameById.get(gameId);
    if (!game?.winnerTeamId) return;
    const won = teamId === game.winnerTeamId;
    addObservation(playerChampions, playerChampionKey(playerId, championId), won, game.weight);
    addObservation(players, playerId, won, game.weight);
    if (playerName) playerNames[playerId] = playerName;
  });

  games.forEach((game) => {
    if (!game.winnerTeamId) return;
    const teams = participantsByGame.get(game.gameId);
    if (!teams) return;
    teams.forEach((championIds, teamId) => {
      const picks = [...championIds];
      picks.forEach((championId) => addObservation(championResults, String(championId), teamId === game.winnerTeamId, game.weight));
      for (let first = 0; first < picks.length; first += 1) {
        for (let second = first + 1; second < picks.length; second += 1) {
          addPairObservation(championPairs, picks[first], picks[second], teamId === game.winnerTeamId, game.weight);
        }
      }
    });

    const blueTeamId = game.team1Side === 'blue' ? game.team1Id : game.team2Id;
    const redTeamId = game.team1Side === 'red' ? game.team1Id : game.team2Id;
    const bluePicks = teams.get(blueTeamId);
    const redPicks = teams.get(redTeamId);
    if (!bluePicks || !redPicks) return;
    const byRole = (ids: Set<number>) => {
      const roles = new Map<string, number | null>();
      ids.forEach((championId) => {
        const role = uniqueRole(championById.get(championId));
        if (!role) return;
        roles.set(role, roles.has(role) ? null : championId);
      });
      return roles;
    };
    const blueByRole = byRole(bluePicks);
    const redByRole = byRole(redPicks);
    ROLES.forEach((role) => {
      const blueChampionId = blueByRole.get(role);
      const redChampionId = redByRole.get(role);
      if (!blueChampionId || !redChampionId) return;
      const key = laneKey(role, blueChampionId, redChampionId);
      const row = laneMatchups[key] || { games: 0, wins: 0, weightedGames: 0, weightedWins: 0, weightedGamesSquared: 0, blueWins: 0, weightedBlueWins: 0 };
      const blueWon = game.winnerTeamId === blueTeamId;
      row.games += 1;
      row.wins += Number(blueWon);
      row.weightedGames += game.weight;
      row.weightedWins += blueWon ? game.weight : 0;
      row.weightedGamesSquared = (row.weightedGamesSquared || 0) + game.weight * game.weight;
      row.blueWins += Number(blueWon);
      row.weightedBlueWins += blueWon ? game.weight : 0;
      laneMatchups[key] = row;
    });
  });

  return { championPairs, laneMatchups, playerChampions, players, playerNames, champions: championResults };
}

export interface PlayerSpecialtyEvidence {
  games: number;
  wins: number;
  baselineGames: number;
  baselineWins: number;
  adjustedAdvantage: number;
  nEff: number;
  baselineNEff: number;
  posteriorRate: number;
  posteriorSd: number;
  priorRate: number;
  edgeInterval: [number, number];
  probabilityPositive: number;
}

export interface PlayerChampionEstimate {
  games: number;
  wins: number;
  weightedGames: number;
  weightedWins: number;
  nEff: number;
  posterior: number;
  prior: number;
  sd: number;
  priorSd: number;
  baselineGames: number;
  baselineWins: number;
  baselineWeightedGames: number;
  baselineWeightedWins: number;
  baselineNEff: number;
}

function estimateFromRecord(record?: DraftRelationshipEvidence) {
  if (!record) return { games: 0, wins: 0, weightedGames: 0, weightedWins: 0, nEff: 0 };
  const weightedGames = record.weightedGames > 0 ? record.weightedGames : record.games;
  const weightedWins = record.weightedGames > 0
    ? record.weightedWins
    : (record.wins / Math.max(1, record.games)) * weightedGames;
  return {
    games: record.games,
    wins: record.wins,
    weightedGames,
    weightedWins,
    nEff: effectiveSampleSize(record),
  };
}

function normalCdf(value: number) {
  const absolute = Math.abs(value);
  const t = 1 / (1 + 0.2316419 * absolute);
  const density = 0.3989422804014327 * Math.exp(-absolute * absolute / 2);
  const tail = density * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return value >= 0 ? 1 - tail : tail;
}

export function estimatePlayerChampion(
  playerId: string | undefined,
  championId: number,
  evidence?: DraftTacticalEvidence,
  baselineChampionIds?: number[],
): PlayerChampionEstimate | undefined {
  if (!playerId || !evidence) return undefined;
  const championRecord = evidence.playerChampions?.[playerChampionKey(playerId, championId)];
  const player = evidence.players?.[playerId];
  if (!championRecord) return undefined;
  const champion = estimateFromRecord(championRecord);
  let baselineGames = 0;
  let baselineWins = 0;
  let baselineWeight = 0;
  let baselineWeightedWins = 0;
  let baselineWeightedGamesSquared = 0;

  if (baselineChampionIds !== undefined) {
    [...new Set(baselineChampionIds)].filter((id) => id !== championId).forEach((id) => {
      const sample = evidence.playerChampions?.[playerChampionKey(playerId, id)];
      if (!sample) return;
      baselineGames += sample.games;
      baselineWins += sample.wins;
      baselineWeight += sample.weightedGames > 0 ? sample.weightedGames : sample.games;
      baselineWeightedWins += sample.weightedGames > 0
        ? sample.weightedWins
        : (sample.wins / Math.max(1, sample.games)) * sample.games;
      baselineWeightedGamesSquared += sample.weightedGamesSquared || 0;
    });
  } else if (player) {
    baselineGames = Math.max(0, player.games - champion.games);
    baselineWins = Math.max(0, player.wins - champion.wins);
    const playerWeightedGames = player.weightedGames > 0 ? player.weightedGames : player.games;
    const playerWeightedWins = player.weightedGames > 0
      ? player.weightedWins
      : (player.wins / Math.max(1, player.games)) * playerWeightedGames;
    baselineWeight = Math.max(0, playerWeightedGames - champion.weightedGames);
    baselineWeightedWins = Math.max(0, playerWeightedWins - champion.weightedWins);
    baselineWeightedGamesSquared = Math.max(0, (player.weightedGamesSquared || 0) - (championRecord.weightedGamesSquared || 0));
  }

  const baselineRate = (baselineWeightedWins + 5) / (baselineWeight + 10);
  const baselineNEff = effectiveSampleSize({
    games: baselineGames,
    weightedGames: baselineWeight,
    weightedGamesSquared: baselineWeightedGamesSquared,
  });
  const posterior = (champion.weightedWins + 8 * baselineRate) / (champion.weightedGames + 8);
  const sd = Math.sqrt((posterior * (1 - posterior)) / (champion.nEff + 9));
  const priorSd = Math.sqrt((baselineRate * (1 - baselineRate)) / (baselineNEff + 11));

  return {
    ...champion,
    posterior,
    prior: baselineRate,
    sd,
    priorSd,
    baselineGames,
    baselineWins,
    baselineWeightedGames: baselineWeight,
    baselineWeightedWins,
    baselineNEff,
  };
}

export function getPlayerSpecialty(
  playerId: string | undefined,
  championId: number,
  evidence?: DraftTacticalEvidence,
  baselineChampionIds?: number[],
): PlayerSpecialtyEvidence | undefined {
  const estimate = estimatePlayerChampion(playerId, championId, evidence, baselineChampionIds);
  if (!estimate) return undefined;
  const edge = estimate.posterior - estimate.prior;
  const edgeSd = Math.sqrt(estimate.sd * estimate.sd + estimate.priorSd * estimate.priorSd);
  if (edge < 0.05 || edgeSd === 0 || edge / edgeSd < 0.84) return undefined;

  return {
    games: estimate.games,
    wins: estimate.wins,
    baselineGames: estimate.baselineGames,
    baselineWins: estimate.baselineWins,
    adjustedAdvantage: edge,
    nEff: estimate.nEff,
    baselineNEff: estimate.baselineNEff,
    posteriorRate: estimate.posterior,
    posteriorSd: estimate.sd,
    priorRate: estimate.prior,
    edgeInterval: [edge - 1.28 * edgeSd, edge + 1.28 * edgeSd],
    probabilityPositive: normalCdf(edge / edgeSd),
  };
}

function specialtyExplanation(
  playerName: string,
  championName: string,
  baselineLabel: string,
  specialty: PlayerSpecialtyEvidence,
) {
  const posterior = Math.round(specialty.posteriorRate * 100);
  const uncertainty = Math.round(specialty.posteriorSd * 1280) / 10;
  const prior = Math.round(specialty.priorRate * 100);
  const championRate = Math.round(specialty.wins / specialty.games * 100);
  const baselineRate = Math.round(specialty.baselineWins / specialty.baselineGames * 100);
  const baselineObservation = specialty.baselineGames > 0
    ? `Observed baseline: ${specialty.baselineWins}/${specialty.baselineGames} wins (${baselineRate}%).`
    : 'No other champion results are available; the baseline falls back to 50%.';
  return `${playerName}'s estimated game-win rate is ${posterior}% ± ${uncertainty} pp on ${championName}, versus a ${prior}% ${baselineLabel}. Observed: ${specialty.wins}/${specialty.games} wins (${championRate}%) on ${championName}. ${baselineObservation} This is a player-associated team record, not champion-caused win odds.`;
}

const OBJECTIVE_LABELS: Record<DraftObjectiveKind, string> = {
  dragon: 'first Dragon',
  herald: 'Rift Herald',
  'void-grubs': 'Void Grubs',
  baron: 'first Baron',
  atakhan: 'Atakhan',
  tower: 'first turret',
};

const OBJECTIVE_KINDS: DraftObjectiveKind[] = ['dragon', 'herald', 'void-grubs'];
const MIN_OBJECTIVE_SAMPLE = 5;

function getTeamOnSide(game: TacticalGame, side: TeamSide) {
  if (game.team1Side === side) return game.team1Id;
  if (game.team2Side === side) return game.team2Id;
  return undefined;
}

function median(values: number[]) {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}

interface MacroStateObservation {
  game: DraftMacroGame;
  championId: number;
  reached: boolean;
  won: boolean;
  weight: number;
}

function summarizeMacroState(championId: number, observations: MacroStateObservation[]): DraftMacroChampionStateSummary {
  let gamesReached = 0;
  let winsAfterReached = 0;
  let gamesNotReached = 0;
  let winsNotReached = 0;
  let weightedGames = 0;
  let weightedGamesReached = 0;
  let weightedWinsAfterReached = 0;
  let weightedGamesNotReached = 0;
  let weightedWinsNotReached = 0;

  for (const observation of observations) {
    weightedGames += observation.weight;
    if (observation.reached) {
      gamesReached += 1;
      winsAfterReached += Number(observation.won);
      weightedGamesReached += observation.weight;
      weightedWinsAfterReached += observation.won ? observation.weight : 0;
    } else {
      gamesNotReached += 1;
      winsNotReached += Number(observation.won);
      weightedGamesNotReached += observation.weight;
      weightedWinsNotReached += observation.won ? observation.weight : 0;
    }
  }

  return {
    championId,
    games: observations.length,
    gamesReached,
    winsAfterReached,
    gamesNotReached,
    winsNotReached,
    weightedGames,
    weightedGamesReached,
    weightedWinsAfterReached,
    weightedGamesNotReached,
    weightedWinsNotReached,
    reachRate: observations.length ? gamesReached / observations.length : 0,
    weightedReachRate: weightedGames ? weightedGamesReached / weightedGames : 0,
    winRateWhenReached: gamesReached ? winsAfterReached / gamesReached : 0,
    weightedWinRateWhenReached: weightedGamesReached ? weightedWinsAfterReached / weightedGamesReached : 0,
    winRateWhenNotReached: gamesNotReached ? winsNotReached / gamesNotReached : 0,
    weightedWinRateWhenNotReached: weightedGamesNotReached ? weightedWinsNotReached / weightedGamesNotReached : 0,
  };
}

function firstRecordedObjective(game: DraftMacroGame, kind: DraftObjectiveKind, teamIds: Set<string>) {
  return game.objectives
    .filter((objective) => objective.kind === kind && teamIds.has(objective.teamId))
    .sort((a, b) => a.atSeconds - b.atSeconds)[0];
}

function macroStateReached(game: DraftMacroGame, side: TeamSide, state: DraftMacroState) {
  const teamId = getTeamOnSide(game, side);
  const opponentId = getTeamOnSide(game, side === 'blue' ? 'red' : 'blue');
  if (!teamId || !opponentId) return undefined;
  const teamIds = new Set([teamId, opponentId]);
  const dragon = firstRecordedObjective(game, 'dragon', teamIds);
  if (!dragon) return undefined;
  if (state === 'first-dragon') return dragon.teamId === teamId;
  const grubs = firstRecordedObjective(game, 'void-grubs', teamIds);
  if (!grubs) return undefined;
  return dragon.teamId === teamId && grubs.teamId === opponentId;
}

function buildMacroStateObservations(
  games: DraftMacroGame[],
  championId: number,
  otherChampionId: number,
  side: TeamSide,
  state: DraftMacroState,
  patch: string | undefined,
  lockedAllyChampionIds: Set<number>,
): MacroStateObservation[] {
  const observations: MacroStateObservation[] = [];
  for (const game of games) {
    if (patch && patch !== 'all' && game.patch !== patch) continue;
    const teamId = getTeamOnSide(game, side);
    const opponentId = getTeamOnSide(game, side === 'blue' ? 'red' : 'blue');
    if (!teamId || !opponentId) continue;
    const teamChampions = game.teamChampionIds?.[teamId];
    if (!teamChampions?.includes(championId) || teamChampions.includes(otherChampionId)) continue;
    if ([...lockedAllyChampionIds].some((allyId) => !teamChampions.includes(allyId))) continue;
    const reached = macroStateReached(game, side, state);
    if (reached === undefined) continue;
    observations.push({
      game,
      championId,
      reached,
      won: game.winnerTeamId === teamId,
      weight: Math.max(0, game.weight || 0),
    });
  }
  return observations;
}

function hasUsefulSupport(summary: DraftMacroChampionStateSummary) {
  return summary.games >= 5;
}

function accessDirection(delta: number) {
  if (delta >= 0.05) return 1;
  if (delta <= -0.05) return -1;
  return 0;
}

export function compareDraftChampionMacroStates(input: {
  macroGames: DraftMacroGame[];
  side: TeamSide;
  championIds: [number, number];
  state: DraftMacroState;
  patch?: string;
  lockedAllyChampionIds?: number[];
}): DraftMacroChampionStateComparison {
  const [championA, championB] = input.championIds;
  const lockedAllyChampionIds = new Set(input.lockedAllyChampionIds || []);
  const observations = [championA, championB].map((championId, index) => buildMacroStateObservations(
    input.macroGames,
    championId,
    input.championIds[1 - index],
    input.side,
    input.state,
    input.patch,
    lockedAllyChampionIds,
  ));
  const champions: [DraftMacroChampionStateSummary, DraftMacroChampionStateSummary] = [
    summarizeMacroState(championA, observations[0]),
    summarizeMacroState(championB, observations[1]),
  ];
  const result: DraftMacroChampionStateComparison = {
    state: input.state,
    side: input.side,
    patch: input.patch,
    lockedAllyChampionIds: [...lockedAllyChampionIds],
    champions,
    seriesConsistency: 'insufficient',
  };

  const datedSeries = new Map<string, number>();
  for (const observation of [...observations[0], ...observations[1]]) {
    const seriesId = observation.game.seriesId;
    const date = Date.parse(observation.game.startedAt || '');
    if (!seriesId || !Number.isFinite(date)) continue;
    datedSeries.set(seriesId, Math.min(datedSeries.get(seriesId) ?? date, date));
  }
  const orderedSeries = [...datedSeries.entries()].sort((a, b) => a[1] - b[1]);
  if (orderedSeries.length < 4) return result;

  const splitAt = Math.floor(orderedSeries.length / 2);
  const earlierSeries = new Set(orderedSeries.slice(0, splitAt).map(([seriesId]) => seriesId));
  const laterSeries = new Set(orderedSeries.slice(splitAt).map(([seriesId]) => seriesId));
  const earlierChampions: [DraftMacroChampionStateSummary, DraftMacroChampionStateSummary] = [
    summarizeMacroState(championA, observations[0].filter(({ game }) => game.seriesId && earlierSeries.has(game.seriesId))),
    summarizeMacroState(championB, observations[1].filter(({ game }) => game.seriesId && earlierSeries.has(game.seriesId))),
  ];
  const laterChampions: [DraftMacroChampionStateSummary, DraftMacroChampionStateSummary] = [
    summarizeMacroState(championA, observations[0].filter(({ game }) => game.seriesId && laterSeries.has(game.seriesId))),
    summarizeMacroState(championB, observations[1].filter(({ game }) => game.seriesId && laterSeries.has(game.seriesId))),
  ];
  result.earlier = { champions: earlierChampions };
  result.later = { champions: laterChampions };
  if (!earlierChampions.every(hasUsefulSupport) || !laterChampions.every(hasUsefulSupport)) return result;

  const earlierDirection = accessDirection(earlierChampions[0].reachRate - earlierChampions[1].reachRate);
  const laterDirection = accessDirection(laterChampions[0].reachRate - laterChampions[1].reachRate);
  result.seriesConsistency = earlierDirection === laterDirection
    ? earlierDirection > 0 ? 'champion-a' : earlierDirection < 0 ? 'champion-b' : 'no-clear-edge'
    : 'mixed';
  return result;
}

export function reviewDraftMacroPlan(
  side: TeamSide,
  assignments: AssignedChampion[],
  macroGames: DraftMacroGame[] = [],
): DraftMacroPlan {
  if (macroGames.length === 0) return { basis: 'unavailable', games: 0, draftMatchedGames: 0, objectives: [] };

  const draftChampionIds = new Set(assignments.map(({ championId }) => championId));
  const sideGames = macroGames.filter((game) => getTeamOnSide(game, side) && game.objectives.length > 0);
  const matchedGames = sideGames.filter((game) => {
    const teamId = getTeamOnSide(game, side)!;
    return (game.teamChampionIds?.[teamId] || []).some((championId) => draftChampionIds.has(championId));
  });
  const useDraftMatched = draftChampionIds.size > 0 && matchedGames.length >= MIN_OBJECTIVE_SAMPLE;
  const selectedGames = useDraftMatched ? matchedGames : sideGames;
  const summaries = OBJECTIVE_KINDS.map((kind): DraftMacroObjectiveSummary => {
    let gamesWhenSecured = 0;
    let winsWhenSecured = 0;
    let gamesWhenNotSecured = 0;
    let winsWhenNotSecured = 0;
    let weightedSecuredGames = 0;
    let weightedSecuredWins = 0;
    let weightedNotSecuredGames = 0;
    let weightedNotSecuredWins = 0;
    const captureTimes: number[] = [];

    selectedGames.forEach((game) => {
      const teamId = getTeamOnSide(game, side);
      const firstCapture = game.objectives
        .filter((objective) => objective.kind === kind)
        .sort((a, b) => a.atSeconds - b.atSeconds)[0];
      if (!teamId || !firstCapture) return;
      const secured = firstCapture.teamId === teamId;
      const won = game.winnerTeamId === teamId;
      const rosterWeight = game.teamWeights?.[teamId] ?? 1;
      const weight = Math.max(0, game.weight) * Math.max(0, Math.min(1, rosterWeight));
      if (secured) {
        gamesWhenSecured += 1;
        winsWhenSecured += Number(won);
        weightedSecuredGames += weight;
        weightedSecuredWins += won ? weight : 0;
        captureTimes.push(firstCapture.atSeconds);
      } else {
        gamesWhenNotSecured += 1;
        winsWhenNotSecured += Number(won);
        weightedNotSecuredGames += weight;
        weightedNotSecuredWins += won ? weight : 0;
      }
    });

    return {
      kind,
      label: OBJECTIVE_LABELS[kind],
      gamesWhenSecured,
      winsWhenSecured,
      gamesWhenNotSecured,
      winsWhenNotSecured,
      winRateWhenSecured: gamesWhenSecured ? winsWhenSecured / gamesWhenSecured : 0,
      winRateWhenNotSecured: gamesWhenNotSecured ? winsWhenNotSecured / gamesWhenNotSecured : 0,
      weightedWinRateWhenSecured: weightedSecuredGames ? weightedSecuredWins / weightedSecuredGames : 0,
      weightedWinRateWhenNotSecured: weightedNotSecuredGames ? weightedNotSecuredWins / weightedNotSecuredGames : 0,
      weightedGamesWhenSecured: weightedSecuredGames,
      weightedGamesWhenNotSecured: weightedNotSecuredGames,
      medianCaptureSeconds: median(captureTimes),
      supported: gamesWhenSecured >= MIN_OBJECTIVE_SAMPLE && gamesWhenNotSecured >= MIN_OBJECTIVE_SAMPLE,
    };
  });
  const ranked = summaries
    .filter((objective) => objective.supported
      && objective.weightedWinRateWhenSecured > objective.weightedWinRateWhenNotSecured)
    .map((objective) => ({
      objective,
      score: (objective.weightedWinRateWhenSecured - objective.weightedWinRateWhenNotSecured)
        * (objective.weightedGamesWhenSecured / (objective.weightedGamesWhenSecured + 5))
        * (objective.weightedGamesWhenNotSecured / (objective.weightedGamesWhenNotSecured + 5)),
    }))
    .filter(({ score }) => score >= 0.06)
    .sort((a, b) => b.score - a.score)
    .map(({ objective }) => objective);

  return {
    basis: useDraftMatched ? 'draft-champions' : 'side-history',
    games: selectedGames.length,
    draftMatchedGames: matchedGames.length,
    objectives: summaries,
    primary: useDraftMatched ? ranked[0] : undefined,
  };
}

function normalizedAssignmentRole(role: string) {
  return normalizedRole(role);
}

function assignedRole(assignment: AssignedChampion[], role: string) {
  const playerName = assignment.find((pick) => normalizedAssignmentRole(pick.role) === role)?.playerName;
  return { role, player: playerName || undefined };
}

function formatRolePlayer({ role, player }: { role: string; player?: string }) {
  return player ? `${player} (${role})` : role;
}

export function buildDraftMacroHandoff(
  assignments: AssignedChampion[],
  plan: DraftMacroPlan,
): DraftMacroHandoff {
  const caller = formatRolePlayer(assignedRole(assignments, 'Jungle'));
  const dragonRoles = ['Bot', 'Support', 'Mid'].map((role) => assignedRole(assignments, role));
  const topRiverRoles = ['Top', 'Mid'].map((role) => assignedRole(assignments, role));
  const primary = plan.basis === 'draft-champions' ? plan.primary : undefined;
  const isDragon = primary?.kind === 'dragon';
  const confirmRoles = isDragon ? dragonRoles : topRiverRoles;
  const confirmNames = confirmRoles.map(formatRolePlayer).join(' and ');
  const objectiveLabel = primary?.label || '';
  const riverChecks: DraftMacroRiverCheck[] = [
    { kind: 'dragon', label: 'first Dragon', roles: dragonRoles },
    { kind: 'top-river', label: 'Herald or Void Grubs', roles: topRiverRoles },
  ];

  if (primary) {
    const tradeLane = formatRolePlayer(assignedRole(assignments, isDragon ? 'Top' : 'Bot'));
    return {
      caller,
      primary,
      confirmRoles,
      goCondition: `${caller} makes the go/no-go call for ${objectiveLabel} only after ${confirmNames} confirm they can move first from their waves.`,
      abortCondition: `If either required lane is pinned, do not enter river late. Give the setup; ${caller} can call a cross-map play only when ${tradeLane} confirms the opposite-side wave is playable and an objective or structure is available. Otherwise, reset.`,
      summary: `Treat ${objectiveLabel} as the first river look, not a forced contest. The historical results make it worth considering, but they do not show that taking it caused wins.`,
      riverChecks,
    };
  }

  return {
    caller,
    confirmRoles: [],
    goCondition: `${caller} calls river only after the relevant lanes confirm their waves let them move first: ${formatRolePlayer(dragonRoles[0])}, ${formatRolePlayer(dragonRoles[1])}, and ${formatRolePlayer(dragonRoles[2])} for Dragon; ${formatRolePlayer(topRiverRoles[0])} and ${formatRolePlayer(topRiverRoles[1])} for Herald or Void Grubs.`,
    abortCondition: `If a required lane cannot move first, do not force the river setup. Trade cross-map only when the opposite-side wave and a real objective or structure are available; otherwise reset.`,
    summary: plan.basis === 'unavailable'
      ? 'GRID objective events are not loaded, so this is a wave-led call rather than a history-backed objective priority.'
      : plan.basis === 'side-history'
        ? 'The available objective sample does not overlap this draft enough to justify a composition-specific priority. Let wave state and lane movement decide which river, if any, is playable.'
        : 'No draft-matched objective pattern is strong enough to set a priority before the game. Let wave state and lane movement decide which river, if any, is playable.',
    riverChecks,
  };
}

export function assessDraftCandidate(
  championId: number,
  allyPicks: number[],
  enemyPicks: number[],
  side: TeamSide,
  champions: Champion[],
  evidence?: DraftTacticalEvidence,
  playerId?: string,
) {
  const championById = new Map(champions.map((champion) => [champion.id, champion]));
  const rows: { rate: number; games: number; explanation: string }[] = [];
  const specialty = getPlayerSpecialty(playerId, championId, evidence);
  if (specialty) {
    const name = championById.get(championId)?.name;
    const playerName = evidence?.playerNames?.[playerId || ''];
    if (name && playerName) rows.push({
      rate: 0.5 + specialty.adjustedAdvantage,
      games: specialty.games + specialty.baselineGames,
      explanation: specialtyExplanation(playerName, name, 'other-champion baseline', specialty),
    });
  }
  allyPicks.forEach((allyId) => {
    const result = evidence?.championPairs[pairKey(championId, allyId)];
    if (!result?.games) return;
    const championName = championById.get(championId)?.name;
    const allyName = championById.get(allyId)?.name;
    if (!championName || !allyName) return;
    const rate = result.weightedGames > 0 ? result.weightedWins / result.weightedGames : result.wins / result.games;
    const confidence = result.weightedGames / (result.weightedGames + 5);
    rows.push({
      rate: 0.5 + (rate - 0.5) * confidence,
      games: result.games,
      explanation: `GRID teams fielded ${championName} with ${allyName} in ${result.games} completed games and won ${result.wins} (${Math.round((result.wins / result.games) * 100)}%). This is a whole-team result, not proof the pairing caused those wins.`,
    });
  });

  const role = uniqueRole(championById.get(championId));
  if (role) {
    enemyPicks.forEach((enemyId) => {
      if (uniqueRole(championById.get(enemyId)) !== role) return;
      const blueChampionId = side === 'blue' ? championId : enemyId;
      const redChampionId = side === 'red' ? championId : enemyId;
      const result = evidence?.laneMatchups[laneKey(role, blueChampionId, redChampionId)];
      if (!result?.games) return;
      const championName = championById.get(championId)?.name;
      const enemyName = championById.get(enemyId)?.name;
      if (!championName || !enemyName) return;
      const wins = side === 'blue' ? result.blueWins : result.games - result.blueWins;
      const weightedWins = side === 'blue' ? result.weightedBlueWins : result.weightedGames - result.weightedBlueWins;
      const rate = result.weightedGames > 0 ? weightedWins / result.weightedGames : wins / result.games;
      const confidence = result.weightedGames / (result.weightedGames + 5);
      rows.push({
        rate: 0.5 + (rate - 0.5) * confidence,
        games: result.games,
        explanation: `In GRID games where the champion role tags matched ${role}, the team with ${championName} into ${enemyName} won ${wins}/${result.games} (${Math.round((wins / result.games) * 100)}%) of full games. The archive does not verify those lane assignments, so this is not a lane-win rate or counter guarantee.`,
      });
    });
  }

  return {
    signal: rows.length ? rows.reduce((total, row) => total + row.rate, 0) / rows.length : 0.5,
    games: rows.reduce((total, row) => total + row.games, 0),
    reasons: rows.map((row) => row.explanation),
    specialty,
  };
}

export function reviewDraftTactics(
  blueAssignments: AssignedChampion[],
  redAssignments: AssignedChampion[],
  champions: Champion[],
  evidence?: DraftTacticalEvidence,
  macroGames: DraftMacroGame[] = [],
  userSide: TeamSide = 'blue',
): DraftTacticalReview {
  const championById = new Map(champions.map((champion) => [champion.id, champion]));
  const blueByRole = new Map(blueAssignments.map((pick) => [normalizedRole(pick.role), pick.championId]));
  const redByRole = new Map(redAssignments.map((pick) => [normalizedRole(pick.role), pick.championId]));
  const laneMatchups = ROLES.flatMap((role) => {
    const blueChampionId = blueByRole.get(role);
    const redChampionId = redByRole.get(role);
    if (!blueChampionId || !redChampionId) return [];
    const result = evidence?.laneMatchups[laneKey(role, blueChampionId, redChampionId)];
    const weightedBlueWinRate = result?.weightedGames
      ? result.weightedBlueWins / result.weightedGames
      : result?.games ? result.blueWins / result.games : 0;
    const blueName = championById.get(blueChampionId)?.name;
    const redName = championById.get(redChampionId)?.name;
    if (!blueName || !redName) return [];
    return [{
      role,
      blueChampionId,
      redChampionId,
      games: result?.games || 0,
      blueWins: result?.blueWins || 0,
      weightedGames: result?.weightedGames || 0,
      weightedGamesSquared: result?.weightedGamesSquared || 0,
      weightedBlueWinRate,
      explanation: result?.games
        ? `GRID rosters with the ${role} role tags ${blueName} into ${redName} won ${result.blueWins}/${result.games} full games (${Math.round((result.blueWins / result.games) * 100)}%). Recent-patch and age weighting puts the blue-side full-game signal at ${Math.round(weightedBlueWinRate * 100)}%. Historical lane assignments are not verified; neither figure is a lane-win rate.`
        : `No completed GRID games with these champion role tags on both sides were found; the historical full-game result is unknown.`,
    }];
  });
  const botDuos = (['blue', 'red'] as const).flatMap((side) => {
    const assignments = side === 'blue' ? blueByRole : redByRole;
    const botChampionId = assignments.get('Bot');
    const supportChampionId = assignments.get('Support');
    if (!botChampionId || !supportChampionId) return [];
    const result = evidence?.championPairs[pairKey(botChampionId, supportChampionId)];
    const botName = championById.get(botChampionId)?.name;
    const supportName = championById.get(supportChampionId)?.name;
    if (!botName || !supportName) return [];
    return [{
      side,
      botChampionId,
      supportChampionId,
      games: result?.games || 0,
      wins: result?.wins || 0,
      explanation: result?.games
        ? `GRID teams fielded both ${botName} and ${supportName} in ${result.games} completed games and won ${result.wins} (${Math.round((result.wins / result.games) * 100)}%). This is a whole-team co-pick record; historical bot-lane assignments are not verified.`
        : `No completed GRID games with ${botName} and ${supportName} selected together were found.`,
    }];
  });
  const playerSpecialties = (['blue', 'red'] as const).flatMap((side) => {
    const assignments = side === 'blue' ? blueAssignments : redAssignments;
    return assignments.flatMap((assignment) => {
      const role = normalizedRole(assignment.role);
      const roleChampionIds = champions
        .filter((champion) => champion.roles.some((championRole) => normalizedRole(championRole) === role))
        .map(({ id }) => id);
      const specialty = getPlayerSpecialty(assignment.playerId, assignment.championId, evidence, roleChampionIds);
      if (!specialty) return [];
      const championName = championById.get(assignment.championId)?.name;
      const playerName = assignment.playerName || evidence?.playerNames?.[assignment.playerId || ''];
      if (!championName || !playerName) return [];
      return [{
        side,
        role: assignment.role,
        championId: assignment.championId,
        playerName,
        games: specialty.games,
        wins: specialty.wins,
        baselineGames: specialty.baselineGames,
        baselineWins: specialty.baselineWins,
        nEff: specialty.nEff,
        baselineNEff: specialty.baselineNEff,
        explanation: specialtyExplanation(playerName, championName, `other ${role}-tagged champion baseline`, specialty),
      }];
    });
  });
  const ownAssignments = userSide === 'blue' ? blueAssignments : redAssignments;
  return {
    laneMatchups,
    botDuos,
    playerSpecialties,
    macroPlan: reviewDraftMacroPlan(userSide, ownAssignments, macroGames),
  };
}