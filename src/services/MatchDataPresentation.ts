import type { GridTeam, SelectedTeam, TeamSide } from '../types/Draft.ts';
import type { GridDraftLineup, GridGame, GridSeries } from '../types/MatchData.ts';
import { DRAFT_ROLES, normalizeDraftRole, normalizeExplicitRoleId } from '../core/draftCore.ts';
import { normalizeEntityName, normalizePlayerName } from '../core/entityNormalization.ts';
import { dedupeGamesByCanonicalKey } from '../core/gameIdentity.ts';
import { classifyLeagueTier, type LeagueTier } from '../core/leagueTier.ts';
import { comparePatchChronology, formatPatchLabel, isInternationalTournament, parsePatchKey } from '../core/patchMeta.ts';

export function getMatchDataHubView(loading: boolean, seriesCount: number): 'loading' | 'empty' | 'populated' {
  if (loading) return 'loading';
  return seriesCount > 0 ? 'populated' : 'empty';
}

export function getGridGameSides(game: GridGame) {
  return game.team1Side === 'blue'
    ? { blue: { teamId: game.team1Id, name: game.team1Name }, red: { teamId: game.team2Id, name: game.team2Name } }
    : { blue: { teamId: game.team2Id, name: game.team2Name }, red: { teamId: game.team1Id, name: game.team1Name } };
}

/** Deduplicates each side by stable player ID or normalized IGN and canonicalizes its recorded lane. */
export function normalizeGameLineup(lineup: GridDraftLineup): GridDraftLineup {
  const normalizeSide = (players: GridDraftLineup[TeamSide]): GridDraftLineup[TeamSide] => {
    const result: GridDraftLineup[TeamSide] = [];
    for (const pick of players) {
      const playerId = String(pick.playerId ?? '').trim();
      const playerName = normalizePlayerName(pick.playerName);
      const playerNameKey = normalizeEntityName(playerName);
      const playerIdKey = playerId.toLocaleLowerCase();
      const duplicateIndex = result.findIndex((existing) =>
        (playerIdKey && existing.playerId.toLocaleLowerCase() === playerIdKey)
        || (playerNameKey && normalizeEntityName(existing.playerName) === playerNameKey));
      const role = normalizeDraftRole(pick.role) ?? '';
      const normalizedPick = { ...pick, playerId, playerName, role };
      if (duplicateIndex < 0) {
        result.push(normalizedPick);
        continue;
      }

      const existing = result[duplicateIndex]!;
      const selectedChampion = existing.championId < 0 && normalizedPick.championId >= 0 ? normalizedPick : existing;
      result[duplicateIndex] = {
        ...existing,
        championId: selectedChampion.championId,
        ...(selectedChampion.championName || existing.championName || normalizedPick.championName
          ? { championName: selectedChampion.championName ?? existing.championName ?? normalizedPick.championName }
          : {}),
        playerId: existing.playerId || normalizedPick.playerId,
        playerName: existing.playerName || normalizedPick.playerName,
        role: existing.role || normalizedPick.role,
        ...(existing.profileRoles?.length || !normalizedPick.profileRoles?.length ? {} : { profileRoles: normalizedPick.profileRoles }),
        ...(existing.manualRoles?.length || !normalizedPick.manualRoles?.length ? {} : { manualRoles: normalizedPick.manualRoles }),
      };
    }
    return result;
  };

  return { blue: normalizeSide(lineup.blue), red: normalizeSide(lineup.red) };
}

export function groupGridGamesBySeries(games: GridGame[]): Map<string, GridGame[]> {
  const grouped = new Map<string, GridGame[]>();
  dedupeGamesByCanonicalKey(games).forEach((game) => {
    const seriesGames = grouped.get(game.seriesId) ?? [];
    seriesGames.push(game);
    grouped.set(game.seriesId, seriesGames);
  });
  grouped.forEach((items) => items.sort((left, right) => left.gameNumber - right.gameNumber));
  return grouped;
}

const IMPORTED_SERIES_PROXIMITY_MS = 36 * 60 * 60 * 1000;

function normalizedHubName(value: string | null | undefined): string {
  return String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function hubSeriesTier(series: GridSeries): LeagueTier {
  if (series.tier === 'tier2_plus') return 'tier2_plus';
  return classifyLeagueTier(`${series.event} ${series.stage}`);
}

function hubSeriesFromSource(series: GridSeries | undefined, seriesId: string, games: readonly GridGame[]): GridSeries {
  const firstGame = games[0];
  const fallbackTeams = firstGame ? `${firstGame.team1Name} vs ${firstGame.team2Name}` : '';
  const source = series ?? {
    seriesId,
    event: '',
    stage: '',
    scheduledStart: firstGame?.startedAt ?? '',
    teams: fallbackTeams,
    file: '',
  };
  const tier = hubSeriesTier(source);
  return { ...source, tier };
}

export function normalizeMatchHubSeries(series: GridSeries[], games: GridGame[]): {
  series: GridSeries[];
  gamesBySeries: Map<string, GridGame[]>;
} {
  const uniqueGames = dedupeGamesByCanonicalKey(games);
  const sourceSeriesById = new Map(series.map((entry) => [entry.seriesId, entry]));
  const sourceGamesBySeries = groupGridGamesBySeries(uniqueGames);
  const normalizedSeries: GridSeries[] = [];
  const gamesBySeries = new Map<string, GridGame[]>();

  for (const [sourceId, sourceGames] of sourceGamesBySeries) {
    const regularGames = sourceGames.filter((game) => !game.gameId.startsWith('oe:') && !game.seriesId.startsWith('oe:'));
    if (regularGames.length === 0) continue;
    const source = hubSeriesFromSource(sourceSeriesById.get(sourceId), sourceId, regularGames);
    normalizedSeries.push(source);
    gamesBySeries.set(source.seriesId, regularGames);
  }

  type ImportedGameEntry = {
    game: GridGame;
    source: GridSeries;
    contextKey: string;
    teamNames: [string, string];
    timestamp: number;
  };
  type ImportedSeriesCluster = {
    contextKey: string;
    source: GridSeries;
    teamNames: [string, string];
    games: GridGame[];
    maxGameNumber: number;
    latestTimestamp: number;
  };

  const importedEntries: ImportedGameEntry[] = uniqueGames.flatMap((game) => {
    if (!game.gameId.startsWith('oe:') && !game.seriesId.startsWith('oe:')) return [];
    const source = hubSeriesFromSource(sourceSeriesById.get(game.seriesId), game.seriesId, [game]);
    const names = [game.team1Name, game.team2Name].filter(Boolean);
    const sourcePair = source.teams.split(/\s+vs\.?\s+/i).filter(Boolean);
    const teamNames = (names.length === 2 ? names : sourcePair.length === 2 ? sourcePair : [
      game.team1Name || (game.team1Id ? `Team ${game.team1Id}` : 'Unknown team 1'),
      game.team2Name || (game.team2Id ? `Team ${game.team2Id}` : 'Unknown team 2'),
    ]) as [string, string];
    const sortedNames = [...teamNames].sort((left, right) => normalizedHubName(left).localeCompare(normalizedHubName(right))) as [string, string];
    const contextKey = [normalizedHubName(source.event), normalizedHubName(source.stage), ...sortedNames.map(normalizedHubName)].join('|');
    const timestamp = Date.parse(game.startedAt || source.scheduledStart);
    return [{ game, source, contextKey, teamNames: sortedNames, timestamp: Number.isFinite(timestamp) ? timestamp : 0 }];
  }).sort((left, right) => left.timestamp - right.timestamp
    || left.game.gameNumber - right.game.gameNumber
    || left.game.gameId.localeCompare(right.game.gameId));

  const importedClusters: ImportedSeriesCluster[] = [];
  const importedClustersByContext = new Map<string, ImportedSeriesCluster[]>();
  for (const entry of importedEntries) {
    const gameNumber = Number.isSafeInteger(entry.game.gameNumber) && entry.game.gameNumber > 0 ? entry.game.gameNumber : 1;
    let contextClusters = importedClustersByContext.get(entry.contextKey);
    if (!contextClusters) {
      contextClusters = [];
      importedClustersByContext.set(entry.contextKey, contextClusters);
    }
    const candidate = gameNumber > 1
      ? contextClusters
        .filter((cluster) => cluster.contextKey === entry.contextKey
          && gameNumber === cluster.maxGameNumber + 1
          && !cluster.games.some((game) => game.gameNumber === gameNumber)
          && entry.timestamp > 0
          && cluster.latestTimestamp > 0
          && entry.timestamp >= cluster.latestTimestamp
          && entry.timestamp - cluster.latestTimestamp <= IMPORTED_SERIES_PROXIMITY_MS)
        .sort((left, right) => right.latestTimestamp - left.latestTimestamp)[0]
      : undefined;
    if (candidate) {
      candidate.games.push(entry.game);
      candidate.maxGameNumber = gameNumber;
      candidate.latestTimestamp = entry.timestamp;
      continue;
    }
    const cluster = {
      contextKey: entry.contextKey,
      source: entry.source,
      teamNames: entry.teamNames,
      games: [entry.game],
      maxGameNumber: gameNumber,
      latestTimestamp: entry.timestamp,
    };
    importedClusters.push(cluster);
    contextClusters.push(cluster);
  }

  for (const [index, cluster] of importedClusters.entries()) {
    const orderedGames = [...cluster.games].sort((left, right) => left.gameNumber - right.gameNumber
      || left.startedAt.localeCompare(right.startedAt)
      || left.gameId.localeCompare(right.gameId));
    const firstGame = orderedGames[0];
    const canonicalId = `oe:match:${normalizedHubName(cluster.source.event)}:${normalizedHubName(cluster.teamNames[0])}:${normalizedHubName(cluster.teamNames[1])}:${firstGame.gameId || index}`;
    const tier = hubSeriesTier(cluster.source);
    const startGame = [...orderedGames].sort((left, right) => {
      const leftTime = Date.parse(left.startedAt) || 0;
      const rightTime = Date.parse(right.startedAt) || 0;
      return leftTime - rightTime;
    })[0];
    normalizedSeries.push({
      ...cluster.source,
      seriesId: canonicalId,
      scheduledStart: startGame?.startedAt || cluster.source.scheduledStart,
      teams: `${cluster.teamNames[0]} vs ${cluster.teamNames[1]}`,
      tier,
    });
    gamesBySeries.set(canonicalId, orderedGames);
  }

  const representedSourceIds = new Set(uniqueGames.map((game) => game.seriesId));
  for (const source of series) {
    if (representedSourceIds.has(source.seriesId)) continue;
    normalizedSeries.push(hubSeriesFromSource(source, source.seriesId, []));
  }

  return { series: normalizedSeries, gamesBySeries };
}

export type GridSeriesSortMode = 'newest' | 'oldest' | 'most-games';
export type GridSeriesTierFilter = 'all' | LeagueTier;

export interface GridSeriesFilterOptions {
  year?: string;
  region?: string;
  event?: string;
  patch?: string;
  tier?: GridSeriesTierFilter;
  sort?: GridSeriesSortMode;
}

const GRID_REGION_ORDER = ['Korea', 'China', 'EMEA', 'North America', 'South America', 'Americas', 'International', 'Other'];

/** Coarse competitive region for a series, derived from its league/event. */
export function gridSeriesRegion(series: GridSeries): string {
  const leagueCode = gridSeriesLeagueCode(series);
  switch (leagueCode) {
    case 'LCK': return 'Korea';
    case 'LPL': return 'China';
    case 'LEC': return 'EMEA';
    case 'LCS': return 'North America';
    case 'LTA': {
      const event = series.event ?? '';
      if (/\bNorth\b/i.test(event)) return 'North America';
      if (/\bSouth\b/i.test(event)) return 'South America';
      return 'Americas';
    }
    case 'International': return 'International';
    default: return 'Other';
  }
}

export function gridSeriesLeagueCode(series: GridSeries): string {
  if (isInternationalTournament(series.event)) return 'International';
  const match = /(?:^|[^A-Z0-9])(LCK|LEC|LPL|LCS|LTA)(?:$|[^A-Z0-9])/i.exec(series.event ?? '');
  return match ? match[1].toUpperCase() : (series.event?.trim() || 'Other');
}

export function gridSeriesYear(series: GridSeries, gamesBySeries: Map<string, GridGame[]>): string {
  const scheduledYear = String(series.scheduledStart ?? '').slice(0, 4);
  if (/^\d{4}$/.test(scheduledYear)) return scheduledYear;
  const itemGames = gamesBySeries.get(series.seriesId) ?? [];
  const years = itemGames.map((game) => String(game.startedAt ?? '').slice(0, 4)).filter((year) => /^\d{4}$/.test(year));
  const sortedYears = years.sort();
  return sortedYears[sortedYears.length - 1] ?? '';
}

function canonicalHubPatch(patch: string | null | undefined): string | null {
  return patch && parsePatchKey(patch) ? formatPatchLabel(patch) : null;
}

export function listGridSeriesFilterOptions(series: GridSeries[], gamesBySeries: Map<string, GridGame[]>): {
  years: string[];
  regions: string[];
  events: string[];
  patches: string[];
} {
  const years = new Set<string>();
  const regions = new Set<string>();
  const events = new Set<string>();
  const patches = new Set<string>();
  for (const item of series) {
    const year = gridSeriesYear(item, gamesBySeries);
    if (year) years.add(year);
    regions.add(gridSeriesRegion(item));
    events.add(gridSeriesLeagueCode(item));
    for (const game of gamesBySeries.get(item.seriesId) ?? []) {
      const patch = canonicalHubPatch(game.patch);
      if (patch) patches.add(patch);
    }
  }
  return {
    years: [...years].sort((a, b) => b.localeCompare(a)),
    regions: GRID_REGION_ORDER.filter((region) => regions.has(region)),
    events: [...events].sort((a, b) => a.localeCompare(b)),
    patches: [...patches].sort((a, b) => comparePatchChronology(b, a)),
  };
}

export function filterGridSeries(
  series: GridSeries[],
  gamesBySeries: Map<string, GridGame[]>,
  query: string,
  options: GridSeriesFilterOptions = {},
): GridSeries[] {
  const normalized = query.trim().toLowerCase();
  const sort = options.sort ?? 'newest';
  const patchFilter = canonicalHubPatch(options.patch);
  const byNewestWithTiebreak = (left: GridSeries, right: GridSeries) =>
    right.scheduledStart.localeCompare(left.scheduledStart) || left.seriesId.localeCompare(right.seriesId);
  return series
    .filter((item) => {
      const itemGames = gamesBySeries.get(item.seriesId) || [];
      if (options.year && gridSeriesYear(item, gamesBySeries) !== options.year) return false;
      if (options.region && gridSeriesRegion(item) !== options.region) return false;
      if (options.event && gridSeriesLeagueCode(item) !== options.event) return false;
      if (options.tier && options.tier !== 'all' && hubSeriesTier(item) !== options.tier) return false;
      if (options.patch && (!patchFilter || !itemGames.some((game) => canonicalHubPatch(game.patch) === patchFilter))) return false;
      if (!normalized) return true;
      return `${item.teams} ${item.event} ${item.stage} ${itemGames.map((game) => `${game.patch} ${game.startedAt} ${game.team1Name} ${game.team2Name} ${game.gameNumber}`).join(' ')}`
        .toLowerCase().includes(normalized);
    })
    .sort((left, right) => {
      if (sort === 'oldest') {
        return left.scheduledStart.localeCompare(right.scheduledStart) || left.seriesId.localeCompare(right.seriesId);
      }
      if (sort === 'most-games') {
        const gameDifference = (gamesBySeries.get(right.seriesId)?.length ?? 0) - (gamesBySeries.get(left.seriesId)?.length ?? 0);
        return gameDifference || byNewestWithTiebreak(left, right);
      }
      return byNewestWithTiebreak(left, right);
    });
}

export function getPlayerRoleSlots(team: SelectedTeam | null) {
  return Array.from({ length: DRAFT_ROLES.length }, (_, index) => team?.players?.[index]?.role || 'Unassigned');
}

type DraftRole = (typeof DRAFT_ROLES)[number];
type RoleSource = 'recorded' | 'champion-metadata' | 'unassigned';
type RoleCandidate = { role: DraftRole; source: Exclude<RoleSource, 'unassigned'>; preference: number };

const TEAM_ROLE_ORDER = new Map<DraftRole, number>(DRAFT_ROLES.map((role, index) => [role, index]));

interface RoleAssignment {
  roles: Array<{ role: DraftRole | null; source: RoleSource; preference: number }>;
  assigned: number;
  recorded: number;
  preference: number;
}

function roleCandidates(player: { role?: string | null; roleCandidates?: readonly string[] }): RoleCandidate[] {
  const candidates: RoleCandidate[] = [];
  const recorded = player.role ? normalizeDraftRole(player.role) : null;
  if (recorded) candidates.push({ role: recorded, source: 'recorded', preference: 0 });
  for (const [index, rawRole] of (player.roleCandidates ?? []).entries()) {
    const role = normalizeDraftRole(rawRole);
    if (role && !candidates.some((candidate) => candidate.role === role)) {
      candidates.push({ role, source: 'champion-metadata', preference: index + 1 });
    }
  }
  return candidates;
}

function betterAssignment(candidate: RoleAssignment, current: RoleAssignment | undefined): boolean {
  if (!current) return true;
  if (candidate.assigned !== current.assigned) return candidate.assigned > current.assigned;
  if (candidate.recorded !== current.recorded) return candidate.recorded > current.recorded;
  if (candidate.preference !== current.preference) return candidate.preference < current.preference;
  return false;
}

/** Deduplicates player IDs, resolves flex roles without lane collisions, and keeps unresolved players visible last. */
export function orderPlayersByDraftRole<T extends { playerId: string; role?: string | null; roleCandidates?: readonly string[] }>(players: readonly T[]): Array<T & { role: string | null; roleSource: RoleSource }> {
  const seenPlayerIds = new Set<string>();
  const uniquePlayers = players.flatMap((player, originalIndex) => {
    if (player.playerId && seenPlayerIds.has(player.playerId)) return [];
    if (player.playerId) seenPlayerIds.add(player.playerId);
    return [{ player, originalIndex, candidates: roleCandidates(player) }];
  });
  const memo = new Map<string, RoleAssignment>();
  const solve = (index: number, usedMask: number): RoleAssignment => {
    if (index >= uniquePlayers.length) return { roles: [], assigned: 0, recorded: 0, preference: 0 };
    const key = `${index}:${usedMask}`;
    const cached = memo.get(key);
    if (cached) return cached;
    const options = [
      ...uniquePlayers[index]!.candidates.filter(({ role }) => !(usedMask & (1 << TEAM_ROLE_ORDER.get(role)!))),
      null,
    ];
    let best: RoleAssignment | undefined;
    for (const option of options) {
      const nextMask = option ? usedMask | (1 << TEAM_ROLE_ORDER.get(option.role)!) : usedMask;
      const tail = solve(index + 1, nextMask);
      const assignment: RoleAssignment = {
        roles: [{ role: option?.role ?? null, source: option?.source ?? 'unassigned', preference: option?.preference ?? 0 }, ...tail.roles],
        assigned: tail.assigned + Number(Boolean(option)),
        recorded: tail.recorded + Number(option?.source === 'recorded'),
        preference: tail.preference + (option?.preference ?? 0),
      };
      if (betterAssignment(assignment, best)) best = assignment;
    }
    const result = best ?? { roles: [], assigned: 0, recorded: 0, preference: 0 };
    memo.set(key, result);
    return result;
  };

  const assignment = solve(0, 0);
  return uniquePlayers.map(({ player, originalIndex }, index) => ({
    player,
    role: assignment.roles[index]?.role ?? (uniquePlayers[index]!.candidates.length === 0 ? player.role ?? null : null),
    roleSource: assignment.roles[index]?.source ?? 'unassigned' as const,
    originalIndex,
  }))
    .sort((left, right) => {
      const leftRole = left.role ? normalizeDraftRole(left.role) : null;
      const rightRole = right.role ? normalizeDraftRole(right.role) : null;
      const leftRank = leftRole ? TEAM_ROLE_ORDER.get(leftRole)! : Number.MAX_SAFE_INTEGER;
      const rightRank = rightRole ? TEAM_ROLE_ORDER.get(rightRole)! : Number.MAX_SAFE_INTEGER;
      return leftRank - rightRank || left.originalIndex - right.originalIndex;
    })
    .map(({ player, role, roleSource }) => Object.assign({}, player, { role, roleSource }));
}

export type ExplicitRoleSource = 'explicit' | 'profile' | 'manual' | 'unassigned';

/**
 * The single lane named by a GRID `roles` list, when that list names exactly
 * one lane. An empty list (what the Open Access tier currently returns), an
 * opaque role id, or a multi-lane flex list does not name an assigned lane,
 * so it resolves to `null` rather than guessing.
 */
export function explicitLaneFromRoles(roles: readonly unknown[] | undefined | null): DraftRole | null {
  if (!roles) return null;
  const lanes = [...new Set(roles.map(normalizeExplicitRoleId).filter((role): role is DraftRole => Boolean(role)))];
  return lanes.length === 1 ? lanes[0]! : null;
}

/**
 * Explicit-only role resolution for display: a player's role is shown only
 * when verified source data actually carries it, in strict provenance
 * order — a recorded role string, a roster `recordedRole`, or a
 * single-lane GRID `roles` list (all labeled `roleSource: 'explicit'`);
 * otherwise a single-lane verified player-profile role from GRID Central
 * Data (`profileRoles`, labeled `'profile'`); otherwise a single-lane
 * curated manual override (`manualRoles`, labeled `'manual'`, never
 * presented as GRID API data). Missing roles stay `null` (rendered as
 * ROLE UNASSIGNED with its warning, `roleSource: 'unassigned'`) — no
 * slot-order, champion-metadata, or history inference ever fabricates a
 * lane, multi-lane flex lists (match, profile, or manual) never resolve
 * to a single game lane, and contested claims fall back to ROLE
 * UNASSIGNED: profile/manual lanes duplicating an explicit lane, a kept
 * profile lane (for manual), or another claim of the same provenance in
 * the same lineup are withheld rather than duplicated. Players with
 * resolved roles sort canonically; unassigned players keep their
 * original order at the end.
 */
export function resolveExplicitPlayerRoles<T extends { role?: string | null; roles?: readonly unknown[]; recordedRole?: string | null; profileRoles?: readonly string[]; manualRoles?: readonly string[] }>(players: readonly T[]): Array<T & { role: string | null; roleSource: ExplicitRoleSource }> {
  const assigned = players.map((player) => {
    const fromRole = typeof player.role === 'string' && player.role ? normalizeDraftRole(player.role) : null;
    const fromRecorded = fromRole ? null : (typeof player.recordedRole === 'string' && player.recordedRole ? normalizeDraftRole(player.recordedRole) : null);
    const fromRoles = fromRole || fromRecorded ? null : explicitLaneFromRoles(player.roles);
    const fromProfile = fromRole || fromRecorded || fromRoles ? null : explicitLaneFromRoles(player.profileRoles);
    const fromManual = fromRole || fromRecorded || fromRoles || fromProfile ? null : explicitLaneFromRoles(player.manualRoles);
    const lane = fromRole ?? fromRecorded ?? fromRoles ?? fromProfile ?? fromManual;
    const role = lane && DRAFT_ROLES.includes(lane) ? lane : null;
    const roleSource: ExplicitRoleSource = !role ? 'unassigned' : fromManual ? 'manual' : fromProfile ? 'profile' : 'explicit';
    return { ...player, role, roleSource };
  });
  // Profile and manual roles are registration-level, not per-game
  // assignments: a claim is only shown when uncontested within this
  // lineup. Colliding with a higher-precedence lane, or with another
  // claim of the same provenance, demotes it back to ROLE UNASSIGNED
  // instead of picking a winner or showing two players in one lane.
  const explicitLanes = new Set(assigned.filter((player) => player.roleSource === 'explicit').map((player) => player.role));
  const countLanes = (source: ExplicitRoleSource) => {
    const counts = new Map<string, number>();
    for (const player of assigned) {
      if (player.roleSource === source && player.role) counts.set(player.role, (counts.get(player.role) ?? 0) + 1);
    }
    return counts;
  };
  const profileLaneCounts = countLanes('profile');
  const afterProfile = assigned.map((player) => {
    if (player.roleSource !== 'profile' || !player.role) return player;
    if (explicitLanes.has(player.role) || (profileLaneCounts.get(player.role) ?? 0) > 1) {
      return { ...player, role: null, roleSource: 'unassigned' as ExplicitRoleSource };
    }
    return player;
  });
  const keptProfileLanes = new Set(afterProfile.filter((player) => player.roleSource === 'profile').map((player) => player.role));
  const manualLaneCounts = new Map<string, number>();
  for (const player of afterProfile) {
    if (player.roleSource === 'manual' && player.role) {
      manualLaneCounts.set(player.role, (manualLaneCounts.get(player.role) ?? 0) + 1);
    }
  }
  const settled = afterProfile.map((player) => {
    if (player.roleSource !== 'manual' || !player.role) return player;
    if (explicitLanes.has(player.role) || keptProfileLanes.has(player.role) || (manualLaneCounts.get(player.role) ?? 0) > 1) {
      return { ...player, role: null, roleSource: 'unassigned' as ExplicitRoleSource };
    }
    return player;
  });
  return settled
    .map((player, index) => ({ player, index }))
    .sort((left, right) => {
      const leftRank = left.player.role ? TEAM_ROLE_ORDER.get(left.player.role as DraftRole) ?? Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER;
      const rightRank = right.player.role ? TEAM_ROLE_ORDER.get(right.player.role as DraftRole) ?? Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER;
      return leftRank - rightRank || left.index - right.index;
    })
    .map(({ player }) => player);
}

export function createSelectedTeam(
  game: GridGame,
  lineup: GridDraftLineup,
  side: TeamSide,
  metadata?: GridTeam,
): SelectedTeam {
  const isTeam1 = game.team1Side === side;
  const teamId = isTeam1 ? game.team1Id : game.team2Id;
  const gameName = isTeam1 ? game.team1Name : game.team2Name;
  const name = gameName.trim() || metadata?.name;
  const rows = lineup[side];
  const orderedRows = resolveExplicitPlayerRoles(rows);
  const resolvedRoles = orderedRows.map((pick) => typeof pick.role === 'string' ? normalizeDraftRole(pick.role) : null);
  const hasCompleteRoster = rows.length === DRAFT_ROLES.length
    && orderedRows.length === DRAFT_ROLES.length
    && rows.every((pick) => pick.playerId && pick.playerName)
    && resolvedRoles.every((role): role is DraftRole => Boolean(role))
    && new Set(resolvedRoles).size === DRAFT_ROLES.length;
  return {
    teamId,
    ...(name ? { name } : {}),
    region: metadata?.region,
    logoUrl: metadata?.logoUrl,
    lastSeen: metadata?.lastSeen,
    players: hasCompleteRoster
      ? orderedRows.map((pick, index) => ({ playerId: pick.playerId, name: pick.playerName, role: resolvedRoles[index]! }))
      : [],
  };
}