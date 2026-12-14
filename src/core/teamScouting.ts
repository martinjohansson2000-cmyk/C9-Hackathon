import type { TeamSide } from '../types/Draft.ts';
import type { DraftScoutingGame, DraftTurnHistoryIndex } from '../services/DraftTurnHistory.ts';
import { formatPatchLabel } from './patchMeta.ts';
import { DRAFT_ROLES, normalizeDraftRole } from './draftCore.ts';

export type ScoutingSideFilter = 'all' | TeamSide;
export type ScoutingWindow = 'latest-patch' | 'recent-10' | 'all-patches';
export type ScoutingSupportLevel = 'strong' | 'moderate' | 'limited';

export interface ScoutingChampionRate {
  championId: number;
  count: number;
  rate: number;
}

export interface ScoutingPickTiming extends ScoutingChampionRate {
  averagePickSlot: number;
}

export interface ScoutingChampionTrend {
  championId: number;
  beforeCount: number;
  afterCount: number;
  beforeRate: number;
  afterRate: number;
  deltaPp: number;
}

export interface ScoutingTrendComparison {
  status: 'ready' | 'limited' | 'unavailable';
  beforeLabel: string;
  afterLabel: string;
  beforeDrafts: number;
  afterDrafts: number;
  note?: string;
  rising: ScoutingChampionTrend[];
  falling: ScoutingChampionTrend[];
}

export interface ScoutingChampionPair {
  championIds: [number, number];
  count: number;
  rate: number;
}

export interface TeamScoutingBrief {
  status: 'ready' | 'missing-index' | 'unmapped-team' | 'refresh-required' | 'no-drafts' | 'window-unavailable';
  teamId?: string;
  sideFilter: ScoutingSideFilter;
  window: ScoutingWindow;
  patchWindow: string;
  totalDrafts: number;
  indexedTeamDrafts: number;
  supportLevel: ScoutingSupportLevel;
  minSample: number;
  topPicks: ScoutingChampionRate[];
  topBans: ScoutingChampionRate[];
  trends: ScoutingTrendComparison;
  priorityPicks: ScoutingPickTiming[];
  savedForLast: ScoutingPickTiming[];
  commonDuos: ScoutingChampionPair[];
  backToBackPicks: ScoutingChampionPair[];
}

export interface TeamScoutingOptions {
  side?: ScoutingSideFilter;
  window?: ScoutingWindow;
  recentDraftCount?: number;
  minSample?: number;
  minPickSample?: number;
  maxEntries?: number;
}

const DEFAULT_OPTIONS = {
  side: 'all' as ScoutingSideFilter,
  window: 'latest-patch' as ScoutingWindow,
  recentDraftCount: 10,
  minSample: 3,
  minPickSample: 2,
  maxEntries: 6,
};

function emptyTrends(note: string, beforeLabel = 'PRIOR WINDOW', afterLabel = 'LATEST WINDOW'): ScoutingTrendComparison {
  return {
    status: 'unavailable',
    beforeLabel,
    afterLabel,
    beforeDrafts: 0,
    afterDrafts: 0,
    note,
    rising: [],
    falling: [],
  };
}

function makeEmptyBrief(
  status: TeamScoutingBrief['status'],
  teamId: string | undefined,
  side: ScoutingSideFilter,
  window: ScoutingWindow,
  minSample: number,
  patchWindow = 'UNAVAILABLE',
  indexedTeamDrafts = 0,
): TeamScoutingBrief {
  return {
    status,
    teamId,
    sideFilter: side,
    window,
    patchWindow,
    totalDrafts: 0,
    indexedTeamDrafts,
    supportLevel: 'limited',
    minSample,
    topPicks: [],
    topBans: [],
    trends: emptyTrends('Trend comparison is unavailable.'),
    priorityPicks: [],
    savedForLast: [],
    commonDuos: [],
    backToBackPicks: [],
  };
}

function supportLevel(totalDrafts: number): ScoutingSupportLevel {
  if (totalDrafts >= 20) return 'strong';
  if (totalDrafts >= 8) return 'moderate';
  return 'limited';
}

function compareGameDate(left: DraftScoutingGame, right: DraftScoutingGame): number {
  const leftDate = Date.parse(left.startedAt || '');
  const rightDate = Date.parse(right.startedAt || '');
  if (Number.isFinite(leftDate) && Number.isFinite(rightDate) && leftDate !== rightDate) return leftDate - rightDate;
  if (Number.isFinite(leftDate) !== Number.isFinite(rightDate)) return Number.isFinite(leftDate) ? -1 : 1;
  return left.gameId.localeCompare(right.gameId);
}

function latestTeamPatch(index: DraftTurnHistoryIndex, games: DraftScoutingGame[]): string | undefined {
  return index.patchesByRecency.find((patch) => games.some((game) => game.patch === patch))
    || [...games].sort(compareGameDate).reverse().find((game) => game.patch)?.patch;
}

function selectScoutingWindow(
  index: DraftTurnHistoryIndex,
  games: DraftScoutingGame[],
  window: ScoutingWindow,
  recentDraftCount: number,
): { games: DraftScoutingGame[]; label: string; unavailableReason?: string } {
  if (window === 'all-patches') return { games, label: 'All indexed patches' };
  if (window === 'recent-10') {
    const count = Math.max(1, Math.floor(recentDraftCount));
    const datedGames = games.filter((game) => Number.isFinite(Date.parse(game.startedAt || '')));
    if (datedGames.length === 0) {
      return {
        games: [],
        label: 'Recent window unavailable',
        unavailableReason: 'No valid game timestamps are indexed, so recency cannot be ordered.',
      };
    }
    return { games: datedGames.slice(-count), label: `Latest ${Math.min(count, datedGames.length)} dated drafts` };
  }
  const patch = latestTeamPatch(index, games);
  return patch
    ? { games: games.filter((game) => game.patch === patch), label: `Patch ${formatPatchLabel(patch)}` }
    : { games: [], label: 'Latest patch unavailable' };
}

function getTeamActions(game: DraftScoutingGame, teamId: string, side: ScoutingSideFilter) {
  return game.actions.filter((action) => action.teamId === teamId && (side === 'all' || action.side === side));
}

function countActions(games: DraftScoutingGame[], teamId: string, side: ScoutingSideFilter, type: 'pick' | 'ban') {
  const counts = new Map<number, number>();
  for (const game of games) {
    for (const action of getTeamActions(game, teamId, side)) {
      if (action.type === type) counts.set(action.championId, (counts.get(action.championId) || 0) + 1);
    }
  }
  return counts;
}

function rankRates(
  games: DraftScoutingGame[],
  teamId: string,
  side: ScoutingSideFilter,
  type: 'pick' | 'ban',
  maxEntries: number,
): ScoutingChampionRate[] {
  if (games.length === 0) return [];
  return [...countActions(games, teamId, side, type)]
    .map(([championId, count]) => ({ championId, count, rate: count / games.length * 100 }))
    .sort((left, right) => right.count - left.count || left.championId - right.championId)
    .slice(0, maxEntries);
}

function pickTiming(games: DraftScoutingGame[], teamId: string, side: ScoutingSideFilter, minPickSample: number) {
  const positions = new Map<number, number[]>();
  for (const game of games) {
    for (const action of getTeamActions(game, teamId, side)) {
      if (action.type !== 'pick' || action.pickSlot === undefined) continue;
      const slots = positions.get(action.championId) || [];
      slots.push(action.pickSlot);
      positions.set(action.championId, slots);
    }
  }
  return [...positions.entries()]
    .filter(([, slots]) => slots.length >= minPickSample)
    .map(([championId, slots]) => ({
      championId,
      count: slots.length,
      rate: games.length > 0 ? slots.length / games.length * 100 : 0,
      averagePickSlot: slots.reduce((total, slot) => total + slot, 0) / slots.length,
    }));
}

function pairMetrics(
  games: DraftScoutingGame[],
  teamId: string,
  side: ScoutingSideFilter,
  adjacentOnly: boolean,
  maxEntries: number,
): ScoutingChampionPair[] {
  if (games.length === 0) return [];
  const counts = new Map<string, { championIds: [number, number]; count: number }>();
  for (const game of games) {
    const picks = getTeamActions(game, teamId, side)
      .filter((action) => action.type === 'pick' && action.pickSlot !== undefined)
      .sort((left, right) => (left.pickSlot || 0) - (right.pickSlot || 0));
    const pairsForGame = new Set<string>();
    if (adjacentOnly) {
      const pickPhases = [picks.filter((action) => (action.pickSlot || 0) <= 6), picks.filter((action) => (action.pickSlot || 0) > 6)];
      for (const phasePicks of pickPhases) {
        for (let index = 1; index < phasePicks.length; index += 1) {
          const previous = phasePicks[index - 1];
          const current = phasePicks[index];
          pairsForGame.add(`${previous.championId}:${current.championId}`);
        }
      }
    } else {
      for (let first = 0; first < picks.length; first += 1) {
        for (let second = first + 1; second < picks.length; second += 1) {
          const ids = [picks[first].championId, picks[second].championId].sort((a, b) => a - b);
          pairsForGame.add(`${ids[0]}:${ids[1]}`);
        }
      }
    }
    for (const key of pairsForGame) {
      const [first, second] = key.split(':').map(Number);
      const pair = counts.get(key) || { championIds: [first, second] as [number, number], count: 0 };
      pair.count += 1;
      counts.set(key, pair);
    }
  }
  return [...counts.values()]
    .map((pair) => ({ ...pair, rate: pair.count / games.length * 100 }))
    .sort((left, right) => right.count - left.count
      || left.championIds[0] - right.championIds[0]
      || left.championIds[1] - right.championIds[1])
    .slice(0, maxEntries);
}

function getTrendComparison(
  index: DraftTurnHistoryIndex,
  games: DraftScoutingGame[],
  teamId: string,
  side: ScoutingSideFilter,
  window: ScoutingWindow,
  recentDraftCount: number,
  minSample: number,
): ScoutingTrendComparison {
  let beforeGames: DraftScoutingGame[];
  let afterGames: DraftScoutingGame[];
  let beforeLabel: string;
  let afterLabel: string;
  let fallbackNote: string | undefined;

  if (window === 'recent-10') {
    const count = Math.max(1, Math.floor(recentDraftCount));
    const sorted = games.filter((game) => Number.isFinite(Date.parse(game.startedAt || ''))).sort(compareGameDate);
    afterGames = sorted.slice(-count);
    beforeGames = sorted.slice(Math.max(0, sorted.length - count * 2), Math.max(0, sorted.length - count));
    beforeLabel = `PRIOR ${count}`;
    afterLabel = `LATEST ${count}`;
  } else {
    const latestPatch = latestTeamPatch(index, games);
    const patchOrder = latestPatch ? index.patchesByRecency.slice(index.patchesByRecency.indexOf(latestPatch) + 1) : [];
    const priorPatch = patchOrder.find((patch) => games.some((game) => game.patch === patch));
    const patchBefore = priorPatch ? games.filter((game) => game.patch === priorPatch) : [];
    const patchAfter = latestPatch ? games.filter((game) => game.patch === latestPatch) : [];

    if (patchBefore.length >= minSample && patchAfter.length >= minSample) {
      beforeGames = patchBefore;
      afterGames = patchAfter;
      beforeLabel = priorPatch ? formatPatchLabel(priorPatch) : 'PRIOR PATCH';
      afterLabel = latestPatch ? formatPatchLabel(latestPatch) : 'LATEST PATCH';
    } else {
      const datedGames = games.filter((game) => Number.isFinite(Date.parse(game.startedAt || ''))).sort(compareGameDate);
      const midpoint = Math.floor(datedGames.length / 2);
      beforeGames = datedGames.slice(0, midpoint);
      afterGames = datedGames.slice(midpoint);
      beforeLabel = 'EARLIER HALF';
      afterLabel = 'RECENT HALF';
      fallbackNote = `Patch comparison has limited depth (${patchBefore.length} prior · ${patchAfter.length} latest drafts); showing the earlier and recent halves of dated drafts instead.`;
    }
  }

  if (beforeGames.length < minSample || afterGames.length < minSample) {
    return {
      status: 'limited',
      beforeLabel,
      afterLabel,
      beforeDrafts: beforeGames.length,
      afterDrafts: afterGames.length,
      note: `${fallbackNote ? `${fallbackNote} ` : ''}Trend comparison needs at least ${minSample} drafts in each window; current support is ${beforeGames.length} and ${afterGames.length}.`,
      rising: [],
      falling: [],
    };
  }

  const before = countActions(beforeGames, teamId, side, 'pick');
  const after = countActions(afterGames, teamId, side, 'pick');
  const championIds = new Set([...before.keys(), ...after.keys()]);
  const trends: ScoutingChampionTrend[] = [...championIds].map((championId) => {
    const beforeCount = before.get(championId) || 0;
    const afterCount = after.get(championId) || 0;
    const beforeRate = beforeCount / beforeGames.length * 100;
    const afterRate = afterCount / afterGames.length * 100;
    return {
      championId,
      beforeCount,
      afterCount,
      beforeRate,
      afterRate,
      deltaPp: afterRate - beforeRate,
    };
  });
  return {
    status: 'ready',
    beforeLabel,
    afterLabel,
    beforeDrafts: beforeGames.length,
    afterDrafts: afterGames.length,
    ...(fallbackNote ? { note: fallbackNote } : {}),
    rising: trends.filter((entry) => entry.deltaPp > 0)
      .sort((left, right) => right.deltaPp - left.deltaPp || right.afterCount - left.afterCount || left.championId - right.championId)
      .slice(0, 5),
    falling: trends.filter((entry) => entry.deltaPp < 0)
      .sort((left, right) => left.deltaPp - right.deltaPp || right.beforeCount - left.beforeCount || left.championId - right.championId)
      .slice(0, 5),
  };
}

export function buildTeamScoutingBrief(
  index: DraftTurnHistoryIndex | undefined,
  teamId: string | undefined,
  options: TeamScoutingOptions = {},
): TeamScoutingBrief {
  const side = options.side || DEFAULT_OPTIONS.side;
  const window = options.window || DEFAULT_OPTIONS.window;
  const minSample = Math.max(1, Math.floor(options.minSample ?? DEFAULT_OPTIONS.minSample));
  const minPickSample = Math.max(1, Math.floor(options.minPickSample ?? DEFAULT_OPTIONS.minPickSample));
  const maxEntries = Math.max(1, Math.floor(options.maxEntries ?? DEFAULT_OPTIONS.maxEntries));
  const recentDraftCount = Math.max(1, Math.floor(options.recentDraftCount ?? DEFAULT_OPTIONS.recentDraftCount));

  if (!teamId) return makeEmptyBrief('unmapped-team', undefined, side, window, minSample);
  if (!index) return makeEmptyBrief('missing-index', teamId, side, window, minSample);
  if (!index.scoutingGames) return makeEmptyBrief('refresh-required', teamId, side, window, minSample);

  const indexedGames = index.scoutingGames
    .filter((game) => game.actions.some((action) => action.teamId === teamId && (side === 'all' || action.side === side)))
    .sort(compareGameDate);
  if (indexedGames.length === 0) return makeEmptyBrief('no-drafts', teamId, side, window, minSample);

  const selected = selectScoutingWindow(index, indexedGames, window, recentDraftCount);
  const games = selected.games;
  if (games.length === 0) {
    const brief = makeEmptyBrief(selected.unavailableReason ? 'window-unavailable' : 'no-drafts', teamId, side, window, minSample, selected.label, indexedGames.length);
    brief.trends = emptyTrends(selected.unavailableReason || 'No indexed drafts are available in this window.');
    return brief;
  }

  const timing = pickTiming(games, teamId, side, minPickSample);
  const sortedTiming = [...timing].sort((left, right) => left.averagePickSlot - right.averagePickSlot || right.count - left.count || left.championId - right.championId);
  return {
    status: 'ready',
    teamId,
    sideFilter: side,
    window,
    patchWindow: selected.label,
    totalDrafts: games.length,
    indexedTeamDrafts: indexedGames.length,
    supportLevel: supportLevel(games.length),
    minSample,
    // Full distinct-champion pick list: role filtering/ordering happens at
    // display time, so capping here would drop entire lanes (e.g. a jungler
    // outside the top 6 by count) before the role filter ever sees them.
    topPicks: rankRates(games, teamId, side, 'pick', Number.POSITIVE_INFINITY),
    topBans: rankRates(games, teamId, side, 'ban', maxEntries),
    trends: getTrendComparison(index, indexedGames, teamId, side, window, recentDraftCount, minSample),
    priorityPicks: sortedTiming.slice(0, 5),
    savedForLast: sortedTiming.slice(-5).reverse(),
    commonDuos: pairMetrics(games, teamId, side, false, maxEntries),
    backToBackPicks: pairMetrics(games, teamId, side, true, maxEntries),
  };
}

const ROLE_ORDER_INDEX = new Map<string, number>(DRAFT_ROLES.map((role, index) => [role, index]));

/**
 * Resolves the single lane a pick is displayed under: the role the team has
 * actually played the champion in most (observed role games), falling back
 * to the champion's first canonical role from static metadata.
 */
export function resolveScoutingPickRole(
  championRoles: readonly string[] | undefined,
  observedRoleGames: Readonly<Record<string, number>> | undefined,
): string | null {
  const observed = Object.entries(observedRoleGames ?? {})
    .flatMap(([role, games]) => {
      const normalized = normalizeDraftRole(role);
      return normalized && games > 0 ? [{ role: normalized, games }] : [];
    })
    .sort((left, right) => right.games - left.games
      || (ROLE_ORDER_INDEX.get(left.role) ?? 99) - (ROLE_ORDER_INDEX.get(right.role) ?? 99));
  if (observed[0]) return observed[0].role;
  const metadataRoles = (championRoles ?? [])
    .flatMap((role) => {
      const normalized = normalizeDraftRole(role);
      return normalized ? [normalized] : [];
    })
    .sort((left, right) => (ROLE_ORDER_INDEX.get(left) ?? 99) - (ROLE_ORDER_INDEX.get(right) ?? 99));
  return metadataRoles[0] ?? null;
}

/**
 * Keeps only picks whose champion resolves in the catalog, dropping later
 * duplicates that resolve to the same champion name. Ranked displays built
 * from the result therefore never skip numbers or repeat a champion.
 */
export function catalogueScoutingPicks<T extends ScoutingChampionRate>(
  picks: readonly T[],
  championNameById: ReadonlyMap<number, string>,
): T[] {
  const seenNames = new Set<string>();
  return picks.filter((pick) => {
    const name = championNameById.get(pick.championId);
    if (!name || seenNames.has(name)) return false;
    seenNames.add(name);
    return true;
  });
}

export interface RoleSortedScoutingPick<T extends ScoutingChampionRate> {
  pick: T;
  resolvedRole: string | null;
}

/**
 * Orders TOP PICKS canonically (`TOP -> JUNGLE -> MID -> ADC/BOT -> SUPPORT`,
 * ties by count) and optionally filters to a single role. Filtering is
 * strict: only picks whose resolved lane equals the filter survive, so a
 * flex/secondary metadata role never leaks a pick into the wrong lane view,
 * and display ranks stay contiguous. Input arrays are never mutated.
 */
export function selectScoutingPicksByRole<T extends ScoutingChampionRate>(
  picks: readonly T[],
  options: {
    filter?: string | null;
    championRolesById: ReadonlyMap<number, readonly string[]>;
    observedRoleGamesByChampion?: Readonly<Record<number, Readonly<Record<string, number>>>>;
  },
): Array<RoleSortedScoutingPick<T>> {
  const { filter, championRolesById, observedRoleGamesByChampion } = options;
  const normalizedFilter = filter && filter !== 'All Roles' ? normalizeDraftRole(filter) : null;
  return picks
    .map((pick) => {
      const championRoles = championRolesById.get(pick.championId);
      const observed = observedRoleGamesByChampion?.[pick.championId];
      return {
        pick,
        resolvedRole: resolveScoutingPickRole(championRoles, observed),
      };
    })
    .filter((entry) => !normalizedFilter || entry.resolvedRole === normalizedFilter)
    .sort((left, right) => {
      const leftRank = left.resolvedRole ? ROLE_ORDER_INDEX.get(left.resolvedRole) ?? 99 : 99;
      const rightRank = right.resolvedRole ? ROLE_ORDER_INDEX.get(right.resolvedRole) ?? 99 : 99;
      return leftRank - rightRank || right.pick.count - left.pick.count || left.pick.championId - right.pick.championId;
    })
    .map(({ pick, resolvedRole }) => ({ pick, resolvedRole }));
}