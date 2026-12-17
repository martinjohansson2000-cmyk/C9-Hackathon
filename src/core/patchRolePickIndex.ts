import { DRAFT_ROLES, normalizeDraftRole } from './draftCore.ts';
import { CURRENT_LIVE_PATCH, PATCH_SCHEMA_CONFIG } from './patchMetaConfig.ts';
import { comparePatchChronology, normalizePatchKey, parsePatchKey, tierOnePatchOverviewGames } from './patchMeta.ts';
import type { PatchRolePick } from './patchMeta.ts';
import type { DraftScoutingGame } from '../services/DraftTurnHistory.ts';

export interface PatchRolePickRosterRow {
  title?: string;
  game_id?: string;
  gameId?: string;
  team_id?: string;
  teamId?: string;
  character_id?: string;
  championId?: number;
  participation_status?: string;
  role?: string;
}

export interface PatchRolePickIndexDiagnostics {
  inputRows: number;
  eligibleGameRows: number;
  matchingTeamRows: number;
  validRoleRows: number;
  mappedChampionRows: number;
  pickedChampionRows: number;
  ambiguousOccurrences: number;
  rolePickRecords: number;
}

export interface PatchRolePickIndexResult {
  rolePicks: PatchRolePick[];
  diagnostics: PatchRolePickIndexDiagnostics;
}

/** Matches GridDataService's precedence: one profile lane, else one manual lane. */
export function resolveUnambiguousPlayerRole(
  profileRoles: readonly string[] = [],
  manualRoles: readonly string[] = [],
): string | null {
  const singleLane = (roles: readonly string[]) => {
    const lanes = new Set(roles.flatMap((role) => {
      const normalized = normalizeDraftRole(role);
      return normalized ? [normalized] : [];
    }));
    return lanes.size === 1 ? [...lanes][0] : null;
  };
  return singleLane(profileRoles) ?? singleLane(manualRoles);
}

/** Join observed roster roles to eligible modern drafts without inferring lanes. */
export function buildPatchRolePickIndex(
  rows: readonly PatchRolePickRosterRow[],
  games: readonly DraftScoutingGame[],
  championIdByGridId: ReadonlyMap<string, number>,
): PatchRolePickIndexResult {
  const diagnostics: PatchRolePickIndexDiagnostics = {
    inputRows: rows.length,
    eligibleGameRows: 0,
    matchingTeamRows: 0,
    validRoleRows: 0,
    mappedChampionRows: 0,
    pickedChampionRows: 0,
    ambiguousOccurrences: 0,
    rolePickRecords: 0,
  };
  const eligibleGames = new Map(tierOnePatchOverviewGames(games)
    .filter((game) => game.hasExactPickOrder !== false
      && (parsePatchKey(normalizePatchKey(game.patch))?.year ?? 0) >= PATCH_SCHEMA_CONFIG.modernYearBasedStart
      && comparePatchChronology(normalizePatchKey(game.patch), CURRENT_LIVE_PATCH) <= 0)
    .map((game) => [game.gameId, game]));
  const pickedOccurrences = new Set<string>();
  const teamIdsByGame = new Map<string, Set<string>>();
  for (const game of eligibleGames.values()) {
    teamIdsByGame.set(game.gameId, new Set([
      game.team1Id,
      game.team2Id,
      ...game.actions.map(({ teamId }) => teamId),
    ].filter((teamId): teamId is string => Boolean(teamId))));
    for (const action of game.actions) {
      if (action.type === 'pick' && Number.isSafeInteger(action.championId) && action.championId > 0) {
        pickedOccurrences.add(`${game.gameId}\u0000${action.teamId}\u0000${action.championId}`);
      }
    }
  }

  const rolesByOccurrence = new Map<string, Set<string>>();
  for (const row of rows) {
    if (row.title && row.title.toLowerCase() !== 'lol') continue;
    if (row.participation_status?.toLowerCase() === 'inactive') continue;
    const gameId = String(row.gameId ?? row.game_id ?? '').trim();
    const teamId = String(row.teamId ?? row.team_id ?? '').trim();
    const game = eligibleGames.get(gameId);
    if (!game) continue;
    diagnostics.eligibleGameRows += 1;
    if (!teamId || !teamIdsByGame.get(gameId)?.has(teamId)) continue;
    diagnostics.matchingTeamRows += 1;
    const role = normalizeDraftRole(row.role ?? '');
    if (!role || !DRAFT_ROLES.includes(role)) continue;
    diagnostics.validRoleRows += 1;
    const championId = Number.isSafeInteger(row.championId) && (row.championId ?? 0) > 0
      ? row.championId
      : championIdByGridId.get(String(row.character_id ?? '').trim());
    if (!Number.isSafeInteger(championId) || (championId ?? 0) <= 0) continue;
    diagnostics.mappedChampionRows += 1;
    const occurrence = `${gameId}\u0000${teamId}\u0000${championId}`;
    if (!pickedOccurrences.has(occurrence)) continue;
    diagnostics.pickedChampionRows += 1;
    const roles = rolesByOccurrence.get(occurrence) ?? new Set<string>();
    roles.add(role);
    rolesByOccurrence.set(occurrence, roles);
  }

  const ambiguous = [...rolesByOccurrence.values()].filter((roles) => roles.size > 1);
  const rolePicks = [...rolesByOccurrence.entries()]
    .filter(([, roles]) => roles.size === 1)
    .map(([occurrence, roles]) => {
      const [gameId, teamId, rawChampionId] = occurrence.split('\u0000');
      return { gameId, teamId, championId: Number(rawChampionId), role: [...roles][0] };
    })
    .sort((left, right) => left.gameId.localeCompare(right.gameId)
      || left.teamId.localeCompare(right.teamId)
      || left.championId - right.championId);
  diagnostics.ambiguousOccurrences = ambiguous.length;
  diagnostics.rolePickRecords = rolePicks.length;
  return { rolePicks, diagnostics };
}

export function indexPatchRolePicksFromRosterRows(
  rows: readonly PatchRolePickRosterRow[],
  games: readonly DraftScoutingGame[],
  championIdByGridId: ReadonlyMap<string, number>,
): PatchRolePick[] {
  return buildPatchRolePickIndex(rows, games, championIdByGridId).rolePicks;
}