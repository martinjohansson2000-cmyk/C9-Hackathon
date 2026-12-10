import type { GridTeam, SelectedTeam, TeamSide } from '../types/Draft.ts';
import type { GridDraftLineup, GridGame, GridSeries } from '../types/MatchData.ts';
import { DRAFT_ROLES, normalizeDraftRole } from '../core/draftCore.ts';

export function getMatchDataHubView(loading: boolean, seriesCount: number): 'loading' | 'empty' | 'populated' {
  if (loading) return 'loading';
  return seriesCount > 0 ? 'populated' : 'empty';
}

export function getGridGameSides(game: GridGame) {
  return game.team1Side === 'blue'
    ? { blue: { teamId: game.team1Id, name: game.team1Name }, red: { teamId: game.team2Id, name: game.team2Name } }
    : { blue: { teamId: game.team2Id, name: game.team2Name }, red: { teamId: game.team1Id, name: game.team1Name } };
}

export function groupGridGamesBySeries(games: GridGame[]): Map<string, GridGame[]> {
  const grouped = new Map<string, GridGame[]>();
  games.forEach((game) => grouped.set(game.seriesId, [...(grouped.get(game.seriesId) || []), game]));
  grouped.forEach((items) => items.sort((left, right) => left.gameNumber - right.gameNumber));
  return grouped;
}

export function filterGridSeries(series: GridSeries[], gamesBySeries: Map<string, GridGame[]>, query: string): GridSeries[] {
  const normalized = query.trim().toLowerCase();
  return series
    .filter((item) => {
      if (!normalized) return true;
      const itemGames = gamesBySeries.get(item.seriesId) || [];
      return `${item.teams} ${item.event} ${item.stage} ${itemGames.map((game) => `${game.patch} ${game.startedAt} ${game.team1Name} ${game.team2Name} ${game.gameNumber}`).join(' ')}`
        .toLowerCase().includes(normalized);
    })
    .sort((left, right) => right.scheduledStart.localeCompare(left.scheduledStart));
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

export function createSelectedTeam(
  game: GridGame,
  lineup: GridDraftLineup,
  side: TeamSide,
  metadata?: GridTeam,
  roleCandidatesByChampion?: ReadonlyMap<number, readonly string[]>,
): SelectedTeam {
  const isTeam1 = game.team1Side === side;
  const teamId = isTeam1 ? game.team1Id : game.team2Id;
  const gameName = isTeam1 ? game.team1Name : game.team2Name;
  const name = gameName.trim() || metadata?.name;
  const rows = lineup[side];
  const orderedRows = orderPlayersByDraftRole(rows.map((pick) => ({
    ...pick,
    roleCandidates: roleCandidatesByChampion?.get(pick.championId),
  })));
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