import type { TeamSide } from '../types/Draft.ts';
import type { DraftScoutingGame, DraftTurnHistoryIndex } from '../services/DraftTurnHistory.ts';
import { comparePatchChronology, formatPatchLabel, normalizePatchKey, type PatchRolePick } from './patchMeta.ts';
import { DRAFT_ROLES, normalizeDraftRole } from './draftCore.ts';
import { tierOneScoutingGames } from './leagueTier.ts';
import { normalizeEntityName } from './entityNormalization.ts';

export type ScoutingSideFilter = 'all' | TeamSide;
export type ScoutingWindow = 'latest-patch' | 'recent-10' | 'all-patches' | `year-${number}`;
export type ScoutingSupportLevel = 'strong' | 'moderate' | 'limited';

/** Remap archived franchise/team IDs through confirmed current-team names and aliases. */
export function normalizeScoutingTeamAliases(
  index: DraftTurnHistoryIndex | undefined,
  teamId: string | undefined,
  teamNames: readonly string[],
): DraftTurnHistoryIndex | undefined {
  if (!index || !teamId || teamNames.length === 0) return index;
  const aliases = new Set(teamNames.map(normalizeEntityName).filter(Boolean));
  if (aliases.size === 0) return index;
  let changed = false;
  const scoutingGames = (index.scoutingGames ?? []).map((game) => {
    const sourceTeamIds = new Set<string>();
    if (game.team1Name && aliases.has(normalizeEntityName(game.team1Name)) && game.team1Id) sourceTeamIds.add(game.team1Id);
    if (game.team2Name && aliases.has(normalizeEntityName(game.team2Name)) && game.team2Id) sourceTeamIds.add(game.team2Id);
    if (sourceTeamIds.size === 0 || !game.actions.some((action) => sourceTeamIds.has(action.teamId))) return game;
    changed = true;
    return {
      ...game,
      actions: game.actions.map((action) => sourceTeamIds.has(action.teamId) ? { ...action, teamId } : action),
    };
  });
  return changed ? { ...index, scoutingGames } : index;
}

export interface ScoutingChampionRate {
  championId: number;
  count: number;
  rate: number;
}

export interface ScoutingPickTiming extends ScoutingChampionRate {
  /** Mean of the team's own pick order (1-5) across appearances, not the global draft slot (1-10). */
  averagePickSlot: number;
  /** Patch of the champion's most recent timed appearance in the window, when patch metadata exists. */
  patch?: string;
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
  /** Patch / dated-game windows, calendar-year, or event comparison mode. */
  comparisonMode?: 'patch' | 'games' | 'year' | 'event';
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
  /** Game ids in the selected slice, for restricting per-game lane tallies to the same window. */
  gameIds?: string[];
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
  /** Series event name to scope the brief to (year windows only in the UI); undefined/'All Events' keeps every event. Games without event metadata are excluded from specific-event slices. */
  event?: string;
  /** Patch version to scope the brief to (Select a Patch mode); undefined keeps the window's own patch scope. */
  patch?: string;
  recentDraftCount?: number;
  minSample?: number;
  minPickSample?: number;
  maxEntries?: number;
}

export interface WeightedScoutingGame {
  game: DraftScoutingGame;
  weight: number;
  layer: 'current-patch' | 'previous-patch';
  sourcePatch: string;
}

export interface DraftApproachSampleLadder {
  selectedPatch: string;
  selectedPatchGames: number;
  currentTeamGames: WeightedScoutingGame[];
  previousPatch?: string;
  previousTeamGames: WeightedScoutingGame[];
}

export interface ScoutingRoleProfile {
  championRoleGamesByGame?: Readonly<Record<string, Readonly<Record<number, Readonly<Record<string, number>>>>>>;
}

export interface TeamPoolSynergyEvidence {
  championIds: [number, number];
  games: number;
  winRate: number;
  baselineWinRate: number;
  deltaPp: number;
}

/**
 * Estimate small, team-specific duo fit from recorded co-picks. The result is
 * a smoothed projection, not a causal or standalone match-win claim.
 */
export function buildTeamPoolSynergyIndex(
  games: readonly (DraftScoutingGame | WeightedScoutingGame)[],
  teamId: string | undefined,
): Map<string, TeamPoolSynergyEvidence> {
  if (!teamId) return new Map();
  const uniqueGames = [...new Map(games.map((entry) => {
    const game = 'game' in entry ? entry.game : entry;
    const weight = 'game' in entry && Number.isFinite(entry.weight) ? Math.max(0, entry.weight) : 1;
    return [game.gameId, { game, weight }];
  })).values()].filter(({ game }) => tierOneScoutingGames([game]).length > 0);
  const pairs = new Map<string, { championIds: [number, number]; games: number; wins: number }>();
  let teamWins = 0;
  let teamOutcomes = 0;
  for (const { game, weight } of uniqueGames) {
    const actions = game.actions.filter((action) => action.teamId === teamId && action.type === 'pick')
      .sort((left, right) => left.sequenceNumber - right.sequenceNumber);
    const picks = [...new Set(actions.filter((action) => Number.isSafeInteger(action.championId) && action.championId > 0)
      .map((action) => action.championId))].slice(0, 5);
    if (picks.length < 2) continue;
    const hasOutcome = Boolean(game.winnerTeamId);
    const won = hasOutcome && game.winnerTeamId === teamId;
    if (hasOutcome) {
      teamOutcomes += weight;
      teamWins += Number(won) * weight;
    }
    for (let left = 0; left < picks.length; left += 1) {
      for (let right = left + 1; right < picks.length; right += 1) {
        const championIds = [picks[left], picks[right]].sort((one, two) => one - two) as [number, number];
        const key = championIds.join(':');
        const entry = pairs.get(key) ?? { championIds, games: 0, wins: 0 };
        if (hasOutcome) {
          entry.games += weight;
          entry.wins += Number(won) * weight;
        }
        pairs.set(key, entry);
      }
    }
  }
  if (!teamOutcomes) return new Map();
  const baselineWinRate = teamWins / teamOutcomes;
  return new Map([...pairs].flatMap(([key, pair]) => {
    if (pair.games < 2) return [];
    const winRate = (pair.wins + 4 * baselineWinRate) / (pair.games + 4);
    const deltaPp = Math.round(Math.max(-3, Math.min(3, (winRate - baselineWinRate) * 100)) * 10) / 10;
    return [[key, { ...pair, winRate, baselineWinRate, deltaPp }]];
  }));
}

/** Flatten verified per-game player-lane observations for patch-scoped role attribution. */
export function scoutingRolePicksFromProfiles(
  profiles: Readonly<Record<string, ScoutingRoleProfile>>,
): PatchRolePick[] {
  const picks: PatchRolePick[] = [];
  for (const [teamId, profile] of Object.entries(profiles)) {
    for (const [gameId, champions] of Object.entries(profile.championRoleGamesByGame ?? {})) {
      for (const [rawChampionId, roles] of Object.entries(champions)) {
        const championId = Number(rawChampionId);
        if (!Number.isSafeInteger(championId) || championId <= 0) continue;
        const observedRoles = new Set<string>();
        for (const [rawRole, playedCount] of Object.entries(roles)) {
          const role = normalizeDraftRole(rawRole);
          if (role && DRAFT_ROLES.includes(role) && Number.isFinite(playedCount) && playedCount > 0) observedRoles.add(role);
        }
        for (const role of [...observedRoles].sort((left, right) => DRAFT_ROLES.indexOf(left as typeof DRAFT_ROLES[number])
          - DRAFT_ROLES.indexOf(right as typeof DRAFT_ROLES[number]))) {
          picks.push({ gameId, teamId, championId, role });
        }
      }
    }
  }
  return picks.sort((left, right) => left.gameId.localeCompare(right.gameId)
    || left.teamId.localeCompare(right.teamId)
    || left.championId - right.championId
    || DRAFT_ROLES.indexOf(left.role as typeof DRAFT_ROLES[number])
    - DRAFT_ROLES.indexOf(right.role as typeof DRAFT_ROLES[number]));
}

/**
 * Automatic current/previous patch sample selection for Draft Approach.
 * Only the selected patch and the nearest earlier indexed patch are used;
 * previous-patch games fill toward ten effective games at half weight.
 */
export function buildDraftApproachSampleLadder(
  index: DraftTurnHistoryIndex | undefined,
  teamId: string | undefined,
  selectedPatch: string,
  activeSide: TeamSide,
  teamSide: TeamSide,
): DraftApproachSampleLadder {
  const games = tierOneScoutingGames(index?.scoutingGames);
  const normalizedSelectedPatch = normalizePatchKey(selectedPatch);
  const selectedPatchGames = games.filter((game) => normalizePatchKey(game.patch) === normalizedSelectedPatch).length;
  const teamGames = games.filter((game) => teamId
    && game.actions.filter((action) => action.teamId === teamId && action.type === 'pick').length >= 2);
  const current = normalizedSelectedPatch
    ? teamGames.filter((game) => normalizePatchKey(game.patch) === normalizedSelectedPatch)
    : [];
  const currentTeamGames = current.map((game) => {
    const sameSide = game.actions.some((action) => action.teamId === teamId && action.side === teamSide && action.side === activeSide);
    return { game, weight: sameSide ? 1.2 : 1, layer: 'current-patch' as const, sourcePatch: normalizePatchKey(game.patch) };
  });
  if (!teamId || currentTeamGames.length >= 8) {
    return { selectedPatch: normalizedSelectedPatch, selectedPatchGames, currentTeamGames, previousTeamGames: [] };
  }

  const availablePatches = new Set(teamGames.flatMap((game) => game.patch ? [normalizePatchKey(game.patch)] : []));
  const patchKeys = [...new Set([
    ...(index?.patchesByRecency ?? []).map(normalizePatchKey).filter((patch) => availablePatches.has(patch)),
    ...teamGames.map((game) => normalizePatchKey(game.patch)),
  ].filter(Boolean))];
  const previousPatch = patchKeys
    .filter((patch) => comparePatchChronology(patch, normalizedSelectedPatch) < 0)
    .sort((left, right) => comparePatchChronology(right, left))[0];
  const previousCandidates = previousPatch
    ? teamGames.filter((game) => normalizePatchKey(game.patch) === previousPatch)
    : [];
  const remainingEffectiveGames = Math.max(0, 10 - currentTeamGames.length);
  const previousLimit = Math.ceil(remainingEffectiveGames / 0.5);
  const previousTeamGames = previousCandidates.slice(0, previousLimit).map((game) => ({
    game,
    weight: 0.5,
    layer: 'previous-patch' as const,
    sourcePatch: normalizePatchKey(game.patch),
  }));
  return {
    selectedPatch: normalizedSelectedPatch,
    selectedPatchGames,
    currentTeamGames,
    ...(previousPatch && previousTeamGames.length ? { previousPatch } : {}),
    previousTeamGames,
  };
}

const DEFAULT_OPTIONS = {
  side: 'all' as ScoutingSideFilter,
  window: 'latest-patch' as ScoutingWindow,
  recentDraftCount: 10,
  minSample: 1,
  minPickSample: 1,
  maxEntries: 6,
};

function emptyTrends(note: string, beforeLabel = 'PRIOR GAMES', afterLabel = 'LATEST GAMES'): ScoutingTrendComparison {
  return {
    status: 'unavailable',
    comparisonMode: 'games',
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
    gameIds: [],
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

function parseWindowYear(window: ScoutingWindow): number | undefined {
  const match = /^year-(\d{4})$/.exec(window);
  return match ? Number(match[1]) : undefined;
}

function gameUtcYear(game: DraftScoutingGame): number | undefined {
  const time = Date.parse(game.startedAt || '');
  if (Number.isFinite(time)) return new Date(time).getUTCFullYear();
  return typeof game.seasonYear === 'number' && Number.isFinite(game.seasonYear)
    ? Math.trunc(game.seasonYear)
    : undefined;
}

/** Calendar years with at least one dated draft for the team (or overall), newest first. */
export function listScoutingWindowYears(
  index: DraftTurnHistoryIndex | undefined,
  teamId?: string,
): number[] {
  const pool = tierOneScoutingGames(index?.scoutingGames).filter((game) =>
    !teamId || game.actions.some((action) => action.teamId === teamId));
  const years = new Set<number>();
  for (const game of pool) {
    const year = gameUtcYear(game);
    if (year !== undefined && year >= 2014 && year <= 2026) years.add(year);
  }
  return [...years].sort((left, right) => right - left);
}

/** Distinct series events with dated drafts in the year, most recently played first. */
export function listScoutingEvents(
  index: DraftTurnHistoryIndex | undefined,
  teamId: string | undefined,
  year: number,
): string[] {
  const latestByEvent = new Map<string, number>();
  for (const game of tierOneScoutingGames(index?.scoutingGames)) {
    if (teamId && !game.actions.some((action) => action.teamId === teamId)) continue;
    if (!game.event) continue;
    const time = Date.parse(game.startedAt || '');
    if (gameUtcYear(game) !== year) continue;
    const recency = Number.isFinite(time) ? time : 0;
    latestByEvent.set(game.event, Math.max(latestByEvent.get(game.event) ?? Number.NEGATIVE_INFINITY, recency));
  }
  return [...latestByEvent.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .map(([event]) => event);
}

function orderPatchesByRecency(index: DraftTurnHistoryIndex, patches: Iterable<string>): string[] {
  const rank = new Map((index.patchesByRecency ?? []).map((patch, position) => [patch, position]));
  return [...new Set(patches)].sort((left, right) => (rank.get(left) ?? Number.MAX_SAFE_INTEGER) - (rank.get(right) ?? Number.MAX_SAFE_INTEGER));
}

/** Distinct patch versions with drafts for the team, in recency order (most recent patch first). */
export function listScoutingPatches(
  index: DraftTurnHistoryIndex | undefined,
  teamId?: string,
): string[] {
  if (!index) return [];
  const pool = tierOneScoutingGames(index.scoutingGames).filter((game) =>
    game.patch && (!teamId || game.actions.some((action) => action.teamId === teamId)));
  return orderPatchesByRecency(index, pool.map((game) => game.patch as string));
}

function selectScoutingWindow(
  index: DraftTurnHistoryIndex,
  games: DraftScoutingGame[],
  window: ScoutingWindow,
  recentDraftCount: number,
): { games: DraftScoutingGame[]; label: string; unavailableReason?: string } {
  if (window === 'all-patches') return { games, label: 'All indexed patches' };
  const year = parseWindowYear(window);
  if (year !== undefined) {
    const yearGames = games.filter((game) => gameUtcYear(game) === year);
    return yearGames.length > 0
      ? { games: yearGames, label: `Calendar year ${year}` }
      : { games: [], label: `Calendar year ${year} unavailable`, unavailableReason: `No indexed ${year} drafts are available for this team.` };
  }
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

/**
 * Whether a game may inform Fearless-era, turn-by-turn slot inference
 * (B1, R1/R2, B4/B5): 2025+ confirmed games with real sequential order.
 * Synthetic-order imports and pre-2025 games still count for presence.
 * Games with no era/order metadata keep legacy behavior (eligible).
 */
export function isExactPickOrderGame(game: DraftScoutingGame): boolean {
  if (game.hasExactPickOrder === false) return false;
  if (typeof game.isFearlessEra === 'boolean') return game.isFearlessEra;
  const year = typeof game.seasonYear === 'number' && Number.isFinite(game.seasonYear)
    ? game.seasonYear
    : Number(String(game.startedAt ?? '').slice(0, 4)) || undefined;
  return year === undefined || year >= 2025;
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
  // Slot inference only from Fearless-era games with real sequential order.
  const exactGames = games.filter(isExactPickOrderGame);
  const positions = new Map<number, { slots: number[]; latestPatch?: string; latestAt: number }>();
  for (const game of exactGames) {
    // Team-relative slot: the team's own 1st-5th pick order in this game,
    // derived from chronological pick sequence (not the global 1-10 slot).
    const teamPicks = getTeamActions(game, teamId, side)
      .filter((action) => action.type === 'pick' && action.pickSlot !== undefined)
      .sort((left, right) => left.sequenceNumber - right.sequenceNumber);
    const gameTime = Date.parse(game.startedAt || '');
    teamPicks.forEach((action, index) => {
      const existing = positions.get(action.championId) || { slots: [], latestPatch: undefined, latestAt: Number.NEGATIVE_INFINITY };
      existing.slots.push(Math.min(index + 1, 5));
      if (game.patch && gameTime >= existing.latestAt) {
        existing.latestPatch = game.patch;
        existing.latestAt = Number.isFinite(gameTime) ? gameTime : existing.latestAt;
      }
      positions.set(action.championId, existing);
    });
  }
  return [...positions.entries()]
    .filter(([, entry]) => entry.slots.length >= minPickSample)
    .map(([championId, { slots, latestPatch }]) => ({
      championId,
      count: slots.length,
      rate: exactGames.length > 0 ? slots.length / exactGames.length * 100 : 0,
      averagePickSlot: slots.reduce((total, slot) => total + slot, 0) / slots.length,
      ...(latestPatch ? { patch: latestPatch } : {}),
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
          // Unordered pair key (same canonical form as duos): a consecutive
          // pair counts once per game regardless of which champion came first.
          const ids = [previous.championId, current.championId].sort((a, b) => a - b);
          pairsForGame.add(`${ids[0]}:${ids[1]}`);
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
  event?: string,
  patch?: string,
): ScoutingTrendComparison {
  let beforeGames: DraftScoutingGame[];
  let afterGames: DraftScoutingGame[];
  let beforeLabel: string;
  let afterLabel: string;
  let comparisonMode: 'patch' | 'games' | 'year' | 'event';
  let fallbackNote: string | undefined;
  // Non-year branches compare within the caller's event slice when given;
  // year branches resolve the event comparison from the full pool instead.
  if (event && parseWindowYear(window) === undefined) {
    games = games.filter((game) => game.event === event);
  }

  if (window === 'recent-10') {
    const count = Math.max(1, Math.floor(recentDraftCount));
    const sorted = games.filter((game) => Number.isFinite(Date.parse(game.startedAt || ''))).sort(compareGameDate);
    afterGames = sorted.slice(-count);
    beforeGames = sorted.slice(Math.max(0, sorted.length - count * 2), Math.max(0, sorted.length - count));
    beforeLabel = `PRIOR ${beforeGames.length} GAMES`;
    afterLabel = `LATEST ${afterGames.length} GAMES`;
    comparisonMode = 'games';
  } else if (parseWindowYear(window) !== undefined) {
    // Year windows compare the selected year against the previous available
    // year; with a specific event selected, compare that event against the
    // previous event inside the year (chronological order by latest
    // appearance). Undated games cannot be placed in a year and are
    // excluded. Missing predecessors yield a limited comparison with
    // explicit labels — never a patch split or arbitrary game window.
    const year = parseWindowYear(window) as number;
    const datedGames = games.filter((game) => gameUtcYear(game) !== undefined);
    if (event) {
      comparisonMode = 'event';
      const yearGames = datedGames.filter((game) => gameUtcYear(game) === year);
      const latestByEvent = new Map<string, number>();
      for (const game of yearGames) {
        if (!game.event) continue;
        const time = Date.parse(game.startedAt || '');
        latestByEvent.set(game.event, Math.max(latestByEvent.get(game.event) ?? Number.NEGATIVE_INFINITY, time));
      }
      const orderedEvents = [...latestByEvent.entries()]
        .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
        .map(([eventName]) => eventName);
      const selectedIndex = orderedEvents.indexOf(event);
      // orderedEvents is recency-descending, so the chronologically
      // previous event is the next element downstream.
      const previousEvent = selectedIndex >= 0 ? orderedEvents[selectedIndex + 1] : undefined;
      afterGames = yearGames.filter((game) => game.event === event);
      beforeGames = previousEvent ? yearGames.filter((game) => game.event === previousEvent) : [];
      beforeLabel = previousEvent ?? 'NO PRIOR EVENT';
      afterLabel = event;
      if (!previousEvent) {
        fallbackNote = afterGames.length > 0
          ? `No earlier event in ${year} has indexed drafts for this team; trend comparison needs a previous event.`
          : `No dated ${year} drafts are available for this event.`;
      }
    } else {
      comparisonMode = 'year';
      const yearsDesc = [...new Set(datedGames.map((game) => gameUtcYear(game) as number))].sort((a, b) => b - a);
      const previousYear = yearsDesc.find((candidate) => candidate < year);
      afterGames = datedGames.filter((game) => gameUtcYear(game) === year);
      beforeGames = previousYear !== undefined ? datedGames.filter((game) => gameUtcYear(game) === previousYear) : [];
      beforeLabel = previousYear !== undefined ? String(previousYear) : 'NO PRIOR YEAR';
      afterLabel = String(year);
      if (previousYear === undefined) {
        fallbackNote = afterGames.length > 0
          ? `No earlier year has indexed drafts for this team; trend comparison needs a previous year.`
          : `No dated ${year} drafts are available for this comparison.`;
      }
    }
  } else if (patch) {
    // Select-a-Patch mode: compare the selected patch against the previous
    // patch in recency order within the (side/event-scoped) pool.
    comparisonMode = 'patch';
    const orderedPatches = orderPatchesByRecency(index, games.flatMap((game) => game.patch ? [game.patch] : []));
    const selectedIndex = orderedPatches.indexOf(patch);
    // Recency order is newest-first, so the prior patch is downstream.
    const priorPatch = selectedIndex >= 0 ? orderedPatches[selectedIndex + 1] : undefined;
    afterGames = games.filter((game) => game.patch === patch);
    beforeGames = priorPatch ? games.filter((game) => game.patch === priorPatch) : [];
    beforeLabel = priorPatch ? formatPatchLabel(priorPatch) : 'NO PRIOR PATCH';
    afterLabel = formatPatchLabel(patch);
    if (!priorPatch) {
      fallbackNote = `Only patch ${formatPatchLabel(patch)} has indexed drafts for this team; trend comparison needs a prior patch.`;
    }
  } else {
    // Patch comparisons stay anchored to the two patches being compared:
    // insufficient depth in either patch yields a limited comparison with
    // explicit patch labels and counts, never an expanded game window.
    comparisonMode = 'patch';
    const latestPatch = latestTeamPatch(index, games);
    const patchOrder = latestPatch ? index.patchesByRecency.slice(index.patchesByRecency.indexOf(latestPatch) + 1) : [];
    const priorPatch = patchOrder.find((patch) => games.some((game) => game.patch === patch));
    beforeGames = priorPatch ? games.filter((game) => game.patch === priorPatch) : [];
    afterGames = latestPatch ? games.filter((game) => game.patch === latestPatch) : [];
    beforeLabel = priorPatch ? formatPatchLabel(priorPatch) : 'NO PRIOR PATCH';
    afterLabel = latestPatch ? formatPatchLabel(latestPatch) : 'NO LATEST PATCH';
    if (!priorPatch && latestPatch) {
      fallbackNote = `Only patch ${formatPatchLabel(latestPatch)} has indexed drafts for this team in this window; trend comparison needs a prior patch.`;
    } else if (!latestPatch) {
      fallbackNote = 'No patch metadata is available for this comparison.';
    }
  }

  if (beforeGames.length < minSample || afterGames.length < minSample) {
    return {
      status: 'limited',
      comparisonMode,
      beforeLabel,
      afterLabel,
      beforeDrafts: beforeGames.length,
      afterDrafts: afterGames.length,
      note: `${fallbackNote ? `${fallbackNote} ` : ''}Trend comparison needs at least ${minSample} draft${minSample === 1 ? '' : 's'} in each window; current support is ${beforeGames.length} and ${afterGames.length}.`,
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
    comparisonMode,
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

  const specificEvent = options.event && options.event !== 'All Events' ? options.event : undefined;
  const specificPatch = options.patch ? options.patch : undefined;
  const tierOneGames = tierOneScoutingGames(index.scoutingGames);
  const tierOnePatches = new Set(tierOneGames.flatMap((game) => game.patch ? [normalizePatchKey(game.patch)] : []));
  const tierOneIndex = {
    ...index,
    scoutingGames: tierOneGames,
    patchesByRecency: index.patchesByRecency.filter((patch) => tierOnePatches.has(normalizePatchKey(patch))),
  };
  const trendGames = tierOneGames
    .filter((game) => game.actions.some((action) => action.teamId === teamId && (side === 'all' || action.side === side)))
    .sort(compareGameDate);
  const indexedGames = trendGames
    .filter((game) => !specificEvent || game.event === specificEvent)
    .filter((game) => !specificPatch || game.patch === specificPatch);
  if (indexedGames.length === 0) return makeEmptyBrief('no-drafts', teamId, side, window, minSample);

  const selected = selectScoutingWindow(tierOneIndex, indexedGames, window, recentDraftCount);
  const games = selected.games;
  if (games.length === 0) {
    const brief = makeEmptyBrief(selected.unavailableReason ? 'window-unavailable' : 'no-drafts', teamId, side, window, minSample, selected.label, indexedGames.length);
    brief.trends = emptyTrends(selected.unavailableReason || 'No indexed drafts are available in this window.');
    return brief;
  }

  const timing = pickTiming(games, teamId, side, minPickSample);
  const sortedTiming = [...timing].sort((left, right) => left.averagePickSlot - right.averagePickSlot || right.count - left.count || left.championId - right.championId);
  // All-patches window: organize timing entries by patch recency (newest
  // patch first, per the index's patchesByRecency ordering; unknown patches
  // sort last), then by slot within each patch. Single-patch and recent
  // windows keep the plain slot ordering above.
  const patchRank = new Map((tierOneIndex.patchesByRecency ?? []).map((patch, rank) => [patch, rank]));
  const byPatchThenSlot = (entries: ScoutingPickTiming[], latestFirst: boolean) => [...entries].sort((left, right) => {
    const rank = (entry: ScoutingPickTiming) => patchRank.get(entry.patch ?? '') ?? Number.MAX_SAFE_INTEGER;
    return rank(left) - rank(right)
      || (latestFirst ? right.averagePickSlot - left.averagePickSlot : left.averagePickSlot - right.averagePickSlot)
      || right.count - left.count
      || left.championId - right.championId;
  });
  const allPatches = window === 'all-patches';
  const priorityPicks = allPatches ? byPatchThenSlot(timing, false).slice(0, 5) : sortedTiming.slice(0, 5);
  const savedForLast = allPatches ? byPatchThenSlot(timing, true).slice(0, 5) : sortedTiming.slice(-5).reverse();
  return {
    status: 'ready',
    teamId,
    sideFilter: side,
    window,
    patchWindow: specificPatch
      ? `Patch ${formatPatchLabel(specificPatch)}${specificEvent ? ` · ${specificEvent}` : ''}`
      : specificEvent ? `${selected.label} · ${specificEvent}` : selected.label,
    totalDrafts: games.length,
    gameIds: games.map((game) => game.gameId),
    indexedTeamDrafts: indexedGames.length,
    supportLevel: supportLevel(games.length),
    minSample,
    // Full distinct-champion pick list: role filtering/ordering happens at
    // display time, so capping here would drop entire lanes (e.g. a jungler
    // outside the top 6 by count) before the role filter ever sees them.
    topPicks: rankRates(games, teamId, side, 'pick', Number.POSITIVE_INFINITY),
    topBans: rankRates(games, teamId, side, 'ban', maxEntries),
    trends: getTrendComparison(tierOneIndex, trendGames, teamId, side, window, recentDraftCount, minSample, specificEvent, specificPatch),
    priorityPicks,
    savedForLast,
    commonDuos: pairMetrics(games, teamId, side, false, maxEntries),
    backToBackPicks: pairMetrics(games, teamId, side, true, maxEntries),
  };
}

const ROLE_ORDER_INDEX = new Map<string, number>(DRAFT_ROLES.map((role, index) => [role, index]));

/**
 * Lanes a champion was actually played in, from per-game player-derived
 * role tallies only (who played the champion, resolved to that player's
 * verified lane). Static champion catalog roles are never consulted: a
 * champion with no observed lanes returns an empty list and stays
 * unassigned instead of inheriting a catalog guess. Sorted by observed
 * games descending, canonical role order breaking ties.
 */
export function resolveScoutingPickRoles(
  observedRoleGames: Readonly<Record<string, number>> | undefined,
): Array<{ role: string; games: number }> {
  return Object.entries(observedRoleGames ?? {})
    .flatMap(([role, games]) => {
      const normalized = normalizeDraftRole(role);
      return normalized && games > 0 ? [{ role: normalized, games }] : [];
    })
    .sort((left, right) => right.games - left.games
      || (ROLE_ORDER_INDEX.get(left.role) ?? 99) - (ROLE_ORDER_INDEX.get(right.role) ?? 99));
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
  /** Every lane this champion was played in by this team, with per-lane game counts. */
  resolvedRoles: Array<{ role: string; games: number }>;
}

/**
 * Orders entries strictly descending by count, then rate, then championId
 * (filtered picks by their displayed lane count) and optionally filters to
 * a single role — callers split the result into podium slots and list rows
 * in that order. Attribution is
 * strictly player-derived: a champion appears in a role view only when a
 * player with that resolved lane actually played them (per-lane counts come
 * from the observed tallies), so one champion can appear in several role
 * views with accurate per-lane counts, and catalog-only champions stay
 * unassigned instead of leaking into a lane. In the All Roles view picks
 * sort by their primary (most-played) lane; unassigned picks sort last.
 * Input arrays are never mutated.
 */
/**
 * Restricts per-game lane tallies to a brief's game slice. Returns
 * `undefined` when no per-game data is available (absent or empty map, or
 * no slice games) so callers fall back to aggregate tallies; a populated
 * map with zero overlap returns `{}` (genuinely unassigned in the slice).
 */
export function laneGamesInSliceByChampion(
  roleGamesByGame: Readonly<Record<string, Readonly<Record<number, Readonly<Record<string, number>>>>>> | undefined,
  gameIds: readonly string[] | undefined,
): Record<number, Record<string, number>> | undefined {
  if (!roleGamesByGame || Object.keys(roleGamesByGame).length === 0 || !gameIds?.length) return undefined;
  const map: Record<number, Record<string, number>> = {};
  for (const gameId of gameIds) {
    for (const [championId, lanes] of Object.entries(roleGamesByGame[gameId] ?? {})) {
      const target = map[Number(championId)] ??= {};
      for (const [lane, games] of Object.entries(lanes)) target[lane] = (target[lane] ?? 0) + games;
    }
  }
  return map;
}

export interface CandidateRoleSources {
  observedRoleGamesByChampion?: Readonly<Record<number, Readonly<Record<string, number>>>>;
  laneGamesInSliceByChampion?: Readonly<Record<number, Readonly<Record<string, number>>>>;
  catalogRolesByChampion?: ReadonlyMap<number, readonly string[]>;
  useCatalogFallback?: boolean;
}

/**
 * Candidate lanes for one champion under the shared precedence chain:
 * slice observed lanes (when a slice map is provided, even empty) ->
 * aggregate observed lanes (when no slice map) -> normalized catalog
 * roles with the games-0 sentinel (only when `useCatalogFallback`) ->
 * unassigned (`[]`). Observed games are real appearance counts; catalog
 * entries carry 0 so display counts can stay window-bound.
 */
export function resolveCandidateRoles(
  championId: number,
  sources: CandidateRoleSources,
): Array<{ role: string; games: number }> {
  const observed = resolveScoutingPickRoles(
    sources.laneGamesInSliceByChampion?.[championId]
      ?? (sources.laneGamesInSliceByChampion ? undefined : sources.observedRoleGamesByChampion?.[championId]),
  );
  if (observed.length > 0 || !sources.useCatalogFallback) return observed;
  const seen = new Set<string>();
  const roles: Array<{ role: string; games: number }> = [];
  for (const raw of sources.catalogRolesByChampion?.get(championId) ?? []) {
    const role = normalizeDraftRole(raw);
    if (role && !seen.has(role)) {
      seen.add(role);
      roles.push({ role, games: 0 });
    }
  }
  return roles;
}

/** Any-match role filtering for pick-priority trend entries (rates/deltas untouched). */
export function filterTrendEntriesByRole<T extends { championId: number }>(
  entries: readonly T[],
  filter: string | null | undefined,
  candidateRolesByChampion: ReadonlyMap<number, readonly { role: string }[]>,
): T[] {
  const normalizedFilter = filter && filter !== 'All Roles' ? normalizeDraftRole(filter) : null;
  if (!normalizedFilter) return [...entries];
  return entries.filter((entry) => (candidateRolesByChampion.get(entry.championId) ?? []).some(({ role }) => role === normalizedFilter));
}

export function selectScoutingPicksByRole<T extends ScoutingChampionRate>(
  picks: readonly T[],
  options: {
    filter?: string | null;
    observedRoleGamesByChampion?: Readonly<Record<number, Readonly<Record<string, number>>>>;
    /**
     * Lane tallies restricted to the brief's game slice. When provided
     * (even as `{}`), attribution (membership and per-lane counts) comes
     * only from games inside the slice, so rates against the slice draft
     * total cannot exceed 100% and the all-time aggregate is ignored.
     * Omit it entirely to fall back to aggregate observed tallies; callers
     * holding a possibly-empty per-game map should normalize empty to
     * undefined themselves when aggregate fallback is intended.
     */
    laneGamesInSliceByChampion?: Readonly<Record<number, Readonly<Record<string, number>>>>;
    /**
     * Sort filtered views by the pick's own window count instead of lane
     * games. Bans use this: a ban has no player/lane occurrence, so within a
     * lane tab bans order by ban frequency while lane tallies only decide
     * membership.
     */
    sortFilteredByCount?: boolean;
    /**
     * Catalog fallback tier: when a champion has no observed lanes at the
     * active precedence level (slice tallies when a slice map is provided,
     * else aggregate tallies), fall back to its normalized catalog roles
     * (games sentinel 0) so never-played-by-this-team champions still match
     * their catalog lanes. Champions with neither observed nor catalog
     * roles stay unassigned. Opt-in per call: bans always enable it; picks
     * enable it only for display coverage (counts stay window-bound).
     */
    useCatalogFallback?: boolean;
    catalogRolesByChampion?: ReadonlyMap<number, readonly string[]>;
  },
): Array<RoleSortedScoutingPick<T>> {
  const { filter, observedRoleGamesByChampion, laneGamesInSliceByChampion, sortFilteredByCount = false, useCatalogFallback = false, catalogRolesByChampion } = options;
  const normalizedFilter = filter && filter !== 'All Roles' ? normalizeDraftRole(filter) : null;
  return picks
    .map((pick) => ({
      pick,
      resolvedRoles: resolveCandidateRoles(pick.championId, {
        observedRoleGamesByChampion,
        laneGamesInSliceByChampion,
        catalogRolesByChampion,
        useCatalogFallback,
      }),
    }))
    .filter((entry) => !normalizedFilter || entry.resolvedRoles.some(({ role }) => role === normalizedFilter))
    // Unified descending pipeline: count desc, then rate desc, then
    // championId asc as the deterministic tie-breaker — before any
    // podium/list split downstream. Filtered picks order by their
    // displayed lane count; filtered bans by window ban count.
    .sort((left, right) => {
      const laneGames = (entry: RoleSortedScoutingPick<T>) => (
        normalizedFilter
          ? entry.resolvedRoles.find(({ role }) => role === normalizedFilter)?.games ?? 0
          : entry.pick.count
      );
      return normalizedFilter
        ? (sortFilteredByCount
          ? right.pick.count - left.pick.count
          : laneGames(right) - laneGames(left))
          || right.pick.count - left.pick.count
          || right.pick.rate - left.pick.rate
          || left.pick.championId - right.pick.championId
        : right.pick.count - left.pick.count
          || right.pick.rate - left.pick.rate
          || left.pick.championId - right.pick.championId;
    });
}