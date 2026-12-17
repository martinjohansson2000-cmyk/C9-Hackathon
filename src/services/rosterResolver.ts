import { DRAFT_ROLES, enumerateRoleAssignments, normalizeDraftRole } from '../core/draftCore.ts';
import { isTestOrPlaceholderPlayerName, normalizeEntityName, normalizePlayerName } from '../core/entityNormalization.ts';
import { classifyLeagueTier } from '../core/leagueTier.ts';

export interface RosterScoutingRow {
  teamId: string;
  gameId: string;
  playerId?: string;
  playerName?: string;
  championId?: number;
  role?: string;
}

export interface RosterGameMetadata {
  gameId: string;
  seriesId?: string;
  startedAt?: string;
  gameNumber?: number;
  event?: string;
  finished: boolean;
  winnerTeamId?: string;
}

export interface YearlyRosterSnapshot {
  year: number;
  players: Array<{ playerId: string; playerName: string; role: string | null }>;
  games: number;
  lastPlayedAt: string;
}

export interface RosterPlayerHistory {
  playerId: string;
  playerName: string;
  currentTeamId: string;
  currentTeamGames: number;
  priorTeamGames: number;
  currentTeamSeries: number;
  priorTeamSeries: number;
  recentAcquisition: boolean;
  gamesPlayed: number;
  recentGames: number;
  championPicks: Record<number, number>;
  weightedChampionPicks: Record<number, number>;
  recentChampionPicks: Record<number, number>;
  currentTeamChampionPicks: Record<number, number>;
  priorTeamChampionPicks: Record<number, number>;
  championOutcomes: Record<number, { games: number; wins: number }>;
  rolesPlayed: Record<string, number>;
}

export interface ActiveRosterPlayer extends RosterPlayerHistory {
  role: string | null;
  /** Player portrait URL when a source provides one; views fall back to initials otherwise. */
  imageUrl?: string;
}

export interface RosterGameContinuity {
  gameId: string;
  seriesId?: string;
  startedAt?: string;
  overlapCount: number;
  rosterSize: number;
  classification: 'CURRENT_LINEUP' | 'PARTIAL_LINEUP' | 'PRIOR_ROSTER' | 'UNKNOWN';
  weight: number | null;
}

export interface TeamRosterIntelligence {
  teamId: string;
  activeRosterGameId?: string;
  activeRosterSeriesId?: string;
  activeRosterDate?: string;
  activeRoster: ActiveRosterPlayer[];
  activeStarterCount: number;
  currentLineupGames: number;
  partialLineupGames: number;
  priorRosterGames: number;
  weightedGames: number;
  totalIndexedGames: number;
  continuityBadge: string;
  gameContinuity: RosterGameContinuity[];
  yearlyRosters: YearlyRosterSnapshot[];
}

export interface RosterIntelligence {
  teams: Record<string, TeamRosterIntelligence>;
  playersById: Record<string, RosterPlayerHistory>;
}

export interface RosterContinuityArchive {
  rows: readonly RosterScoutingRow[];
  games: readonly RosterGameMetadata[];
}

interface CleanRosterRow extends RosterScoutingRow {
  teamId: string;
  gameId: string;
  playerId: string;
  playerName: string;
  game: RosterGameMetadata;
  normalizedRole: string | null;
}

function isChampionId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function gameTimestamp(game: RosterGameMetadata): number {
  const parsed = game.startedAt ? Date.parse(game.startedAt) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : 0;
}

function compareGames(left: RosterGameMetadata, right: RosterGameMetadata): number {
  return gameTimestamp(left) - gameTimestamp(right)
    || (left.gameNumber ?? 0) - (right.gameNumber ?? 0)
    || (left.seriesId ?? '').localeCompare(right.seriesId ?? '')
    || left.gameId.localeCompare(right.gameId);
}

function preferRow(existing: CleanRosterRow, incoming: CleanRosterRow): CleanRosterRow {
  const existingScore = Number(existing.normalizedRole !== null) + Number(isChampionId(existing.championId)) + Number(Boolean(existing.playerName));
  const incomingScore = Number(incoming.normalizedRole !== null) + Number(isChampionId(incoming.championId)) + Number(Boolean(incoming.playerName));
  return incomingScore > existingScore ? incoming : existing;
}

function cleanRows(rows: readonly RosterScoutingRow[], gamesById: Map<string, RosterGameMetadata>): CleanRosterRow[] {
  const idsByNormalizedName = new Map<string, Set<string>>();
  for (const row of rows) {
    const rawId = typeof row.playerId === 'string' ? row.playerId.trim() : '';
    const playerName = normalizePlayerName(row.playerName);
    if (isTestOrPlaceholderPlayerName(playerName)) continue;
    const normalizedName = playerName ? normalizeEntityName(playerName) : '';
    if (!rawId || !normalizedName) continue;
    const ids = idsByNormalizedName.get(normalizedName) ?? new Set<string>();
    ids.add(rawId);
    idsByNormalizedName.set(normalizedName, ids);
  }

  const unique = new Map<string, CleanRosterRow>();
  for (const row of rows) {
    if (typeof row.teamId !== 'string' || row.teamId.length === 0
      || typeof row.gameId !== 'string' || row.gameId.length === 0) continue;
    const rawId = typeof row.playerId === 'string' ? row.playerId.trim() : '';
    const trimmedName = normalizePlayerName(row.playerName);
    if (isTestOrPlaceholderPlayerName(trimmedName)) continue;
    const normalizedName = trimmedName ? normalizeEntityName(trimmedName) : '';
    let resolvedPlayerId = rawId;
    if (!resolvedPlayerId && normalizedName) {
      const matchedIds = idsByNormalizedName.get(normalizedName);
      resolvedPlayerId = matchedIds && matchedIds.size === 1
        ? [...matchedIds][0]
        : `name:${normalizedName}`;
    }
    if (!resolvedPlayerId) continue;
    const game = gamesById.get(row.gameId);
    if (!game?.finished) continue;
    const normalizedRole = typeof row.role === 'string' ? normalizeDraftRole(row.role) : null;
    const clean: CleanRosterRow = {
      ...row,
      teamId: row.teamId,
      gameId: row.gameId,
      playerId: resolvedPlayerId,
      playerName: trimmedName || resolvedPlayerId,
      game,
      normalizedRole,
      ...(isChampionId(row.championId) ? { championId: row.championId } : { championId: undefined }),
    };
    const key = `${clean.teamId}\u0000${clean.gameId}\u0000${clean.playerId}`;
    const existing = unique.get(key);
    unique.set(key, existing ? preferRow(existing, clean) : clean);
  }
  return [...unique.values()].sort((left, right) => compareGames(left.game, right.game)
    || left.teamId.localeCompare(right.teamId) || left.playerId.localeCompare(right.playerId));
}

export function prioritizeActiveRoster<T extends { playerId: string; playerName: string; role: string | null }>(
  players: readonly T[],
  maxPlayers = 5,
): T[] {
  const roleIndex = (role: string | null) => {
    const normalized = normalizeDraftRole(role ?? '');
    return normalized ? DRAFT_ROLES.indexOf(normalized) : DRAFT_ROLES.length;
  };
  return players
    .filter(({ playerName }) => !isTestOrPlaceholderPlayerName(playerName))
    .map((player) => ({ ...player, playerName: normalizePlayerName(player.playerName) }))
    .filter(({ playerName }) => playerName.length > 0)
    .sort((left, right) => roleIndex(left.role) - roleIndex(right.role)
      || left.playerName.localeCompare(right.playerName)
      || left.playerId.localeCompare(right.playerId))
    .slice(0, Math.max(0, Math.floor(maxPlayers)));
}

function resolveActiveRoles(
  players: CleanRosterRow[],
  teamRows: CleanRosterRow[],
  playerLanes?: ReadonlyMap<string, string>,
): Map<string, string | null> {
  const countByRole = new Map<string, number>();
  for (const player of players) {
    if (player.normalizedRole) countByRole.set(player.normalizedRole, (countByRole.get(player.normalizedRole) ?? 0) + 1);
  }

  const result = new Map<string, string | null>();
  const unresolved: CleanRosterRow[] = [];
  for (const player of players) {
    if (player.normalizedRole && countByRole.get(player.normalizedRole) === 1) result.set(player.playerId, player.normalizedRole);
    else unresolved.push(player);
  }
  if (unresolved.length === 0) return result;

  const reserved = new Set([...result.values()].filter((role): role is string => Boolean(role)));
  const rowsByPlayer = new Map<string, Map<string, CleanRosterRow>>();
  for (const row of teamRows) {
    if (!unresolved.some((player) => player.playerId === row.playerId)) continue;
    const byGame = rowsByPlayer.get(row.playerId) ?? new Map<string, CleanRosterRow>();
    byGame.set(row.gameId, row);
    rowsByPlayer.set(row.playerId, byGame);
  }

  const optionsByPlayer = unresolved.map((player) => {
    const history = [...(rowsByPlayer.get(player.playerId)?.values() ?? [])]
      .sort((left, right) => compareGames(right.game, left.game));
    const scores = new Map<string, number>();
    let evidenceIndex = 0;
    for (const entry of history) {
      if (!entry.normalizedRole) continue;
      const recency = Math.pow(0.9, evidenceIndex++);
      scores.set(entry.normalizedRole, (scores.get(entry.normalizedRole) ?? 0) + recency);
    }
    if (player.normalizedRole) scores.set(player.normalizedRole, (scores.get(player.normalizedRole) ?? 0) + 10);
    return [...scores.entries()]
      .filter(([role]) => !reserved.has(role) && DRAFT_ROLES.includes(role as typeof DRAFT_ROLES[number]))
      .map(([role, score]) => ({ role, score }));
  });
  const assignments = enumerateRoleAssignments(optionsByPlayer, DRAFT_ROLES, true);
  const bestScore = Math.max(0, ...assignments.map(({ score }) => score));
  const bestAssignments = assignments.filter(({ score }) => Math.abs(score - bestScore) <= 0.000001);
  unresolved.forEach((player, index) => {
    const candidate = bestAssignments[0]?.roles[index] ?? null;
    result.set(player.playerId, candidate && bestAssignments.every(({ roles }) => roles[index] === candidate) ? candidate : null);
  });
  // Verified-lane fallback (single-lane profile, else single manual
  // override, resolved by the caller): fills only still-unassigned
  // starters whose fallback lane is not already taken in this lineup.
  for (const player of unresolved) {
    if (result.get(player.playerId)) continue;
    const lane = playerLanes?.get(player.playerId) ?? null;
    if (lane && !reserved.has(lane) && DRAFT_ROLES.includes(lane as typeof DRAFT_ROLES[number])) {
      result.set(player.playerId, lane);
      reserved.add(lane);
    }
  }
  return result;
}

function increment(record: Record<number, number>, championId: number | undefined, amount = 1): void {
  if (!isChampionId(championId)) return;
  record[championId] = (record[championId] ?? 0) + amount;
}

function buildPlayerHistories(rows: CleanRosterRow[], gameWeights: ReadonlyMap<string, number>): Record<string, RosterPlayerHistory> {
  const rowsByPlayer = new Map<string, CleanRosterRow[]>();
  for (const row of rows) {
    const entries = rowsByPlayer.get(row.playerId) ?? [];
    entries.push(row);
    rowsByPlayer.set(row.playerId, entries);
  }

  const profiles: Record<string, RosterPlayerHistory> = {};
  for (const [playerId, unsortedRows] of rowsByPlayer) {
    const playerRows = [...unsortedRows].sort((left, right) => compareGames(left.game, right.game)
      || left.teamId.localeCompare(right.teamId));
    const latest = playerRows[playerRows.length - 1];
    if (!latest) continue;
    const gamesById = new Map<string, CleanRosterRow>();
    for (const row of playerRows) gamesById.set(row.gameId, row);
    const careerGames = [...gamesById.values()].sort((left, right) => compareGames(left.game, right.game));
    const currentTeamId = latest.teamId;
    const currentStintStart = careerGames.reduce((start, row, index) => row.teamId === currentTeamId ? start : index + 1, 0);
    const currentTeamRows = careerGames.slice(currentStintStart).filter(({ teamId }) => teamId === currentTeamId);
    const priorTeamRows = careerGames.slice(0, currentStintStart);
    const currentTeamGameIds = new Set(currentTeamRows.map(({ gameId }) => gameId));
    const recentRows = careerGames.slice(-10);
    const championPicks: Record<number, number> = {};
    const weightedChampionPicks: Record<number, number> = {};
    const recentChampionPicks: Record<number, number> = {};
    const currentTeamChampionPicks: Record<number, number> = {};
    const priorTeamChampionPicks: Record<number, number> = {};
    const championOutcomes: Record<number, { games: number; wins: number }> = {};
    const rolesPlayed: Record<string, number> = {};

    for (const row of careerGames) {
      increment(championPicks, row.championId);
      increment(weightedChampionPicks, row.championId, gameWeights.get(row.gameId) ?? 1);
      if (currentTeamGameIds.has(row.gameId)) increment(currentTeamChampionPicks, row.championId);
      else increment(priorTeamChampionPicks, row.championId);
      if (row.normalizedRole) rolesPlayed[row.normalizedRole] = (rolesPlayed[row.normalizedRole] ?? 0) + 1;
      if (isChampionId(row.championId) && row.game.winnerTeamId) {
        const outcome = championOutcomes[row.championId] ?? { games: 0, wins: 0 };
        outcome.games += 1;
        outcome.wins += Number(row.game.winnerTeamId === row.teamId);
        championOutcomes[row.championId] = outcome;
      }
    }
    for (const row of recentRows) increment(recentChampionPicks, row.championId);

    const currentSeries = new Set(currentTeamRows.map(({ game }) => game.seriesId || game.gameId));
    const priorSeries = new Set(priorTeamRows.map(({ game }) => game.seriesId || game.gameId));
    profiles[playerId] = {
      playerId,
      playerName: latest.playerName,
      currentTeamId,
      currentTeamGames: currentTeamRows.length,
      priorTeamGames: priorTeamRows.length,
      currentTeamSeries: currentSeries.size,
      priorTeamSeries: priorSeries.size,
      recentAcquisition: currentSeries.size <= 2,
      gamesPlayed: careerGames.length,
      recentGames: recentRows.length,
      championPicks,
      weightedChampionPicks,
      recentChampionPicks,
      currentTeamChampionPicks,
      priorTeamChampionPicks,
      championOutcomes,
      rolesPlayed,
    };
  }
  return profiles;
}

function continuityWeight(overlapCount: number): RosterGameContinuity['weight'] {
  if (overlapCount === 5) return 1;
  if (overlapCount >= 3) return 0.6;
  if (overlapCount <= 2) return 0.2;
  return null;
}

function makeContinuityBadge(activeRoster: ActiveRosterPlayer[], currentLineupGames: number, totalGames: number): string {
  if (activeRoster.length !== 5) return `${activeRoster.length}/5 active starters · ${totalGames} indexed games`;
  const acquisition = activeRoster.find((player) => player.recentAcquisition && player.priorTeamGames > 0);
  if (acquisition) {
    const role = acquisition.role ?? 'Unassigned role';
    return `Roster Update: ${role} · ${acquisition.currentTeamGames}G with team + ${acquisition.priorTeamGames}G prior`;
  }
  return `5/5 Active Starters · ${currentLineupGames}G`;
}

function rosterCalendarYear(game: RosterGameMetadata): number | undefined {
  const timestamp = Date.parse(game.startedAt || '');
  return Number.isFinite(timestamp) ? new Date(timestamp).getUTCFullYear() : undefined;
}

function buildYearlyRosters(
  teamGames: Array<{ gameId: string; game: RosterGameMetadata; rows: CleanRosterRow[] }>,
  teamRows: CleanRosterRow[],
  playerLanes?: ReadonlyMap<string, string>,
  archiveTeamGames: Array<{ gameId: string; game: RosterGameMetadata; rows: CleanRosterRow[] }> = [],
): YearlyRosterSnapshot[] {
  const candidatesByYear = new Map<number, Map<string, YearlyRosterSnapshot>>();
  const gameRowsById = new Map(teamGames.map((entry) => [entry.gameId, entry]));
  for (const entry of archiveTeamGames) {
    if (!gameRowsById.has(entry.gameId)) gameRowsById.set(entry.gameId, entry);
  }
  for (const { game, rows } of gameRowsById.values()) {
    const year = rosterCalendarYear(game);
    if (year === undefined || year < 2014 || year > 2026 || classifyLeagueTier(game.event) !== 'tier1') continue;
    const uniqueRows = [...new Map(rows.map((row) => [row.playerId, row])).values()];
    if (uniqueRows.length !== 5) continue;
    const roles = resolveActiveRoles(uniqueRows, teamRows, playerLanes);
    const players = uniqueRows.map((row) => ({
      playerId: row.playerId,
      playerName: row.playerName,
      role: roles.get(row.playerId) ?? null,
    })).sort((left, right) => {
      const leftRole = left.role ? DRAFT_ROLES.indexOf(left.role as typeof DRAFT_ROLES[number]) : DRAFT_ROLES.length;
      const rightRole = right.role ? DRAFT_ROLES.indexOf(right.role as typeof DRAFT_ROLES[number]) : DRAFT_ROLES.length;
      return leftRole - rightRole || left.playerId.localeCompare(right.playerId);
    });
    const signature = players.map(({ playerId }) => playerId).sort().join('\u0000');
    const yearCandidates = candidatesByYear.get(year) ?? new Map<string, YearlyRosterSnapshot>();
    const existing = yearCandidates.get(signature);
    const existingTime = Date.parse(existing?.lastPlayedAt || '');
    const gameTime = Date.parse(game.startedAt || '');
    const lastPlayedAt = !existing || (Number.isFinite(gameTime) && (!Number.isFinite(existingTime) || gameTime > existingTime))
      ? game.startedAt ?? ''
      : existing.lastPlayedAt;
    yearCandidates.set(signature, {
      year,
      players,
      games: (existing?.games ?? 0) + 1,
      lastPlayedAt,
    });
    candidatesByYear.set(year, yearCandidates);
  }
  return [...candidatesByYear.entries()].map(([year, candidates]) => {
    const ranked = [...candidates.values()].sort((left, right) =>
      right.games - left.games
      || Date.parse(right.lastPlayedAt || '') - Date.parse(left.lastPlayedAt || '')
      || left.players.map(({ playerId }) => playerId).join('|').localeCompare(right.players.map(({ playerId }) => playerId).join('|')));
    return ranked[0];
  }).filter((snapshot): snapshot is YearlyRosterSnapshot => Boolean(snapshot))
    .sort((left, right) => right.year - left.year);
}

export function getYearlyRosterContinuity(
  yearlyRosters: readonly YearlyRosterSnapshot[] | undefined,
  selectedYear: number,
): { latestYear?: number; matchedPlayers: number | null } {
  const snapshots = [...(yearlyRosters ?? [])].sort((left, right) => right.year - left.year);
  const current = snapshots[0];
  const selected = snapshots.find((snapshot) => snapshot.year === selectedYear);
  if (!current || !selected || current.players.length !== 5 || selected.players.length !== 5) {
    return { ...(current ? { latestYear: current.year } : {}), matchedPlayers: null };
  }
  const currentIds = new Set(current.players.map(({ playerId }) => playerId));
  const currentNames = new Set(current.players
    .map(({ playerName }) => normalizeEntityName(playerName))
    .filter(Boolean));
  return {
    latestYear: current.year,
    matchedPlayers: selected.players.filter(({ playerId, playerName }) => currentIds.has(playerId)
      || (normalizeEntityName(playerName) !== '' && currentNames.has(normalizeEntityName(playerName)))).length,
  };
}

export function buildRosterIntelligence(
  rows: readonly RosterScoutingRow[],
  games: readonly RosterGameMetadata[],
  gameWeights: ReadonlyMap<string, number> = new Map(),
  playerLanes?: ReadonlyMap<string, string>,
  continuityArchive?: RosterContinuityArchive,
): RosterIntelligence {
  const gamesById = new Map(games.map((game) => [game.gameId, game]));
  const cleanedRows = cleanRows(rows, gamesById);
  const archiveGamesById = new Map([...games, ...(continuityArchive?.games ?? [])].map((game) => [game.gameId, game]));
  const archiveCleanRows = cleanRows(continuityArchive?.rows ?? [], archiveGamesById);
  const playersById = buildPlayerHistories(cleanedRows, gameWeights);
  const rowsByTeam = new Map<string, CleanRosterRow[]>();
  const rowsByTeamGame = new Map<string, Map<string, CleanRosterRow[]>>();
  const archiveRowsByTeam = new Map<string, CleanRosterRow[]>();
  const archiveRowsByTeamGame = new Map<string, Map<string, CleanRosterRow[]>>();
  for (const row of cleanedRows) {
    const teamRows = rowsByTeam.get(row.teamId) ?? [];
    teamRows.push(row);
    rowsByTeam.set(row.teamId, teamRows);
    const gamesForTeam = rowsByTeamGame.get(row.teamId) ?? new Map<string, CleanRosterRow[]>();
    const gameRows = gamesForTeam.get(row.gameId) ?? [];
    gameRows.push(row);
    gamesForTeam.set(row.gameId, gameRows);
    rowsByTeamGame.set(row.teamId, gamesForTeam);
  }
  for (const row of archiveCleanRows) {
    const teamRows = archiveRowsByTeam.get(row.teamId) ?? [];
    teamRows.push(row);
    archiveRowsByTeam.set(row.teamId, teamRows);
    const gamesForTeam = archiveRowsByTeamGame.get(row.teamId) ?? new Map<string, CleanRosterRow[]>();
    const gameRows = gamesForTeam.get(row.gameId) ?? [];
    gameRows.push(row);
    gamesForTeam.set(row.gameId, gameRows);
    archiveRowsByTeamGame.set(row.teamId, gamesForTeam);
  }

  const teams: Record<string, TeamRosterIntelligence> = {};
  const teamIds = new Set([...rowsByTeam.keys(), ...archiveRowsByTeam.keys()]);
  for (const teamId of teamIds) {
    const teamRows = rowsByTeam.get(teamId) ?? [];
    const teamGames = [...(rowsByTeamGame.get(teamId)?.entries() ?? [])]
      .map(([gameId, gameRows]) => ({ gameId, game: gameRows[0].game, rows: gameRows }))
      .sort((left, right) => compareGames(left.game, right.game));
    const archiveTeamGames = [...(archiveRowsByTeamGame.get(teamId)?.entries() ?? [])]
      .map(([gameId, gameRows]) => ({ gameId, game: gameRows[0].game, rows: gameRows }))
      .sort((left, right) => compareGames(left.game, right.game));
    const latestGame = [...teamGames].reverse().find(({ game }) => game.finished);
    const activeRows = latestGame?.rows ?? [];
    const activeRoles = resolveActiveRoles(activeRows, teamRows, playerLanes);
    const activeRoster = activeRows.map((row): ActiveRosterPlayer | null => {
      const history = playersById[row.playerId];
      return history ? { ...history, role: activeRoles.get(row.playerId) ?? null } : null;
    }).filter((player): player is ActiveRosterPlayer => player !== null)
      .sort((left, right) => {
        const leftIndex = left.role ? DRAFT_ROLES.indexOf(left.role as typeof DRAFT_ROLES[number]) : -1;
        const rightIndex = right.role ? DRAFT_ROLES.indexOf(right.role as typeof DRAFT_ROLES[number]) : -1;
        if (leftIndex < 0 && rightIndex < 0) return left.playerId.localeCompare(right.playerId);
        if (leftIndex < 0) return 1;
        if (rightIndex < 0) return -1;
        return leftIndex - rightIndex || left.playerId.localeCompare(right.playerId);
      });
    const activePlayerIds = new Set(activeRoster.map(({ playerId }) => playerId));
    const activeStarterCount = activeRoster.length;
    const gameContinuity: RosterGameContinuity[] = teamGames.map(({ gameId, game, rows: gameRows }) => {
      const overlapCount = new Set(gameRows.map(({ playerId }) => playerId).filter((playerId) => activePlayerIds.has(playerId))).size;
      if (activeStarterCount < 5) {
        return {
          gameId,
          ...(game.seriesId ? { seriesId: game.seriesId } : {}),
          ...(game.startedAt ? { startedAt: game.startedAt } : {}),
          overlapCount,
          rosterSize: new Set(gameRows.map(({ playerId }) => playerId)).size,
          classification: 'UNKNOWN',
          weight: null,
        };
      }
      const classification: RosterGameContinuity['classification'] = overlapCount === 5 ? 'CURRENT_LINEUP'
        : overlapCount >= 3 ? 'PARTIAL_LINEUP' : 'PRIOR_ROSTER';
      return {
        gameId,
        ...(game.seriesId ? { seriesId: game.seriesId } : {}),
        ...(game.startedAt ? { startedAt: game.startedAt } : {}),
        overlapCount,
        rosterSize: new Set(gameRows.map(({ playerId }) => playerId)).size,
        classification,
        weight: continuityWeight(overlapCount),
      };
    });
    const currentLineupGames = gameContinuity.filter(({ classification }) => classification === 'CURRENT_LINEUP').length;
    const partialLineupGames = gameContinuity.filter(({ classification }) => classification === 'PARTIAL_LINEUP').length;
    const priorRosterGames = gameContinuity.filter(({ classification }) => classification === 'PRIOR_ROSTER').length;
    const weightedGames = gameContinuity.reduce((sum, entry) => sum + (entry.weight ?? 0), 0);
    teams[teamId] = {
      teamId,
      ...(latestGame ? { activeRosterGameId: latestGame.gameId } : {}),
      ...(latestGame?.game.seriesId ? { activeRosterSeriesId: latestGame.game.seriesId } : {}),
      ...(latestGame?.game.startedAt ? { activeRosterDate: latestGame.game.startedAt } : {}),
      activeRoster,
      activeStarterCount,
      currentLineupGames,
      partialLineupGames,
      priorRosterGames,
      weightedGames,
      totalIndexedGames: teamGames.length,
      continuityBadge: makeContinuityBadge(activeRoster, currentLineupGames, teamGames.length),
      gameContinuity,
      yearlyRosters: buildYearlyRosters(teamGames, [...teamRows, ...(archiveRowsByTeam.get(teamId) ?? [])], playerLanes, archiveTeamGames),
    };
  }
  return { teams, playersById };
}