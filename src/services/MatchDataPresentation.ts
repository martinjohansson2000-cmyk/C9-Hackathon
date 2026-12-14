import type { GridTeam, SelectedTeam, TeamSide } from '../types/Draft.ts';
import type { GridDraftLineup, GridGame, GridSeries } from '../types/MatchData.ts';
import { DRAFT_ROLES, normalizeDraftRole, normalizeExplicitRoleId } from '../core/draftCore.ts';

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