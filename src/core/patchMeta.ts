import type { DraftScoutingGame } from '../services/DraftTurnHistory.ts';
import { DRAFT_ROLES, normalizeDraftRole } from './draftCore.ts';

export type PatchTierLabel = 'Patch Power Pick' | 'Contested Staple' | 'High Presence · WR unavailable' | 'Meta Priority' | 'Pocket / Comfort Pick' | 'Situational Pick';

export interface PatchChampionMeta {
  championId: number;
  patchGamesTotal: number;
  patchPickCount: number;
  patchBanCount: number;
  patchWins: number;
  patchOutcomePicks: number;
  patchPresenceRate: number;
  patchWinRate: number | null;
  patchAvgPickOrder: number | null;
  patchTierLabel: PatchTierLabel;
}

export interface PatchMetaWindow {
  activePatch?: string;
  patches: string[];
  patchWindow: string;
  cohortLabel: string;
  leagues: string[];
  patchGamesTotal: number;
  minimumPatchGames: number;
  usedFallback: boolean;
  champions: Record<number, PatchChampionMeta>;
}

export interface PatchRolePick {
  gameId: string;
  teamId: string;
  championId: number;
  role: string;
}

export interface ChampionMatchupEvidence {
  championId: number;
  opponentChampionId: number;
  role?: string;
  gamesAgainst: number;
  outcomeGames: number;
  championWins: number;
  opponentWins: number;
  championWinRate: number | null;
  opponentWinRate: number | null;
}

export interface PatchMatchupMatrix {
  overall: Record<string, ChampionMatchupEvidence>;
  sameRole: Record<string, ChampionMatchupEvidence>;
}

export const CURRENT_LIVE_PATCH = '26.24';

export interface PatchKey {
  year: number;
  patch: number;
}

/**
 * Single canonical patch identity. Historical GRID data uses season-format
 * strings (`15.17` for 2025, `16.17` for 2026) while current Riot numbering
 * uses year-format (`25.17`, `26.24`). Both resolve to the same chronological
 * key so ordering, grouping, and equality agree in every tab.
 */
export function parsePatchKey(patch: string | undefined | null): PatchKey | null {
  const match = typeof patch === 'string' ? patch.trim().match(/^(\d{1,2})\.(\d{1,2})(?:\.\d+)?$/) : null;
  if (!match) return null;
  const prefix = Number(match[1]);
  const patchNumber = Number(match[2]);
  const year = prefix >= 20 ? 2000 + prefix : prefix >= 10 ? 2010 + prefix : 2000 + prefix;
  return { year, patch: patchNumber };
}

export function formatPatchLabel(patch: string | undefined | null): string {
  if (!patch) return '';
  const key = parsePatchKey(patch);
  if (!key) return patch.trim();
  return `${String(key.year % 100).padStart(2, '0')}.${key.patch}`;
}

export function comparePatchChronology(left: string, right: string): number {
  const leftKey = parsePatchKey(left);
  const rightKey = parsePatchKey(right);
  if (leftKey && rightKey) return leftKey.year - rightKey.year || leftKey.patch - rightKey.patch;
  if (leftKey) return -1;
  if (rightKey) return 1;
  return left.localeCompare(right);
}

export function isCurrentLivePatch(patch: string | undefined | null): boolean {
  const key = parsePatchKey(patch);
  const live = parsePatchKey(CURRENT_LIVE_PATCH)!;
  return Boolean(key && key.year === live.year && key.patch === live.patch);
}

function patchOrder(games: readonly DraftScoutingGame[], patchesByRecency: readonly string[], activePatch?: string): string[] {
  const presentLabels = new Map<string, string>();
  for (const game of games) {
    if (!game.patch) continue;
    const label = formatPatchLabel(game.patch);
    if (!presentLabels.has(label)) presentLabels.set(label, label);
  }
  const ordered: string[] = [];
  const pushLabel = (label?: string) => {
    if (label && presentLabels.has(label) && !ordered.includes(label)) ordered.push(label);
  };
  if (activePatch) pushLabel(formatPatchLabel(activePatch));
  for (const patch of patchesByRecency) pushLabel(formatPatchLabel(patch));
  const unlisted = [...presentLabels.keys()]
    .filter((label) => !ordered.includes(label))
    .sort((left, right) => comparePatchChronology(right, left));
  ordered.push(...unlisted);
  return ordered;
}

function patchTier(presence: number, winRate: number | null): PatchTierLabel {
  if (presence >= 0.45 && winRate === null) return 'High Presence · WR unavailable';
  if (presence >= 0.45 && winRate !== null && winRate >= 0.52) return 'Patch Power Pick';
  if (presence >= 0.45) return 'Contested Staple';
  if (presence < 0.2) return 'Pocket / Comfort Pick';
  if (winRate !== null && winRate >= 0.52) return 'Meta Priority';
  return 'Situational Pick';
}

const KNOWN_LEAGUE_ORDER = ['LCK', 'LEC', 'LPL', 'LCS', 'LTA'];

/** International tournaments (Worlds / MSI) are hub-browsable but never part of regional scouting slices. */
export function isInternationalTournament(name: string | undefined | null): boolean {
  return typeof name === 'string' && /(?:worlds|world championship|mid-season|mid season|\bmsi\b)/i.test(name);
}

export function isRegionalTournament(name: string | undefined | null): boolean {
  if (typeof name !== 'string' || !name) return false;
  return /(?:^|[^a-z0-9])(LCK|LEC|LPL|LCS|LTA)(?:$|[^a-z0-9])/i.test(name);
}

function normalizeLeagueList(leagues?: readonly string[]): string[] {
  const cleaned = [...new Set((leagues ?? []).map((entry) => entry.trim().toUpperCase()).filter(Boolean))];
  return cleaned.sort((left, right) => {
    const leftIdx = KNOWN_LEAGUE_ORDER.indexOf(left);
    const rightIdx = KNOWN_LEAGUE_ORDER.indexOf(right);
    if (leftIdx >= 0 && rightIdx >= 0) return leftIdx - rightIdx;
    if (leftIdx >= 0) return -1;
    if (rightIdx >= 0) return 1;
    return left.localeCompare(right);
  });
}

export type PatchCohortScope = 'current' | 'last-two' | 'all';

export function buildPatchMetaByChampion(
  games: readonly DraftScoutingGame[],
  patchesByRecency: readonly string[],
  options: { activePatch?: string; minimumPatchGames?: number; leagues?: readonly string[]; scope?: PatchCohortScope } = {},
): PatchMetaWindow {
  const minimumPatchGames = Math.max(1, Math.floor(options.minimumPatchGames ?? 10));
  const uniqueGames = [...new Map(games.map((game) => [game.gameId, game])).values()];
  const orderedPatches = patchOrder(uniqueGames, patchesByRecency, options.activePatch);
  let selectedPatches: string[] = [];
  let patchGamesTotal = 0;

  if (orderedPatches.length === 0) {
    patchGamesTotal = uniqueGames.length;
  } else if (options.scope) {
    const scopedPatches = options.scope === 'all'
      ? orderedPatches
      : options.scope === 'last-two'
        ? orderedPatches.slice(0, 2)
        : orderedPatches.slice(0, 1);
    for (const patch of scopedPatches) {
      selectedPatches.push(patch);
      patchGamesTotal += uniqueGames.filter((game) => game.patch && formatPatchLabel(game.patch) === patch).length;
    }
  } else {
    for (const patch of orderedPatches) {
      selectedPatches.push(patch);
      patchGamesTotal += uniqueGames.filter((game) => game.patch && formatPatchLabel(game.patch) === patch).length;
      if (patchGamesTotal >= minimumPatchGames) break;
    }
  }

  const selectedPatchSet = new Set(selectedPatches);
  const selectedGames = orderedPatches.length === 0
    ? uniqueGames
    : uniqueGames.filter((game) => game.patch && selectedPatchSet.has(formatPatchLabel(game.patch)));
  const champions = new Map<number, {
    picks: number;
    bans: number;
    wins: number;
    outcomePicks: number;
    pickSlots: number[];
  }>();
  const ensure = (championId: number) => {
    let stats = champions.get(championId);
    if (!stats) {
      stats = { picks: 0, bans: 0, wins: 0, outcomePicks: 0, pickSlots: [] };
      champions.set(championId, stats);
    }
    return stats;
  };

  for (const game of selectedGames) {
    for (const action of game.actions) {
      const stats = ensure(action.championId);
      if (action.type === 'ban') {
        stats.bans += 1;
        continue;
      }
      stats.picks += 1;
      if (action.pickSlot !== undefined) stats.pickSlots.push(action.pickSlot);
      if (game.winnerTeamId) {
        stats.outcomePicks += 1;
        if (game.winnerTeamId === action.teamId) stats.wins += 1;
      }
    }
  }

  const championRecords = Object.fromEntries([...champions.entries()].sort(([left], [right]) => left - right).map(([championId, stats]) => {
    const presenceRate = patchGamesTotal > 0 ? (stats.picks + stats.bans) / patchGamesTotal : 0;
    const winRate = stats.picks > 0 && stats.outcomePicks === stats.picks ? stats.wins / stats.picks : null;
    const pickOrder = stats.pickSlots.length > 0
      ? stats.pickSlots.reduce((total, slot) => total + slot, 0) / stats.pickSlots.length
      : null;
    return [championId, {
      championId,
      patchGamesTotal,
      patchPickCount: stats.picks,
      patchBanCount: stats.bans,
      patchWins: stats.wins,
      patchOutcomePicks: stats.outcomePicks,
      patchPresenceRate: presenceRate,
      patchWinRate: winRate,
      patchAvgPickOrder: pickOrder,
      patchTierLabel: patchTier(presenceRate, winRate),
    } satisfies PatchChampionMeta];
  }));

  const usedFallback = selectedPatches.length > 1 || (selectedPatches.length === 1 && selectedPatches[0] !== orderedPatches[0]);
  const patchWindow = selectedPatches.length === 0
    ? 'All indexed games · patch tags unavailable'
    : options.scope === 'all'
      ? `All indexed patches (${selectedPatches.length})`
      : selectedPatches.length === 1
        ? `Patch ${selectedPatches[0]}${patchGamesTotal < minimumPatchGames ? ' · limited sample' : ''}`
        : `Patches ${selectedPatches.join(' + ')} · recent-patch sample`;
  const leagues = normalizeLeagueList(options.leagues);
  const leagueScope = leagues.length > 0 ? ` across ${leagues.join('/')}` : '';
  const patchScope = selectedPatches.length === 0
    ? 'indexed games'
    : selectedPatches.length === 1
      ? `indexed Patch ${selectedPatches[0]} games`
      : `indexed Patches ${selectedPatches.join(' + ')} games`;
  const cohortLabel = `${patchGamesTotal} ${patchScope}${leagueScope}`;

  return {
    ...(orderedPatches[0] ? { activePatch: orderedPatches[0] } : {}),
    patches: selectedPatches,
    patchWindow,
    cohortLabel,
    leagues,
    patchGamesTotal,
    minimumPatchGames,
    usedFallback,
    champions: championRecords,
  };
}

function matchupKey(championId: number, opponentChampionId: number): string {
  return `${championId}:${opponentChampionId}`;
}

function roleMatchupKey(role: string, championId: number, opponentChampionId: number): string {
  return `${role}:${championId}:${opponentChampionId}`;
}

function addMatchup(
  target: Record<string, ChampionMatchupEvidence>,
  key: string,
  championId: number,
  opponentChampionId: number,
  role: string | undefined,
  championWon: boolean | undefined,
): void {
  const row = target[key] ?? {
    championId,
    opponentChampionId,
    ...(role ? { role } : {}),
    gamesAgainst: 0,
    outcomeGames: 0,
    championWins: 0,
    opponentWins: 0,
    championWinRate: null,
    opponentWinRate: null,
  };
  row.gamesAgainst += 1;
  if (championWon !== undefined) {
    row.outcomeGames += 1;
    row.championWins += Number(championWon);
    row.opponentWins += Number(!championWon);
    row.championWinRate = row.championWins / row.outcomeGames;
    row.opponentWinRate = row.opponentWins / row.outcomeGames;
  }
  target[key] = row;
}

export function buildPatchMatchupMatrix(
  games: readonly DraftScoutingGame[],
  rolePicks: readonly PatchRolePick[] = [],
): PatchMatchupMatrix {
  const overall: PatchMatchupMatrix['overall'] = {};
  const sameRole: PatchMatchupMatrix['sameRole'] = {};
  const championsByGameTeamRole = new Map<string, Set<number>>();
  const rolesByGameTeamChampion = new Map<string, Set<string>>();
  for (const pick of rolePicks) {
    const role = normalizeDraftRole(pick.role);
    if (!role || !DRAFT_ROLES.includes(role)) continue;
    const key = `${pick.gameId}:${pick.teamId}:${role}`;
    const champions = championsByGameTeamRole.get(key) ?? new Set<number>();
    champions.add(pick.championId);
    championsByGameTeamRole.set(key, champions);
  }
  for (const [key, championIds] of championsByGameTeamRole) {
    if (championIds.size !== 1) continue;
    const [gameId, teamId, role] = key.split(':');
    const championId = [...championIds][0];
    const roleKey = `${gameId}:${teamId}:${championId}`;
    const roles = rolesByGameTeamChampion.get(roleKey) ?? new Set<string>();
    roles.add(role);
    rolesByGameTeamChampion.set(roleKey, roles);
  }

  for (const game of games) {
    const sides = new Map<'blue' | 'red', { teamId: string; picks: number[] }>();
    for (const action of game.actions) {
      if (action.type !== 'pick') continue;
      const side = sides.get(action.side) ?? { teamId: action.teamId, picks: [] };
      if (side.teamId !== action.teamId) continue;
      side.picks.push(action.championId);
      sides.set(action.side, side);
    }
    const blue = sides.get('blue');
    const red = sides.get('red');
    if (!blue || !red) continue;
    const blueWon = game.winnerTeamId ? game.winnerTeamId === blue.teamId : undefined;
    for (const blueId of new Set(blue.picks)) {
      for (const redId of new Set(red.picks)) {
        addMatchup(overall, matchupKey(blueId, redId), blueId, redId, undefined, blueWon);
        addMatchup(overall, matchupKey(redId, blueId), redId, blueId, undefined, blueWon === undefined ? undefined : !blueWon);

        const blueRoles = rolesByGameTeamChampion.get(`${game.gameId}:${blue.teamId}:${blueId}`) ?? new Set<string>();
        const redRoles = rolesByGameTeamChampion.get(`${game.gameId}:${red.teamId}:${redId}`) ?? new Set<string>();
        for (const role of blueRoles) {
          if (!redRoles.has(role)) continue;
          addMatchup(sameRole, roleMatchupKey(role, blueId, redId), blueId, redId, role, blueWon);
          addMatchup(sameRole, roleMatchupKey(role, redId, blueId), redId, blueId, role, blueWon === undefined ? undefined : !blueWon);
        }
      }
    }
  }

  return { overall, sameRole };
}