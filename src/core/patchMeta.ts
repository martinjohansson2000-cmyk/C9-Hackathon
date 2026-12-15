import type { DraftScoutingGame } from '../services/DraftTurnHistory.ts';
import { DRAFT_ROLES, normalizeDraftRole } from './draftCore.ts';
import type { PatchBalanceFeed, PatchChangeType, PatchSystemShift } from './patchBalanceFeed.ts';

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

export type PatchOverviewSortField = 'role' | 'presence' | 'pick' | 'ban' | 'win-rate' | 'games' | 'actions' | 'trend';
export type PatchOverviewSort = 'presence' | 'presence-asc' | 'pick' | 'pick-asc' | 'ban' | 'ban-asc' | 'win-rate' | 'win-rate-asc' | 'trend' | 'trend-asc' | 'games' | 'games-asc' | 'actions' | 'actions-asc' | 'expected-impact' | 'last-pro-presence' | 'name-asc' | 'role-asc' | 'role-desc';
export type PatchOverviewProjectionSortField = 'champion' | 'last-pro-presence' | 'expected-impact' | 'projected-presence';
export type PatchOverviewProjectionSort = 'champion' | 'champion-asc' | 'last-pro-presence' | 'last-pro-presence-asc' | 'expected-impact' | 'expected-impact-asc' | 'projected-presence' | 'projected-presence-asc';
export type PatchOverviewMoverSortField = 'role' | 'projected-presence';
export type PatchOverviewMoverSort = 'magnitude' | 'role-asc' | 'role-desc' | 'projected-presence-asc' | 'projected-presence-desc';
export type PatchOverviewSideFilter = 'all' | 'blue' | 'red';

export interface PatchOverviewProjectionCause {
  patch: string;
  kind: 'champion' | 'system';
  direction: string;
  coachTag: string;
  itemName?: string;
  estimatedShiftPp?: number;
}

export interface PatchOverviewChampionMeta {
  championId: number;
  championName: string;
  roles: string[];
  roleShares: Record<string, number>;
  roleHistoryCounts: Record<string, number>;
  patchGamesTotal: number;
  patchGamesCount: number;
  patchPickCount: number;
  patchBanCount: number;
  patchWins: number;
  patchOutcomePicks: number;
  patchPickRate: number;
  patchBanRate: number;
  patchPresenceRate: number;
  patchWinRate: number;
  patchTrendPp: number | null;
  patchPresenceTrendPp: number | null;
  hasTrend: boolean;
  lastProPresenceRate: number;
  projectedPresenceRate: number;
  expectedProImpactScore: number;
  estimatedPresenceShiftPp: number;
  roleRedistributionPp: number;
  synergyRipplePp: number;
  synergyRippleFrom?: number;
  projectionConfidence: PatchProjectionConfidenceTier;
  projectionCauses: PatchOverviewProjectionCause[];
  matchupRipplePp: number;
  matchupRippleFrom?: number;
  systemExposurePp: number;
  proImpactNote: string;
  balanceDirection?: string;
  balanceTag?: string;
}

export interface PatchOverview {
  patch: string;
  previousPatch?: string;
  league: string;
  role: string;
  side: PatchOverviewSideFilter;
  patchGamesTotal: number;
  blueWins: number;
  blueOutcomeGames: number;
  redWins: number;
  redOutcomeGames: number;
  blueWinRate: number;
  redWinRate: number;
  projectionBacktest: PatchImpactWalkForwardBacktest;
  balanceChanges: Array<{ championId: number; direction: string; impactScore: number; coachTag: string }>;
  systemShifts: PatchSystemShift[];
  risers: PatchOverviewChampionMeta[];
  fallers: PatchOverviewChampionMeta[];
  champions: PatchOverviewChampionMeta[];
}

export interface PatchOverviewOptions {
  patch?: string;
  league?: string;
  role?: string;
  side?: PatchOverviewSideFilter;
  sort?: PatchOverviewSort;
  championById?: ReadonlyMap<number, { name?: string; roles?: readonly string[] }>;
  patchBalanceFeed?: PatchBalanceFeed;
  impactCalibration?: PatchImpactCalibration;
  rolePicks?: readonly PatchRolePick[];
}

export function togglePatchOverviewSort(current: PatchOverviewSort, field: PatchOverviewSortField, hasInteracted = true): PatchOverviewSort {
  if (!hasInteracted) return field === 'role' ? 'role-desc' : field;
  const currentField = current === 'role-asc' || current === 'role-desc'
    ? 'role'
    : current.endsWith('-asc') ? current.slice(0, -4) : current;
  const currentDirection = current === 'role-asc' || current.endsWith('-asc') ? 'asc' : 'desc';
  const direction = currentField === field && currentDirection === 'desc' ? 'asc' : 'desc';
  if (field === 'role') return direction === 'desc' ? 'role-desc' : 'role-asc';
  return direction === 'desc' ? field : `${field}-asc` as PatchOverviewSort;
}

export function togglePatchOverviewProjectionSort(
  current: PatchOverviewProjectionSort,
  field: PatchOverviewProjectionSortField,
  hasInteracted = true,
): PatchOverviewProjectionSort {
  if (!hasInteracted) return field;
  const currentField = current.endsWith('-asc') ? current.slice(0, -4) : current;
  const direction = currentField === field && !current.endsWith('-asc') ? 'asc' : 'desc';
  return direction === 'desc' ? field : `${field}-asc` as PatchOverviewProjectionSort;
}

export function sortPatchOverviewProjections(
  entries: readonly PatchOverviewChampionMeta[],
  sort: PatchOverviewProjectionSort,
): PatchOverviewChampionMeta[] {
  const ascending = sort.endsWith('-asc');
  const field = (ascending ? sort.slice(0, -4) : sort) as PatchOverviewProjectionSortField;
  const value = (entry: PatchOverviewChampionMeta): number | string => {
    if (field === 'champion') return entry.championName;
    if (field === 'last-pro-presence') return entry.lastProPresenceRate;
    if (field === 'projected-presence') return entry.projectedPresenceRate;
    return entry.estimatedPresenceShiftPp;
  };
  return [...entries].sort((left, right) => {
    const leftValue = value(left);
    const rightValue = value(right);
    const difference = typeof leftValue === 'string' && typeof rightValue === 'string'
      ? leftValue.localeCompare(rightValue)
      : Number(leftValue) - Number(rightValue);
    return difference * (ascending ? 1 : -1)
      || (field === 'expected-impact' ? right.projectedPresenceRate - left.projectedPresenceRate : 0)
      || left.championName.localeCompare(right.championName)
      || left.championId - right.championId;
  });
}

export function togglePatchOverviewMoverSort(current: PatchOverviewMoverSort, field: PatchOverviewMoverSortField): PatchOverviewMoverSort {
  return current === `${field}-desc` ? `${field}-asc` : `${field}-desc`;
}

export function sortPatchOverviewMovers(
  entries: readonly PatchOverviewChampionMeta[],
  sort: PatchOverviewMoverSort,
): PatchOverviewChampionMeta[] {
  if (sort === 'magnitude') return [...entries];
  const direction = sort.endsWith('-asc') ? 'asc' : 'desc';
  const field = sort.slice(0, sort.lastIndexOf('-')) as PatchOverviewMoverSortField;
  const roleIndex = (entry: PatchOverviewChampionMeta) => {
    const roleShares = entry.roleShares;
    if (roleShares) {
      const ranked = DRAFT_ROLES.map((role) => ({
        index: DRAFT_ROLES.indexOf(role),
        share: roleShares[role.toUpperCase()] ?? 0,
      })).sort((left, right) => right.share - left.share || left.index - right.index);
      return ranked[0]?.index ?? DRAFT_ROLES.length;
    }
    const indices = entry.roles.map((role) => DRAFT_ROLES.indexOf(role as typeof DRAFT_ROLES[number])).filter((index) => index >= 0);
    return indices.length ? Math.min(...indices) : DRAFT_ROLES.length;
  };
  return [...entries].sort((left, right) => {
    if (field === 'role') {
      const leftRole = roleIndex(left);
      const rightRole = roleIndex(right);
      if (leftRole !== rightRole) {
        if (leftRole === DRAFT_ROLES.length) return 1;
        if (rightRole === DRAFT_ROLES.length) return -1;
        return (leftRole - rightRole) * (direction === 'asc' ? 1 : -1);
      }
      const roleShare = (entry: PatchOverviewChampionMeta) => entry.roleShares?.[DRAFT_ROLES[leftRole]?.toUpperCase()] ?? 0;
      const shareDifference = roleShare(right) - roleShare(left);
      if (shareDifference) return shareDifference;
    }
    if (field === 'projected-presence') {
      const presenceDifference = (left.projectedPresenceRate - right.projectedPresenceRate) * (direction === 'asc' ? 1 : -1);
      if (presenceDifference) return presenceDifference;
    }
    return left.championName.localeCompare(right.championName)
      || left.championId - right.championId;
  });
}

export type PatchImpactDirectionGroup = 'buff' | 'nerf' | 'system_shift';
export type PatchProjectionConfidenceTier = 'High' | 'Medium' | 'Low';

export interface PatchImpactCalibration {
  mode: 'EMPIRICAL' | 'DEFAULT ±7pp PRIOR';
  pairedPatchCount: number;
  observationsByDirection: Record<PatchImpactDirectionGroup, number>;
  alphaByDirection: Record<PatchImpactDirectionGroup, number>;
  cohortLeague?: string;
  cohortPairedPatchCount?: number;
  cohortObservationsByDirection?: Record<PatchImpactDirectionGroup, number>;
  cohortBlendWeight?: number;
}

export interface PatchImpactWalkForwardBacktest {
  pairedPatchCount: number;
  forecastCount: number;
  meanAbsoluteErrorPp: number;
  maxAbsoluteErrorPp: number;
  withinErrorBound: boolean;
  confidenceTier: PatchProjectionConfidenceTier;
}

export interface CumulativePatchAdjustment {
  fromPatch: string;
  toPatch: string;
  traversedPatches: string[];
  deltaPp: number;
}

export const DEFAULT_PATCH_IMPACT_ALPHA = 7;
export const MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP = 15;
export const MAX_MATCHUP_RIPPLE_PP = 3;
export const MAX_SYNERGY_RIPPLE_PP = 2;
export const MAX_COMBINED_DRAFT_RIPPLE_PP = 4;
export const MAX_SYSTEM_EXPOSURE_RIPPLE_PP = 3;
const ROLE_LIKELIHOOD_PRIOR_GAMES = 2;
const COHORT_SENSITIVITY_PRIOR_OBSERVATIONS = 12;

export interface RolePoolProjectionInput {
  championId: number;
  baselinePresenceRate: number;
  roleShares: Readonly<Record<string, number>>;
  patchAdjustmentPp: number;
  directBuff?: boolean;
  rolePickGames?: Readonly<Record<string, number>>;
  roleBanGames?: Readonly<Record<string, number>>;
  roleSeriesDepth?: Readonly<Record<string, number>>;
}

export interface RolePoolProjection {
  championId: number;
  baselinePresenceRate: number;
  projectedPresenceRate: number;
  roleProjectedPresenceRates: Record<string, number>;
  roleRedistributedPresencePp: Record<string, number>;
  redistributedPresencePp: number;
}

export interface PatchExposureEvidence {
  gamesPlayed: number;
  pickGames: number;
  rolePickGames: Readonly<Record<string, number>>;
}

export interface PatchSystemExposureProjection {
  championId: number;
  deltaPp: number;
  exposureRate: number;
  gamesPlayed: number;
  tags: string[];
  causes: Array<{
    patch: string;
    direction: string;
    coachTag: string;
    itemName?: string;
    estimatedShiftPp: number;
  }>;
}

export function formatPatchOverviewRoleFitNote(
  roleHistoryCounts: Readonly<Record<string, number>>,
  roleShares: Readonly<Record<string, number>>,
  selectedRole?: string,
): string {
  const counts = DRAFT_ROLES.map((role) => ({
    role,
    count: Math.max(0, Number.isFinite(roleHistoryCounts[role.toUpperCase()]) ? roleHistoryCounts[role.toUpperCase()] : 0),
    share: Math.max(0, Number.isFinite(roleShares[role.toUpperCase()]) ? roleShares[role.toUpperCase()] : 0),
  }));
  const total = counts.reduce((sum, entry) => sum + entry.count, 0);
  const normalizedSelectedRole = typeof selectedRole === 'string' ? normalizeDraftRole(selectedRole) : undefined;
  const selected = normalizedSelectedRole ? counts.find((entry) => entry.role === normalizedSelectedRole) : undefined;
  if (total > 0) {
    const bestFit = [...counts].sort((left, right) => right.count - left.count || DRAFT_ROLES.indexOf(left.role) - DRAFT_ROLES.indexOf(right.role))[0];
    const fit = selected ?? bestFit;
    const percent = fit.count / total * 100;
    return `Historically played ${fit.role} in ${percent.toFixed(1)}% of recorded pro role assignments.`;
  }
  const bestFit = [...counts].sort((left, right) => right.share - left.share || DRAFT_ROLES.indexOf(left.role) - DRAFT_ROLES.indexOf(right.role))[0];
  return bestFit.share > 0
    ? `No pro role assignments are recorded; the role model currently favors ${bestFit.role} (${(bestFit.share * 100).toFixed(1)}%).`
    : 'No professional role history is available for this champion yet.';
}

export function formatPatchOverviewCoachTag(tag: string): string {
  const readable = tag.trim().toLowerCase().replace(/\b(q|w|e|r|cd|ah|ad|ap|hp|mr|as|ms)\b/gi, (token) => token.toUpperCase());
  return readable ? readable[0].toUpperCase() + readable.slice(1) : '';
}

export function formatPatchOverviewCauseDescription(cause: PatchOverviewProjectionCause, championName: string): string {
  const direction = cause.direction.replace(/^system_/, '').replace(/_/g, ' ');
  if (cause.kind === 'system') {
    const source = cause.itemName || 'System change';
    return `${source} received a ${direction} (${formatPatchOverviewCoachTag(cause.coachTag)}).`;
  }
  return `${championName} received a ${direction} (${formatPatchOverviewCoachTag(cause.coachTag)}).`;
}

export function formatPatchOverviewImpactNote(input: {
  estimatedPresenceShiftPp: number;
  directChangeCount: number;
  matchupRipplePp: number;
  matchupSourceName?: string;
  matchupRole?: string;
  systemExposurePp: number;
  systemItemNames?: readonly string[];
  roleRedistributionPp?: number;
  synergyRipplePp?: number;
  synergySourceName?: string;
  synergyRole?: string;
}): string {
  const shift = Number.isFinite(input.estimatedPresenceShiftPp) ? input.estimatedPresenceShiftPp : 0;
  const matchup = Number.isFinite(input.matchupRipplePp) ? input.matchupRipplePp : 0;
  const system = Number.isFinite(input.systemExposurePp) ? input.systemExposurePp : 0;
  const redistribution = Number.isFinite(input.roleRedistributionPp) ? Math.max(0, input.roleRedistributionPp ?? 0) : 0;
  const synergy = Number.isFinite(input.synergyRipplePp) ? input.synergyRipplePp ?? 0 : 0;
  const hasDirectChanges = input.directChangeCount > 0;
  const hasMatchup = matchup !== 0 && Boolean(input.matchupSourceName);
  const hasSystem = system !== 0;
  const hasSynergy = synergy > 0 && Boolean(input.synergySourceName);
  const notes: string[] = [];

  if (shift > 0) notes.push(`The model expects presence to rise by ${shift.toFixed(1)} pp from the last pro baseline.`);
  else if (shift < 0) notes.push(`The model expects presence to fall by ${Math.abs(shift).toFixed(1)} pp from the last pro baseline.`);
  else notes.push('The estimate remains at the last pro baseline.');

  if (hasDirectChanges) notes.push('Direct champion balance changes are included in the estimate.');
  if (hasMatchup) {
    const role = typeof input.matchupRole === 'string' ? normalizeDraftRole(input.matchupRole) : undefined;
    const pressure = matchup < 0 ? 'Tougher' : 'Reduced';
    const signed = `${matchup > 0 ? '+' : ''}${matchup.toFixed(1)}`;
    notes.push(`${pressure} ${role ? `${role}-lane ` : ''}pressure from ${input.matchupSourceName} is estimated at ${signed} pp.`);
  }
  if (hasSystem) {
    const names = [...new Set(input.systemItemNames ?? [])].filter(Boolean);
    const source = names.length ? ` from ${names.join(', ')}` : '';
    const signed = `${system > 0 ? '+' : ''}${system.toFixed(1)}`;
    notes.push(`Historical pick and role usage suggests an indirect ${signed} pp system effect${source}; this is a role-history proxy, not item purchase data.`);
  }
  if (redistribution > 0) notes.push(`Role-pool competition is projected to return ${redistribution.toFixed(1)} pp to this champion.`);
  if (hasSynergy) {
    const role = typeof input.synergyRole === 'string' ? normalizeDraftRole(input.synergyRole) : undefined;
    const sourceName = input.synergySourceName ?? 'a frequent duo partner';
    notes.push(`A buff to frequent ${role ? `${role}-lane ` : ''}duo partner ${sourceName} adds an estimated +${synergy.toFixed(1)} pp synergy lift.`);
  }
  if (!hasDirectChanges && !hasMatchup && !hasSystem && !hasSynergy) {
    notes.push('No direct patch changes or major matchup/system drivers are linked to this estimate.');
  }
  return notes.join(' ');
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

const BETA_PATCH_ORDER = new Map([
  ['0.8.21.110', 1], ['0.8.22.115', 2], ['0.9.22.4', 3], ['0.9.22.7', 4],
  ['0.9.22.9', 5], ['0.9.22.15', 6], ['0.9.22.16', 7], ['0.9.22.18', 8],
  ['0.9.25.21', 9], ['0.9.25.24', 10], ['0.9.25.34', 11],
]);

/**
 * Single chronological identity for Riot/Data Dragon releases and Riot's
 * historic patch-note names. Data Dragon's 15.1–15.4 are the 2025 `25.S1.*`
 * patches; later 15.x releases returned to `25.x` naming.
 */
export function parsePatchKey(patch: string | undefined | null): PatchKey | null {
  if (typeof patch !== 'string') return null;
  const normalized = patch.trim();
  const betaOrder = BETA_PATCH_ORDER.get(normalized);
  if (betaOrder !== undefined) return { year: 2009, patch: betaOrder - BETA_PATCH_ORDER.size };
  const earlyPatch = normalized.match(/^1\.0\.0\.(\d+)([a-z]?)$/i);
  if (earlyPatch) {
    const patchNumber = Number(earlyPatch[1]);
    const year = patchNumber <= 63 ? 2009
      : patchNumber <= 107 ? 2010
        : patchNumber <= 131 ? 2011
          : patchNumber <= 153 ? 2012
            : patchNumber === 154 ? 2013 : undefined;
    if (year === undefined) return null;
    return { year, patch: patchNumber === 154 ? 0 : patchNumber + (earlyPatch[2] ? 0.1 : 0) };
  }
  const seasonPatch = normalized.match(/^(\d{2})\.S(\d)\.(\d+)$/i);
  if (seasonPatch) return { year: 2000 + Number(seasonPatch[1]), patch: Number(seasonPatch[3]) };
  const match = normalized.match(/^(?:lolpatch_)?(\d{1,2})\.(\d{1,2})([a-z]?)(?:\.\d+)*$/i);
  if (!match) return null;
  const prefix = Number(match[1]);
  const patchNumber = Number(match[2]);
  const year = prefix >= 20 ? 2000 + prefix : prefix >= 3 ? 2010 + prefix : undefined;
  if (year === undefined) return null;
  return { year, patch: patchNumber + (match[3] ? 0.1 : 0) };
}

export function formatPatchLabel(patch: string | undefined | null): string {
  if (!patch) return '';
  const normalized = patch.trim();
  if (/^(?:0\.\d+\.\d+\.\d+|1\.0\.0\.\d+[a-z]?)$/i.test(normalized)) return normalized;
  const seasonPatch = normalized.match(/^(\d{2})\.S(\d)\.(\d+)$/i);
  if (seasonPatch) return `${seasonPatch[1]}.S${Number(seasonPatch[2])}.${Number(seasonPatch[3])}`;
  const legacyMatch = normalized.match(/^(?:lolpatch_)?(\d{1,2})\.(\d{1,2})([a-z]?)(?:\.\d+)*$/i);
  if (!legacyMatch) return normalized;
  const key = parsePatchKey(patch);
  if (!key) return normalized;
  const major = Number(legacyMatch[1]);
  const minor = Number(legacyMatch[2]);
  const suffix = legacyMatch[3].toLowerCase();
  if (major === 15 && minor >= 1 && minor <= 4) return `25.S1.${minor}`;
  if (key.year >= 2025) return `${String(key.year % 100).padStart(2, '0')}.${minor}`;
  const minorLabel = major === 3 && minor >= 1 && minor <= 4 ? String(minor).padStart(2, '0') : `${minor}${suffix}`;
  return `${major}.${minorLabel}`;
}

export function normalizePatchKey(patch: string | undefined | null): string {
  return formatPatchLabel(patch);
}

export function comparePatchChronology(left: string, right: string): number {
  const leftKey = parsePatchKey(left);
  const rightKey = parsePatchKey(right);
  if (leftKey && rightKey) return leftKey.year - rightKey.year || leftKey.patch - rightKey.patch;
  if (leftKey) return -1;
  if (rightKey) return 1;
  return left.localeCompare(right);
}

/** Returns the newest patch with indexed games, or undefined when patch tags are absent. */
export function findMostRecentlyPopulatedPatch(
  games: readonly DraftScoutingGame[],
  preferredPatch?: string,
): string | undefined {
  const patchCounts = new Map<string, number>();
  for (const game of games) {
    const patch = normalizePatchKey(game.patch);
    if (patch) patchCounts.set(patch, (patchCounts.get(patch) ?? 0) + 1);
  }
  const preferred = normalizePatchKey(preferredPatch);
  if (preferred && (patchCounts.get(preferred) ?? 0) > 0) return preferred;
  return [...patchCounts.keys()].sort((left, right) => comparePatchChronology(right, left))[0];
}

function normalizedFeedEntries(feed: PatchBalanceFeed): Map<string, PatchBalanceFeed[string]> {
  const entries = new Map<string, PatchBalanceFeed[string]>();
  for (const [rawPatch, entry] of Object.entries(feed)) {
    const patch = normalizePatchKey(rawPatch);
    if (patch && !entries.has(patch)) entries.set(patch, entry);
  }
  return entries;
}

function patchImpactGroup(direction: string): PatchImpactDirectionGroup {
  if (direction === 'buff') return 'buff';
  if (direction === 'nerf') return 'nerf';
  return 'system_shift';
}

/** Convert calibrated percentage-point strength into a bounded log-odds shift. */
export function applyLogitPatchAdjustment(
  baselinePresenceRate: number,
  adjustmentPp: number,
  allowZeroBaselineGrowth = false,
): number {
  const baseline = Number.isFinite(baselinePresenceRate) ? Math.max(0, Math.min(100, baselinePresenceRate)) : 0;
  const adjustment = Number.isFinite(adjustmentPp)
    ? Math.max(-MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP, Math.min(MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP, adjustmentPp))
    : 0;
  if (adjustment === 0 || (baseline === 0 && (adjustment < 0 || !allowZeroBaselineGrowth))) return baseline;

  const seedRate = baseline === 0 ? 0.5 : baseline;
  const probability = Math.max(0.0001, Math.min(0.9999, seedRate / 100));
  const logit = Math.log(probability / (1 - probability));
  const shiftedLogit = Math.max(-20, Math.min(20, logit + adjustment / 25));
  const shiftedProbability = 1 / (1 + Math.exp(-shiftedLogit));
  const mappedRate = shiftedProbability * 100;
  const boundedDelta = Math.max(-MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP,
    Math.min(MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP, mappedRate - baseline));
  return Math.max(0, Math.min(100, baseline + boundedDelta));
}

/** Project each role independently, then return a bounded share of nerfed presence to that role's strongest remaining picks. */
export function projectRolePoolPresence(inputs: readonly RolePoolProjectionInput[]): Map<number, RolePoolProjection> {
  type RoleState = {
    championId: number;
    baselineRate: number;
    projectedRate: number;
    directBuff: boolean;
    signalPp: number;
    rolePickGames: number;
    roleBanGames: number;
    seriesDepth: number;
  };
  const roleSharesByChampion = new Map<number, Record<string, number>>();
  const baselineByChampion = new Map<number, number>();
  const statesByRole = new Map<string, RoleState[]>(DRAFT_ROLES.map((role) => [role.toUpperCase(), []]));

  for (const input of inputs) {
    const baseline = Number.isFinite(input.baselinePresenceRate) ? Math.max(0, Math.min(100, input.baselinePresenceRate)) : 0;
    const signal = Number.isFinite(input.patchAdjustmentPp)
      ? Math.max(-MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP, Math.min(MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP, input.patchAdjustmentPp))
      : 0;
    const canonicalShares: Record<string, number> = {};
    for (const [rawRole, rawShare] of Object.entries(input.roleShares)) {
      const role = normalizeDraftRole(rawRole)?.toUpperCase();
      if (!role || !Number.isFinite(rawShare)) continue;
      canonicalShares[role] = (canonicalShares[role] ?? 0) + Math.max(0, rawShare);
    }
    const positiveShares = DRAFT_ROLES.map((role) => canonicalShares[role.toUpperCase()] ?? 0);
    const totalShare = positiveShares.reduce((sum, share) => sum + share, 0);
    const normalizedShares = Object.fromEntries(DRAFT_ROLES.map((role, index) => [
      role.toUpperCase(), totalShare > 0 ? positiveShares[index] / totalShare : 1 / DRAFT_ROLES.length,
    ]));
    roleSharesByChampion.set(input.championId, normalizedShares);
    baselineByChampion.set(input.championId, baseline);
    for (const role of DRAFT_ROLES) {
      const key = role.toUpperCase();
      const share = normalizedShares[key] ?? 0;
      const baselineRate = baseline * share;
      const roleSignal = signal * share;
      const canGrowFromZero = roleSignal > 0 && (input.directBuff === true || signal >= 2);
      const projectionSeed = baselineRate === 0 && canGrowFromZero ? 0.5 * share : baselineRate;
      const projectedRate = share > 0 ? applyLogitPatchAdjustment(projectionSeed, roleSignal, canGrowFromZero) : 0;
      const evidenceValue = (evidence: Readonly<Record<string, number>> | undefined) => Object.entries(evidence ?? {})
        .reduce((sum, [rawRole, value]) => normalizeDraftRole(rawRole)?.toUpperCase() === key && Number.isFinite(value)
          ? sum + Math.max(0, value)
          : sum, 0);
      statesByRole.get(key)?.push({
        championId: input.championId,
        baselineRate,
        projectedRate,
        directBuff: input.directBuff === true,
        signalPp: roleSignal,
        rolePickGames: evidenceValue(input.rolePickGames),
        roleBanGames: evidenceValue(input.roleBanGames),
        seriesDepth: evidenceValue(input.roleSeriesDepth),
      });
    }
  }

  const rawByChampion = new Map<number, Record<string, number>>();
  const unredistributedByChampion = new Map<number, Record<string, number>>();
  for (const [role, states] of statesByRole) {
    const rawRates = new Map(states.map((state) => [state.championId, state.projectedRate]));
    for (const state of states) {
      const rates = unredistributedByChampion.get(state.championId)
        ?? Object.fromEntries(DRAFT_ROLES.map((entryRole) => [entryRole.toUpperCase(), 0]));
      rates[role] = state.projectedRate;
      unredistributedByChampion.set(state.championId, rates);
    }
    const vacated = states.reduce((sum, state) => sum + Math.max(0, state.baselineRate - state.projectedRate), 0);
    const rolePickGames = states.reduce((sum, state) => sum + state.rolePickGames, 0);
    const roleBanGames = states.reduce((sum, state) => sum + state.roleBanGames, 0);
    const averageSeriesDepth = rolePickGames > 0
      ? states.reduce((sum, state) => sum + state.seriesDepth * state.rolePickGames, 0) / rolePickGames
      : 1;
    const seriesDepthFactor = Math.max(0, Math.min(1, (averageSeriesDepth - 1) / 4));
    const contestedPoolFactor = Math.max(0, Math.min(1, roleBanGames / (roleBanGames + rolePickGames + 2)));
    const redistributionRate = 0.25 + 0.2 * seriesDepthFactor + 0.15 * contestedPoolFactor;
    const redistribution = Math.min(4, vacated * redistributionRate);
    const rankedPool = [...states].sort((left, right) => right.baselineRate - left.baselineRate
      || right.rolePickGames - left.rolePickGames
      || left.championId - right.championId);
    const contenderRanks = new Map(rankedPool.map((state, index) => [state.championId, index]));
    const contenders = states.filter((state) => state.projectedRate >= state.baselineRate
      && (state.baselineRate > 0 || (state.directBuff && state.signalPp > 0)))
      .map((state) => ({
        state,
        weight: (state.baselineRate > 0 ? state.baselineRate : Math.max(0.01, state.projectedRate))
          * (state.baselineRate > 0 && (contenderRanks.get(state.championId) ?? 0) >= 2
            ? Math.min(0.65, (state.rolePickGames / (state.rolePickGames + 5))
              * (0.25 + 0.45 * seriesDepthFactor + 0.35 * contestedPoolFactor))
            : 1),
      }))
      .sort((left, right) => right.weight - left.weight || left.state.championId - right.state.championId)
      .slice(0, 4);
    const contenderWeight = contenders.reduce((sum, contender) => sum + contender.weight, 0);
    if (redistribution > 0 && contenderWeight > 0) {
      for (const contender of contenders) {
        const current = rawRates.get(contender.state.championId) ?? contender.state.projectedRate;
        const share = redistribution * contender.weight / contenderWeight;
        rawRates.set(contender.state.championId, Math.min(100, current + share));
      }
    }
    for (const state of states) {
      const rates = rawByChampion.get(state.championId) ?? Object.fromEntries(DRAFT_ROLES.map((entryRole) => [entryRole.toUpperCase(), 0]));
      rates[role] = rawRates.get(state.championId) ?? state.projectedRate;
      rawByChampion.set(state.championId, rates);
    }
  }

  const results = new Map<number, RolePoolProjection>();
  for (const [championId, roleRates] of rawByChampion) {
    const baseline = baselineByChampion.get(championId) ?? 0;
    const shares = roleSharesByChampion.get(championId) ?? {};
    let projectedTotal = DRAFT_ROLES.reduce((sum, role) => sum + (roleRates[role.toUpperCase()] ?? 0), 0);
    const lowerBound = Math.max(0, baseline - MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP);
    const upperBound = Math.min(100, baseline + MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP);
    const boundedTotal = Math.max(lowerBound, Math.min(upperBound, projectedTotal));
    if (Math.abs(projectedTotal - boundedTotal) > 1e-9) {
      let excess = Math.abs(projectedTotal - boundedTotal);
      const increasing = projectedTotal > boundedTotal;
      const roleOrder = [...DRAFT_ROLES].sort((left, right) => {
        const leftKey = left.toUpperCase();
        const rightKey = right.toUpperCase();
        const leftBase = baseline * (shares[leftKey] ?? 0);
        const rightBase = baseline * (shares[rightKey] ?? 0);
        const leftChange = (roleRates[leftKey] ?? 0) - leftBase;
        const rightChange = (roleRates[rightKey] ?? 0) - rightBase;
        return (increasing ? rightChange - leftChange : leftChange - rightChange) || leftKey.localeCompare(rightKey);
      });
      for (const role of roleOrder) {
        const key = role.toUpperCase();
        const baseRate = baseline * (shares[key] ?? 0);
        const available = increasing ? Math.max(0, (roleRates[key] ?? 0) - baseRate) : Math.max(0, baseRate - (roleRates[key] ?? 0));
        const adjustment = Math.min(excess, available);
        roleRates[key] = Math.max(0, Math.min(100, (roleRates[key] ?? 0) + (increasing ? -adjustment : adjustment)));
        excess -= adjustment;
        if (excess <= 1e-9) break;
      }
      projectedTotal = DRAFT_ROLES.reduce((sum, role) => sum + (roleRates[role.toUpperCase()] ?? 0), 0);
    }
    const rawUnredistributedRates = unredistributedByChampion.get(championId) ?? {};
    const roleRedistributedPresencePp = Object.fromEntries(DRAFT_ROLES.map((role) => {
      const key = role.toUpperCase();
      return [key, Math.max(0, (roleRates[key] ?? 0) - (rawUnredistributedRates[key] ?? 0))];
    }));
    const redistributedPresencePp = DRAFT_ROLES.reduce((sum, role) => sum + (roleRedistributedPresencePp[role.toUpperCase()] ?? 0), 0);
    results.set(championId, {
      championId,
      baselinePresenceRate: baseline,
      projectedPresenceRate: Math.max(0, Math.min(100, projectedTotal)),
      roleProjectedPresenceRates: roleRates,
      roleRedistributedPresencePp,
      redistributedPresencePp,
    });
  }
  return results;
}

/** Editorial lever weights prioritize material tuning and down-weight minor ratio adjustments. */
export function patchChangeTypeWeight(changeType: PatchChangeType | undefined, coachTag = ''): number {
  let weight: number;
  switch (changeType) {
    case 'cooldown': weight = 0.9; break;
    case 'system': weight = 0.65; break;
    case 'minor': weight = 0.35; break;
    case 'mechanic': weight = 0.9; break;
    case 'base':
    default: weight = 1; break;
  }
  const tag = coachTag.toUpperCase();
  if (/(MINOR|SLIGHT|SMALL|RATIO\s+(TWEAK|TUNE|CHANGE|ADJUST))/.test(tag)) return Math.min(weight, 0.5);
  if (/(BASE\s+(STAT|AD|ARMOR|HEALTH|HP|MR|RESISTANCE)|COOLDOWN|CLEAR|\bCC\b|ROOT|STUN|KNOCK.?UP|DURATION)/.test(tag)) {
    return changeType === 'system' ? weight : Math.max(weight, 0.95);
  }
  return weight;
}

function patchPresenceByChampion(games: readonly DraftScoutingGame[]): { gameCount: number; rates: Map<number, number> } {
  const eligible = eligiblePatchOverviewGames(games);
  const counts = new Map<number, number>();
  for (const game of eligible) {
    const seen = new Set(game.actions
      .filter((action) => (action.type === 'pick' || action.type === 'ban')
        && Number.isSafeInteger(action.championId) && action.championId > 0)
      .map((action) => action.championId));
    for (const championId of seen) counts.set(championId, (counts.get(championId) ?? 0) + 1);
  }
  const rates = new Map<number, number>();
  for (const [championId, count] of counts) rates.set(championId, count / eligible.length);
  return { gameCount: eligible.length, rates };
}

/** Fit patch-impact elasticity against untouched champions in consecutive recorded patches. */
export function fitPatchImpactCalibration(
  games: readonly DraftScoutingGame[],
  feed: PatchBalanceFeed,
  options: { cohortLeague?: string } = {},
): PatchImpactCalibration {
  const entries = normalizedFeedEntries(feed);
  const uniqueGames = [...new Map(games.map((game) => [game.gameId, game])).values()];
  const collectSamples = (cohortGames: readonly DraftScoutingGame[]) => {
    const gamesByPatch = new Map<string, DraftScoutingGame[]>();
    for (const game of cohortGames) {
      const patch = normalizePatchKey(game.patch);
      if (!patch) continue;
      const bucket = gamesByPatch.get(patch) ?? [];
      bucket.push(game);
      gamesByPatch.set(patch, bucket);
    }
    const recordedPatches = [...gamesByPatch.keys()].sort(comparePatchChronology);
    const samples: Record<PatchImpactDirectionGroup, number[]> = { buff: [], nerf: [], system_shift: [] };
    let pairedPatchCount = 0;

    for (let index = 1; index < recordedPatches.length; index += 1) {
      const previousPatch = recordedPatches[index - 1];
      const currentPatch = recordedPatches[index];
      const previousEntry = entries.get(previousPatch);
      const currentEntry = entries.get(currentPatch);
      if (!previousEntry || !currentEntry) continue;
      const previous = patchPresenceByChampion(gamesByPatch.get(previousPatch) ?? []);
      const current = patchPresenceByChampion(gamesByPatch.get(currentPatch) ?? []);
      if (previous.gameCount === 0 || current.gameCount === 0) continue;
      pairedPatchCount += 1;

      const changed = new Set([
        ...previousEntry.champions.map(({ championId }) => championId),
        ...currentEntry.champions.map(({ championId }) => championId),
        ...(previousEntry.systemShifts ?? []).flatMap(({ affectedChampionIds }) => affectedChampionIds ?? []),
        ...(currentEntry.systemShifts ?? []).flatMap(({ affectedChampionIds }) => affectedChampionIds ?? []),
      ]);
      const controlIds = new Set([...previous.rates.keys(), ...current.rates.keys()]);
      const controlShifts = [...controlIds]
        .filter((championId) => !changed.has(championId))
        .map((championId) => (current.rates.get(championId) ?? 0) - (previous.rates.get(championId) ?? 0));
      if (controlShifts.length === 0) continue;
      const controlShift = controlShifts.reduce((sum, shift) => sum + shift, 0) / controlShifts.length;

      for (const prior of currentEntry.champions) {
        if (!Number.isFinite(prior.impactScore) || prior.impactScore === 0) continue;
        const observedShiftPp = ((current.rates.get(prior.championId) ?? 0) - (previous.rates.get(prior.championId) ?? 0) - controlShift) * 100;
        const effectiveImpact = prior.impactScore * patchChangeTypeWeight(prior.changeType, prior.coachTag);
        if (effectiveImpact === 0) continue;
        const elasticity = observedShiftPp / effectiveImpact;
        if (Number.isFinite(elasticity)) {
          samples[patchImpactGroup(prior.direction)].push(Math.max(-MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP, Math.min(MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP, elasticity)));
        }
      }
    }
    return { samples, pairedPatchCount };
  };

  const global = collectSamples(uniqueGames);
  const requestedCohort = options.cohortLeague?.trim().toUpperCase();
  const cohortGames = requestedCohort && requestedCohort !== 'GLOBAL'
    ? uniqueGames.filter((game) => patchOverviewLeague(game.event) === requestedCohort)
    : [];
  const cohort = cohortGames.length ? collectSamples(cohortGames) : { samples: { buff: [], nerf: [], system_shift: [] }, pairedPatchCount: 0 };
  const globalEmpirical = global.pairedPatchCount >= 2;
  const cohortEmpirical = cohort.pairedPatchCount >= 2;
  const alphaByDirection = Object.fromEntries((['buff', 'nerf', 'system_shift'] as const).map((direction) => {
    const globalSamples = global.samples[direction];
    const globalMean = globalEmpirical && globalSamples.length
      ? globalSamples.reduce((sum, value) => sum + value, 0) / globalSamples.length
      : DEFAULT_PATCH_IMPACT_ALPHA;
    const cohortSamples = cohort.samples[direction];
    const blendWeight = cohortSamples.length / (cohortSamples.length + COHORT_SENSITIVITY_PRIOR_OBSERVATIONS);
    const cohortMean = cohortSamples.length
      ? cohortSamples.reduce((sum, value) => sum + value, 0) / cohortSamples.length
      : globalMean;
    const blended = globalMean * (1 - blendWeight) + cohortMean * blendWeight;
    return [direction, Math.max(-MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP, Math.min(MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP, blended))];
  })) as PatchImpactCalibration['alphaByDirection'];
  const cohortSampleCount = Object.values(cohort.samples).reduce((sum, values) => sum + values.length, 0);
  const cohortBlendWeight = cohortSampleCount / (cohortSampleCount + COHORT_SENSITIVITY_PRIOR_OBSERVATIONS);
  const empirical = globalEmpirical || cohortEmpirical;

  return {
    mode: empirical ? 'EMPIRICAL' : 'DEFAULT ±7pp PRIOR',
    pairedPatchCount: global.pairedPatchCount,
    observationsByDirection: {
      buff: global.samples.buff.length,
      nerf: global.samples.nerf.length,
      system_shift: global.samples.system_shift.length,
    },
    alphaByDirection,
    ...(requestedCohort && requestedCohort !== 'GLOBAL' ? {
      cohortLeague: requestedCohort,
      cohortPairedPatchCount: cohort.pairedPatchCount,
      cohortObservationsByDirection: {
        buff: cohort.samples.buff.length,
        nerf: cohort.samples.nerf.length,
        system_shift: cohort.samples.system_shift.length,
      },
      cohortBlendWeight,
    } : {}),
  };
}

/** Evaluate only forward patch changes using calibration fitted on earlier patches. */
export function runPatchImpactWalkForwardBacktest(
  games: readonly DraftScoutingGame[],
  feed: PatchBalanceFeed,
  options: { cohortLeague?: string; maxErrorPp?: number } = {},
): PatchImpactWalkForwardBacktest {
  const entries = normalizedFeedEntries(feed);
  const allGames = [...new Map(games.map((game) => [game.gameId, game])).values()];
  const uniqueGames = allGames
    .filter((game) => !options.cohortLeague || options.cohortLeague.toUpperCase() === 'GLOBAL'
      || patchOverviewLeague(game.event) === options.cohortLeague.toUpperCase());
  const gamesByPatch = new Map<string, DraftScoutingGame[]>();
  for (const game of uniqueGames) {
    const patch = normalizePatchKey(game.patch);
    if (!patch) continue;
    const patchGames = gamesByPatch.get(patch) ?? [];
    patchGames.push(game);
    gamesByPatch.set(patch, patchGames);
  }
  const patches = [...gamesByPatch.keys()].sort(comparePatchChronology);
  const absoluteErrors: number[] = [];
  let pairedPatchCount = 0;

  for (let index = 1; index < patches.length; index += 1) {
    const previousPatch = patches[index - 1];
    const currentPatch = patches[index];
    const previousEntry = entries.get(previousPatch);
    const currentEntry = entries.get(currentPatch);
    if (!previousEntry || !currentEntry) continue;
    const previous = patchPresenceByChampion(gamesByPatch.get(previousPatch) ?? []);
    const current = patchPresenceByChampion(gamesByPatch.get(currentPatch) ?? []);
    if (previous.gameCount === 0 || current.gameCount === 0) continue;
    pairedPatchCount += 1;

    const earlierGames = allGames.filter((game) => {
      const gamePatch = normalizePatchKey(game.patch);
      return gamePatch && comparePatchChronology(gamePatch, currentPatch) < 0;
    });
    const calibration = fitPatchImpactCalibration(earlierGames, feed, options.cohortLeague ? { cohortLeague: options.cohortLeague } : {});
    const changed = new Set([
      ...previousEntry.champions.map(({ championId }) => championId),
      ...currentEntry.champions.map(({ championId }) => championId),
      ...(previousEntry.systemShifts ?? []).flatMap(({ affectedChampionIds }) => affectedChampionIds ?? []),
      ...(currentEntry.systemShifts ?? []).flatMap(({ affectedChampionIds }) => affectedChampionIds ?? []),
    ]);
    const controlIds = new Set([...previous.rates.keys(), ...current.rates.keys()]);
    const controls = [...controlIds]
      .filter((championId) => !changed.has(championId))
      .map((championId) => (current.rates.get(championId) ?? 0) - (previous.rates.get(championId) ?? 0));
    const controlShift = controls.length ? controls.reduce((sum, shift) => sum + shift, 0) / controls.length : 0;

    for (const prior of currentEntry.champions) {
      if (!Number.isFinite(prior.impactScore) || prior.impactScore === 0) continue;
      const effectiveImpact = prior.impactScore * patchChangeTypeWeight(prior.changeType, prior.coachTag);
      const predictedRate = applyLogitPatchAdjustment(
        (previous.rates.get(prior.championId) ?? 0) * 100,
        effectiveImpact * calibration.alphaByDirection[patchImpactGroup(prior.direction)],
        prior.direction === 'buff' && effectiveImpact > 0,
      );
      const predictedShift = predictedRate - (previous.rates.get(prior.championId) ?? 0) * 100;
      const observedShift = ((current.rates.get(prior.championId) ?? 0) - (previous.rates.get(prior.championId) ?? 0) - controlShift) * 100;
      const error = Math.abs(predictedShift - observedShift);
      if (Number.isFinite(error)) absoluteErrors.push(error);
    }
  }

  const meanAbsoluteErrorPp = absoluteErrors.length
    ? absoluteErrors.reduce((sum, error) => sum + error, 0) / absoluteErrors.length
    : 0;
  const maxAbsoluteErrorPp = absoluteErrors.length ? Math.max(...absoluteErrors) : 0;
  const withinErrorBound = absoluteErrors.length > 0 && maxAbsoluteErrorPp <= Math.max(0, options.maxErrorPp ?? MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP);
  const confidenceTier: PatchProjectionConfidenceTier = pairedPatchCount >= 3 && absoluteErrors.length >= 12
    && meanAbsoluteErrorPp <= 6 && withinErrorBound
    ? 'High'
    : pairedPatchCount >= 2 && absoluteErrors.length >= 4 && meanAbsoluteErrorPp <= 10
      && maxAbsoluteErrorPp <= 20
      ? 'Medium'
      : 'Low';
  return {
    pairedPatchCount,
    forecastCount: absoluteErrors.length,
    meanAbsoluteErrorPp: Number.isFinite(meanAbsoluteErrorPp) ? meanAbsoluteErrorPp : 0,
    maxAbsoluteErrorPp: Number.isFinite(maxAbsoluteErrorPp) ? maxAbsoluteErrorPp : 0,
    withinErrorBound,
    confidenceTier,
  };
}

export function getPatchProjectionConfidenceTier(
  backtest: PatchImpactWalkForwardBacktest,
  baselineGames: number,
  hasProjectionSignal: boolean,
): PatchProjectionConfidenceTier {
  const games = Number.isFinite(baselineGames) ? Math.max(0, baselineGames) : 0;
  if (!hasProjectionSignal || games < 3 || backtest.forecastCount < 4 || !backtest.withinErrorBound) return 'Low';
  if (backtest.confidenceTier === 'High' && games >= 10) return 'High';
  if (backtest.confidenceTier !== 'Low') return 'Medium';
  return 'Low';
}

/** Sum balance-feed impacts strictly after the reference patch through the selected patch. */
export function calculateCumulativePatchAdjustment(
  feed: PatchBalanceFeed,
  calibration: PatchImpactCalibration,
  fromPatch: string | undefined,
  toPatch: string | undefined,
  championId: number,
): CumulativePatchAdjustment {
  const from = normalizePatchKey(fromPatch);
  const to = normalizePatchKey(toPatch);
  const traversedPatches = from && to && comparePatchChronology(from, to) < 0
    ? [...normalizedFeedEntries(feed).keys()]
      .filter((patch) => comparePatchChronology(patch, from) > 0 && comparePatchChronology(patch, to) <= 0)
      .sort(comparePatchChronology)
    : [];
  const entries = normalizedFeedEntries(feed);
  const rawDelta = traversedPatches.reduce((sum, patch) => {
    const prior = entries.get(patch)?.champions.find((entry) => entry.championId === championId);
    if (!prior) return sum;
    return sum + prior.impactScore * patchChangeTypeWeight(prior.changeType, prior.coachTag)
      * calibration.alphaByDirection[patchImpactGroup(prior.direction)];
  }, 0);
  const deltaPp = Number.isFinite(rawDelta)
    ? Math.max(-MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP, Math.min(MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP, rawDelta))
    : 0;
  return { fromPatch: from, toPatch: to, traversedPatches, deltaPp };
}

/** Derive recent champion pick and observed-role exposure rates from draft records only. */
export function buildPatchExposureEvidence(
  games: readonly DraftScoutingGame[],
  rolePicks: readonly PatchRolePick[] = [],
): Map<number, PatchExposureEvidence> {
  const eligible = eligiblePatchOverviewGames(games);
  const rolesByOccurrence = new Map<string, Set<string>>();
  for (const pick of rolePicks) {
    const role = normalizeDraftRole(pick.role);
    if (!role || !Number.isSafeInteger(pick.championId) || pick.championId <= 0) continue;
    const key = `${pick.gameId}\u0000${pick.teamId}\u0000${pick.championId}`;
    const roles = rolesByOccurrence.get(key) ?? new Set<string>();
    roles.add(role);
    rolesByOccurrence.set(key, roles);
  }
  const mutable = new Map<number, { pickGames: number; rolePickGames: Map<string, number> }>();
  for (const game of eligible) {
    const gamePicks = patchOverviewGamePicks(game);
    const seen = new Set<number>();
    for (const side of ['blue', 'red'] as const) {
      for (const pick of gamePicks.picksBySide.get(side) ?? []) {
        if (seen.has(pick.championId)) continue;
        seen.add(pick.championId);
        const record = mutable.get(pick.championId) ?? { pickGames: 0, rolePickGames: new Map<string, number>() };
        record.pickGames += 1;
        for (const role of rolesByOccurrence.get(`${game.gameId}\u0000${pick.teamId}\u0000${pick.championId}`) ?? []) {
          record.rolePickGames.set(role, (record.rolePickGames.get(role) ?? 0) + 1);
        }
        mutable.set(pick.championId, record);
      }
    }
  }
  return new Map([...mutable].map(([championId, record]) => [championId, {
    gamesPlayed: eligible.length,
    pickGames: record.pickGames,
    rolePickGames: Object.fromEntries([...record.rolePickGames].sort(([left], [right]) => left.localeCompare(right))),
  }]));
}

/**
 * Project item/system changes indirectly through historical pick/role exposure.
 * Draft records do not include purchased items, so exposure is explicitly a
 * pick-frequency proxy and is damped/capped below direct champion changes.
 */
export function calculateCumulativeSystemExposure(
  feed: PatchBalanceFeed,
  calibration: PatchImpactCalibration,
  fromPatch: string | undefined,
  toPatch: string | undefined,
  exposureByChampion: ReadonlyMap<number, PatchExposureEvidence>,
): Map<number, PatchSystemExposureProjection> {
  const from = normalizePatchKey(fromPatch);
  const to = normalizePatchKey(toPatch);
  if (!from || !to || comparePatchChronology(from, to) >= 0) return new Map();
  const entries = normalizedFeedEntries(feed);
  const patches = [...entries.keys()].filter((patch) => comparePatchChronology(patch, from) > 0
    && comparePatchChronology(patch, to) <= 0).sort(comparePatchChronology);
  const totals = new Map<number, {
    deltaPp: number;
    exposureRate: number;
    gamesPlayed: number;
    tags: Set<string>;
    causes: Array<{ patch: string; direction: string; coachTag: string; itemName?: string; deltaPp: number }>;
  }>();
  for (const patch of patches) {
    for (const shift of entries.get(patch)?.systemShifts ?? []) {
      for (const [championId, evidence] of exposureByChampion) {
        const picked = evidence.pickGames > 0 && evidence.gamesPlayed > 0;
        if (!picked || (shift.affectedChampionIds?.length && !shift.affectedChampionIds.includes(championId))) continue;
        const normalizedScopeRoles = (shift.affectedRoles ?? []).flatMap((role) => {
          const normalized = normalizeDraftRole(role);
          return normalized ? [normalized] : [];
        });
        const roleMatches = normalizedScopeRoles.length
          ? normalizedScopeRoles.some((role) => (evidence.rolePickGames[role] ?? 0) > 0)
          : true;
        if (!roleMatches) continue;
        const exposedGames = normalizedScopeRoles.length
          ? Math.min(evidence.gamesPlayed, normalizedScopeRoles.reduce((sum, role) => sum + (evidence.rolePickGames[role] ?? 0), 0))
          : evidence.pickGames;
        const exposureRate = Math.max(0, Math.min(1, exposedGames / evidence.gamesPlayed));
        if (exposureRate <= 0) continue;
        const deltaPp = shift.impactScore * patchChangeTypeWeight(shift.changeType, shift.coachTag)
          * calibration.alphaByDirection.system_shift * exposureRate * 0.5;
        if (!Number.isFinite(deltaPp) || deltaPp === 0) continue;
        const current = totals.get(championId) ?? {
          deltaPp: 0,
          exposureRate: 0,
          gamesPlayed: evidence.gamesPlayed,
          tags: new Set<string>(),
          causes: [],
        };
        current.deltaPp += deltaPp;
        current.exposureRate = Math.max(current.exposureRate, exposureRate);
        current.tags.add(shift.coachTag);
        current.causes.push({
          patch,
          direction: shift.direction,
          coachTag: shift.coachTag,
          ...(shift.itemName ? { itemName: shift.itemName } : {}),
          deltaPp,
        });
        totals.set(championId, current);
      }
    }
  }
  return new Map([...totals].flatMap(([championId, total]) => {
    const deltaPp = Math.round(Math.max(-MAX_SYSTEM_EXPOSURE_RIPPLE_PP, Math.min(MAX_SYSTEM_EXPOSURE_RIPPLE_PP, total.deltaPp)) * 10) / 10;
    return deltaPp === 0 ? [] : [[championId, {
      championId,
      deltaPp,
      exposureRate: total.exposureRate,
      gamesPlayed: total.gamesPlayed,
      tags: [...total.tags].sort(),
      causes: total.causes.map((cause) => ({
        patch: cause.patch,
        direction: cause.direction,
        coachTag: cause.coachTag,
        ...(cause.itemName ? { itemName: cause.itemName } : {}),
        estimatedShiftPp: total.deltaPp === 0 ? 0 : Math.round(cause.deltaPp * deltaPp / total.deltaPp * 10) / 10,
      })),
    }]];
  }));
}

/** Cold-start projection fades linearly to zero at eight current-patch games. */
export function decayCumulativePatchAdjustment(deltaPp: number, currentPatchGames: number): number {
  if (!Number.isFinite(deltaPp) || !Number.isFinite(currentPatchGames)) return 0;
  const decay = Math.max(0, 1 - Math.max(0, currentPatchGames) / 8);
  return Math.max(-MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP, Math.min(MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP, deltaPp * decay));
}

/**
 * Same-role matchup edge after adjusting for each champion's patch win rate.
 * A four-game neutral prior shrinks sparse evidence back to zero.
 */
export function normalizeMatchupEdge(
  matchupWinRate: number | null | undefined,
  ourChampionWinRate: number | null | undefined,
  enemyChampionWinRate: number | null | undefined,
  outcomeGames: number,
  priorGames = 4,
): number {
  if (![matchupWinRate, ourChampionWinRate, enemyChampionWinRate].every((rate) => typeof rate === 'number' && Number.isFinite(rate))) return 0;
  const games = Number.isFinite(outcomeGames) ? Math.max(0, outcomeGames) : 0;
  const prior = Number.isFinite(priorGames) ? Math.max(0, priorGames) : 4;
  if (games === 0) return 0;
  const expected = (ourChampionWinRate as number) + (enemyChampionWinRate as number) - 0.5;
  const rawEdgePp = ((matchupWinRate as number) - expected) * 100;
  if (!Number.isFinite(rawEdgePp)) return 0;
  const smoothedEdge = Math.round(rawEdgePp * games / (games + prior) * 100) / 100;
  return smoothedEdge === 0 ? 0 : smoothedEdge;
}

export interface PatchMatchupRippleProjection {
  championId: number;
  sourceChampionId: number;
  role: string;
  deltaPp: number;
  matchupEdgePp: number;
  gamesAgainst: number;
  sourceProUsageRate: number;
}

export interface PatchSynergyRippleProjection {
  championId: number;
  sourceChampionId: number;
  role: string;
  sourceRole: string;
  deltaPp: number;
  pairedGames: number;
  pairWinRate: number;
  sourceBuffPp: number;
}

export interface RolePoolSeriesEvidence {
  rolePickGames: Record<string, number>;
  roleBanGames: Record<string, number>;
  roleSeriesDepth: Record<string, number>;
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

function patchOverviewLeague(event: string | undefined): string | undefined {
  if (!event?.trim()) return undefined;
  const normalized = event.trim().toUpperCase();
  const knownLeague = normalized.match(/\b(LCK|LEC|LPL|LCS|LTA|CBLOL|PCS|VCS|LJL|LLA|TCL|LFL|NLC|ERL|LCO|LMS|MSI|WORLDS)\b/);
  if (knownLeague) return knownLeague[1];
  const firstToken = normalized.match(/^[A-Z][A-Z0-9]{1,9}\b/);
  return firstToken?.[0];
}

function normalizeOverviewRole(role: string | undefined): string | undefined {
  if (!role || role.toUpperCase() === 'ALL') return undefined;
  const normalized = normalizeDraftRole(role);
  return normalized && DRAFT_ROLES.includes(normalized) ? normalized : undefined;
}

function patchOverviewGamePicks(game: DraftScoutingGame) {
  const picksBySide = new Map<'blue' | 'red', Array<{ teamId: string; championId: number }>>();
  const teamBySide = new Map<'blue' | 'red', string>();
  const seenBySide = new Map<'blue' | 'red', Set<number>>();
  const countsBySide = new Map<'blue' | 'red', number>();
  const orderedPicks = game.actions
    .filter((action) => action.type === 'pick'
      && Number.isSafeInteger(action.championId) && action.championId > 0
      && (action.pickSlot === undefined || (Number.isSafeInteger(action.pickSlot) && action.pickSlot >= 1 && action.pickSlot <= 10)))
    .sort((left, right) => left.sequenceNumber - right.sequenceNumber);

  for (const action of orderedPicks) {
    const side = action.side;
    if (side !== 'blue' && side !== 'red') continue;
    const existingTeamId = teamBySide.get(side);
    if (existingTeamId && existingTeamId !== action.teamId) continue;
    teamBySide.set(side, action.teamId);
    const seen = seenBySide.get(side) ?? new Set<number>();
    if (seen.has(action.championId)) continue;
    const count = countsBySide.get(side) ?? 0;
    if (count >= 5) continue;
    seen.add(action.championId);
    seenBySide.set(side, seen);
    countsBySide.set(side, count + 1);
    const sidePicks = picksBySide.get(side) ?? [];
    sidePicks.push({ teamId: action.teamId, championId: action.championId });
    picksBySide.set(side, sidePicks);
  }

  const eligible = (picksBySide.get('blue')?.length ?? 0) >= 2 && (picksBySide.get('red')?.length ?? 0) >= 2;
  return { picksBySide, teamBySide, eligible };
}

function eligiblePatchOverviewGames(games: readonly DraftScoutingGame[]): DraftScoutingGame[] {
  return [...new Map(games.map((game) => [game.gameId, game])).values()]
    .filter((game) => patchOverviewGamePicks(game).eligible);
}

/** Count distinct indexed professional games for each normalized patch. */
export function countPatchOverviewGamesByPatch(games: readonly DraftScoutingGame[]): Record<string, number> {
  const counts = new Map<string, number>();
  for (const game of new Map(games.map((entry) => [entry.gameId, entry])).values()) {
    const patch = normalizePatchKey(game.patch);
    if (patch) counts.set(patch, (counts.get(patch) ?? 0) + 1);
  }
  return Object.fromEntries(counts);
}

export function formatPatchOptionLabel(patch: string, gamesByPatch: Readonly<Record<string, number>>): string {
  const label = formatPatchLabel(patch);
  const gameCount = gamesByPatch[normalizePatchKey(patch)] ?? 0;
  return `${label} · ${gameCount}G${gameCount === 0 ? ' · NO PRO GAMES' : ''}`;
}

/** Patches available to the overview, with the setup patch retained even when it has no indexed games. */
export function listPatchOverviewPatches(
  games: readonly DraftScoutingGame[],
  patchesByRecency: readonly string[] = [],
  selectedPatch?: string,
  additionalPatches: readonly string[] = [],
): string[] {
  const ordered = patchOrder(games, patchesByRecency);
  const candidates = [...ordered, ...additionalPatches.map(normalizePatchKey), normalizePatchKey(selectedPatch)]
    .filter((patch): patch is string => Boolean(patch) && Boolean(parsePatchKey(patch)));
  return [...new Set(candidates)].sort((left, right) => comparePatchChronology(right, left));
}

/** League keys use known competition acronyms, with a stable first-token fallback for other events. */
export function listPatchOverviewLeagues(games: readonly DraftScoutingGame[]): string[] {
  return normalizeLeagueList(games.flatMap((game) => {
    const league = patchOverviewLeague(game.event);
    return league ? [league] : [];
  }));
}

/**
 * Build the Patch Overview slice from indexed games. Rates are percentages in
 * [0, 100]; trends compare picks per game only and never include bans.
 */
export function buildPatchOverview(
  games: readonly DraftScoutingGame[],
  patchesByRecency: readonly string[] = [],
  options: PatchOverviewOptions = {},
): PatchOverview {
  const allGames = [...new Map(games.map((game) => [game.gameId, game])).values()];
  const patches = listPatchOverviewPatches(allGames, patchesByRecency, options.patch);
  const patch = normalizePatchKey(options.patch) || patches[0] || '';
  const league = options.league?.toUpperCase() || 'GLOBAL';
  const requestedRole = normalizeOverviewRole(options.role);
  const role = requestedRole?.toUpperCase() || 'ALL';
  const side = options.side ?? 'all';
  const patchBalanceFeed = options.patchBalanceFeed ?? {};
  const calibration = options.impactCalibration ?? fitPatchImpactCalibration(allGames, patchBalanceFeed, { cohortLeague: league });
  const roleForChampion = (championId: number): string[] => {
    const roles = options.championById?.get(championId)?.roles ?? [];
    return [...new Set(roles.flatMap((candidate) => {
      const normalized = normalizeDraftRole(candidate);
      return normalized && DRAFT_ROLES.includes(normalized) ? [normalized] : [];
    }))].sort((left, right) => DRAFT_ROLES.indexOf(left) - DRAFT_ROLES.indexOf(right));
  };
  const isInLeague = (game: DraftScoutingGame) => league === 'GLOBAL' || patchOverviewLeague(game.event) === league;
  const projectionBacktest = runPatchImpactWalkForwardBacktest(allGames, patchBalanceFeed, { cohortLeague: league });
  const currentGames = eligiblePatchOverviewGames(allGames.filter((game) =>
    normalizePatchKey(game.patch) === patch && isInLeague(game)));
  const previousPatchCandidates = [...new Set(allGames
    .filter((game) => isInLeague(game))
    .map((game) => normalizePatchKey(game.patch))
    .filter((candidate) => candidate && comparePatchChronology(candidate, patch) < 0))]
    .sort((left, right) => comparePatchChronology(right, left));
  const previousPatch = previousPatchCandidates.find((candidate) => eligiblePatchOverviewGames(
    allGames.filter((game) => normalizePatchKey(game.patch) === candidate && isInLeague(game)),
  ).length > 0);
  const previousGames = previousPatch
    ? eligiblePatchOverviewGames(allGames.filter((game) => normalizePatchKey(game.patch) === previousPatch && isInLeague(game)))
    : [];

  const rolePicksByOccurrence = new Map<string, Set<string>>();
  for (const rolePick of options.rolePicks ?? []) {
    if (!rolePick.gameId || !rolePick.teamId || !Number.isSafeInteger(rolePick.championId) || rolePick.championId <= 0) continue;
    const normalizedRole = normalizeOverviewRole(rolePick.role);
    if (!normalizedRole) continue;
    const key = `${rolePick.gameId}\u0000${rolePick.teamId}\u0000${rolePick.championId}`;
    const roles = rolePicksByOccurrence.get(key) ?? new Set<string>();
    roles.add(normalizedRole);
    rolePicksByOccurrence.set(key, roles);
  }
  const rolePoolSeriesEvidence = buildRolePoolSeriesEvidence(allGames.filter(isInLeague), options.rolePicks ?? []);
  type SliceRoleStats = { picksByChampion: Map<number, number>; rolesByChampion: Map<number, Map<string, number>> };
  const collectSliceRoleStats = (sliceGames: readonly DraftScoutingGame[]): SliceRoleStats => {
    const picksByChampion = new Map<number, number>();
    const rolesByChampion = new Map<number, Map<string, number>>();
    for (const game of sliceGames) {
      const gamePicks = patchOverviewGamePicks(game);
      const selectedPicks = (side === 'all' ? ['blue', 'red'] as const : [side])
        .flatMap((teamSide) => gamePicks.picksBySide.get(teamSide) ?? []);
      const countedPicks = new Set<number>();
      for (const pick of selectedPicks) {
        if (countedPicks.has(pick.championId)) continue;
        countedPicks.add(pick.championId);
        picksByChampion.set(pick.championId, (picksByChampion.get(pick.championId) ?? 0) + 1);
        const key = `${game.gameId}\u0000${pick.teamId}\u0000${pick.championId}`;
        for (const playedRole of rolePicksByOccurrence.get(key) ?? []) {
          const roleCounts = rolesByChampion.get(pick.championId) ?? new Map<string, number>();
          roleCounts.set(playedRole, (roleCounts.get(playedRole) ?? 0) + 1);
          rolesByChampion.set(pick.championId, roleCounts);
        }
      }
    }
    return { picksByChampion, rolesByChampion };
  };
  const rolesFromStats = (stats: SliceRoleStats, championId: number): string[] =>
    [...(stats.rolesByChampion.get(championId) ?? new Map<string, number>())]
      .filter(([, playedCount]) => playedCount > 0)
      .map(([playedRole]) => playedRole)
      .sort((left, right) => DRAFT_ROLES.indexOf(left as typeof DRAFT_ROLES[number])
        - DRAFT_ROLES.indexOf(right as typeof DRAFT_ROLES[number]));
  const fallbackRoleStats = collectSliceRoleStats(previousGames);
  const currentRoleStats = collectSliceRoleStats(currentGames);
  const previousRoleStats = collectSliceRoleStats(previousGames);
  const roleLikelihoodStats = collectSliceRoleStats(eligiblePatchOverviewGames(allGames.filter(isInLeague)));
  const rolePriorCounts = new Map<string, number>(DRAFT_ROLES.map((entryRole) => [entryRole, 0]));
  for (const championRoles of roleLikelihoodStats.rolesByChampion.values()) {
    for (const [entryRole, count] of championRoles) {
      rolePriorCounts.set(entryRole, (rolePriorCounts.get(entryRole) ?? 0) + count);
    }
  }
  if ([...rolePriorCounts.values()].every((count) => count === 0)) {
    for (const champion of options.championById?.values() ?? []) {
      for (const rawRole of champion.roles ?? []) {
        const entryRole = normalizeDraftRole(rawRole);
        if (entryRole && rolePriorCounts.has(entryRole)) {
          rolePriorCounts.set(entryRole, (rolePriorCounts.get(entryRole) ?? 0) + 1);
        }
      }
    }
  }
  const rolePriorTotal = [...rolePriorCounts.values()].reduce((sum, count) => sum + count, 0);
  const rolePriorShare = (entryRole: string) => rolePriorTotal > 0
    ? (rolePriorCounts.get(entryRole) ?? 0) / rolePriorTotal
    : 1 / DRAFT_ROLES.length;
  const roleSharesForChampion = (championId: number, candidateRoles: readonly string[]): Record<string, number> => {
    const observedCounts = roleLikelihoodStats.rolesByChampion.get(championId) ?? new Map<string, number>();
    const observedTotal = [...observedCounts.values()].reduce((sum, count) => sum + count, 0);
    const shares = Object.fromEntries(DRAFT_ROLES.map((entryRole) => [entryRole.toUpperCase(), 0])) as Record<string, number>;
    if (observedTotal > 0) {
      const denominator = observedTotal + ROLE_LIKELIHOOD_PRIOR_GAMES;
      for (const entryRole of DRAFT_ROLES) {
        const count = observedCounts.get(entryRole) ?? 0;
        const share = (count + ROLE_LIKELIHOOD_PRIOR_GAMES * rolePriorShare(entryRole)) / denominator;
        shares[entryRole.toUpperCase()] = Number.isFinite(share) ? Math.max(0, Math.min(1, share)) : 0;
      }
      return shares;
    }

    const candidates = [...new Set(candidateRoles.flatMap((rawRole) => {
      const entryRole = normalizeDraftRole(rawRole);
      return entryRole && rolePriorCounts.has(entryRole) ? [entryRole] : [];
    }))];
    const candidatePriorTotal = candidates.reduce((sum, entryRole) => sum + rolePriorShare(entryRole), 0);
    if (candidates.length) {
      for (const entryRole of candidates) {
        const share = candidatePriorTotal > 0
          ? rolePriorShare(entryRole) / candidatePriorTotal
          : 1 / candidates.length;
        shares[entryRole.toUpperCase()] = Number.isFinite(share) ? Math.max(0, Math.min(1, share)) : 0;
      }
    }
    return shares;
  };
  const earlierPreviousRoleStats = previousPatch
    ? collectSliceRoleStats(eligiblePatchOverviewGames(allGames.filter((game) =>
      normalizePatchKey(game.patch) && comparePatchChronology(normalizePatchKey(game.patch), previousPatch) < 0 && isInLeague(game))))
    : { picksByChampion: new Map<number, number>(), rolesByChampion: new Map<number, Map<string, number>>() };
  const rolesForSliceChampion = (championId: number, stats: SliceRoleStats, noPickFallback: SliceRoleStats): string[] => {
    if ((stats.picksByChampion.get(championId) ?? 0) > 0) return rolesFromStats(stats, championId);
    const observedFallback = rolesFromStats(noPickFallback, championId);
    return observedFallback.length ? observedFallback : roleForChampion(championId);
  };

  type MutableChampion = { picks: number; bans: number; wins: number; outcomePicks: number; appearances: number };
  const collectChampionCounts = (
    sliceGames: readonly DraftScoutingGame[],
    sliceRoleStats: SliceRoleStats,
    noPickFallback: SliceRoleStats,
    applyRoleFilter = true,
  ) => {
    const stats = new Map<number, MutableChampion>();
    const ensure = (championId: number) => {
      const existing = stats.get(championId);
      if (existing) return existing;
      const created = { picks: 0, bans: 0, wins: 0, outcomePicks: 0, appearances: 0 };
      stats.set(championId, created);
      return created;
    };
    for (const game of sliceGames) {
      const gamePicks = patchOverviewGamePicks(game);
      const appearedChampions = new Set<number>();
      const selectedPicks = (side === 'all' ? ['blue', 'red'] as const : [side])
        .flatMap((teamSide) => gamePicks.picksBySide.get(teamSide) ?? []);
      const countedPicks = new Set<number>();
      for (const pick of selectedPicks) {
        if (applyRoleFilter && requestedRole && !rolesFromStats(sliceRoleStats, pick.championId).includes(requestedRole)) continue;
        if (countedPicks.has(pick.championId)) continue;
        countedPicks.add(pick.championId);
        appearedChampions.add(pick.championId);
        const champion = ensure(pick.championId);
        champion.picks += 1;
        if (game.winnerTeamId && (game.winnerTeamId === gamePicks.teamBySide.get('blue') || game.winnerTeamId === gamePicks.teamBySide.get('red'))) {
          champion.outcomePicks += 1;
          if (game.winnerTeamId === pick.teamId) champion.wins += 1;
        }
      }
      const countedBans = new Set<number>();
      for (const ban of game.actions) {
        if (ban.type !== 'ban' || !Number.isSafeInteger(ban.championId) || ban.championId <= 0) continue;
        if (side !== 'all' && ban.side !== side) continue;
        if (applyRoleFilter && requestedRole && !rolesForSliceChampion(ban.championId, sliceRoleStats, noPickFallback).includes(requestedRole)) continue;
        if (countedBans.has(ban.championId)) continue;
        countedBans.add(ban.championId);
        appearedChampions.add(ban.championId);
        ensure(ban.championId).bans += 1;
      }
      for (const championId of appearedChampions) ensure(championId).appearances += 1;
    }
    return stats;
  };
  const currentCounts = collectChampionCounts(currentGames, currentRoleStats, fallbackRoleStats);
  const previousCounts = collectChampionCounts(previousGames, previousRoleStats, earlierPreviousRoleStats);
  const previousProjectionCounts = collectChampionCounts(previousGames, previousRoleStats, earlierPreviousRoleStats, false);
  const balanceEntries = normalizedFeedEntries(patchBalanceFeed);
  const patchBalanceEntry = balanceEntries.get(patch);
  const balanceByChampion = new Map((patchBalanceEntry?.champions ?? []).map((prior) => [prior.championId, prior]));
  const projectionReferencePatch = previousPatch ?? [...balanceEntries.keys()]
    .filter((candidate) => comparePatchChronology(candidate, patch) < 0)
    .sort((left, right) => comparePatchChronology(right, left))[0];
  const projectionFeedPatches = projectionReferencePatch
    ? [...balanceEntries.keys()]
      .filter((candidate) => comparePatchChronology(candidate, projectionReferencePatch) > 0 && comparePatchChronology(candidate, patch) <= 0)
      .sort(comparePatchChronology)
    : (balanceEntries.has(patch) ? [patch] : []);
  const exposureGames = projectionReferencePatch
    ? allGames.filter((game) => normalizePatchKey(game.patch) === projectionReferencePatch && isInLeague(game))
    : allGames.filter(isInLeague);
  const systemExposureByChampion = currentGames.length === 0
    ? calculateCumulativeSystemExposure(
      patchBalanceFeed,
      calibration,
      projectionReferencePatch,
      patch,
      buildPatchExposureEvidence(exposureGames, options.rolePicks),
    )
    : new Map<number, PatchSystemExposureProjection>();
  const projectionChampionIds = new Set(projectionFeedPatches.flatMap((candidate) =>
    balanceEntries.get(candidate)?.champions.map((prior) => prior.championId) ?? []));
  for (const championId of systemExposureByChampion.keys()) projectionChampionIds.add(championId);
  const championIds = new Set<number>([
    ...currentCounts.keys(),
    ...previousCounts.keys(),
    ...balanceByChampion.keys(),
    ...projectionChampionIds,
    ...(currentGames.length === 0 ? options.championById?.keys() ?? [] : []),
  ]);
  const directAdjustmentByChampion = new Map<number, number>();
  if (currentGames.length === 0) {
    for (const championId of championIds) {
      const cumulative = projectionReferencePatch
        ? calculateCumulativePatchAdjustment(patchBalanceFeed, calibration, projectionReferencePatch, patch, championId).deltaPp
        : undefined;
      const directPrior = balanceByChampion.get(championId);
      const directAdjustment = cumulative
        ?? (directPrior ? directPrior.impactScore * patchChangeTypeWeight(directPrior.changeType, directPrior.coachTag)
          * calibration.alphaByDirection[patchImpactGroup(directPrior.direction)] : 0);
      directAdjustmentByChampion.set(championId, directAdjustment + (systemExposureByChampion.get(championId)?.deltaPp ?? 0));
    }
  }
  const matchupRipples = currentGames.length === 0
    ? projectPatchMatchupRipples(allGames, options.rolePicks ?? [], directAdjustmentByChampion)
    : new Map<number, PatchMatchupRippleProjection>();
  const directBuffChampions = new Set(projectionFeedPatches.flatMap((candidate) =>
    (balanceEntries.get(candidate)?.champions ?? [])
      .filter((prior) => prior.direction === 'buff')
      .map((prior) => prior.championId)));
  const synergyRipples = currentGames.length === 0
    ? projectPatchSynergyRipples(allGames, options.rolePicks ?? [], directAdjustmentByChampion, directBuffChampions)
    : new Map<number, PatchSynergyRippleProjection>();
  const percent = (value: number) => Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
  const rolePoolProjections = currentGames.length === 0
    ? projectRolePoolPresence([...championIds].map((championId) => {
      const previous = previousProjectionCounts.get(championId);
      const baselinePresenceRate = previousGames.length ? percent((previous?.appearances ?? 0) / previousGames.length * 100) : 0;
      const roles = rolesForSliceChampion(championId, currentRoleStats, fallbackRoleStats);
      const roleShares = roleSharesForChampion(championId, roles);
      const combinedDraftRipple = Math.max(-MAX_COMBINED_DRAFT_RIPPLE_PP, Math.min(
        MAX_COMBINED_DRAFT_RIPPLE_PP,
        (matchupRipples.get(championId)?.deltaPp ?? 0) + (synergyRipples.get(championId)?.deltaPp ?? 0),
      ));
      const patchAdjustmentPp = Math.max(-MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP, Math.min(
        MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP,
        (directAdjustmentByChampion.get(championId) ?? 0) + combinedDraftRipple,
      ));
      const poolEvidence = rolePoolSeriesEvidence.get(championId);
      return {
        championId,
        baselinePresenceRate,
        roleShares,
        patchAdjustmentPp,
        directBuff: directBuffChampions.has(championId),
        rolePickGames: poolEvidence?.rolePickGames,
        roleBanGames: poolEvidence?.roleBanGames,
        roleSeriesDepth: poolEvidence?.roleSeriesDepth,
      };
    }))
    : new Map<number, RolePoolProjection>();
  const statsById = new Map<number, PatchOverviewChampionMeta>();
  for (const championId of championIds) {
    const current = currentCounts.get(championId) ?? { picks: 0, bans: 0, wins: 0, outcomePicks: 0, appearances: 0 };
    const previous = previousCounts.get(championId) ?? { picks: 0, bans: 0, wins: 0, outcomePicks: 0, appearances: 0 };
    const previousProjection = previousProjectionCounts.get(championId) ?? { picks: 0, bans: 0, wins: 0, outcomePicks: 0, appearances: 0 };
    const currentPickRate = currentGames.length ? percent(current.picks / currentGames.length * 100) : 0;
    const previousPickRate = previousGames.length ? percent(previous.picks / previousGames.length * 100) : 0;
    const currentPresenceRate = currentGames.length ? percent(current.appearances / currentGames.length * 100) : 0;
    const lastProOverallPresenceRate = previousGames.length ? percent(previousProjection.appearances / previousGames.length * 100) : 0;
    const roles = rolesForSliceChampion(championId, currentRoleStats, fallbackRoleStats);
    const historicalRoles = rolesFromStats(roleLikelihoodStats, championId);
    const roleShares = roleSharesForChampion(championId, roles);
    const roleCounts = roleLikelihoodStats.rolesByChampion.get(championId) ?? new Map<string, number>();
    const roleHistoryCounts = Object.fromEntries(DRAFT_ROLES.map((entryRole) => [
      entryRole.toUpperCase(), roleCounts.get(entryRole) ?? 0,
    ]));
    const eligibleRoles = currentGames.length === 0 ? [...new Set([...roles, ...historicalRoles])] : roles;
    if (requestedRole && !eligibleRoles.includes(requestedRole)) continue;
    const appliedRoleShare = requestedRole ? roleShares[requestedRole.toUpperCase()] ?? 0 : 1;
    const balance = balanceByChampion.get(championId);
    const directAdjustmentPp = directAdjustmentByChampion.get(championId) ?? 0;
    const matchupRipple = matchupRipples.get(championId);
    const synergyRipple = synergyRipples.get(championId);
    const systemExposure = systemExposureByChampion.get(championId);
    const projectionBaselinePresenceRate = requestedRole ? percent(lastProOverallPresenceRate * appliedRoleShare) : lastProOverallPresenceRate;
    const roleAdjustedCurrentPresenceRate = requestedRole ? percent(currentPresenceRate * appliedRoleShare) : currentPresenceRate;
    const roleProjection = rolePoolProjections.get(championId);
    const projectedPresenceRate = currentGames.length === 0
      ? percent(requestedRole
        ? roleProjection?.roleProjectedPresenceRates[requestedRole.toUpperCase()] ?? projectionBaselinePresenceRate
        : roleProjection?.projectedPresenceRate ?? projectionBaselinePresenceRate)
      : roleAdjustedCurrentPresenceRate;
    const estimatedPresenceShiftPp = currentGames.length === 0
      ? Math.max(-MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP, Math.min(MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP, projectedPresenceRate - projectionBaselinePresenceRate))
      : 0;
    const expectedProImpactScore = currentGames.length === 0
      ? Math.round(percent(Math.abs(estimatedPresenceShiftPp) / MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP * 100) * 10) / 10
      : 0;
    const roleRedistributionPp = currentGames.length === 0
      ? requestedRole
        ? roleProjection?.roleRedistributedPresencePp[requestedRole.toUpperCase()] ?? 0
        : roleProjection?.redistributedPresencePp ?? 0
      : 0;
    const championBalanceEffects = projectionFeedPatches.flatMap((candidate) =>
      (balanceEntries.get(candidate)?.champions ?? [])
        .filter((prior) => prior.championId === championId)
        .map((prior) => ({ patch: candidate, prior })));
    const projectionCauses: PatchOverviewProjectionCause[] = championBalanceEffects.map(({ patch: causePatch, prior }) => {
      const impactPp = prior.impactScore * patchChangeTypeWeight(prior.changeType, prior.coachTag)
        * calibration.alphaByDirection[patchImpactGroup(prior.direction)];
      const causeBaseline = projectionBaselinePresenceRate;
      const causeProjection = applyLogitPatchAdjustment(causeBaseline, impactPp * appliedRoleShare, prior.direction === 'buff');
      return {
        patch: causePatch,
        kind: 'champion',
        direction: prior.direction,
        coachTag: prior.coachTag,
        estimatedShiftPp: Math.round(Math.max(-MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP,
          Math.min(MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP, causeProjection - causeBaseline)) * 10) / 10,
      };
    });
    for (const cause of systemExposure?.causes ?? []) {
      projectionCauses.push({
        patch: cause.patch,
        kind: 'system',
        direction: cause.direction,
        coachTag: cause.coachTag,
        ...(cause.itemName ? { itemName: cause.itemName } : {}),
        estimatedShiftPp: Math.round((applyLogitPatchAdjustment(
          projectionBaselinePresenceRate,
          cause.estimatedShiftPp * appliedRoleShare,
          cause.direction === 'system_buff' && cause.estimatedShiftPp * appliedRoleShare > 0,
        ) - projectionBaselinePresenceRate) * 10) / 10,
      });
    }
    projectionCauses.sort((left, right) => comparePatchChronology(left.patch, right.patch)
      || left.kind.localeCompare(right.kind)
      || left.coachTag.localeCompare(right.coachTag));
    const roleAdjustedMatchupRipplePp = matchupRipple ? matchupRipple.deltaPp * appliedRoleShare : 0;
    const roleAdjustedSynergyRipplePp = synergyRipple ? synergyRipple.deltaPp * appliedRoleShare : 0;
    const roleAdjustedSystemExposurePp = (systemExposure?.deltaPp ?? 0) * appliedRoleShare;
    const projectionConfidence = getPatchProjectionConfidenceTier(
      projectionBacktest,
      previousGames.length,
      Math.abs(estimatedPresenceShiftPp) >= 0.05,
    );
    const baseProImpactNote = currentGames.length > 0
      ? 'Presence is measured from indexed drafts on this patch.'
      : formatPatchOverviewImpactNote({
        estimatedPresenceShiftPp,
        directChangeCount: championBalanceEffects.length,
        matchupRipplePp: roleAdjustedMatchupRipplePp,
        ...(matchupRipple ? {
          matchupSourceName: options.championById?.get(matchupRipple.sourceChampionId)?.name?.trim() || `Champion ${matchupRipple.sourceChampionId}`,
          matchupRole: matchupRipple.role,
        } : {}),
        systemExposurePp: roleAdjustedSystemExposurePp,
        systemItemNames: systemExposure?.causes.flatMap(({ itemName }) => itemName ? [itemName] : []) ?? [],
        roleRedistributionPp,
        synergyRipplePp: roleAdjustedSynergyRipplePp,
        ...(synergyRipple ? {
          synergySourceName: options.championById?.get(synergyRipple.sourceChampionId)?.name?.trim()
            || `Champion ${synergyRipple.sourceChampionId}`,
          synergyRole: synergyRipple.role,
        } : {}),
      });
    const proImpactNote = baseProImpactNote;
    statsById.set(championId, {
      championId,
      championName: options.championById?.get(championId)?.name?.trim() || `Champion ${championId}`,
      roles,
      patchGamesTotal: currentGames.length,
      patchGamesCount: Math.min(currentGames.length, current.appearances),
      patchPickCount: current.picks,
      patchBanCount: current.bans,
      patchWins: current.wins,
      patchOutcomePicks: current.outcomePicks,
      patchPickRate: currentPickRate,
      patchBanRate: currentGames.length ? percent(current.bans / currentGames.length * 100) : 0,
      patchPresenceRate: currentPresenceRate,
      patchWinRate: current.outcomePicks ? percent(current.wins / current.outcomePicks * 100) : 0,
      patchTrendPp: currentGames.length > 0 && previousGames.length > 0
        ? Math.max(-100, Math.min(100, currentPickRate - previousPickRate))
        : null,
      patchPresenceTrendPp: currentGames.length > 0 && previousGames.length > 0
        ? Math.max(-100, Math.min(100, currentPickRate - previousPickRate))
        : null,
      hasTrend: currentGames.length > 0 && previousGames.length > 0,
      lastProPresenceRate: projectionBaselinePresenceRate,
      projectedPresenceRate,
      roleShares,
      roleHistoryCounts,
      expectedProImpactScore,
      estimatedPresenceShiftPp,
      roleRedistributionPp,
      synergyRipplePp: roleAdjustedSynergyRipplePp,
      ...(synergyRipple ? { synergyRippleFrom: synergyRipple.sourceChampionId } : {}),
      projectionConfidence,
      projectionCauses,
      matchupRipplePp: roleAdjustedMatchupRipplePp,
      ...(matchupRipple ? { matchupRippleFrom: matchupRipple.sourceChampionId } : {}),
      systemExposurePp: roleAdjustedSystemExposurePp,
      proImpactNote,
      ...(balance ? { balanceDirection: balance.direction, balanceTag: balance.coachTag } : {}),
    });
  }

  const tieBreak = (left: PatchOverviewChampionMeta, right: PatchOverviewChampionMeta) =>
    (right.patchPickCount + right.patchBanCount) - (left.patchPickCount + left.patchBanCount)
    || right.patchPresenceRate - left.patchPresenceRate
    || left.championName.localeCompare(right.championName)
    || left.championId - right.championId;
  const sortBy = options.sort ?? 'presence';
  const sortAscending = sortBy.endsWith('-asc') && sortBy !== 'role-asc' && sortBy !== 'name-asc';
  const metricSortBy = sortAscending ? sortBy.slice(0, -4) : sortBy;
  const sortMetric = (entry: PatchOverviewChampionMeta) => {
    if (metricSortBy === 'pick') return entry.patchPickRate;
    if (metricSortBy === 'ban') return entry.patchBanRate;
    if (metricSortBy === 'win-rate') return entry.patchWinRate;
    if (metricSortBy === 'trend') return entry.patchTrendPp ?? Number.NEGATIVE_INFINITY;
    if (metricSortBy === 'games') return entry.patchGamesCount;
    if (metricSortBy === 'actions') return entry.patchPickCount + entry.patchBanCount;
    if (sortBy === 'expected-impact') return entry.expectedProImpactScore;
    if (sortBy === 'last-pro-presence') return entry.lastProPresenceRate;
    return entry.patchPresenceRate;
  };
  const roleRanking = (entry: PatchOverviewChampionMeta) => DRAFT_ROLES
    .map((entryRole) => ({
      role: entryRole,
      index: DRAFT_ROLES.indexOf(entryRole),
      share: entry.roleShares?.[entryRole.toUpperCase()] ?? 0,
    }))
    .sort((left, right) => right.share - left.share || left.index - right.index)[0]
    ?? { role: '', index: DRAFT_ROLES.length, share: 0 };
  const roleIndex = (entry: PatchOverviewChampionMeta) => {
    const ranking = roleRanking(entry);
    return ranking.share > 0 ? ranking.index : DRAFT_ROLES.length;
  };
  const champions = [...statsById.values()].sort((left, right) => {
    if (sortBy === 'role-asc' || sortBy === 'role-desc') {
      const leftRole = roleIndex(left);
      const rightRole = roleIndex(right);
      if (leftRole !== rightRole) {
        if (leftRole === DRAFT_ROLES.length) return 1;
        if (rightRole === DRAFT_ROLES.length) return -1;
        return (leftRole - rightRole) * (sortBy === 'role-asc' ? 1 : -1);
      }
      const roleShareDifference = roleRanking(right).share - roleRanking(left).share;
      if (roleShareDifference) return roleShareDifference;
      return tieBreak(left, right);
    }
    if (sortBy === 'name-asc') {
      return left.championName.localeCompare(right.championName) || roleIndex(left) - roleIndex(right) || left.championId - right.championId;
    }
    if (sortBy === 'expected-impact') {
      return sortMetric(right) - sortMetric(left)
        || Math.abs(right.estimatedPresenceShiftPp) - Math.abs(left.estimatedPresenceShiftPp)
        || right.projectedPresenceRate - left.projectedPresenceRate
        || left.championName.localeCompare(right.championName)
        || left.championId - right.championId;
    }
    if (sortBy === 'last-pro-presence') {
      return sortMetric(right) - sortMetric(left)
        || right.expectedProImpactScore - left.expectedProImpactScore
        || left.championName.localeCompare(right.championName)
        || left.championId - right.championId;
    }
    return (sortMetric(right) - sortMetric(left)) * (sortAscending ? -1 : 1) || tieBreak(left, right);
  });
  const blueWins = currentGames.reduce((count, game) => count + Number(Boolean(game.winnerTeamId && game.winnerTeamId === patchOverviewGamePicks(game).teamBySide.get('blue'))), 0);
  const redWins = currentGames.reduce((count, game) => count + Number(Boolean(game.winnerTeamId && game.winnerTeamId === patchOverviewGamePicks(game).teamBySide.get('red'))), 0);
  const blueOutcomeGames = blueWins + redWins;
  const redOutcomeGames = blueOutcomeGames;
  const trendRows = currentGames.length > 0 ? [...statsById.values()].filter((entry) => entry.hasTrend) : [];

  return {
    patch,
    ...(previousPatch ? { previousPatch } : {}),
    league,
    role,
    side,
    patchGamesTotal: currentGames.length,
    blueWins,
    blueOutcomeGames,
    redWins,
    redOutcomeGames,
    blueWinRate: blueOutcomeGames ? percent(blueWins / blueOutcomeGames * 100) : 0,
    redWinRate: redOutcomeGames ? percent(redWins / redOutcomeGames * 100) : 0,
    projectionBacktest,
    balanceChanges: (patchBalanceEntry?.champions ?? []).map(({ championId, direction, impactScore, coachTag }) => ({ championId, direction, impactScore, coachTag })),
    systemShifts: (patchBalanceEntry?.systemShifts ?? []).map(({ direction, impactScore, coachTag }) => ({ direction, impactScore, coachTag })),
    risers: trendRows.filter((entry) => entry.patchPresenceTrendPp !== null && entry.patchPresenceTrendPp > 0)
      .sort((left, right) => (right.patchPresenceTrendPp ?? 0) - (left.patchPresenceTrendPp ?? 0) || tieBreak(left, right)).slice(0, 10),
    fallers: trendRows.filter((entry) => entry.patchPresenceTrendPp !== null && entry.patchPresenceTrendPp < 0)
      .sort((left, right) => (left.patchPresenceTrendPp ?? 0) - (right.patchPresenceTrendPp ?? 0) || tieBreak(left, right)).slice(0, 10),
    champions,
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
    const gamePicks = patchOverviewGamePicks(game);
    if (!gamePicks.eligible) continue;
    const blueTeamId = gamePicks.teamBySide.get('blue');
    const redTeamId = gamePicks.teamBySide.get('red');
    const bluePicks = gamePicks.picksBySide.get('blue') ?? [];
    const redPicks = gamePicks.picksBySide.get('red') ?? [];
    if (!blueTeamId || !redTeamId) continue;
    const blueWon = game.winnerTeamId ? game.winnerTeamId === blueTeamId : undefined;
    for (const bluePick of bluePicks) {
      for (const redPick of redPicks) {
        const blueId = bluePick.championId;
        const redId = redPick.championId;
        addMatchup(overall, matchupKey(blueId, redId), blueId, redId, undefined, blueWon);
        addMatchup(overall, matchupKey(redId, blueId), redId, blueId, undefined, blueWon === undefined ? undefined : !blueWon);

        const blueRoles = rolesByGameTeamChampion.get(`${game.gameId}:${blueTeamId}:${blueId}`) ?? new Set<string>();
        const redRoles = rolesByGameTeamChampion.get(`${game.gameId}:${redTeamId}:${redId}`) ?? new Set<string>();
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

/** Project damped, explicitly secondary shifts through observed same-role counter edges. */
export function projectPatchMatchupRipples(
  games: readonly DraftScoutingGame[],
  rolePicks: readonly PatchRolePick[],
  directImpactPpByChampion: ReadonlyMap<number, number>,
): Map<number, PatchMatchupRippleProjection> {
  const eligibleGames = eligiblePatchOverviewGames(games);
  if (!eligibleGames.length || !directImpactPpByChampion.size) return new Map();

  const championResults = new Map<number, { wins: number; outcomes: number; pickedGames: Set<string> }>();
  for (const game of eligibleGames) {
    const gamePicks = patchOverviewGamePicks(game);
    for (const side of ['blue', 'red'] as const) {
      const teamId = gamePicks.teamBySide.get(side);
      if (!teamId) continue;
      const won = game.winnerTeamId ? game.winnerTeamId === teamId : undefined;
      for (const pick of gamePicks.picksBySide.get(side) ?? []) {
        const result = championResults.get(pick.championId) ?? { wins: 0, outcomes: 0, pickedGames: new Set<string>() };
        result.pickedGames.add(game.gameId);
        if (won !== undefined) {
          result.outcomes += 1;
          result.wins += Number(won);
        }
        championResults.set(pick.championId, result);
      }
    }
  }
  const winRateByChampion = new Map([...championResults]
    .filter(([, result]) => result.outcomes > 0)
    .map(([championId, result]) => [championId, result.wins / result.outcomes]));
  const matchupMatrix = buildPatchMatchupMatrix(eligibleGames, rolePicks);
  const rippleTotals = new Map<number, { deltaPp: number; strongest?: PatchMatchupRippleProjection }>();

  for (const evidence of Object.values(matchupMatrix.sameRole)) {
    const directImpact = directImpactPpByChampion.get(evidence.opponentChampionId) ?? 0;
    const sourceResults = championResults.get(evidence.opponentChampionId);
    const championBaseline = winRateByChampion.get(evidence.championId);
    const sourceBaseline = winRateByChampion.get(evidence.opponentChampionId);
    if (!Number.isFinite(directImpact) || directImpact === 0 || !sourceResults || championBaseline === undefined || sourceBaseline === undefined) continue;
    if (evidence.outcomeGames < 2) continue;

    const matchupEdgePp = normalizeMatchupEdge(
      evidence.championWinRate,
      championBaseline,
      sourceBaseline,
      evidence.outcomeGames,
    );
    if (matchupEdgePp >= 0) continue;
    const matchupStrength = Math.max(0, Math.min(1, -matchupEdgePp / 25));
    const sampleWeight = evidence.outcomeGames / (evidence.outcomeGames + 4);
    const sourceProUsageRate = sourceResults.pickedGames.size / eligibleGames.length;
    const usageWeight = Math.max(0, Math.min(1, sourceProUsageRate / 0.2));
    const contribution = -directImpact * matchupStrength * sampleWeight * usageWeight * 0.25;
    if (!Number.isFinite(contribution) || Math.abs(contribution) < 0.01) continue;

    const current = rippleTotals.get(evidence.championId) ?? { deltaPp: 0 };
    const ripple: PatchMatchupRippleProjection = {
      championId: evidence.championId,
      sourceChampionId: evidence.opponentChampionId,
      role: evidence.role ?? '',
      deltaPp: contribution,
      matchupEdgePp,
      gamesAgainst: evidence.outcomeGames,
      sourceProUsageRate: Math.max(0, Math.min(1, sourceProUsageRate)),
    };
    current.deltaPp += contribution;
    if (!current.strongest || Math.abs(contribution) > Math.abs(current.strongest.deltaPp)
      || (Math.abs(contribution) === Math.abs(current.strongest.deltaPp) && ripple.sourceChampionId < current.strongest.sourceChampionId)) {
      current.strongest = ripple;
    }
    rippleTotals.set(evidence.championId, current);
  }

  const projections = new Map<number, PatchMatchupRippleProjection>();
  for (const [championId, total] of rippleTotals) {
    const strongest = total.strongest;
    if (!strongest) continue;
    const deltaPp = Math.round(Math.max(-MAX_MATCHUP_RIPPLE_PP, Math.min(MAX_MATCHUP_RIPPLE_PP, total.deltaPp)) * 10) / 10;
    if (deltaPp === 0) continue;
    projections.set(championId, { ...strongest, championId, deltaPp });
  }
  return projections;
}

/** Summarize role-pool reliability, contested bans, and best-of-series depth from indexed drafts. */
export function buildRolePoolSeriesEvidence(
  games: readonly DraftScoutingGame[],
  rolePicks: readonly PatchRolePick[],
): Map<number, RolePoolSeriesEvidence> {
  const eligibleGames = eligiblePatchOverviewGames(games);
  const rolesByOccurrence = new Map<string, Set<string>>();
  for (const pick of rolePicks) {
    const role = normalizeDraftRole(pick.role);
    if (!role || !Number.isSafeInteger(pick.championId) || pick.championId <= 0) continue;
    const key = `${pick.gameId}\u0000${pick.teamId}\u0000${pick.championId}`;
    const roles = rolesByOccurrence.get(key) ?? new Set<string>();
    roles.add(role);
    rolesByOccurrence.set(key, roles);
  }

  const rolePickGamesByChampion = new Map<number, Record<string, number>>();
  const roleSeriesDepthTotals = new Map<number, Record<string, { depthTotal: number; count: number }>>();
  const roleCountsByChampion = new Map<number, Record<string, number>>();
  for (const game of eligibleGames) {
    const gamePicks = patchOverviewGamePicks(game);
    const depth = Number.isFinite(game.gameNumber) ? Math.max(1, Math.min(5, game.gameNumber)) : 1;
    for (const side of ['blue', 'red'] as const) {
      for (const pick of gamePicks.picksBySide.get(side) ?? []) {
        const key = `${game.gameId}\u0000${pick.teamId}\u0000${pick.championId}`;
        const roles = rolesByOccurrence.get(key);
        if (roles?.size !== 1) continue;
        const role = [...roles][0];
        const picks = rolePickGamesByChampion.get(pick.championId) ?? {};
        picks[role] = (picks[role] ?? 0) + 1;
        rolePickGamesByChampion.set(pick.championId, picks);
        const depthRecord = roleSeriesDepthTotals.get(pick.championId) ?? {};
        const current = depthRecord[role] ?? { depthTotal: 0, count: 0 };
        current.depthTotal += depth;
        current.count += 1;
        depthRecord[role] = current;
        roleSeriesDepthTotals.set(pick.championId, depthRecord);
        const roleCounts = roleCountsByChampion.get(pick.championId) ?? {};
        roleCounts[role] = (roleCounts[role] ?? 0) + 1;
        roleCountsByChampion.set(pick.championId, roleCounts);
      }
    }
  }

  const roleBanGamesByChampion = new Map<number, Record<string, number>>();
  for (const game of eligibleGames) {
    for (const action of game.actions) {
      if (action.type !== 'ban' || !Number.isSafeInteger(action.championId) || action.championId <= 0) continue;
      const history = roleCountsByChampion.get(action.championId);
      const total = Object.values(history ?? {}).reduce((sum, count) => sum + count, 0);
      if (!history || total <= 0) continue;
      const bans = roleBanGamesByChampion.get(action.championId) ?? {};
      for (const [role, count] of Object.entries(history)) bans[role] = (bans[role] ?? 0) + count / total;
      roleBanGamesByChampion.set(action.championId, bans);
    }
  }

  const championIds = new Set([
    ...rolePickGamesByChampion.keys(),
    ...roleBanGamesByChampion.keys(),
  ]);
  return new Map([...championIds].map((championId) => {
    const depthTotals = roleSeriesDepthTotals.get(championId) ?? {};
    const roleSeriesDepth = Object.fromEntries(Object.entries(depthTotals).map(([role, entry]) => [
      role, entry.count ? entry.depthTotal / entry.count : 1,
    ]));
    return [championId, {
      rolePickGames: rolePickGamesByChampion.get(championId) ?? {},
      roleBanGames: roleBanGamesByChampion.get(championId) ?? {},
      roleSeriesDepth,
    }];
  }));
}

/** Give each champion only its strongest historically established duo-buff lift. */
export function projectPatchSynergyRipples(
  games: readonly DraftScoutingGame[],
  rolePicks: readonly PatchRolePick[],
  directImpactPpByChampion: ReadonlyMap<number, number>,
  directBuffChampionIds: ReadonlySet<number>,
): Map<number, PatchSynergyRippleProjection> {
  const eligibleGames = eligiblePatchOverviewGames(games);
  if (!eligibleGames.length || !directBuffChampionIds.size) return new Map();
  const rolesByOccurrence = new Map<string, Set<string>>();
  for (const pick of rolePicks) {
    const role = normalizeDraftRole(pick.role);
    if (!role || !Number.isSafeInteger(pick.championId) || pick.championId <= 0) continue;
    const key = `${pick.gameId}\u0000${pick.teamId}\u0000${pick.championId}`;
    const roles = rolesByOccurrence.get(key) ?? new Set<string>();
    roles.add(role);
    rolesByOccurrence.set(key, roles);
  }
  const pairStats = new Map<string, {
    championId: number;
    sourceChampionId: number;
    role: string;
    sourceRole: string;
    pairedGames: number;
    wins: number;
    outcomes: number;
  }>();
  const rolePicksByChampion = new Map<string, number>();
  const duoRolePairs: Array<[string, string]> = [['Bot', 'Support'], ['Mid', 'Jungle']];

  for (const game of eligibleGames) {
    const gamePicks = patchOverviewGamePicks(game);
    for (const side of ['blue', 'red'] as const) {
      const teamId = gamePicks.teamBySide.get(side);
      if (!teamId) continue;
      const picksByRole = new Map<string, number>();
      for (const pick of gamePicks.picksBySide.get(side) ?? []) {
        const occurrenceKey = `${game.gameId}\u0000${pick.teamId}\u0000${pick.championId}`;
        const roles = rolesByOccurrence.get(occurrenceKey);
        if (roles?.size !== 1) continue;
        const role = [...roles][0];
        rolePicksByChampion.set(`${pick.championId}:${role}`, (rolePicksByChampion.get(`${pick.championId}:${role}`) ?? 0) + 1);
        picksByRole.set(role, pick.championId);
      }
      const won = game.winnerTeamId ? game.winnerTeamId === teamId : undefined;
      for (const [role, sourceRole] of duoRolePairs) {
        const roleChampionId = picksByRole.get(role);
        const sourceChampionId = picksByRole.get(sourceRole);
        if (!roleChampionId || !sourceChampionId) continue;
        for (const [championId, partnerId, championRole, partnerRole] of [
          [roleChampionId, sourceChampionId, role, sourceRole],
          [sourceChampionId, roleChampionId, sourceRole, role],
        ] as const) {
          const key = `${championId}:${partnerId}:${championRole}:${partnerRole}`;
          const current = pairStats.get(key) ?? {
            championId, sourceChampionId: partnerId, role: championRole, sourceRole: partnerRole,
            pairedGames: 0, wins: 0, outcomes: 0,
          };
          current.pairedGames += 1;
          if (won !== undefined) {
            current.outcomes += 1;
            current.wins += Number(won);
          }
          pairStats.set(key, current);
        }
      }
    }
  }

  const bestByChampion = new Map<number, PatchSynergyRippleProjection>();
  for (const pair of pairStats.values()) {
    if (!directBuffChampionIds.has(pair.sourceChampionId)) continue;
    const sourceBuffPp = directImpactPpByChampion.get(pair.sourceChampionId) ?? 0;
    if (!Number.isFinite(sourceBuffPp) || sourceBuffPp < 2 || pair.pairedGames < 2) continue;
    const targetRolePickGames = rolePicksByChampion.get(`${pair.championId}:${pair.role}`) ?? 0;
    const pairShare = Math.max(0, Math.min(1, pair.pairedGames / Math.max(1, targetRolePickGames)));
    const sampleWeight = pair.pairedGames / (pair.pairedGames + 4);
    const pairWinRate = pair.outcomes ? pair.wins / pair.outcomes : 0.5;
    const rawDelta = sourceBuffPp * 0.2 * sampleWeight * pairShare * (0.65 + 0.35 * pairWinRate);
    const deltaPp = Math.round(Math.max(0, Math.min(MAX_SYNERGY_RIPPLE_PP, rawDelta)) * 10) / 10;
    if (deltaPp <= 0) continue;
    const candidate: PatchSynergyRippleProjection = {
      championId: pair.championId,
      sourceChampionId: pair.sourceChampionId,
      role: pair.role,
      sourceRole: pair.sourceRole,
      deltaPp,
      pairedGames: pair.pairedGames,
      pairWinRate: Math.max(0, Math.min(1, pairWinRate)),
      sourceBuffPp,
    };
    const current = bestByChampion.get(pair.championId);
    if (!current || candidate.pairedGames > current.pairedGames
      || (candidate.pairedGames === current.pairedGames && candidate.deltaPp > current.deltaPp)
      || (candidate.pairedGames === current.pairedGames && candidate.deltaPp === current.deltaPp
        && candidate.sourceChampionId < current.sourceChampionId)) {
      bestByChampion.set(pair.championId, candidate);
    }
  }
  return bestByChampion;
}