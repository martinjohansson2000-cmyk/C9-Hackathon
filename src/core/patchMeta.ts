import type { DraftScoutingGame } from '../services/DraftTurnHistory.ts';
import { DRAFT_ROLES, normalizeDraftRole } from './draftCore.ts';
import { dedupeGamesByCanonicalKey } from './gameIdentity.ts';
import { classifyLeagueTier } from './leagueTier.ts';
import type { PatchBalanceFeed, PatchChangeType, PatchSystemShift } from './patchBalanceFeed.ts';
import {
  COHORT_SENSITIVITY_PRIOR_OBSERVATIONS,
  CURRENT_LIVE_PATCH,
  DEFAULT_PATCH_IMPACT_ALPHA,
  ITEM_BUILD_RECENCY_DECAY,
  MAX_COMBINED_DRAFT_RIPPLE_PP,
  MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP,
  MAX_MATCHUP_RIPPLE_PP,
  MAX_SYNERGY_RIPPLE_PP,
  MAX_SYSTEM_EXPOSURE_RIPPLE_PP,
  PATCH_BASELINE_RECENCY_DECAY,
  PATCH_IMPACT_ABLATION_STAGES,
  PATCH_IMPACT_RIDGE_LAMBDA,
  PATCH_META_MODEL_CONFIG,
  PATCH_RECENCY_DECAY,
  PATCH_SCHEMA_CONFIG,
  ROLE_HISTORY_PATCH_RECENCY_DECAY,
  ROLE_HISTORY_RECENCY_HALF_LIFE_DAYS,
  ROLE_LIKELIHOOD_PRIOR_GAMES,
  ROLE_SOFTMAX_BETA,
  SYSTEM_EXPOSURE_DAMPING,
  THEMATIC_SEASON_BOUNDARIES,
} from './patchMetaConfig.ts';

export {
  COHORT_SENSITIVITY_PRIOR_OBSERVATIONS,
  CURRENT_LIVE_PATCH,
  DEFAULT_PATCH_IMPACT_ALPHA,
  ITEM_BUILD_RECENCY_DECAY,
  MAX_COMBINED_DRAFT_RIPPLE_PP,
  MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP,
  MAX_MATCHUP_RIPPLE_PP,
  MAX_SYNERGY_RIPPLE_PP,
  MAX_SYSTEM_EXPOSURE_RIPPLE_PP,
  PATCH_BASELINE_RECENCY_DECAY,
  PATCH_IMPACT_ABLATION_STAGES,
  PATCH_IMPACT_RIDGE_LAMBDA,
  PATCH_META_MODEL_CONFIG,
  PATCH_RECENCY_DECAY,
  PATCH_SCHEMA_CONFIG,
  ROLE_HISTORY_PATCH_RECENCY_DECAY,
  ROLE_HISTORY_RECENCY_HALF_LIFE_DAYS,
  ROLE_LIKELIHOOD_PRIOR_GAMES,
  ROLE_SOFTMAX_BETA,
  SYSTEM_EXPOSURE_DAMPING,
  THEMATIC_SEASON_BOUNDARIES,
} from './patchMetaConfig.ts';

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

export interface PatchCatalogIndexEntry {
  patch: string;
  canonicalKey: string;
  annualCycleYear: number;
  sequenceNumber: number;
  thematicSeason: number | null;
  thematicSeasonStartDate: string | null;
  nextThematicSeasonStartDate: string | null;
  games: number;
  sourceGames: { grid: number; oracles_elixir: number };
  tierGames: { tier1: number; tier2_plus: number };
  hasBalanceFeed: boolean;
}

export interface PatchCatalogIndex {
  gamesAudited: number;
  missingPatchGames: number;
  malformedPatchGames: Array<{ gameId: string; value: string }>;
  patches: PatchCatalogIndexEntry[];
  patchesMissingBalanceFeed: string[];
}

export interface PatchOverviewProjectionCause {
  patch: string;
  kind: 'champion' | 'system';
  direction: string;
  coachTag: string;
  itemName?: string;
  itemBuildRate?: number;
  itemBuildCount?: number;
  itemBuildGameCount?: number;
  itemSampleReliability?: number;
  itemEffectiveBuildRate?: number;
  itemBuildReferencePatches?: readonly string[];
  estimatedShiftPp?: number;
}

export interface PatchOverviewItemBuildEvidence {
  patch: string;
  itemName: string;
  buildRatePercent: number | null;
  effectiveBuildRatePercent: number | null;
  buildCount: number;
  gameCount: number;
  sampleReliability: number | null;
  referencePatches: readonly string[];
}

export interface PatchOverviewChampionMeta {
  championId: number;
  championName: string;
  roles: string[];
  primaryRole: string | null;
  roleShares: Record<string, number>;
  roleHistoryCounts: Record<string, number>;
  emergingRoles: PatchOverviewEmergingRole[];
  rolePresenceRates: Record<string, number>;
  roleTrendPp: Record<string, number | null>;
  roleProjectedPresenceRates: Record<string, number>;
  roleProjectedPickRates: Record<string, number>;
  roleProjectedBanRates: Record<string, number>;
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
  coldStartPriorApplied: boolean;
  coldStartPriorRole: string | null;
  baselinePickRate: number;
  baselineBanRate: number;
  projectedPresenceRate: number;
  projectedPickRate: number;
  projectedBanRate: number;
  expectedProImpactScore: number;
  estimatedPresenceShiftPp: number;
  uncertaintyBandPp: number;
  baselineAnchorGames: number;
  baselinePresenceStdDevPp: number;
  earlyObservedPresenceRate: number | null;
  earlyDivergenceTag: string | null;
  earlyCounterChampionId: number | null;
  earlyCounterGames: number;
  earlyCounterWinRate: number | null;
  gameOneBaselinePresenceRate: number | null;
  deeperFearlessBaselinePresenceRate: number | null;
  gameOneBaselineGames: number;
  deeperFearlessBaselineGames: number;
  roleRedistributionPp: number;
  synergyRipplePp: number;
  synergyRippleFrom?: number;
  projectionConfidence: PatchProjectionConfidenceTier;
  projectionCauses: PatchOverviewProjectionCause[];
  itemBuildEvidence?: PatchOverviewItemBuildEvidence[];
  matchupRipplePp: number;
  matchupRippleFrom?: number;
  systemExposurePp: number;
  proImpactNote: string;
  balanceDirection?: string;
  balanceTag?: string;
}

export interface PatchOverviewEmergingRole {
  role: string;
  recentSharePercent: number;
  olderSharePercent: number | null;
  shareChangePp: number | null;
  recentGames: number;
  olderGames: number;
  directPatchNotes: string[];
  itemBuildEvidence: Array<{ itemName: string; buildRatePercent: number; gameCount: number }>;
  sameRoleMatchupGames: number;
  sameRoleMatchupExample?: { opponentChampionId: number; outcomeGames: number; winRatePercent: number | null };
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
  calibrationMode: PatchImpactCalibration['mode'];
  playedPatchTimeline: PlayedPatchTimelineEntry[];
  projectionReferencePatches: string[];
  projectionEligible: boolean;
  historicalDeltaTrainingPairs: number;
  patchCatalogIndex: PatchCatalogIndex;
  itemBuildCoverage?: PatchItemDataCoverage;
  itemBuildReferencePatches: string[];
  itemBuildReferenceCoverage: PatchItemDataCoverage;
  balanceChanges: Array<{ championId: number; direction: string; impactScore: number; coachTag: string }>;
  systemShifts: PatchSystemShift[];
  risers: PatchOverviewChampionMeta[];
  fallers: PatchOverviewChampionMeta[];
  champions: PatchOverviewChampionMeta[];
}

export function isValidPatchPresenceSplit(
  projectedPickRate: number,
  projectedBanRate: number,
  projectedPresenceRate: number,
  tolerance = 0.01,
): boolean {
  const rates = [projectedPickRate, projectedBanRate, projectedPresenceRate];
  return rates.every((rate) => Number.isFinite(rate) && rate >= 0 && rate <= 100)
    && Math.abs(projectedPickRate + projectedBanRate - projectedPresenceRate) <= tolerance;
}

export interface PatchItemDataCoverage {
  referenceGames: number;
  gamesWithItemData: number;
  sourceCoverage: Record<'grid' | 'oracles_elixir' | 'unknown', { games: number; gamesWithItemData: number }>;
}

export interface PatchOverviewOptions {
  patch?: string;
  league?: string;
  role?: string;
  side?: PatchOverviewSideFilter;
  sort?: PatchOverviewSort;
  championById?: ReadonlyMap<number, { name?: string; roles?: readonly string[] }>;
  patchBalanceFeed?: PatchBalanceFeed;
  validatePatchBalanceFeedChampionIds?: boolean;
  onPatchBalanceWarning?: (message: string) => void;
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

export function getRoleScopedPatchOverviewMovers(
  entries: readonly PatchOverviewChampionMeta[],
  direction: 'rising' | 'falling',
  role: string = 'ALL',
): PatchOverviewChampionMeta[] {
  const normalizedRole = normalizeOverviewRole(role);
  return entries.flatMap((entry) => {
    const trend = normalizedRole
      ? entry.roleTrendPp[normalizedRole.toUpperCase()] ?? null
      : entry.patchPresenceTrendPp;
    if (trend === null || (direction === 'rising' ? trend <= 0 : trend >= 0)) return [];
    if (normalizedRole && (entry.rolePresenceRates[normalizedRole.toUpperCase()] === undefined
      || (entry.roleShares[normalizedRole.toUpperCase()] ?? 0) <= 0)) return [];
    return [{
      ...entry,
      roles: normalizedRole ? [normalizedRole] : entry.roles,
      patchPresenceTrendPp: trend,
      projectedPresenceRate: normalizedRole
        ? entry.roleProjectedPresenceRates[normalizedRole.toUpperCase()] ?? entry.projectedPresenceRate
        : entry.projectedPresenceRate,
      projectedPickRate: normalizedRole
        ? entry.roleProjectedPickRates[normalizedRole.toUpperCase()] ?? entry.projectedPickRate
        : entry.projectedPickRate,
      projectedBanRate: normalizedRole
        ? entry.roleProjectedBanRates[normalizedRole.toUpperCase()] ?? entry.projectedBanRate
        : entry.projectedBanRate,
    }];
  }).sort((left, right) => Math.abs((right.patchPresenceTrendPp ?? 0)) - Math.abs((left.patchPresenceTrendPp ?? 0))
    || right.patchGamesCount - left.patchGamesCount
    || right.patchPresenceRate - left.patchPresenceRate
    || left.championName.localeCompare(right.championName)
    || left.championId - right.championId);
}

export type PatchImpactDirectionGroup = 'buff' | 'nerf' | 'system_shift';
export type PatchProjectionConfidenceTier = 'High' | 'Medium' | 'Low';

export interface PatchImpactRidgeRow {
  /** [buff impact, nerf impact, system impact] in editorial impact units. */
  features: readonly [number, number, number];
  observedShiftPp: number;
}

export interface PatchImpactCalibration {
  mode: 'EMPIRICAL' | 'DEFAULT ±7pp PRIOR';
  estimator?: 'ridge' | 'mean' | 'default';
  ridgeLambda?: number;
  pairedPatchCount: number;
  historicalDeltaTrainingPairs: number;
  observationsByDirection: Record<PatchImpactDirectionGroup, number>;
  alphaByDirection: Record<PatchImpactDirectionGroup, number>;
  cohortLeague?: string;
  cohortPairedPatchCount?: number;
  cohortObservationsByDirection?: Record<PatchImpactDirectionGroup, number>;
  cohortBlendWeight?: number;
}

export interface PatchImpactWalkForwardBacktest {
  pairedPatchCount: number;
  evaluationPatchCount: number;
  evaluationPatchLabels: string[];
  balanceFeedMatchedPatches: string[];
  scoredTransitions: number;
  forecastCount: number;
  meanAbsoluteErrorPp: number;
  maxAbsoluteErrorPp: number;
  withinErrorBound: boolean;
  confidenceTier: PatchProjectionConfidenceTier;
  spearmanRankCorrelation: number | null;
  top10RiserHitRate: number | null;
  top10FallerHitRate: number | null;
  historicalDeltaTrainingPairs: number;
  baselineComparison: PatchImpactBaselineComparison;
  completeGameEvaluation: PatchCompleteGameEvaluation;
  transitionDiagnostics: PatchImpactTransitionDiagnostic[];
  confidenceTierMetrics: Record<PatchProjectionConfidenceTier, PatchImpactBacktestModelMetrics>;
  confidenceTierOrderingValidated: boolean | null;
  heuristicComparison: PatchImpactBacktestModelMetrics;
  ablation: PatchImpactAblationStageMetrics[];
  roleSoftmaxAvailable: boolean;
}

export interface PatchPresenceReliabilityBin {
  lowerBound: number;
  upperBound: number;
  forecastCount: number;
  meanPredictedProbability: number;
  observedRate: number;
}

export interface PatchPresenceForecastMetrics {
  forecastCount: number;
  historicalForecastCount: number;
  modernForecastCount: number;
  meanAbsoluteErrorPp: number | null;
  rootMeanSquaredErrorPp: number | null;
  maxAbsoluteErrorPp: number | null;
  spearmanRankCorrelation: number | null;
  kendallTau: number | null;
  ndcgAt10: number | null;
  top10RiserHitRate: number | null;
  top10FallerHitRate: number | null;
  top10RiserRecall: number | null;
  top10FallerRecall: number | null;
  brierScoreAtFivePercent: number | null;
  logLossAtFivePercent: number | null;
  reliabilityCurve: PatchPresenceReliabilityBin[];
  presenceBuckets: Record<PatchPresenceBucketKey, PatchPresenceBucketMetrics>;
}

export type PatchPresenceBucketKey = 'zero' | 'low_0_to_5' | 'medium_5_to_20' | 'high_over_20';

export interface PatchPresenceBucketMetrics {
  forecastCount: number;
  meanAbsoluteErrorPp: number | null;
  meanPredictedPresencePct: number | null;
  meanObservedPresencePct: number | null;
}

export interface PatchSignalForecastMetrics extends PatchPresenceForecastMetrics {
  signalSupportedForecastCount: number;
  baselineFallbackForecastCount: number;
}

export interface PatchImpactBaselineComparison {
  historicalTransitionCount: number;
  modernTransitionCount: number;
  presenceThresholdPercent: number;
  thresholdProbabilityMethod: string;
  predictionTiming: string;
  lastPatch: PatchPresenceForecastMetrics;
  rollingRecentPatches: PatchPresenceForecastMetrics;
  currentSignalModel: PatchSignalForecastMetrics;
  historicalStructural: {
    lastPatch: PatchPresenceForecastMetrics;
    rollingRecentPatches: PatchPresenceForecastMetrics;
  };
  modern: {
    lastPatch: PatchPresenceForecastMetrics;
    rollingRecentPatches: PatchPresenceForecastMetrics;
    currentSignalModel: PatchSignalForecastMetrics;
  };
}

export interface PatchCompleteGameEvaluation {
  status: 'scored' | 'insufficient-transitions';
  targetDefinition: string;
  transitionCount: number;
  completeTargetGameCount: number;
  signalSupportedForecastCount: number;
  baselineFallbackForecastCount: number;
  productionTargetEligibilityApplied: false;
  predictors: {
    lastPatch: PatchPresenceForecastMetrics;
    rollingRecentPatches: PatchPresenceForecastMetrics;
    currentSignalModel: PatchPresenceForecastMetrics;
    dirichletMultinomial: PatchPresenceForecastMetrics;
  };
  diagnostics: Array<{
    baselinePatch: string;
    targetPatch: string;
    baselineGames: number;
    targetGames: number;
    completeBaselineGames: number;
    completeTargetGames: number;
    rejected: boolean;
    rejectionReasons: string[];
    targetWithinProductionTenGameWindow: boolean;
    featureCutoff: string;
    featureCutoffDate: string | null;
    lastFeatureGameDate: string | null;
    dateOrderValid: boolean | null;
    rawDateOrderValid: boolean | null;
    futureDatedPriorGamesExcluded: number;
  }>;
}

export interface PatchBacktestFeatureGroup {
  name: string;
  asOfPatch: string;
  asOfDate?: string | null;
  values: Readonly<Record<string, number>>;
}

export interface PatchBacktestFeatureRow {
  cutoffPatch: string;
  cutoffDate: string | null;
  values: Readonly<Record<string, number>>;
  includedGroups: string[];
  excludedGroups: string[];
}

/** Patch-start feature rows may include notes for the target patch, but never later-patch evidence. */
export function buildPatchBacktestFeatureRow(
  targetPatch: string,
  groups: readonly PatchBacktestFeatureGroup[],
  predictionCutoffDate?: string | null,
): PatchBacktestFeatureRow {
  const cutoffPatch = normalizePatchKey(targetPatch);
  const parsedCutoffDate = predictionCutoffDate ? Date.parse(predictionCutoffDate) : Number.NaN;
  const cutoffDate = Number.isFinite(parsedCutoffDate) ? new Date(parsedCutoffDate).toISOString() : null;
  const values: Record<string, number> = {};
  const includedGroups: string[] = [];
  const excludedGroups: string[] = [];
  for (const group of groups) {
    const asOfPatch = normalizePatchKey(group.asOfPatch);
    const validValues = Object.values(group.values).every(Number.isFinite);
    const parsedAsOfDate = group.asOfDate ? Date.parse(group.asOfDate) : Number.NaN;
    const validAsOfDate = !group.asOfDate || Number.isFinite(parsedAsOfDate);
    const afterDateCutoff = cutoffDate !== null && Number.isFinite(parsedAsOfDate) && parsedAsOfDate > parsedCutoffDate;
    if (!group.name || !parsePatchKey(asOfPatch) || comparePatchChronology(asOfPatch, cutoffPatch) > 0
      || !validValues || !validAsOfDate || afterDateCutoff) {
      excludedGroups.push(group.name || 'unnamed');
      continue;
    }
    includedGroups.push(group.name);
    for (const [featureName, value] of Object.entries(group.values)) {
      values[`${group.name}.${featureName}`] = value;
    }
  }
  return { cutoffPatch, cutoffDate, values, includedGroups, excludedGroups };
}

const warnedUnmappedBalanceSignals = new Set<string>();

function patchBalanceFeedForChampionCatalog(
  feed: PatchBalanceFeed,
  championById: ReadonlyMap<number, { name?: string; roles?: readonly string[] }> | undefined,
  onWarning?: (message: string) => void,
): PatchBalanceFeed {
  if (!championById) return feed;
  const knownIds = new Set(championById.keys());
  const warn = (key: string, message: string) => {
    if (onWarning) {
      onWarning(message);
      return;
    }
    if (warnedUnmappedBalanceSignals.has(key)) return;
    warnedUnmappedBalanceSignals.add(key);
    console.warn(`Patch balance feed: ${message}`);
  };
  return Object.fromEntries(Object.entries(feed).map(([patch, entry]) => {
    const champions = (entry.champions ?? []).filter((prior) => {
      const valid = Boolean(prior && Number.isSafeInteger(prior.championId) && prior.championId > 0 && knownIds.has(prior.championId));
      if (!valid) warn(`${patch}:champion:${prior?.championId}`, `excluded unmapped champion id ${prior?.championId} in ${patch}.`);
      return valid;
    });
    const systemShifts = (entry.systemShifts ?? []).flatMap((shift) => {
      const requestedIds = shift.affectedChampionIds ?? [];
      if (!requestedIds.length) return [shift];
      const mappedIds = requestedIds.filter((championId) => knownIds.has(championId));
      if (mappedIds.length !== requestedIds.length) {
        warn(`${patch}:system:${shift.coachTag}`, `removed unmapped champion ids from system change ${shift.coachTag} in ${patch}.`);
      }
      if (!mappedIds.length) {
        warn(`${patch}:system-empty:${shift.coachTag}`, `excluded system change ${shift.coachTag} with no mapped champions in ${patch}.`);
        return [];
      }
      return [{ ...shift, affectedChampionIds: [...new Set(mappedIds)] }];
    });
    return [patch, { ...entry, champions, systemShifts }];
  }));
}

export interface PatchImpactTransitionDiagnostic {
  previousPatch: string;
  targetPatch: string;
  era: 'historical' | 'modern';
  previousGames: number;
  targetGames: number;
  referencePatches: string[];
  targetHasBalanceFeedEntry: boolean;
  projectionWindowBalanceFeedPatches: string[];
  baselineStatus: 'scored' | 'unavailable';
  signalModelStatus: 'signal-scored' | 'baseline-fallback' | 'unavailable';
  rejectionReasons: string[];
  targetWithinProductionTenGameWindow?: boolean;
  productionProjectionEligibilityApplied?: boolean;
  featureCutoff?: string;
  featureCutoffDate?: string | null;
  lastFeatureGameDate?: string | null;
  dateOrderValid?: boolean | null;
  rawDateOrderValid?: boolean | null;
  futureDatedPriorGamesExcluded?: number;
}

export interface PatchImpactBacktestModelMetrics {
  forecastCount: number;
  meanAbsoluteErrorPp: number;
  maxAbsoluteErrorPp: number;
  spearmanRankCorrelation: number | null;
  top10RiserHitRate: number | null;
  top10FallerHitRate: number | null;
}

export interface PatchImpactAblationStageMetrics {
  stage: typeof PATCH_IMPACT_ABLATION_STAGES[number]['key'];
  label: string;
  status: 'measured' | 'unavailable';
  unavailableReason?: 'no-eligible-transitions' | 'no-role-pick-evidence';
  forecastCount: number;
  evidenceTransitionCount: number;
  evidenceForecastCount: number;
  pairedBaselineForecastCount: number;
  pairedBaselineMeanAbsoluteErrorPp: number | null;
  meanAbsoluteErrorDeltaVsPairedBaselinePp: number | null;
  meanAbsoluteErrorPp: number | null;
  maxAbsoluteErrorPp: number | null;
  spearmanRankCorrelation: number | null;
  top10RiserHitRate: number | null;
  top10FallerHitRate: number | null;
}

export interface PatchProjectionConfidenceEvidence {
  signalType: 'direct' | 'indirect' | 'baseline';
  impactMagnitudePp: number;
  earlyObservedPresenceRate?: number | null;
  projectedPresenceRate?: number;
  earlyGames?: number;
  baselineVariancePp?: number;
}

export interface PatchProjectionUncertaintyEvidence {
  baselineGames: number;
  baselineVariancePp: number;
  confidenceTier: PatchProjectionConfidenceTier;
  signalType: 'direct' | 'indirect' | 'baseline';
  earlyGames?: number;
  earlyObservedPresenceRate?: number | null;
  projectedPresenceRate?: number;
}

export interface PlayedPatchTimelineEntry {
  patch: string;
  games: number;
  minDate: string | null;
  maxDate: string | null;
  sourceMix: { grid: number; oraclesElixir: number };
  era: 'Pre-Fearless' | '2025+ Fearless' | 'Mixed';
}

export interface CumulativePatchAdjustment {
  fromPatch: string;
  toPatch: string;
  traversedPatches: string[];
  deltaPp: number;
}

/** Patch projection and calibration values are centralized in patchMetaConfig.ts. */

export function combinePatchDraftRipples(matchupRipplePp: number, synergyRipplePp: number): number {
  const matchup = Number.isFinite(matchupRipplePp) ? matchupRipplePp : 0;
  const synergy = Number.isFinite(synergyRipplePp) ? synergyRipplePp : 0;
  return Math.max(-MAX_COMBINED_DRAFT_RIPPLE_PP,
    Math.min(MAX_COMBINED_DRAFT_RIPPLE_PP, matchup + synergy));
}

export interface RolePoolProjectionInput {
  championId: number;
  baselinePresenceRate: number;
  /** Baseline pick presence % on the reference patch; defaults to the full presence when omitted. */
  baselinePickRate?: number;
  /** Baseline ban presence % on the reference patch; defaults to the remainder of presence. */
  baselineBanRate?: number;
  roleShares: Readonly<Record<string, number>>;
  patchAdjustmentPp: number;
  directBuff?: boolean;
  /** Zero-baseline champions may be seeded by a direct buff, rework/mechanic tag, or strong system exposure. */
  seedEligible?: boolean;
  rolePickGames?: Readonly<Record<string, number>>;
  roleBanGames?: Readonly<Record<string, number>>;
  roleSeriesDepth?: Readonly<Record<string, number>>;
}

export interface RolePoolProjection {
  championId: number;
  baselinePresenceRate: number;
  projectedPresenceRate: number;
  projectedPickRate: number;
  projectedBanRate: number;
  roleProjectedPresenceRates: Record<string, number>;
  roleProjectedPickRates: Record<string, number>;
  roleProjectedBanRates: Record<string, number>;
  roleRedistributedPresencePp: Record<string, number>;
  redistributedPresencePp: number;
}

/** Sensitivity of the role-level softmax share update is configured centrally. */

export interface PatchExposureEvidence {
  gamesPlayed: number;
  pickGames: number;
  rolePickGames: Readonly<Record<string, number>>;
  itemBuildRates?: Readonly<Record<string, PatchItemBuildRate>>;
  itemDataContextAvailable?: boolean;
  itemDataGameCount?: number;
  itemDataReferencePatches?: readonly string[];
}

export interface PatchItemBuildRate {
  itemName?: string;
  buildRate: number;
  effectiveBuildRate: number;
  buildCount: number;
  gameCount: number;
  sampleReliability: number;
  referencePatches: readonly string[];
}

export interface PatchChampionItemBuildEvidence {
  gameCount: number;
  referencePatches: readonly string[];
  itemBuildRates: Readonly<Record<string, PatchItemBuildRate>>;
}

export type PatchItemBuildRatesByChampion = ReadonlyMap<number, PatchChampionItemBuildEvidence>;

export function normalizePatchItemName(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function getPatchItemBuildSampleReliability(buildCount: number, gameCount: number): number {
  const builds = Number.isFinite(buildCount) ? Math.max(0, buildCount) : 0;
  const games = Number.isFinite(gameCount) ? Math.max(0, gameCount) : 0;
  if (builds === 0 || games === 0) return 0;
  const gameReliability = games / (games + PATCH_META_MODEL_CONFIG.itemBuild.gameSamplePrior);
  const buildReliability = builds / (builds + PATCH_META_MODEL_CONFIG.itemBuild.buildCountSamplePrior);
  return Math.max(0, Math.min(1, gameReliability * buildReliability));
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
    itemBuildRate?: number;
    itemBuildCount?: number;
    itemBuildGameCount?: number;
    itemSampleReliability?: number;
    itemEffectiveBuildRate?: number;
    itemBuildReferencePatches?: readonly string[];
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

export function formatPatchPresenceSplitShift(
  baselinePickRate: number,
  baselineBanRate: number,
  projectedPickRate: number,
  projectedBanRate: number,
): string | null {
  const rates = [baselinePickRate, baselineBanRate, projectedPickRate, projectedBanRate];
  if (!rates.every((rate) => Number.isFinite(rate) && rate >= 0 && rate <= 100)) return null;
  const pickShift = projectedPickRate - baselinePickRate;
  const banShift = projectedBanRate - baselineBanRate;
  if (pickShift >= 0.05 && banShift <= -0.05) {
    return `Projected pick presence rises by +${pickShift.toFixed(1)} pp while ban presence falls by ${banShift.toFixed(1)} pp.`;
  }
  if (pickShift <= -0.05 && banShift >= 0.05) {
    return `Projected ban presence rises by +${banShift.toFixed(1)} pp while pick presence falls by ${pickShift.toFixed(1)} pp.`;
  }
  return null;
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
    const signed = `${system > 0 ? '+' : ''}${system.toFixed(1)}`;
    const source = names.length
      ? ` weighted by observed champion item-build rates for ${names.join(', ')}`
      : ' based on historical pick and role usage';
    notes.push(`The model estimates an indirect ${signed} pp system effect${source}.`);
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

export interface PatchKey {
  year: number;
  patch: number;
}

export interface CanonicalPatchIdentifier {
  annualCycleYear: number;
  /** Sequential patch number within the annual cycle; lettered patches use a fractional sub-order. */
  sequenceNumber: number;
  convention: 'client-version' | 'season.patch' | 'thematic' | 'annual';
  seasonNumber: number | null;
  thematicSeason: number | null;
  rawId: string;
  /** Season-era spelling, such as `15.1` for the 2025 `25.S1.1` release. */
  legacyEquivalent: string | null;
  /** Stable model key derived from annual cycle and sequence, independent of input spelling. */
  canonicalKey: string;
  canonicalLabel: string;
  thematicSeasonStartDate: string | null;
  nextThematicSeasonStartDate: string | null;
}

export interface ThematicSeasonBoundaryContext {
  annualCycleYear: number;
  thematicSeason: number;
  effectiveDate: string;
  patch: string;
  sourceUrl: string;
  /** Positive means the boundary is upcoming; negative means it has passed. */
  daysFromBoundary: number;
}

const BETA_PATCH_ORDER = new Map([
  ['0.8.21.110', 1], ['0.8.22.115', 2], ['0.9.22.4', 3], ['0.9.22.7', 4],
  ['0.9.22.9', 5], ['0.9.22.15', 6], ['0.9.22.16', 7], ['0.9.22.18', 8],
  ['0.9.25.21', 9], ['0.9.25.24', 10], ['0.9.25.34', 11],
]);

function thematicSeasonStarts(year: number): readonly number[] | undefined {
  return PATCH_SCHEMA_CONFIG.thematicSeasonPatchStarts[year as keyof typeof PATCH_SCHEMA_CONFIG.thematicSeasonPatchStarts];
}

function getThematicSeasonForSequence(year: number, sequence: number): number | null {
  const starts = thematicSeasonStarts(year);
  if (!starts || !Number.isFinite(sequence)) return null;
  let season = 0;
  for (let index = 0; index < starts.length; index += 1) {
    if (sequence >= starts[index]) season = index + 1;
  }
  return season || null;
}

function parseThematicPatch(patch: string): PatchKey | null {
  const match = patch.match(/^(\d{2})\.S(\d)\.(\d+)$/i);
  if (!match) return null;
  const year = PATCH_SCHEMA_CONFIG.calendarYearPrefixBase + Number(match[1]);
  const season = Number(match[2]);
  const withinSeason = Number(match[3]);
  const starts = thematicSeasonStarts(year);
  const start = starts?.[season - 1];
  const themedLimit = PATCH_SCHEMA_CONFIG.themedPatchLabelThrough[
    year as keyof typeof PATCH_SCHEMA_CONFIG.themedPatchLabelThrough
  ];
  if (year !== 2025 || season !== 1 || !start || themedLimit === undefined
    || !Number.isSafeInteger(withinSeason) || withinSeason < 1 || withinSeason > themedLimit) return null;
  const sequence = start + withinSeason - 1;
  if (sequence > PATCH_SCHEMA_CONFIG.maxModernYearPatchNumber) return null;
  return { year, patch: sequence };
}

function formatCanonicalPatchLabel(year: number, sequence: number, suffix = ''): string {
  const wholeSequence = Math.floor(sequence);
  const historicalThemedLimit = PATCH_SCHEMA_CONFIG.themedPatchLabelThrough[
    year as keyof typeof PATCH_SCHEMA_CONFIG.themedPatchLabelThrough
  ];
  if (historicalThemedLimit && wholeSequence <= historicalThemedLimit && sequence === wholeSequence && !suffix) {
    return `${String(year % 100).padStart(2, '0')}.S1.${wholeSequence}`;
  }
  if (year === PATCH_SCHEMA_CONFIG.numberingTransitionYear) {
    return `${year - PATCH_SCHEMA_CONFIG.legacyYearBase}.${wholeSequence}${suffix}`;
  }
  if (year >= PATCH_SCHEMA_CONFIG.modernYearBasedStart) {
    const annualPatchNumber = year >= 2026 ? String(wholeSequence).padStart(2, '0') : String(wholeSequence);
    return `${String(year % 100).padStart(2, '0')}.${annualPatchNumber}${suffix}`;
  }
  if (year === 2013 && wholeSequence >= 1 && wholeSequence <= 4) {
    return `3.${String(wholeSequence).padStart(2, '0')}${suffix}`;
  }
  return `${year - PATCH_SCHEMA_CONFIG.legacyYearBase}.${wholeSequence}${suffix}`;
}

/**
 * Single chronological identity for Riot/Data Dragon releases and Riot's
 * historic patch-note names. Data Dragon's 15.1–15.3 map to the first three
 * 2025 `25.S1.*` labels; patch 15.4 and later use annual `25.x` naming.
 */
export function parsePatchKey(patch: string | undefined | null): PatchKey | null {
  if (typeof patch !== 'string') return null;
  const normalized = patch.trim().replace(/^v(?=\d)/i, '');
  const betaOrder = BETA_PATCH_ORDER.get(normalized);
  if (betaOrder !== undefined) return { year: 2009, patch: betaOrder };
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
  const thematicPatch = parseThematicPatch(normalized);
  if (/^\d{2}\.S\d\.\d+$/i.test(normalized)) return thematicPatch;
  const match = normalized.match(/^(?:lolpatch_)?(\d{1,2})\.(\d{1,2})([a-z]?)(?:\.\d+)*$/i);
  if (!match) return null;
  const prefix = Number(match[1]);
  const patchNumber = Number(match[2]);
  if (prefix > PATCH_SCHEMA_CONFIG.maxTwoDigitYearPrefix) return null;
  const year = prefix >= PATCH_SCHEMA_CONFIG.twoDigitYearPrefixStart
    ? PATCH_SCHEMA_CONFIG.calendarYearPrefixBase + prefix
    : prefix >= PATCH_SCHEMA_CONFIG.legacyYearPrefixStart && prefix <= PATCH_SCHEMA_CONFIG.legacyYearPrefixEnd
      ? PATCH_SCHEMA_CONFIG.legacyYearBase + prefix
      : undefined;
  if (year === undefined) return null;
  const yearSpecificMaximum = PATCH_SCHEMA_CONFIG.annualPatchNumberLimitsByYear[
    year as keyof typeof PATCH_SCHEMA_CONFIG.annualPatchNumberLimitsByYear
  ] ?? PATCH_SCHEMA_CONFIG.legacyPatchNumberLimitsByYear[
    year as keyof typeof PATCH_SCHEMA_CONFIG.legacyPatchNumberLimitsByYear
  ];
  const maximumPatchNumber = yearSpecificMaximum ?? (year === PATCH_SCHEMA_CONFIG.numberingTransitionYear ? PATCH_SCHEMA_CONFIG.max2024PatchNumber
    : year >= PATCH_SCHEMA_CONFIG.modernYearBasedStart
      ? PATCH_SCHEMA_CONFIG.maxModernYearPatchNumber
      : PATCH_SCHEMA_CONFIG.maxRegularPatchNumber);
  if (patchNumber < PATCH_SCHEMA_CONFIG.minRegularPatchNumber || patchNumber > maximumPatchNumber) return null;
  return { year, patch: patchNumber + (match[3] ? 0.1 : 0) };
}

export function formatPatchLabel(patch: string | undefined | null): string {
  if (!patch) return '';
  const normalized = patch.trim().replace(/^v(?=\d)/i, '');
  if (/^(?:0\.\d+\.\d+\.\d+|1\.0\.0\.\d+[a-z]?)$/i.test(normalized)) return normalized;
  const legacyMatch = normalized.match(/^(?:lolpatch_)?(\d{1,2})\.(\d{1,2})([a-z]?)(?:\.\d+)*$/i);
  const key = parsePatchKey(patch);
  if (!key) return normalized;
  const suffix = legacyMatch?.[3]?.toLowerCase() ?? '';
  return formatCanonicalPatchLabel(key.year, key.patch, suffix);
}

/** Parse any supported label into one canonical annual-cycle identity. */
export function normalizePatchIdentifier(patch: string | undefined | null): CanonicalPatchIdentifier | null {
  const parsed = parsePatchKey(patch);
  if (!parsed) return null;
  const rawId = String(patch ?? '').trim();
  const normalizedId = rawId.replace(/^v(?=\d)/i, '');
  const clientVersion = /^(?:0\.\d+\.\d+\.\d+|1\.0\.0\.\d+[a-z]?)$/i.test(normalizedId);
  const thematicId = /^\d{2}\.S\d\.\d+$/i.test(normalizedId);
  const rawMajor = Number(normalizedId.match(/^(?:lolpatch_)?(\d{1,2})\./i)?.[1]);
  const convention: CanonicalPatchIdentifier['convention'] = clientVersion ? 'client-version'
    : thematicId ? 'thematic'
      : rawMajor >= PATCH_SCHEMA_CONFIG.twoDigitYearPrefixStart ? 'annual' : 'season.patch';
  const sequenceNumber = parsed.patch;
  const thematicSeason = getThematicSeasonForSequence(parsed.year, sequenceNumber);
  const boundaries = THEMATIC_SEASON_BOUNDARIES.filter((boundary) => boundary.annualCycleYear === parsed.year);
  const seasonBoundaryIndex = thematicSeason === null
    ? -1
    : boundaries.findIndex((boundary) => boundary.thematicSeason === thematicSeason);
  const seasonBoundary = seasonBoundaryIndex >= 0 ? boundaries[seasonBoundaryIndex] : undefined;
  const nextSeasonBoundary = seasonBoundaryIndex >= 0 ? boundaries[seasonBoundaryIndex + 1] : undefined;
  const wholeSequence = Math.floor(sequenceNumber);
  const suffix = normalizedId.match(/^(?:lolpatch_)?\d{1,2}\.\d{1,2}([a-z])/i)?.[1]?.toLowerCase() ?? '';
  const legacyMajor = parsed.year - PATCH_SCHEMA_CONFIG.legacyYearBase;
  const legacyEquivalent = legacyMajor >= PATCH_SCHEMA_CONFIG.legacyYearPrefixStart
    ? `${legacyMajor}.${wholeSequence}${suffix}`
    : null;
  return {
    annualCycleYear: parsed.year,
    sequenceNumber,
    convention,
    seasonNumber: convention === 'season.patch' ? parsed.year - PATCH_SCHEMA_CONFIG.legacyYearBase : null,
    thematicSeason,
    rawId,
    legacyEquivalent,
    canonicalKey: `${parsed.year}:${sequenceNumber}`,
    canonicalLabel: formatPatchLabel(patch),
    thematicSeasonStartDate: seasonBoundary?.effectiveDate ?? null,
    nextThematicSeasonStartDate: nextSeasonBoundary?.effectiveDate ?? null,
  };
}

/** Return the nearest official thematic-season boundary when it is within the requested window. */
export function getThematicSeasonBoundaryContext(
  date: string | number | Date | null | undefined,
  windowDays = 14,
): ThematicSeasonBoundaryContext | null {
  if (date === null || date === undefined || !Number.isFinite(windowDays) || windowDays < 0) return null;
  const timestamp = date instanceof Date ? date.getTime() : Date.parse(String(date));
  if (!Number.isFinite(timestamp)) return null;
  const dayMilliseconds = 24 * 60 * 60 * 1000;
  let nearest: ThematicSeasonBoundaryContext | null = null;
  for (const boundary of THEMATIC_SEASON_BOUNDARIES) {
    const boundaryTimestamp = Date.parse(`${boundary.effectiveDate}T00:00:00Z`);
    const daysFromBoundary = Math.round((boundaryTimestamp - timestamp) / dayMilliseconds);
    if (Math.abs(daysFromBoundary) > windowDays) continue;
    if (!nearest || Math.abs(daysFromBoundary) < Math.abs(nearest.daysFromBoundary)) {
      nearest = { ...boundary, daysFromBoundary };
    }
  }
  return nearest;
}

export function normalizePatchKey(patch: string | undefined | null): string {
  return formatPatchLabel(patch);
}

export function buildPatchCatalogIndex(
  games: ReadonlyArray<{ gameId?: string; patch?: unknown; event?: string; source?: string }>,
  feed: PatchBalanceFeed,
): PatchCatalogIndex {
  const patchEntries = new Map<string, PatchCatalogIndexEntry>();
  const malformedPatchGames: PatchCatalogIndex['malformedPatchGames'] = [];
  const normalizedFeed = normalizedFeedEntries(feed);
  let missingPatchGames = 0;

  for (const game of games) {
    if (game.patch === undefined || game.patch === null || String(game.patch).trim() === '') {
      missingPatchGames += 1;
      continue;
    }
    const rawPatch = String(game.patch).trim();
    const identity = normalizePatchIdentifier(rawPatch);
    if (!identity) {
      malformedPatchGames.push({ gameId: String(game.gameId ?? ''), value: rawPatch });
      continue;
    }
    const patch = identity.canonicalLabel;
    const entry = patchEntries.get(identity.canonicalKey) ?? {
      patch,
      canonicalKey: identity.canonicalKey,
      annualCycleYear: identity.annualCycleYear,
      sequenceNumber: identity.sequenceNumber,
      thematicSeason: identity.thematicSeason,
      thematicSeasonStartDate: identity.thematicSeasonStartDate,
      nextThematicSeasonStartDate: identity.nextThematicSeasonStartDate,
      games: 0,
      sourceGames: { grid: 0, oracles_elixir: 0 },
      tierGames: { tier1: 0, tier2_plus: 0 },
      hasBalanceFeed: normalizedFeed.has(patch),
    };
    entry.games += 1;
    const source = game.source === 'grid' || game.source === 'oracles_elixir' ? game.source
      : game.gameId?.startsWith('oe:') ? 'oracles_elixir' : undefined;
    if (source) entry.sourceGames[source] += 1;
    entry.tierGames[classifyLeagueTier(game.event ?? '') === 'tier1' ? 'tier1' : 'tier2_plus'] += 1;
    patchEntries.set(identity.canonicalKey, entry);
  }

  const patches = [...patchEntries.values()].sort((left, right) => comparePatchChronology(left.patch, right.patch));
  return {
    gamesAudited: games.length,
    missingPatchGames,
    malformedPatchGames,
    patches,
    patchesMissingBalanceFeed: patches.filter((entry) => !entry.hasBalanceFeed).map((entry) => entry.patch),
  };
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

function clampPresencePercent(value: number): number {
  const projection = PATCH_META_MODEL_CONFIG.projection;
  return Number.isFinite(value)
    ? Math.max(projection.minPresenceRatePercent, Math.min(projection.maxPresenceRatePercent, value))
    : projection.minPresenceRatePercent;
}

function clampPresenceDeltaPp(value: number): number {
  const maximum = PATCH_META_MODEL_CONFIG.projection.maxPresenceRatePercent;
  return Number.isFinite(value) ? Math.max(-maximum, Math.min(maximum, value)) : 0;
}

/** Convert calibrated percentage-point strength into a bounded log-odds shift. */
export function applyLogitPatchAdjustment(
  baselinePresenceRate: number,
  adjustmentPp: number,
  allowZeroBaselineGrowth = false,
): number {
  const projection = PATCH_META_MODEL_CONFIG.projection;
  const baseline = Number.isFinite(baselinePresenceRate)
    ? Math.max(projection.minPresenceRatePercent, Math.min(projection.maxPresenceRatePercent, baselinePresenceRate))
    : projection.minPresenceRatePercent;
  const adjustment = Number.isFinite(adjustmentPp)
    ? Math.max(-MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP, Math.min(MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP, adjustmentPp))
    : 0;
  if (adjustment === 0 || (baseline === 0 && (adjustment < 0 || !allowZeroBaselineGrowth))) return baseline;

  const seedRate = baseline === projection.minPresenceRatePercent ? projection.baselineLogitSeedRatePercent : baseline;
  const probability = Math.max(projection.logitProbabilityEpsilon,
    Math.min(1 - projection.logitProbabilityEpsilon, seedRate / projection.maxPresenceRatePercent));
  const logit = Math.log(probability / (1 - probability));
  const shiftedLogit = Math.max(-projection.maxLogitMagnitude,
    Math.min(projection.maxLogitMagnitude, logit + adjustment / projection.logitScalePp));
  const shiftedProbability = 1 / (1 + Math.exp(-shiftedLogit));
  const mappedRate = shiftedProbability * projection.maxPresenceRatePercent;
  const boundedDelta = Math.max(-projection.maxDeltaPp, Math.min(projection.maxDeltaPp, mappedRate - baseline));
  return Math.max(projection.minPresenceRatePercent,
    Math.min(projection.maxPresenceRatePercent, baseline + boundedDelta));
}

/** Project each role independently, then return a bounded share of nerfed presence to that role's strongest remaining picks. */
export function projectRolePoolPresence(inputs: readonly RolePoolProjectionInput[]): Map<number, RolePoolProjection> {
  const projection = PATCH_META_MODEL_CONFIG.projection;
  type RoleState = {
    championId: number;
    baselineRate: number;
    baselinePickRate: number;
    baselineBanRate: number;
    seedRate: number;
    projectedRate: number;
    projectedPickRate: number;
    projectedBanRate: number;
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
    const baseline = Number.isFinite(input.baselinePresenceRate)
      ? Math.max(projection.minPresenceRatePercent,
        Math.min(projection.maxPresenceRatePercent, input.baselinePresenceRate))
      : projection.minPresenceRatePercent;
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
    const clampRate = (value: number | undefined, fallback: number) => Number.isFinite(value)
      ? Math.max(projection.minPresenceRatePercent, Math.min(projection.maxPresenceRatePercent, value as number))
      : fallback;
    const rawPickBaseline = clampRate(input.baselinePickRate, baseline);
    const rawBanBaseline = clampRate(input.baselineBanRate, Math.max(0, baseline - rawPickBaseline));
    const providedBaselineTotal = rawPickBaseline + rawBanBaseline;
    const pickBaselineTotal = providedBaselineTotal > 0 ? rawPickBaseline * (baseline / providedBaselineTotal) : 0;
    const banBaselineTotal = providedBaselineTotal > 0 ? rawBanBaseline * (baseline / providedBaselineTotal) : 0;
    for (const role of DRAFT_ROLES) {
      const key = role.toUpperCase();
      const share = normalizedShares[key] ?? 0;
      const baselineRate = baseline * share;
      const baselinePickRate = pickBaselineTotal * share;
      const baselineBanRate = banBaselineTotal * share;
      const roleSignal = signal * share;
      const canGrowFromZero = roleSignal > 0
        && (input.directBuff === true || input.seedEligible === true
          || signal >= PATCH_META_MODEL_CONFIG.rolePool.minimumSystemSeedPp);
      const seedRate = baselineRate === 0 && canGrowFromZero
        ? PATCH_META_MODEL_CONFIG.rolePool.zeroBaselineSeedPp * share
        : baselineRate;
      // Separate pick/ban modeling: a nerf relieves ban pressure first on
      // high-ban champions; a buff lifts picks primarily, bans secondarily.
      const banShareOfPresence = baselineRate > 0 ? baselineBanRate / baselineRate : 0;
      let pickSignal = roleSignal;
      let banSignal = roleSignal * PATCH_META_MODEL_CONFIG.rolePool.positiveBanSignalShare;
      if (roleSignal < 0) {
        const banAbsorbShare = baselineBanRate > 0
          ? PATCH_META_MODEL_CONFIG.rolePool.negativeBanAbsorptionBase
            + PATCH_META_MODEL_CONFIG.rolePool.negativeBanAbsorptionPresenceScale * banShareOfPresence
          : 0;
        banSignal = roleSignal * banAbsorbShare;
        pickSignal = roleSignal * (1 - banAbsorbShare);
      }
      const projectedPickRate = share > 0
        ? applyLogitPatchAdjustment(baselinePickRate === 0 && canGrowFromZero
          ? PATCH_META_MODEL_CONFIG.rolePool.zeroBaselineSeedPp * share : baselinePickRate, pickSignal, canGrowFromZero)
        : 0;
      const projectedBanRate = share > 0
        ? applyLogitPatchAdjustment(baselineBanRate === 0 && canGrowFromZero
          ? PATCH_META_MODEL_CONFIG.rolePool.zeroBaselineSeedPp * share : baselineBanRate, banSignal, canGrowFromZero)
        : 0;
      const projectedRate = clampPresencePercent(projectedPickRate + projectedBanRate);
      const evidenceValue = (evidence: Readonly<Record<string, number>> | undefined) => Object.entries(evidence ?? {})
        .reduce((sum, [rawRole, value]) => normalizeDraftRole(rawRole)?.toUpperCase() === key && Number.isFinite(value)
          ? sum + Math.max(0, value)
          : sum, 0);
      statesByRole.get(key)?.push({
        championId: input.championId,
        baselineRate,
        baselinePickRate,
        baselineBanRate,
        seedRate,
        projectedRate,
        projectedPickRate,
        projectedBanRate,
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
  const pickShareByChampionRole = new Map<string, number>();
  for (const [role, states] of statesByRole) {
    for (const state of states) {
      const rates = unredistributedByChampion.get(state.championId)
        ?? Object.fromEntries(DRAFT_ROLES.map((entryRole) => [entryRole.toUpperCase(), 0]));
      rates[role] = state.projectedRate;
      unredistributedByChampion.set(state.championId, rates);
      pickShareByChampionRole.set(
        `${state.championId}:${role}`,
        state.projectedRate > 0 ? state.projectedPickRate / state.projectedRate : 0,
      );
    }
    // Role-level Multinomial Logit (softmax) over a conserved lane budget:
    // exp(baselineLog-odds of share + beta * roleSignal), normalized so the
    // pool's baseline presence is redistributed competitively two-way.
    const budget = states.reduce((sum, state) => sum + state.baselineRate, 0);
    const effectiveBudget = budget > 0
      ? budget
      : states.reduce((sum, state) => sum + state.seedRate, 0);
    const rawRates = new Map<number, number>();
    if (effectiveBudget > 0) {
      const scored = states
        .filter((state) => state.baselineRate > 0 || state.projectedRate > 0)
        .map((state) => {
          const shareBase = Math.max(state.baselineRate > 0 ? state.baselineRate : state.seedRate, 0) / effectiveBudget;
          const utility = Math.log(Math.max(shareBase, 1e-9)) + ROLE_SOFTMAX_BETA * state.signalPp;
          return { championId: state.championId, utility };
        })
        .sort((left, right) => right.utility - left.utility || left.championId - right.championId);
      const maxUtility = scored[0]?.utility ?? 0;
      const totalWeight = scored.reduce((sum, entry) => sum + Math.exp(entry.utility - maxUtility), 0);
      for (const entry of scored) {
        const share = totalWeight > 0 ? Math.exp(entry.utility - maxUtility) / totalWeight : 0;
        rawRates.set(entry.championId, clampPresencePercent(share * effectiveBudget));
      }
    }
    for (const state of states) {
      const rates = rawByChampion.get(state.championId) ?? Object.fromEntries(DRAFT_ROLES.map((entryRole) => [entryRole.toUpperCase(), 0]));
      rates[role] = rawRates.get(state.championId) ?? 0;
      rawByChampion.set(state.championId, rates);
    }
  }

  const results = new Map<number, RolePoolProjection>();
  for (const [championId, roleRates] of rawByChampion) {
    const baseline = baselineByChampion.get(championId) ?? 0;
    const shares = roleSharesByChampion.get(championId) ?? {};
    let projectedTotal = DRAFT_ROLES.reduce((sum, role) => sum + (roleRates[role.toUpperCase()] ?? 0), 0);
    const lowerBound = Math.max(projection.minPresenceRatePercent, baseline - projection.maxDeltaPp);
    const upperBound = Math.min(projection.maxPresenceRatePercent, baseline + projection.maxDeltaPp);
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
        roleRates[key] = clampPresencePercent((roleRates[key] ?? 0) + (increasing ? -adjustment : adjustment));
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
    const finalProjectedTotal = clampPresencePercent(projectedTotal);
    let projectedPickRate = 0;
    const roleProjectedPickRates: Record<string, number> = {};
    const roleProjectedBanRates: Record<string, number> = {};
    for (const role of DRAFT_ROLES) {
      const key = role.toUpperCase();
      const rolePickRate = clampPresencePercent((roleRates[key] ?? 0)
        * (pickShareByChampionRole.get(`${championId}:${key}`) ?? 0));
      roleProjectedPickRates[key] = rolePickRate;
      roleProjectedBanRates[key] = clampPresencePercent((roleRates[key] ?? 0) - rolePickRate);
      projectedPickRate += rolePickRate;
    }
    projectedPickRate = clampPresencePercent(projectedPickRate);
    results.set(championId, {
      championId,
      baselinePresenceRate: baseline,
      projectedPresenceRate: finalProjectedTotal,
      projectedPickRate,
      projectedBanRate: Math.max(0, finalProjectedTotal - projectedPickRate),
      roleProjectedPresenceRates: roleRates,
      roleProjectedPickRates,
      roleProjectedBanRates,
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

export interface PatchPresenceOutcomeCounts {
  pickCount: number;
  banCount: number;
  weightedGames: number;
}

export interface PatchDirichletPresencePrediction {
  championId: number;
  pickRate: number;
  banRate: number;
  noneRate: number;
  presenceRate: number;
  probabilityPresenceAtLeastFivePercent: number;
  effectiveHistoryGames: number;
  coldStart: boolean;
  priorSource: 'role' | 'global';
}

export const PATCH_DIRICHLET_PRIOR_CONCENTRATION = 3;

function normalizedOutcomeRates(counts: PatchPresenceOutcomeCounts): [number, number, number] | null {
  const { pickCount, banCount, weightedGames } = counts;
  if (![pickCount, banCount, weightedGames].every(Number.isFinite)
    || pickCount < 0 || banCount < 0 || weightedGames <= 0
    || pickCount + banCount > weightedGames + 1e-8) return null;
  return [pickCount / weightedGames, banCount / weightedGames,
    Math.max(0, weightedGames - pickCount - banCount) / weightedGames];
}

function logGamma(value: number): number {
  const coefficients = [
    676.5203681218851, -1259.1392167224028, 771.3234287776531,
    -176.6150291621406, 12.507343278686905, -0.13857109526572012,
    9.984369578019572e-6, 1.5056327351493116e-7,
  ];
  if (value < 0.5) return Math.log(Math.PI) - Math.log(Math.sin(Math.PI * value)) - logGamma(1 - value);
  const shifted = value - 1;
  let sum = 0.9999999999998099;
  for (let index = 0; index < coefficients.length; index += 1) sum += coefficients[index] / (shifted + index + 1);
  const t = shifted + coefficients.length - 0.5;
  return 0.9189385332046727 + (shifted + 0.5) * Math.log(t) - t + Math.log(sum);
}

function betaContinuedFraction(a: number, b: number, x: number): number {
  const maxIterations = 120;
  const epsilon = 3e-14;
  const tiny = 1e-300;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - qab * x / qap;
  if (Math.abs(d) < tiny) d = tiny;
  d = 1 / d;
  let result = d;
  for (let iteration = 1; iteration <= maxIterations; iteration += 1) {
    const even = 2 * iteration;
    let coefficient = iteration * (b - iteration) * x / ((qam + even) * (a + even));
    d = 1 + coefficient * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + coefficient / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    result *= d * c;
    coefficient = -(a + iteration) * (qab + iteration) * x / ((a + even) * (qap + even));
    d = 1 + coefficient * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + coefficient / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const delta = d * c;
    result *= delta;
    if (Math.abs(delta - 1) < epsilon) break;
  }
  return result;
}

function regularizedIncompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const logBetaScale = logGamma(a + b) - logGamma(a) - logGamma(b)
    + a * Math.log(x) + b * Math.log1p(-x);
  const scale = Math.exp(logBetaScale);
  const result = x < (a + 1) / (a + b + 2)
    ? scale * betaContinuedFraction(a, b, x) / a
    : 1 - scale * betaContinuedFraction(b, a, 1 - x) / b;
  return Math.max(0, Math.min(1, result));
}

/** Champion-level Dirichlet-multinomial prior for backtest evaluation only. */
export function predictDirichletMultinomialPresence(
  championIds: readonly number[],
  historyCounts: ReadonlyMap<number, PatchPresenceOutcomeCounts>,
  rolesByChampion: ReadonlyMap<number, readonly string[]>,
  concentration = PATCH_DIRICHLET_PRIOR_CONCENTRATION,
): Map<number, PatchDirichletPresencePrediction> {
  const safeConcentration = Number.isFinite(concentration) && concentration > 0 ? concentration : PATCH_DIRICHLET_PRIOR_CONCENTRATION;
  const championRates = new Map<number, [number, number, number]>();
  for (const [championId, counts] of historyCounts) {
    const rates = normalizedOutcomeRates(counts);
    if (Number.isSafeInteger(championId) && championId > 0 && rates) championRates.set(championId, rates);
  }
  const meanRates = (ids: readonly number[]): [number, number, number] | null => {
    const rows = ids.flatMap((id) => championRates.has(id) ? [championRates.get(id)!] : []);
    if (!rows.length) return null;
    const sums = rows.reduce((total, rates) => [total[0] + rates[0], total[1] + rates[1], total[2] + rates[2]], [0, 0, 0]);
    return sums.map((sum) => sum / rows.length) as [number, number, number];
  };
  const historicalChampionIds = [...championRates.keys()];
  const globalPrior = meanRates(historicalChampionIds) ?? [0.1, 0.1, 0.8];
  const roleMembers = new Map<string, number[]>();
  for (const championId of historicalChampionIds) {
    for (const rawRole of rolesByChampion.get(championId) ?? []) {
      const role = normalizeDraftRole(rawRole);
      if (!role) continue;
      const members = roleMembers.get(role) ?? [];
      members.push(championId);
      roleMembers.set(role, members);
    }
  }
  const rolePriors = new Map([...roleMembers].map(([role, members]) => [role, meanRates(members)]));
  const predictions = new Map<number, PatchDirichletPresencePrediction>();
  for (const championId of [...new Set(championIds)].filter((id) => Number.isSafeInteger(id) && id > 0).sort((a, b) => a - b)) {
    const history = historyCounts.get(championId);
    const observedRates = history ? normalizedOutcomeRates(history) : null;
    const coldStart = !observedRates;
    const rolePriorsForChampion = (rolesByChampion.get(championId) ?? [])
      .flatMap((rawRole) => {
        const role = normalizeDraftRole(rawRole);
        const prior = role ? rolePriors.get(role) : null;
        return prior ? [prior] : [];
      });
    const priorRates = rolePriorsForChampion.length
      ? rolePriorsForChampion.reduce((total, rates) => [total[0] + rates[0], total[1] + rates[1], total[2] + rates[2]], [0, 0, 0])
        .map((sum) => sum / rolePriorsForChampion.length) as [number, number, number]
      : globalPrior;
    const priorSource = rolePriorsForChampion.length ? 'role' as const : 'global' as const;
    const weightedGames = observedRates ? history!.weightedGames : 0;
    const pickCount = observedRates ? history!.pickCount : 0;
    const banCount = observedRates ? history!.banCount : 0;
    const noneCount = observedRates ? Math.max(0, weightedGames - pickCount - banCount) : 0;
    const alpha = priorRates.map((rate, index) => safeConcentration * rate
      + (index === 0 ? pickCount : index === 1 ? banCount : noneCount));
    const alphaTotal = alpha.reduce((sum, value) => sum + value, 0);
    const posterior = alpha.map((value) => value / alphaTotal) as [number, number, number];
    const presenceAlpha = Math.max(1e-12, alpha[0] + alpha[1]);
    const noneAlpha = Math.max(1e-12, alpha[2]);
    predictions.set(championId, {
      championId,
      pickRate: posterior[0],
      banRate: posterior[1],
      noneRate: posterior[2],
      presenceRate: posterior[0] + posterior[1],
      probabilityPresenceAtLeastFivePercent: 1 - regularizedIncompleteBeta(0.05, presenceAlpha, noneAlpha),
      effectiveHistoryGames: weightedGames,
      coldStart,
      priorSource,
    });
  }
  return predictions;
}

function patchPresenceByChampion(games: readonly DraftScoutingGame[]): {
  gameCount: number;
  rates: Map<number, number>;
  pickRates: Map<number, number>;
  banRates: Map<number, number>;
} {
  const eligible = eligiblePatchOverviewGames(games);
  const counts = new Map<number, number>();
  const pickCounts = new Map<number, number>();
  const banCounts = new Map<number, number>();
  for (const game of eligible) {
    const picks = new Set(game.actions.filter((action) => action.type === 'pick'
      && Number.isSafeInteger(action.championId) && action.championId > 0).map((action) => action.championId));
    const bans = new Set(game.actions.filter((action) => action.type === 'ban'
      && Number.isSafeInteger(action.championId) && action.championId > 0).map((action) => action.championId));
    const seen = new Set([...picks, ...bans]);
    for (const championId of seen) counts.set(championId, (counts.get(championId) ?? 0) + 1);
    for (const championId of picks) pickCounts.set(championId, (pickCounts.get(championId) ?? 0) + 1);
    for (const championId of bans) banCounts.set(championId, (banCounts.get(championId) ?? 0) + 1);
  }
  const rates = new Map<number, number>();
  const pickRates = new Map<number, number>();
  const banRates = new Map<number, number>();
  for (const [championId, count] of counts) rates.set(championId, count / eligible.length);
  for (const [championId, count] of pickCounts) pickRates.set(championId, count / eligible.length);
  for (const [championId, count] of banCounts) banRates.set(championId, count / eligible.length);
  return { gameCount: eligible.length, rates, pickRates, banRates };
}

interface CompletePatchGame {
  game: DraftScoutingGame;
  outcomes: Map<number, 'pick' | 'ban'>;
}

interface CompletePatchSample {
  games: CompletePatchGame[];
  gameCount: number;
  countsByChampion: Map<number, { pickCount: number; banCount: number }>;
}

function completePatchGame(game: DraftScoutingGame): CompletePatchGame | null {
  const outcomes = new Map<number, 'pick' | 'ban'>();
  for (const side of ['blue', 'red'] as const) {
    for (const type of ['pick', 'ban'] as const) {
      const champions = new Set(game.actions.filter((action) => action.side === side && action.type === type
        && Number.isSafeInteger(action.championId) && action.championId > 0).map((action) => action.championId));
      if (champions.size !== 5) return null;
      for (const championId of champions) {
        if (type === 'pick' && outcomes.has(championId)) return null;
        if (type === 'ban' && outcomes.has(championId)) return null;
        outcomes.set(championId, type);
      }
    }
  }
  if (outcomes.size !== 20) return null;
  const picks = [...outcomes.values()].filter((outcome) => outcome === 'pick').length;
  const bans = [...outcomes.values()].filter((outcome) => outcome === 'ban').length;
  return picks === 10 && bans === 10 ? { game, outcomes } : null;
}

function completePatchSamples(games: readonly DraftScoutingGame[]): Map<string, CompletePatchSample> {
  const samples = new Map<string, CompletePatchSample>();
  for (const game of tierOnePatchOverviewGames(games)) {
    const patch = normalizePatchKey(game.patch);
    const complete = completePatchGame(game);
    if (!patch || !complete) continue;
    let sample = samples.get(patch);
    if (!sample) {
      sample = { games: [], gameCount: 0, countsByChampion: new Map() };
      samples.set(patch, sample);
    }
    sample.games.push(complete);
    sample.gameCount += 1;
    for (const [championId, outcome] of complete.outcomes) {
      const counts = sample.countsByChampion.get(championId) ?? { pickCount: 0, banCount: 0 };
      if (outcome === 'pick') counts.pickCount += 1;
      else counts.banCount += 1;
      sample.countsByChampion.set(championId, counts);
    }
  }
  return samples;
}

function completePatchSampleBeforeDate(sample: CompletePatchSample, cutoffTimestamp: number | null): CompletePatchSample {
  const games = sample.games.filter(({ game }) => {
    if (cutoffTimestamp === null || !game.startedAt) return true;
    const timestamp = Date.parse(game.startedAt);
    return !Number.isFinite(timestamp) || timestamp < cutoffTimestamp;
  });
  const countsByChampion = new Map<number, { pickCount: number; banCount: number }>();
  for (const completeGame of games) {
    for (const [championId, outcome] of completeGame.outcomes) {
      const counts = countsByChampion.get(championId) ?? { pickCount: 0, banCount: 0 };
      if (outcome === 'pick') counts.pickCount += 1;
      else counts.banCount += 1;
      countsByChampion.set(championId, counts);
    }
  }
  return { games, gameCount: games.length, countsByChampion };
}

/**
 * Walk-forward Ridge regression (L2 toward the prior weights) over the
 * [buff, nerf, system] impact features. Solves (XᵀX + λI)w = Xᵀy + λ·prior
 * with a small deterministic Gaussian elimination; falls back to the prior
 * when the system is singular or there is no usable row.
 */
export function solvePatchImpactRidge(
  rows: readonly PatchImpactRidgeRow[],
  prior: readonly [number, number, number],
  lambda: number = PATCH_IMPACT_RIDGE_LAMBDA,
): [number, number, number] {
  const cleanRows = rows.filter((row) => row.features.every(Number.isFinite) && Number.isFinite(row.observedShiftPp));
  if (cleanRows.length === 0) return [...prior] as [number, number, number];
  const matrix = [0, 1, 2].map(() => [0, 0, 0]);
  const rhs = [prior[0] * lambda, prior[1] * lambda, prior[2] * lambda];
  for (const row of cleanRows) {
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) matrix[i][j] += row.features[i] * row.features[j];
      rhs[i] += row.features[i] * row.observedShiftPp;
    }
  }
  for (let i = 0; i < 3; i++) matrix[i][i] += lambda;
  // Gaussian elimination with partial pivoting (3x3, deterministic).
  const aug = matrix.map((row, index) => [...row, rhs[index]]);
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let r = col + 1; r < 3; r++) {
      if (Math.abs(aug[r][col]) > Math.abs(aug[pivot][col])) pivot = r;
    }
    if (Math.abs(aug[pivot][col]) < 1e-12) return [...prior] as [number, number, number];
    [aug[col], aug[pivot]] = [aug[pivot], aug[col]];
    for (let r = col + 1; r < 3; r++) {
      const factor = aug[r][col] / aug[col][col];
      for (let c = col; c < 4; c++) aug[r][c] -= factor * aug[col][c];
    }
  }
  const weights: [number, number, number] = [prior[0], prior[1], prior[2]];
  for (let i = 2; i >= 0; i--) {
    let sum = aug[i][3];
    for (let j = i + 1; j < 3; j++) sum -= aug[i][j] * weights[j];
    weights[i] = sum / aug[i][i];
  }
  return weights.map((value, index) => Number.isFinite(value)
    ? Math.max(-MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP, Math.min(MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP, value))
    : prior[index] ?? DEFAULT_PATCH_IMPACT_ALPHA) as [number, number, number];
}

/** Fit patch-impact elasticity against untouched champions in consecutive recorded patches. */
export function fitPatchImpactCalibration(
  games: readonly DraftScoutingGame[],
  feed: PatchBalanceFeed,
  options: { cohortLeague?: string } = {},
): PatchImpactCalibration {
  const entries = normalizedFeedEntries(feed);
  const uniqueGames = tierOnePatchOverviewGames(games);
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
    const rows: PatchImpactRidgeRow[] = [];
    let pairedPatchCount = 0;
    let historicalDeltaTrainingPairs = 0;

    for (let index = 1; index < recordedPatches.length; index += 1) {
      const previousPatch = recordedPatches[index - 1];
      const currentPatch = recordedPatches[index];
      const previousEntry = entries.get(previousPatch);
      const currentEntry = entries.get(currentPatch);
      if (!previousEntry || !currentEntry) continue;
      const currentGameRows = gamesByPatch.get(currentPatch) ?? [];
      const targetDates = currentGameRows.flatMap((game) => {
        const timestamp = game.startedAt ? Date.parse(game.startedAt) : Number.NaN;
        return Number.isFinite(timestamp) ? [timestamp] : [];
      });
      const targetCutoffTimestamp = targetDates.length ? Math.min(...targetDates) : null;
      const previousGames = (gamesByPatch.get(previousPatch) ?? []).filter((game) => {
        if (targetCutoffTimestamp === null || !game.startedAt) return true;
        const timestamp = Date.parse(game.startedAt);
        return !Number.isFinite(timestamp) || timestamp < targetCutoffTimestamp;
      });
      const previous = patchPresenceByChampion(previousGames);
      const current = patchPresenceByChampion(gamesByPatch.get(currentPatch) ?? []);
      if (previous.gameCount === 0 || current.gameCount === 0) continue;
      pairedPatchCount += 1;
      if ((parsePatchKey(currentPatch)?.year ?? 0) < PATCH_SCHEMA_CONFIG.modernYearBasedStart) historicalDeltaTrainingPairs += 1;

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
        const systemFeature = (currentEntry.systemShifts ?? [])
          .filter((shift) => shift.affectedChampionIds?.includes(prior.championId))
          .reduce((sum, shift) => {
            const signed = Number.isFinite(shift.impactScore)
              ? shift.impactScore
              : shift.direction === 'system_nerf' ? -1 : 1;
            return sum + signed * patchChangeTypeWeight(shift.changeType, shift.coachTag);
          }, 0);
        const group = patchImpactGroup(prior.direction);
        rows.push({
          features: [
            group === 'buff' ? effectiveImpact : 0,
            group === 'nerf' ? effectiveImpact : 0,
            systemFeature,
          ],
          observedShiftPp,
        });
      }
    }
    return { samples, pairedPatchCount, historicalDeltaTrainingPairs, rows };
  };

  const global = collectSamples(uniqueGames);
  const requestedCohort = options.cohortLeague?.trim().toUpperCase();
  const cohortGames = requestedCohort && requestedCohort !== 'GLOBAL'
    ? uniqueGames.filter((game) => patchOverviewLeague(game.event) === requestedCohort)
    : [];
  const cohort = cohortGames.length ? collectSamples(cohortGames) : {
    samples: { buff: [], nerf: [], system_shift: [] },
    pairedPatchCount: 0,
    historicalDeltaTrainingPairs: 0,
    rows: [] as PatchImpactRidgeRow[],
  };
  const globalEmpirical = global.pairedPatchCount >= PATCH_META_MODEL_CONFIG.calibration.minimumEmpiricalTransitions;
  const cohortEmpirical = cohort.pairedPatchCount >= PATCH_META_MODEL_CONFIG.calibration.minimumEmpiricalTransitions;
  let alphaByDirection = Object.fromEntries((['buff', 'nerf', 'system_shift'] as const).map((direction) => {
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

  // Walk-forward Ridge refinement once enough paired transitions exist:
  // jointly fits buff/nerf/system weights shrunk toward the per-direction
  // priors above, so sparse histories fall back cleanly to those priors.
  let estimator: NonNullable<PatchImpactCalibration['estimator']> = empirical ? 'mean' : 'default';
  if (globalEmpirical && global.rows.length >= PATCH_META_MODEL_CONFIG.calibration.minimumRidgeRows) {
    // Ridge shrinks toward the deterministic ±7pp priors, not the sample means.
    const prior: [number, number, number] = [
      DEFAULT_PATCH_IMPACT_ALPHA,
      DEFAULT_PATCH_IMPACT_ALPHA,
      DEFAULT_PATCH_IMPACT_ALPHA,
    ];
    const ridgeGlobal = solvePatchImpactRidge(global.rows, prior);
    const directions = ['buff', 'nerf', 'system_shift'] as const;
    const ridgeCohort = cohortEmpirical && cohort.rows.length >= PATCH_META_MODEL_CONFIG.calibration.minimumRidgeRows
      ? solvePatchImpactRidge(cohort.rows, ridgeGlobal)
      : ridgeGlobal;
    alphaByDirection = Object.fromEntries(directions.map((direction, index) => {
      const cohortSamples = cohort.samples[direction];
      const blendWeight = cohortSamples.length / (cohortSamples.length + COHORT_SENSITIVITY_PRIOR_OBSERVATIONS);
      const blended = ridgeGlobal[index] * (1 - blendWeight) + ridgeCohort[index] * blendWeight;
      return [direction, Math.max(-MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP, Math.min(MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP, blended))];
    })) as PatchImpactCalibration['alphaByDirection'];
    estimator = 'ridge';
  }

  return {
    mode: empirical ? 'EMPIRICAL' : 'DEFAULT ±7pp PRIOR',
    estimator,
    ...(estimator === 'ridge' ? { ridgeLambda: PATCH_IMPACT_RIDGE_LAMBDA } : {}),
    pairedPatchCount: global.pairedPatchCount,
    historicalDeltaTrainingPairs: global.historicalDeltaTrainingPairs,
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

function averageRanks(values: readonly { id: string; value: number }[]): Map<string, number> {
  const sorted = [...values].sort((left, right) => left.value - right.value || left.id.localeCompare(right.id));
  const ranks = new Map<string, number>();
  for (let start = 0; start < sorted.length;) {
    let end = start + 1;
    while (end < sorted.length && sorted[end].value === sorted[start].value) end += 1;
    const average = (start + 1 + end) / 2;
    for (let index = start; index < end; index += 1) ranks.set(sorted[index].id, average);
    start = end;
  }
  return ranks;
}

function spearmanRankCorrelation(values: readonly { id: string; predicted: number; observed: number }[]): number | null {
  if (values.length < 2) return null;
  const predictedRanks = averageRanks(values.map(({ id, predicted }) => ({ id, value: predicted })));
  const observedRanks = averageRanks(values.map(({ id, observed }) => ({ id, value: observed })));
  const mean = (values.length + 1) / 2;
  let covariance = 0;
  let predictedVariance = 0;
  let observedVariance = 0;
  for (const { id } of values) {
    const predicted = (predictedRanks.get(id) ?? mean) - mean;
    const observed = (observedRanks.get(id) ?? mean) - mean;
    covariance += predicted * observed;
    predictedVariance += predicted ** 2;
    observedVariance += observed ** 2;
  }
  const denominator = Math.sqrt(predictedVariance * observedVariance);
  return denominator > 0 ? Math.max(-1, Math.min(1, covariance / denominator)) : null;
}

function kendallTau(values: readonly { id: string; predicted: number; observed: number }[]): number | null {
  if (values.length < 2) return null;
  let concordant = 0;
  let discordant = 0;
  let predictedTies = 0;
  let observedTies = 0;
  for (let left = 0; left < values.length; left += 1) {
    for (let right = left + 1; right < values.length; right += 1) {
      const predictedDiff = Math.sign(values[left].predicted - values[right].predicted);
      const observedDiff = Math.sign(values[left].observed - values[right].observed);
      if (predictedDiff === 0 && observedDiff === 0) continue;
      if (predictedDiff === 0) predictedTies += 1;
      else if (observedDiff === 0) observedTies += 1;
      else if (predictedDiff === observedDiff) concordant += 1;
      else discordant += 1;
    }
  }
  const denominator = Math.sqrt((concordant + discordant + predictedTies) * (concordant + discordant + observedTies));
  return denominator > 0 ? (concordant - discordant) / denominator : null;
}

function topDirectionRecall(
  values: readonly { id: string; predicted: number; observed: number }[],
  direction: 'riser' | 'faller',
): number | null {
  const sign = direction === 'riser' ? 1 : -1;
  const predicted = values.filter(({ predicted: value }) => value * sign > 0)
    .sort((left, right) => (right.predicted - left.predicted) * sign || left.id.localeCompare(right.id)).slice(0, 10);
  const observed = values.filter(({ observed: value }) => value * sign > 0)
    .sort((left, right) => (right.observed - left.observed) * sign || left.id.localeCompare(right.id)).slice(0, 10);
  if (!predicted.length || !observed.length) return null;
  const predictedIds = new Set(predicted.map(({ id }) => id));
  return observed.filter(({ id }) => predictedIds.has(id)).length / observed.length;
}

function ndcgAtTen(rows: readonly PresenceForecastObservation[]): number | null {
  if (!rows.length) return null;
  const gain = (presenceRate: number) => 2 ** (Math.max(0, Math.min(100, presenceRate)) / 100) - 1;
  const dcg = (ordered: readonly PresenceForecastObservation[]) => ordered.slice(0, 10).reduce((sum, row, index) =>
    sum + gain(row.observedPresenceRate) / Math.log2(index + 2), 0);
  const predicted = [...rows].sort((left, right) => right.predictedPresenceRate - left.predictedPresenceRate || left.id.localeCompare(right.id));
  const ideal = [...rows].sort((left, right) => right.observedPresenceRate - left.observedPresenceRate || left.id.localeCompare(right.id));
  const idealDcg = dcg(ideal);
  return idealDcg > 0 ? dcg(predicted) / idealDcg : null;
}

function topDirectionHitRate(
  values: readonly { id: string; predicted: number; observed: number }[],
  direction: 'riser' | 'faller',
): number | null {
  const sign = direction === 'riser' ? 1 : -1;
  const predicted = values.filter(({ predicted: value }) => value * sign > 0)
    .sort((left, right) => (right.predicted - left.predicted) * sign || left.id.localeCompare(right.id))
    .slice(0, 10);
  const observed = values.filter(({ observed: value }) => value * sign > 0)
    .sort((left, right) => (right.observed - left.observed) * sign || left.id.localeCompare(right.id))
    .slice(0, 10);
  if (predicted.length === 0 || observed.length === 0) return null;
  const observedIds = new Set(observed.map(({ id }) => id));
  return predicted.filter(({ id }) => observedIds.has(id)).length / predicted.length;
}

function meanAbsoluteError(errors: readonly number[]): number {
  return errors.length ? errors.reduce((sum, error) => sum + error, 0) / errors.length : 0;
}

function priorBacktestConfidenceTier(
  pairedPatchCount: number,
  errors: readonly number[],
  maxErrorPp: number,
): PatchProjectionConfidenceTier {
  const mean = meanAbsoluteError(errors);
  const maximum = errors.length ? Math.max(...errors) : 0;
  const withinBound = errors.length > 0 && maximum <= maxErrorPp;
  const confidence = PATCH_META_MODEL_CONFIG.confidence;
  if (pairedPatchCount >= confidence.high.minimumPairedPatches
    && errors.length >= confidence.high.minimumForecasts
    && mean <= confidence.high.maximumMeanAbsoluteErrorPp && withinBound) return 'High';
  if (pairedPatchCount >= confidence.medium.minimumPairedPatches
    && errors.length >= confidence.medium.minimumForecasts
    && mean <= confidence.medium.maximumMeanAbsoluteErrorPp
    && maximum <= confidence.medium.maximumAbsoluteErrorPp) return 'Medium';
  return 'Low';
}

function backtestModelMetrics(
  errors: readonly number[],
  rankRows: readonly { id: string; predicted: number; observed: number }[],
): PatchImpactBacktestModelMetrics {
  return {
    forecastCount: errors.length,
    meanAbsoluteErrorPp: meanAbsoluteError(errors),
    maxAbsoluteErrorPp: errors.length ? Math.max(...errors) : 0,
    spearmanRankCorrelation: spearmanRankCorrelation(rankRows),
    top10RiserHitRate: topDirectionHitRate(rankRows, 'riser'),
    top10FallerHitRate: topDirectionHitRate(rankRows, 'faller'),
  };
}

interface PresenceForecastObservation {
  id: string;
  historical: boolean;
  predictedPresenceRate: number;
  observedPresenceRate: number;
  predictedShiftPp: number;
  observedShiftPp: number;
  predictedThresholdProbability: number;
}

function patchPresenceForecastMetrics(rows: readonly PresenceForecastObservation[]): PatchPresenceForecastMetrics {
  const errors = rows.map(({ predictedPresenceRate, observedPresenceRate }) =>
    Math.abs(predictedPresenceRate - observedPresenceRate));
  const squaredErrors = rows.map(({ predictedPresenceRate, observedPresenceRate }) =>
    (predictedPresenceRate - observedPresenceRate) ** 2);
  const rankRows = rows.map(({ id, predictedShiftPp, observedShiftPp }) => ({
    id, predicted: predictedShiftPp, observed: observedShiftPp,
  }));
  const presenceRankRows = rows.map(({ id, predictedPresenceRate, observedPresenceRate }) => ({
    id, predicted: predictedPresenceRate, observed: observedPresenceRate,
  }));
  const reliabilityBins = new Map<number, PresenceForecastObservation[]>();
  const presenceBuckets = new Map<PatchPresenceBucketKey, PresenceForecastObservation[]>([
    ['zero', []], ['low_0_to_5', []], ['medium_5_to_20', []], ['high_over_20', []],
  ]);
  let brierTotal = 0;
  let logLossTotal = 0;
  for (const row of rows) {
    const probability = Math.max(0, Math.min(1, row.predictedThresholdProbability));
    const observed = row.observedPresenceRate >= 5 ? 1 : 0;
    const difference = probability - observed;
    brierTotal += difference * difference;
    const safeProbability = Math.max(1e-6, Math.min(1 - 1e-6, probability));
    logLossTotal -= observed * Math.log(safeProbability) + (1 - observed) * Math.log(1 - safeProbability);
    const bin = Math.min(9, Math.floor(probability * 10));
    const binRows = reliabilityBins.get(bin) ?? [];
    binRows.push(row);
    reliabilityBins.set(bin, binRows);
    const bucket: PatchPresenceBucketKey = row.observedPresenceRate === 0 ? 'zero'
      : row.observedPresenceRate < 5 ? 'low_0_to_5'
        : row.observedPresenceRate <= 20 ? 'medium_5_to_20' : 'high_over_20';
    presenceBuckets.get(bucket)?.push(row);
  }
  const bucketMetrics = Object.fromEntries([...presenceBuckets].map(([bucket, bucketRows]) => {
    const bucketErrors = bucketRows.map((row) => Math.abs(row.predictedPresenceRate - row.observedPresenceRate));
    return [bucket, {
      forecastCount: bucketRows.length,
      meanAbsoluteErrorPp: bucketRows.length ? meanAbsoluteError(bucketErrors) : null,
      meanPredictedPresencePct: bucketRows.length
        ? bucketRows.reduce((sum, row) => sum + row.predictedPresenceRate, 0) / bucketRows.length : null,
      meanObservedPresencePct: bucketRows.length
        ? bucketRows.reduce((sum, row) => sum + row.observedPresenceRate, 0) / bucketRows.length : null,
    } satisfies PatchPresenceBucketMetrics];
  })) as Record<PatchPresenceBucketKey, PatchPresenceBucketMetrics>;
  return {
    forecastCount: rows.length,
    historicalForecastCount: rows.filter(({ historical }) => historical).length,
    modernForecastCount: rows.filter(({ historical }) => !historical).length,
    meanAbsoluteErrorPp: rows.length ? meanAbsoluteError(errors) : null,
    rootMeanSquaredErrorPp: rows.length ? Math.sqrt(squaredErrors.reduce((sum, error) => sum + error, 0) / rows.length) : null,
    maxAbsoluteErrorPp: rows.length ? Math.max(...errors) : null,
    spearmanRankCorrelation: spearmanRankCorrelation(presenceRankRows),
    kendallTau: kendallTau(presenceRankRows),
    ndcgAt10: ndcgAtTen(rows),
    top10RiserHitRate: topDirectionHitRate(rankRows, 'riser'),
    top10FallerHitRate: topDirectionHitRate(rankRows, 'faller'),
    top10RiserRecall: topDirectionRecall(rankRows, 'riser'),
    top10FallerRecall: topDirectionRecall(rankRows, 'faller'),
    brierScoreAtFivePercent: rows.length ? brierTotal / rows.length : null,
    logLossAtFivePercent: rows.length ? logLossTotal / rows.length : null,
    reliabilityCurve: [...reliabilityBins.entries()].sort(([left], [right]) => left - right).map(([bin, binRows]) => ({
      lowerBound: bin / 10,
      upperBound: (bin + 1) / 10,
      forecastCount: binRows.length,
      meanPredictedProbability: binRows.reduce((sum, row) => sum + row.predictedThresholdProbability, 0) / binRows.length,
      observedRate: binRows.filter(({ observedPresenceRate }) => observedPresenceRate >= 5).length / binRows.length,
    })),
    presenceBuckets: bucketMetrics,
  };
}

function buildCompleteGameEvaluation(
  patches: readonly string[],
  gamesByPatch: ReadonlyMap<string, readonly DraftScoutingGame[]>,
  completeSamples: ReadonlyMap<string, CompletePatchSample>,
  signalForecasts: ReadonlyMap<string, { projectedPresenceRate: number; signalSupported: boolean }>,
  rolePicks: readonly PatchRolePick[],
  championIds: readonly number[] = [],
  championRoles: ReadonlyMap<number, readonly string[]> = new Map(),
): PatchCompleteGameEvaluation {
  const rolePicksByGame = new Map<string, PatchRolePick[]>();
  for (const rolePick of rolePicks) {
    const gameRows = rolePicksByGame.get(rolePick.gameId) ?? [];
    gameRows.push(rolePick);
    rolePicksByGame.set(rolePick.gameId, gameRows);
  }
  const rowsByPredictor: Record<'lastPatch' | 'rollingRecentPatches' | 'currentSignalModel' | 'dirichletMultinomial', PresenceForecastObservation[]> = {
    lastPatch: [], rollingRecentPatches: [], currentSignalModel: [], dirichletMultinomial: [],
  };
  const diagnostics: PatchCompleteGameEvaluation['diagnostics'] = [];
  let transitionCount = 0;
  let completeTargetGameCount = 0;
  let signalSupportedForecastCount = 0;
  let baselineFallbackForecastCount = 0;
  for (let targetIndex = 1; targetIndex < patches.length; targetIndex += 1) {
    const targetPatch = patches[targetIndex];
    const priorPatch = patches[targetIndex - 1];
    const targetYear = parsePatchKey(targetPatch)?.year ?? 0;
    const historical = targetYear < PATCH_SCHEMA_CONFIG.modernYearBasedStart;
    const targetRawGames = patchPresenceByChampion(gamesByPatch.get(targetPatch) ?? []).gameCount;
    const priorRawGames = patchPresenceByChampion(gamesByPatch.get(priorPatch) ?? []).gameCount;
    const targetSample = completeSamples.get(targetPatch);
    const targetDates = (gamesByPatch.get(targetPatch) ?? []).flatMap((game) => {
      const timestamp = game.startedAt ? Date.parse(game.startedAt) : Number.NaN;
      return Number.isFinite(timestamp) ? [timestamp] : [];
    });
    const targetCutoffTimestamp = targetDates.length ? Math.min(...targetDates) : null;
    const historicalPatches = patches.slice(0, targetIndex).filter((candidate) => {
      const year = parsePatchKey(candidate)?.year ?? 0;
      return historical ? year < PATCH_SCHEMA_CONFIG.modernYearBasedStart
        : year >= PATCH_SCHEMA_CONFIG.modernYearBasedStart;
    });
    const rawReferenceRecords = historicalPatches.flatMap((patch) => {
      const sample = completeSamples.get(patch);
      return sample?.gameCount ? [{ patch, sample }] : [];
    });
    const datedReferenceRecords = rawReferenceRecords.map(({ patch, sample }) => ({
      patch,
      sample: completePatchSampleBeforeDate(sample, targetCutoffTimestamp),
    }));
    const futureDatedPriorGamesExcluded = rawReferenceRecords.reduce((sum, record, index) =>
      sum + record.sample.gameCount - datedReferenceRecords[index].sample.gameCount, 0);
    const referenceRecords = datedReferenceRecords.filter(({ sample }) => sample.gameCount > 0)
      .slice(-PATCH_META_MODEL_CONFIG.baseline.referencePatchCount);
    const lastReferenceRecord = referenceRecords[referenceRecords.length - 1];
    const priorDates = referenceRecords.flatMap(({ sample }) => sample.games.flatMap(({ game }) => {
      const timestamp = game.startedAt ? Date.parse(game.startedAt) : Number.NaN;
      return Number.isFinite(timestamp) ? [timestamp] : [];
    }));
    const lastFeatureTimestamp = priorDates.length ? Math.max(...priorDates) : null;
    const dateOrderValid = targetCutoffTimestamp === null || lastFeatureTimestamp === null
      ? null
      : lastFeatureTimestamp < targetCutoffTimestamp;
    const rejectionReasons: string[] = [];
    if (historical) rejectionReasons.push('historical-transition-not-used-for-modern-forecast-ranking');
    if (!targetSample?.gameCount) rejectionReasons.push('target-has-no-complete-games');
    if (!referenceRecords.length) rejectionReasons.push('no-complete-prior-patch-games-before-target-cutoff');
    const targetWithinProductionTenGameWindow = targetRawGames <= PATCH_META_MODEL_CONFIG.baseline.maxTargetGames;
    const eligible = !historical && Boolean(targetSample?.gameCount) && referenceRecords.length > 0;
    diagnostics.push({
      baselinePatch: lastReferenceRecord?.patch ?? priorPatch,
      targetPatch,
      baselineGames: priorRawGames,
      targetGames: targetRawGames,
      completeBaselineGames: lastReferenceRecord?.sample.gameCount ?? 0,
      completeTargetGames: targetSample?.gameCount ?? 0,
      rejected: !eligible,
      rejectionReasons,
      targetWithinProductionTenGameWindow,
      featureCutoff: targetPatch,
      featureCutoffDate: targetCutoffTimestamp === null ? null : new Date(targetCutoffTimestamp).toISOString(),
      lastFeatureGameDate: lastFeatureTimestamp === null ? null : new Date(lastFeatureTimestamp).toISOString(),
      dateOrderValid,
      rawDateOrderValid: targetCutoffTimestamp === null ? null : futureDatedPriorGamesExcluded === 0,
      futureDatedPriorGamesExcluded,
    });
    if (!eligible || !targetSample) continue;

    transitionCount += 1;
    completeTargetGameCount += targetSample.gameCount;
    const referenceWeights = referenceRecords.map((_record, index) =>
      PATCH_BASELINE_RECENCY_DECAY ** (referenceRecords.length - index - 1));
    const referenceWeightTotal = referenceWeights.reduce((sum, weight) => sum + weight, 0);
    const weightedGameTotals = new Map<number, number>();
    const weightedCounts = new Map<number, { pickCount: number; banCount: number }>();
    const roleSetByChampion = new Map<number, Set<string>>([...championRoles].map(([championId, roles]) => [
      championId,
      new Set(roles.flatMap((rawRole) => {
        const role = normalizeDraftRole(rawRole);
        return role ? [role] : [];
      })),
    ]));
    const referenceGameWeights = new Map<string, number>();
    const referenceChampionIds = new Set<number>();
    referenceRecords.forEach(({ sample }, patchIndex) => {
      for (const completeGame of sample.games) {
        const weight = referenceWeights[patchIndex];
        referenceGameWeights.set(completeGame.game.gameId, weight);
        for (const championId of completeGame.outcomes.keys()) referenceChampionIds.add(championId);
      }
    });
    for (const [gameId, weight] of referenceGameWeights) {
      for (const championId of referenceChampionIds) weightedGameTotals.set(championId,
        (weightedGameTotals.get(championId) ?? 0) + weight);
      for (const rolePick of rolePicksByGame.get(gameId) ?? []) {
        const role = normalizeDraftRole(rolePick.role);
        if (!role) continue;
        const roles = roleSetByChampion.get(rolePick.championId) ?? new Set<string>();
        roles.add(role);
        roleSetByChampion.set(rolePick.championId, roles);
      }
    }
    for (let referenceIndex = 0; referenceIndex < referenceRecords.length; referenceIndex += 1) {
      const { sample } = referenceRecords[referenceIndex];
      const weight = referenceWeights[referenceIndex];
      for (const completeGame of sample.games) {
        for (const [championId, outcome] of completeGame.outcomes) {
          const counts = weightedCounts.get(championId) ?? { pickCount: 0, banCount: 0 };
          if (outcome === 'pick') counts.pickCount += weight;
          else counts.banCount += weight;
          weightedCounts.set(championId, counts);
        }
      }
    }
    const historyCounts = new Map<number, PatchPresenceOutcomeCounts>();
    for (const championId of referenceChampionIds) {
      const counts = weightedCounts.get(championId) ?? { pickCount: 0, banCount: 0 };
      historyCounts.set(championId, {
        ...counts,
        weightedGames: weightedGameTotals.get(championId) ?? 0,
      });
    }
    const targetChampionIds = [...targetSample.countsByChampion.keys()];
    const candidateChampionIds = [...new Set([...championIds, ...targetChampionIds, ...referenceChampionIds])];
    const roleArrays = new Map([...roleSetByChampion].map(([championId, roles]) => [championId, [...roles]]));
    const dirichletPredictions = predictDirichletMultinomialPresence(candidateChampionIds, historyCounts, roleArrays);
    const lastSample = referenceRecords[referenceRecords.length - 1].sample;
    const lastPresenceRate = (championId: number) => {
      const counts = lastSample.countsByChampion.get(championId);
      return counts ? (counts.pickCount + counts.banCount) / lastSample.gameCount * 100 : 0;
    };
    const rollingPresenceRate = (championId: number) => referenceRecords.reduce((sum, record, index) => {
      const counts = record.sample.countsByChampion.get(championId);
      const rate = counts ? (counts.pickCount + counts.banCount) / record.sample.gameCount * 100 : 0;
      return sum + rate * referenceWeights[index];
    }, 0) / referenceWeightTotal;
    const rollingThresholdProbability = (championId: number) => referenceRecords.reduce((sum, record, index) => {
      const counts = record.sample.countsByChampion.get(championId);
      const rate = counts ? (counts.pickCount + counts.banCount) / record.sample.gameCount * 100 : 0;
      return sum + (rate >= 5 ? referenceWeights[index] : 0);
    }, 0) / referenceWeightTotal;
    for (const championId of candidateChampionIds) {
      const targetCounts = targetSample.countsByChampion.get(championId);
      const observedPresenceRate = targetCounts
        ? (targetCounts.pickCount + targetCounts.banCount) / targetSample.gameCount * 100 : 0;
      const historicalLastRate = lastPresenceRate(championId);
      const historicalRollingRate = rollingPresenceRate(championId);
      const signal = signalForecasts.get(`${targetPatch}:${championId}`);
      if (signal?.signalSupported) signalSupportedForecastCount += 1;
      else baselineFallbackForecastCount += 1;
      const historicalRollingProbability = rollingThresholdProbability(championId);
      const featureRow = buildPatchBacktestFeatureRow(targetPatch, [
        {
          name: 'historical-presence',
          asOfPatch: referenceRecords[referenceRecords.length - 1].patch,
          asOfDate: lastFeatureTimestamp === null ? null : new Date(lastFeatureTimestamp).toISOString(),
          values: {
            lastPatchRate: historicalLastRate,
            rollingRate: historicalRollingRate,
            rollingThresholdProbability: historicalRollingProbability,
          },
        },
        ...(signal ? [{
          name: 'patch-signal',
          asOfPatch: targetPatch,
          asOfDate: targetCutoffTimestamp === null ? null : new Date(targetCutoffTimestamp).toISOString(),
          values: { projectedPresenceRate: signal.projectedPresenceRate, supported: signal.signalSupported ? 1 : 0 },
        }] : []),
      ], targetCutoffTimestamp === null ? null : new Date(targetCutoffTimestamp).toISOString());
      const lastRate = featureRow.values['historical-presence.lastPatchRate'] ?? 0;
      const rollingRate = featureRow.values['historical-presence.rollingRate'] ?? 0;
      const rollingProbability = featureRow.values['historical-presence.rollingThresholdProbability'] ?? 0;
      const signalRate = signal?.signalSupported
        ? featureRow.values['patch-signal.projectedPresenceRate'] ?? rollingRate
        : rollingRate;
      const prediction = dirichletPredictions.get(championId);
      const makeObservation = (predictedPresenceRate: number, predictedThresholdProbability: number): PresenceForecastObservation => ({
        id: `${targetPatch}:${championId}`,
        historical: false,
        predictedPresenceRate: Math.max(0, Math.min(100, predictedPresenceRate)),
        observedPresenceRate,
        predictedShiftPp: predictedPresenceRate - lastRate,
        observedShiftPp: observedPresenceRate - lastRate,
        predictedThresholdProbability: Math.max(0, Math.min(1, predictedThresholdProbability)),
      });
      rowsByPredictor.lastPatch.push(makeObservation(lastRate, lastRate >= 5 ? 1 : 0));
      rowsByPredictor.rollingRecentPatches.push(makeObservation(rollingRate, rollingProbability));
      rowsByPredictor.currentSignalModel.push(makeObservation(signalRate,
        rollingProbability + (signalRate - rollingRate) / 100));
      rowsByPredictor.dirichletMultinomial.push(makeObservation(
        (prediction?.presenceRate ?? 0) * 100,
        prediction?.probabilityPresenceAtLeastFivePercent ?? 0,
      ));
    }
  }
  return {
    status: transitionCount ? 'scored' : 'insufficient-transitions',
    targetDefinition: 'Tier 1 complete drafts only: exactly 5 unique picks and 5 unique bans per side, with 20 distinct champions; modern 2025+ forecast targets.',
    transitionCount,
    completeTargetGameCount,
    signalSupportedForecastCount,
    baselineFallbackForecastCount,
    productionTargetEligibilityApplied: false,
    predictors: {
      lastPatch: patchPresenceForecastMetrics(rowsByPredictor.lastPatch),
      rollingRecentPatches: patchPresenceForecastMetrics(rowsByPredictor.rollingRecentPatches),
      currentSignalModel: patchPresenceForecastMetrics(rowsByPredictor.currentSignalModel),
      dirichletMultinomial: patchPresenceForecastMetrics(rowsByPredictor.dirichletMultinomial),
    },
    diagnostics,
  };
}

/** Evaluate forward Tier 1 patch changes using calibration fitted only on earlier patch transitions. */
export function runPatchImpactWalkForwardBacktest(
  games: readonly DraftScoutingGame[],
  feed: PatchBalanceFeed,
  options: {
    cohortLeague?: string;
    maxErrorPp?: number;
    rolePicks?: readonly PatchRolePick[];
    championIds?: readonly number[];
    championRoles?: ReadonlyMap<number, readonly string[]>;
  } = {},
): PatchImpactWalkForwardBacktest {
  const entries = normalizedFeedEntries(feed);
  const allGames = tierOnePatchOverviewGames(games);
  const uniqueGames = allGames
    .filter((game) => !options.cohortLeague || options.cohortLeague.toUpperCase() === 'GLOBAL'
      || patchOverviewLeague(game.event) === options.cohortLeague.toUpperCase());
  const completeSamples = completePatchSamples(uniqueGames);
  const gamesByPatch = new Map<string, DraftScoutingGame[]>();
  for (const game of uniqueGames) {
    const patch = normalizePatchKey(game.patch);
    if (!patch) continue;
    const patchGames = gamesByPatch.get(patch) ?? [];
    patchGames.push(game);
    gamesByPatch.set(patch, patchGames);
  }
  const patches = [...gamesByPatch.keys()].sort(comparePatchChronology);
  const forecastPatches = patches.filter((patch) =>
    (parsePatchKey(patch)?.year ?? 0) >= PATCH_SCHEMA_CONFIG.modernYearBasedStart);
  const absoluteErrors: number[] = [];
  const heuristicAbsoluteErrors: number[] = [];
  const rankRows: Array<{ id: string; predicted: number; observed: number }> = [];
  const heuristicRankRows: Array<{ id: string; predicted: number; observed: number }> = [];
  const tierAccumulators: Record<PatchProjectionConfidenceTier, {
    errors: number[];
    rankRows: Array<{ id: string; predicted: number; observed: number }>;
  }> = {
    High: { errors: [], rankRows: [] },
    Medium: { errors: [], rankRows: [] },
    Low: { errors: [], rankRows: [] },
  };
  type AblationStageKey = typeof PATCH_IMPACT_ABLATION_STAGES[number]['key'];
  const ablationAccumulators = Object.fromEntries(PATCH_IMPACT_ABLATION_STAGES.map(({ key }) => [key, {
    errors: [] as number[],
    rankRows: [] as Array<{ id: string; predicted: number; observed: number }>,
  }])) as Record<AblationStageKey, {
    errors: number[];
    rankRows: Array<{ id: string; predicted: number; observed: number }>;
  }>;
  const ablationEvidenceCounts = Object.fromEntries(PATCH_IMPACT_ABLATION_STAGES.map(({ key }) => [key, {
    transitions: 0,
    forecasts: 0,
  }])) as Record<AblationStageKey, { transitions: number; forecasts: number }>;
  const baselineErrorByObservation = new Map<string, number>();
  const maxErrorPp = Math.max(0, options.maxErrorPp ?? MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP);
  let pairedPatchCount = 0;
  let scoredTransitions = 0;
  let historicalDeltaTrainingPairs = 0;
  const transitionDiagnostics: PatchImpactTransitionDiagnostic[] = [];
  const currentSignalForecasts = new Map<string, { projectedPresenceRate: number; signalSupported: boolean }>();

  for (let index = 1; index < forecastPatches.length; index += 1) {
    const currentPatch = forecastPatches[index];
    const previousPatch = forecastPatches[index - 1];
    const currentEntry = entries.get(currentPatch);
    const current = patchPresenceByChampion(gamesByPatch.get(currentPatch) ?? []);
    const targetDates = (gamesByPatch.get(currentPatch) ?? []).flatMap((game) => {
      const timestamp = game.startedAt ? Date.parse(game.startedAt) : Number.NaN;
      return Number.isFinite(timestamp) ? [timestamp] : [];
    });
    const targetCutoffTimestamp = targetDates.length ? Math.min(...targetDates) : null;
    const isBeforeTargetCutoff = (game: DraftScoutingGame) => {
      if (targetCutoffTimestamp === null || !game.startedAt) return true;
      const timestamp = Date.parse(game.startedAt);
      return !Number.isFinite(timestamp) || timestamp < targetCutoffTimestamp;
    };
    const allPriorGames = allGames.filter((game) => {
      const gamePatch = normalizePatchKey(game.patch);
      return gamePatch && comparePatchChronology(gamePatch, currentPatch) < 0;
    });
    const futureDatedPriorGamesExcluded = allPriorGames.filter((game) => !isBeforeTargetCutoff(game)).length;
    const earlierGames = allPriorGames.filter(isBeforeTargetCutoff);
    const referencePatches = forecastPatches.slice(0, index).filter((candidate) =>
      (gamesByPatch.get(candidate) ?? []).some(isBeforeTargetCutoff))
      .slice(-PATCH_META_MODEL_CONFIG.baseline.referencePatchCount);
    const referenceRecords = referencePatches.map((patch) => {
      const referenceGames = eligiblePatchOverviewGames((gamesByPatch.get(patch) ?? []).filter(isBeforeTargetCutoff));
      return { patch, games: referenceGames, counts: patchPresenceByChampion(referenceGames) };
    }).filter(({ games: referenceGames }) => referenceGames.length > 0);
    const lastFeatureDates = referenceRecords.flatMap(({ games }) => games.flatMap((game) => {
      const timestamp = game.startedAt ? Date.parse(game.startedAt) : Number.NaN;
      return Number.isFinite(timestamp) ? [timestamp] : [];
    }));
    const lastFeatureTimestamp = lastFeatureDates.length ? Math.max(...lastFeatureDates) : null;
    const dateOrderValid = targetCutoffTimestamp === null || lastFeatureTimestamp === null
      ? null : lastFeatureTimestamp < targetCutoffTimestamp;
    if (current.gameCount === 0) {
      transitionDiagnostics.push({
        previousPatch,
        targetPatch: currentPatch,
        era: 'modern',
        previousGames: patchPresenceByChampion(gamesByPatch.get(previousPatch) ?? []).gameCount,
        targetGames: 0,
        referencePatches: [],
        targetHasBalanceFeedEntry: entries.has(currentPatch),
        projectionWindowBalanceFeedPatches: [],
        baselineStatus: 'unavailable',
        signalModelStatus: 'unavailable',
        rejectionReasons: ['target-has-no-eligible-complete-games'],
        targetWithinProductionTenGameWindow: true,
        productionProjectionEligibilityApplied: false,
        featureCutoff: currentPatch,
        featureCutoffDate: targetCutoffTimestamp === null ? null : new Date(targetCutoffTimestamp).toISOString(),
        lastFeatureGameDate: lastFeatureTimestamp === null ? null : new Date(lastFeatureTimestamp).toISOString(),
        dateOrderValid,
        rawDateOrderValid: targetCutoffTimestamp === null ? null : futureDatedPriorGamesExcluded === 0,
        futureDatedPriorGamesExcluded,
      });
      continue;
    }
    const priorMaxErrorPp = absoluteErrors.length ? Math.max(...absoluteErrors) : 0;
    const priorTier = priorBacktestConfidenceTier(pairedPatchCount, absoluteErrors, maxErrorPp);
    const priorBacktestEvidence = {
      confidenceTier: priorTier,
      forecastCount: absoluteErrors.length,
      withinErrorBound: absoluteErrors.length > 0 && priorMaxErrorPp <= maxErrorPp,
    };
    const calibration = fitPatchImpactCalibration(earlierGames, feed, options.cohortLeague ? { cohortLeague: options.cohortLeague } : {});
    historicalDeltaTrainingPairs += calibration.historicalDeltaTrainingPairs;
    if (referenceRecords.length === 0) {
      transitionDiagnostics.push({
        previousPatch,
        targetPatch: currentPatch,
        era: 'modern',
        previousGames: patchPresenceByChampion(gamesByPatch.get(previousPatch) ?? []).gameCount,
        targetGames: current.gameCount,
        referencePatches,
        targetHasBalanceFeedEntry: entries.has(currentPatch),
        projectionWindowBalanceFeedPatches: [],
        baselineStatus: 'unavailable',
        signalModelStatus: 'unavailable',
        rejectionReasons: ['no-eligible-prior-patch-games-before-target-cutoff'],
        targetWithinProductionTenGameWindow: current.gameCount <= PATCH_META_MODEL_CONFIG.baseline.maxTargetGames,
        productionProjectionEligibilityApplied: false,
        featureCutoff: currentPatch,
        featureCutoffDate: targetCutoffTimestamp === null ? null : new Date(targetCutoffTimestamp).toISOString(),
        lastFeatureGameDate: lastFeatureTimestamp === null ? null : new Date(lastFeatureTimestamp).toISOString(),
        dateOrderValid,
        rawDateOrderValid: targetCutoffTimestamp === null ? null : futureDatedPriorGamesExcluded === 0,
        futureDatedPriorGamesExcluded,
      });
      continue;
    }
    pairedPatchCount += 1;
    const referenceWeights = referenceRecords.map((_record, referenceIndex) =>
      PATCH_BASELINE_RECENCY_DECAY ** (referenceRecords.length - referenceIndex - 1));
    const referenceWeightTotal = referenceWeights.reduce((sum, weight) => sum + weight, 0);
    const baselineRates = new Map<number, number>();
    const baselinePickRates = new Map<number, number>();
    const baselineBanRates = new Map<number, number>();
    for (const championId of new Set(referenceRecords.flatMap(({ counts }) => [...counts.rates.keys()]))) {
      const weightedPresence = referenceRecords.reduce((sum, record, referenceIndex) =>
        sum + (record.counts.rates.get(championId) ?? 0) * referenceWeights[referenceIndex], 0) / referenceWeightTotal;
      const weightedPicks = referenceRecords.reduce((sum, record, referenceIndex) =>
        sum + (record.counts.pickRates.get(championId) ?? 0) * referenceWeights[referenceIndex], 0) / referenceWeightTotal;
      const weightedBans = referenceRecords.reduce((sum, record, referenceIndex) =>
        sum + (record.counts.banRates.get(championId) ?? 0) * referenceWeights[referenceIndex], 0) / referenceWeightTotal;
      if (Number.isFinite(weightedPresence)) baselineRates.set(championId, weightedPresence);
      if (Number.isFinite(weightedPicks)) baselinePickRates.set(championId, weightedPicks);
      if (Number.isFinite(weightedBans)) baselineBanRates.set(championId, weightedBans);
    }
    const referenceGames = eligiblePatchOverviewGames(referenceRecords.flatMap(({ games: referenceGames }) => referenceGames));
    const baselineGameCount = referenceRecords.reduce((sum, record) => sum + record.games.length, 0);
    const directNotePatches = [...entries.keys()]
      .filter((feedPatch) => comparePatchChronology(feedPatch, referencePatches[0]) > 0
        && comparePatchChronology(feedPatch, currentPatch) <= 0)
      .sort(comparePatchChronology);
    const directNotesByChampion = new Map<number, PatchBalanceFeed[string]['champions'][number]>();
    const directBuffChampions = new Set<number>();
    const changed = new Set<number>();
    for (const feedPatch of directNotePatches) {
      const entry = entries.get(feedPatch);
      for (const champion of entry?.champions ?? []) {
        directNotesByChampion.set(champion.championId, champion);
        changed.add(champion.championId);
        if (champion.direction === 'buff') directBuffChampions.add(champion.championId);
      }
      for (const shift of entry?.systemShifts ?? []) {
        for (const championId of shift.affectedChampionIds ?? []) changed.add(championId);
      }
    }
    const directImpactPpByChampion = new Map<number, number>();
    const systemExposureByChampion = new Map<number, { deltaPp: number }>();
    for (const championId of new Set([...directNotesByChampion.keys(), ...changed])) {
      const directTotal = referenceRecords.reduce((sum, record, referenceIndex) =>
        sum + calculateCumulativePatchAdjustment(feed, calibration, record.patch, currentPatch, championId).deltaPp
          * referenceWeights[referenceIndex], 0) / referenceWeightTotal;
      if (Number.isFinite(directTotal) && directTotal !== 0) directImpactPpByChampion.set(championId, directTotal);
    }
    for (const [referenceIndex, reference] of referenceRecords.entries()) {
      const referenceWeight = referenceWeights[referenceIndex] / referenceWeightTotal;
      const gamesThroughReference = eligiblePatchOverviewGames(earlierGames.filter((game) =>
        comparePatchChronology(normalizePatchKey(game.patch), reference.patch) <= 0));
      const itemPatchesThroughReference = referencePatches.filter((candidate) =>
        comparePatchChronology(candidate, reference.patch) <= 0
        && gamesThroughReference.some((game) => normalizePatchKey(game.patch) === candidate
          && game.source === 'grid' && (game.itemParticipants ?? []).some((participant) => participant.hasItemData)));
      const referenceItemRates = buildPatchItemBuildRates(gamesThroughReference, itemPatchesThroughReference);
      const exposure = calculateCumulativeSystemExposure(feed, calibration, reference.patch, currentPatch,
        buildPatchExposureEvidence(gamesThroughReference, options.rolePicks ?? [], referenceItemRates));
      for (const [championId, projection] of exposure) {
        const total = systemExposureByChampion.get(championId) ?? { deltaPp: 0 };
        total.deltaPp += projection.deltaPp * referenceWeight;
        systemExposureByChampion.set(championId, total);
        changed.add(championId);
      }
    }
    const adjustmentPpByChampion = new Map<number, number>();
    for (const championId of new Set([...directImpactPpByChampion.keys(), ...systemExposureByChampion.keys()])) {
      adjustmentPpByChampion.set(championId,
        (directImpactPpByChampion.get(championId) ?? 0) + (systemExposureByChampion.get(championId)?.deltaPp ?? 0));
    }
    const matchupRipples = projectPatchMatchupRipples(referenceGames, options.rolePicks ?? [], adjustmentPpByChampion);
    const synergyRipples = projectPatchSynergyRipples(
      referenceGames, options.rolePicks ?? [], adjustmentPpByChampion, directBuffChampions,
    );
    const transitionEvidence = {
      direct: directNotesByChampion.size > 0,
      systemItem: systemExposureByChampion.size > 0,
      counterSynergy: matchupRipples.size > 0 || synergyRipples.size > 0,
    };
    for (const [stage, hasEvidence] of Object.entries(transitionEvidence) as Array<[AblationStageKey, boolean]>) {
      if (hasEvidence) ablationEvidenceCounts[stage].transitions += 1;
    }
    const controlIds = new Set([...baselineRates.keys(), ...current.rates.keys()]);
    const controls = [...controlIds]
      .filter((championId) => !changed.has(championId))
      .map((championId) => (current.rates.get(championId) ?? 0) - (baselineRates.get(championId) ?? 0));
    const controlShift = controls.length ? controls.reduce((sum, shift) => sum + shift, 0) / controls.length : 0;

    const candidates = new Set([
      ...baselineRates.keys(),
      ...current.rates.keys(),
      ...directNotesByChampion.keys(),
      ...systemExposureByChampion.keys(),
      ...matchupRipples.keys(),
      ...synergyRipples.keys(),
    ]);
    const signalForecastStart = absoluteErrors.length;
    const roleCountsByChampion = new Map<number, Map<string, number>>();
    const roleOccurrences = new Set<string>();
    const referenceGameIds = new Set(referenceGames.map(({ gameId }) => gameId));
    const roleWeightByGameId = new Map(referenceGames.map((game) => {
      const patchIndex = referenceRecords.findIndex((record) => record.patch === normalizePatchKey(game.patch));
      const weight = patchIndex < 0 ? 0 : ROLE_HISTORY_PATCH_RECENCY_DECAY ** (referenceRecords.length - patchIndex - 1);
      return [game.gameId, weight] as const;
    }));
    for (const pick of options.rolePicks ?? []) {
      const role = normalizeDraftRole(pick.role);
      if (!role || !referenceGameIds.has(pick.gameId)
        || !Number.isSafeInteger(pick.championId) || pick.championId <= 0) continue;
      const occurrence = `${pick.gameId}\u0000${pick.teamId}\u0000${pick.championId}\u0000${role}`;
      if (roleOccurrences.has(occurrence)) continue;
      roleOccurrences.add(occurrence);
      const roles = roleCountsByChampion.get(pick.championId) ?? new Map<string, number>();
      roles.set(role, (roles.get(role) ?? 0) + (roleWeightByGameId.get(pick.gameId) ?? 0));
      roleCountsByChampion.set(pick.championId, roles);
    }
    const rolePoolInputs: RolePoolProjectionInput[] = [];
    for (const championId of candidates) {
      const directImpact = directImpactPpByChampion.get(championId) ?? 0;
      const systemImpact = systemExposureByChampion.get(championId)?.deltaPp ?? 0;
      const matchupImpact = matchupRipples.get(championId)?.deltaPp ?? 0;
      const synergyImpact = synergyRipples.get(championId)?.deltaPp ?? 0;
      const rippleImpact = combinePatchDraftRipples(matchupImpact, synergyImpact);
      const signal = directImpact + systemImpact + rippleImpact;
      const roleCounts = roleCountsByChampion.get(championId);
      const roleCountTotal = roleCounts ? [...roleCounts.values()].reduce((sum, count) => sum + count, 0) : 0;
      if (!roleCounts || roleCountTotal === 0) continue;
      rolePoolInputs.push({
        championId,
        baselinePresenceRate: (baselineRates.get(championId) ?? 0) * 100,
        baselinePickRate: (baselinePickRates.get(championId) ?? 0) * 100,
        baselineBanRate: (baselineBanRates.get(championId) ?? 0) * 100,
        roleShares: Object.fromEntries([...roleCounts].map(([role, count]) => [role.toUpperCase(), count / roleCountTotal])),
        rolePickGames: Object.fromEntries(roleCounts),
        patchAdjustmentPp: signal,
        directBuff: directBuffChampions.has(championId),
        seedEligible: directBuffChampions.has(championId) || Math.abs(systemImpact) >= 2,
      });
    }
    const rolePoolProjection = projectRolePoolPresence(rolePoolInputs);
    if (options.rolePicks !== undefined && rolePoolInputs.length > 0) {
      ablationEvidenceCounts.roleSoftmax.transitions += 1;
    }
    const sortedCandidates = [...candidates].sort((left, right) => left - right);
    for (const championId of sortedCandidates) {
      const baselinePresenceRate = (baselineRates.get(championId) ?? 0) * 100;
      const priorRate = baselinePresenceRate;
      const direct = directNotesByChampion.get(championId);
      const directImpact = directImpactPpByChampion.get(championId) ?? 0;
      const systemImpact = systemExposureByChampion.get(championId)?.deltaPp ?? 0;
      const matchupImpact = matchupRipples.get(championId)?.deltaPp ?? 0;
      const synergyImpact = synergyRipples.get(championId)?.deltaPp ?? 0;
      const rippleImpact = combinePatchDraftRipples(matchupImpact, synergyImpact);
      const directRate = applyLogitPatchAdjustment(priorRate, directImpact,
        Boolean(directBuffChampions.has(championId) && directImpact > 0));
      const systemRate = applyLogitPatchAdjustment(priorRate, directImpact + systemImpact,
        Boolean(directBuffChampions.has(championId) && directImpact > 0));
      const rippleRate = applyLogitPatchAdjustment(priorRate, directImpact + systemImpact + rippleImpact,
        Boolean(directBuffChampions.has(championId) && directImpact > 0));
      const roleProjection = rolePoolProjection.get(championId);
      const roleRate = roleProjection?.projectedPresenceRate ?? rippleRate;
      const observedShift = ((current.rates.get(championId) ?? 0) - (baselineRates.get(championId) ?? 0) - controlShift) * 100;
      const directShift = directRate - priorRate;
      const systemShift = systemRate - priorRate;
      const rippleShift = rippleRate - priorRate;
      const roleShift = roleRate - priorRate;
      const heuristicImpact = ((Number.isFinite(direct?.impactScore) ? direct?.impactScore ?? 0 : 0)
        + (currentEntry?.systemShifts ?? []).filter((shift) => shift.affectedChampionIds?.includes(championId))
          .reduce((sum, shift) => sum + (Number.isFinite(shift.impactScore)
            ? shift.impactScore * patchChangeTypeWeight(shift.changeType, shift.coachTag) : 0), 0)) * DEFAULT_PATCH_IMPACT_ALPHA;
      const heuristicRate = applyLogitPatchAdjustment(priorRate, heuristicImpact,
        Boolean(directBuffChampions.has(championId) && heuristicImpact > 0));
      const heuristicShift = heuristicRate - priorRate;
      const hasProjectionSignal = Boolean(direct || systemImpact !== 0 || rippleImpact !== 0);
      currentSignalForecasts.set(`${currentPatch}:${championId}`, {
        projectedPresenceRate: Math.max(0, Math.min(100, roleRate)),
        signalSupported: hasProjectionSignal,
      });
      const stageScores: Array<[AblationStageKey, number, boolean]> = [
        ['baseline', 0, true],
        ['direct', directShift, true],
        ['systemItem', systemShift, true],
        ['counterSynergy', rippleShift, true],
        ['roleSoftmax', roleShift, Boolean(roleProjection)],
      ];
      for (const [stage, predictedShift, available] of stageScores) {
        if (!available) continue;
        const error = Math.abs(predictedShift - observedShift);
        const observationId = `${currentPatch}:${championId}`;
        ablationAccumulators[stage].errors.push(error);
        ablationAccumulators[stage].rankRows.push({
          id: observationId, predicted: predictedShift, observed: observedShift,
        });
        if (stage === 'baseline') baselineErrorByObservation.set(observationId, error);
        const hasStageEvidence = stage === 'direct' ? Boolean(direct)
          : stage === 'systemItem' ? systemImpact !== 0
            : stage === 'counterSynergy' ? rippleImpact !== 0
              : stage === 'roleSoftmax' ? Boolean(roleProjection) : false;
        if (hasStageEvidence) ablationEvidenceCounts[stage].forecasts += 1;
      }
      if (hasProjectionSignal) {
        const finalShift = rolePoolProjection.size ? roleShift : rippleShift;
        const error = Math.abs(finalShift - observedShift);
        absoluteErrors.push(error);
        heuristicAbsoluteErrors.push(Math.abs(heuristicShift - observedShift));
        const tier = getPatchProjectionConfidenceTier(priorBacktestEvidence, baselineGameCount, true, {
          signalType: direct ? 'direct' : 'indirect',
          impactMagnitudePp: Math.abs(directImpact + systemImpact + rippleImpact),
        });
        tierAccumulators[tier].errors.push(error);
        tierAccumulators[tier].rankRows.push({ id: `${currentPatch}:${championId}`, predicted: finalShift, observed: observedShift });
      }
      const finalShift = rolePoolProjection.size ? roleShift : rippleShift;
      rankRows.push({ id: `${currentPatch}:${championId}`, predicted: finalShift, observed: observedShift });
      heuristicRankRows.push({ id: `${currentPatch}:${championId}`, predicted: heuristicShift, observed: observedShift });
    }
    const projectionWindowBalanceFeedPatches = [...entries.keys()]
      .filter((feedPatch) => comparePatchChronology(feedPatch, referenceRecords[0].patch) > 0
        && comparePatchChronology(feedPatch, currentPatch) <= 0)
      .sort(comparePatchChronology);
    const signalForecastCount = absoluteErrors.length - signalForecastStart;
    const rejectionReasons = [] as string[];
    if (!entries.has(currentPatch)) rejectionReasons.push('no-balance-feed-entry-on-target-patch');
    if (projectionWindowBalanceFeedPatches.length === 0) rejectionReasons.push('no-balance-feed-entry-in-projection-window');
    if (signalForecastCount === 0) rejectionReasons.push('no-eligible-patch-signal-forecasts');
    transitionDiagnostics.push({
      previousPatch,
      targetPatch: currentPatch,
      era: 'modern',
      previousGames: patchPresenceByChampion(gamesByPatch.get(previousPatch) ?? []).gameCount,
      targetGames: current.gameCount,
      referencePatches,
      targetHasBalanceFeedEntry: entries.has(currentPatch),
      projectionWindowBalanceFeedPatches,
      baselineStatus: candidates.size > 0 ? 'scored' : 'unavailable',
      signalModelStatus: signalForecastCount > 0 ? 'signal-scored' : candidates.size > 0 ? 'baseline-fallback' : 'unavailable',
      rejectionReasons,
      targetWithinProductionTenGameWindow: current.gameCount <= PATCH_META_MODEL_CONFIG.baseline.maxTargetGames,
      productionProjectionEligibilityApplied: false,
      featureCutoff: currentPatch,
      featureCutoffDate: targetCutoffTimestamp === null ? null : new Date(targetCutoffTimestamp).toISOString(),
      lastFeatureGameDate: lastFeatureTimestamp === null ? null : new Date(lastFeatureTimestamp).toISOString(),
      dateOrderValid,
      rawDateOrderValid: targetCutoffTimestamp === null ? null : futureDatedPriorGamesExcluded === 0,
      futureDatedPriorGamesExcluded,
    });
    if (candidates.size > 0) scoredTransitions += 1;
  }

  const baselineForecastRows: PresenceForecastObservation[] = [];
  const rollingForecastRows: PresenceForecastObservation[] = [];
  const signalForecastRows: PresenceForecastObservation[] = [];
  let historicalTransitionCount = 0;
  let modernTransitionCount = 0;
  for (let targetIndex = 1; targetIndex < patches.length; targetIndex += 1) {
    const targetPatch = patches[targetIndex];
    const targetGames = gamesByPatch.get(targetPatch) ?? [];
    const targetDates = targetGames.flatMap((game) => {
      const timestamp = game.startedAt ? Date.parse(game.startedAt) : Number.NaN;
      return Number.isFinite(timestamp) ? [timestamp] : [];
    });
    const targetCutoffTimestamp = targetDates.length ? Math.min(...targetDates) : null;
    const isBeforeTargetCutoff = (game: DraftScoutingGame) => {
      if (targetCutoffTimestamp === null || !game.startedAt) return true;
      const timestamp = Date.parse(game.startedAt);
      return !Number.isFinite(timestamp) || timestamp < targetCutoffTimestamp;
    };
    const targetYear = parsePatchKey(targetPatch)?.year ?? 0;
    const historical = targetYear < PATCH_SCHEMA_CONFIG.modernYearBasedStart;
    const sameEraPatches = patches.slice(0, targetIndex).filter((candidate) => {
      const candidateYear = parsePatchKey(candidate)?.year ?? 0;
      return historical
        ? candidateYear < PATCH_SCHEMA_CONFIG.modernYearBasedStart
        : candidateYear >= PATCH_SCHEMA_CONFIG.modernYearBasedStart;
    });
    const target = patchPresenceByChampion(targetGames);
    const referenceRecords = sameEraPatches.map((patch) => {
      const referenceGames = (gamesByPatch.get(patch) ?? []).filter(isBeforeTargetCutoff);
      return { patch, counts: patchPresenceByChampion(referenceGames) };
    }).filter(({ counts }) => counts.gameCount > 0)
      .slice(-PATCH_META_MODEL_CONFIG.baseline.referencePatchCount);
    if (target.gameCount === 0 || referenceRecords.length === 0) continue;
    if (historical) historicalTransitionCount += 1;
    else modernTransitionCount += 1;
    const weights = referenceRecords.map((_record, index) =>
      PATCH_BASELINE_RECENCY_DECAY ** (referenceRecords.length - index - 1));
    const weightTotal = weights.reduce((sum, weight) => sum + weight, 0);
    const lastRecord = referenceRecords[referenceRecords.length - 1];
    const championIds = new Set([
      ...target.rates.keys(),
      ...referenceRecords.flatMap(({ counts }) => [...counts.rates.keys()]),
    ]);
    for (const championId of championIds) {
      const lastPresenceRate = (lastRecord.counts.rates.get(championId) ?? 0) * 100;
      const rollingPresenceRate = referenceRecords.reduce((sum, record, index) =>
        sum + (record.counts.rates.get(championId) ?? 0) * 100 * weights[index], 0) / weightTotal;
      const observedPresenceRate = (target.rates.get(championId) ?? 0) * 100;
      const observedShiftPp = observedPresenceRate - lastPresenceRate;
      const id = `${targetPatch}:${championId}`;
      const currentSignal = !historical ? currentSignalForecasts.get(id) : undefined;
      const signalSupported = currentSignal?.signalSupported === true;
      const signalPresenceRate = signalSupported
        ? currentSignal.projectedPresenceRate
        : rollingPresenceRate;
      const makeRow = (predictedPresenceRate: number, predictedThresholdProbability: number) => ({
        id,
        historical,
        predictedPresenceRate: Math.max(0, Math.min(100, predictedPresenceRate)),
        observedPresenceRate,
        predictedShiftPp: predictedPresenceRate - lastPresenceRate,
        observedShiftPp,
        predictedThresholdProbability: Math.max(0, Math.min(1, predictedThresholdProbability)),
      });
      baselineForecastRows.push(makeRow(lastPresenceRate, lastPresenceRate >= 5 ? 1 : 0));
      const rollingThresholdProbability = referenceRecords.reduce((sum, record, index) =>
        sum + ((record.counts.rates.get(championId) ?? 0) * 100 >= 5 ? weights[index] : 0), 0) / weightTotal;
      rollingForecastRows.push(makeRow(rollingPresenceRate, rollingThresholdProbability));
      if (!historical) {
        const signalThresholdProbability = rollingThresholdProbability
          + (signalPresenceRate - rollingPresenceRate) / 100;
        signalForecastRows.push(makeRow(signalPresenceRate, signalThresholdProbability));
      }
    }
    if (historical) {
      const previousPatch = referenceRecords[referenceRecords.length - 1].patch;
      transitionDiagnostics.push({
        previousPatch,
        targetPatch,
        era: 'historical',
        previousGames: referenceRecords[referenceRecords.length - 1].counts.gameCount,
        targetGames: target.gameCount,
        referencePatches: referenceRecords.map(({ patch }) => patch),
        targetHasBalanceFeedEntry: entries.has(targetPatch),
        projectionWindowBalanceFeedPatches: [],
        baselineStatus: 'scored',
        signalModelStatus: 'unavailable',
        rejectionReasons: ['historical-pair-used-for-structural-baseline-only'],
      });
    }
  }
  const currentSignalMetrics = patchPresenceForecastMetrics(signalForecastRows);
  const historicalBaselineMetrics = patchPresenceForecastMetrics(baselineForecastRows.filter(({ historical }) => historical));
  const historicalRollingMetrics = patchPresenceForecastMetrics(rollingForecastRows.filter(({ historical }) => historical));
  const modernBaselineMetrics = patchPresenceForecastMetrics(baselineForecastRows.filter(({ historical }) => !historical));
  const modernRollingMetrics = patchPresenceForecastMetrics(rollingForecastRows.filter(({ historical }) => !historical));
  const signalMetrics: PatchSignalForecastMetrics = {
    ...currentSignalMetrics,
    signalSupportedForecastCount: signalForecastRows.filter(({ id }) => currentSignalForecasts.get(id)?.signalSupported).length,
    baselineFallbackForecastCount: signalForecastRows.filter(({ id }) => !currentSignalForecasts.get(id)?.signalSupported).length,
  };
  const baselineComparison: PatchImpactBaselineComparison = {
    historicalTransitionCount,
    modernTransitionCount,
    presenceThresholdPercent: 5,
    thresholdProbabilityMethod: 'Recent-patch frequency above 5%, shifted by predicted presence change in percentage points.',
    predictionTiming: 'Patch start: features use only earlier played patches; target-patch games are held out for scoring.',
    lastPatch: patchPresenceForecastMetrics(baselineForecastRows),
    rollingRecentPatches: patchPresenceForecastMetrics(rollingForecastRows),
    currentSignalModel: signalMetrics,
    historicalStructural: {
      lastPatch: historicalBaselineMetrics,
      rollingRecentPatches: historicalRollingMetrics,
    },
    modern: {
      lastPatch: modernBaselineMetrics,
      rollingRecentPatches: modernRollingMetrics,
      currentSignalModel: signalMetrics,
    },
  };
  const completeGameEvaluation = buildCompleteGameEvaluation(
    patches,
    gamesByPatch,
    completeSamples,
    currentSignalForecasts,
    options.rolePicks ?? [],
    options.championIds,
    options.championRoles,
  );
  transitionDiagnostics.sort((left, right) => comparePatchChronology(left.targetPatch, right.targetPatch)
    || left.previousPatch.localeCompare(right.previousPatch));

  const meanAbsoluteErrorPp = absoluteErrors.length
    ? absoluteErrors.reduce((sum, error) => sum + error, 0) / absoluteErrors.length
    : 0;
  const maxAbsoluteErrorPp = absoluteErrors.length ? Math.max(...absoluteErrors) : 0;
  const withinErrorBound = absoluteErrors.length > 0 && maxAbsoluteErrorPp <= maxErrorPp;
  const confidenceTier = priorBacktestConfidenceTier(pairedPatchCount, absoluteErrors, maxErrorPp);
  const spearman = spearmanRankCorrelation(rankRows);
  const heuristicSpearman = spearmanRankCorrelation(heuristicRankRows);
  const heuristicMeanAbsoluteErrorPp = heuristicAbsoluteErrors.length
    ? heuristicAbsoluteErrors.reduce((sum, error) => sum + error, 0) / heuristicAbsoluteErrors.length
    : 0;
  const heuristicMaxAbsoluteErrorPp = heuristicAbsoluteErrors.length ? Math.max(...heuristicAbsoluteErrors) : 0;
  const confidenceTierMetrics = {
    High: backtestModelMetrics(tierAccumulators.High.errors, tierAccumulators.High.rankRows),
    Medium: backtestModelMetrics(tierAccumulators.Medium.errors, tierAccumulators.Medium.rankRows),
    Low: backtestModelMetrics(tierAccumulators.Low.errors, tierAccumulators.Low.rankRows),
  };
  const confidenceTierOrderingValidated = (['High', 'Medium', 'Low'] as const)
    .every((tier) => confidenceTierMetrics[tier].forecastCount >= PATCH_META_MODEL_CONFIG.confidence.tierOrderingMinimumForecasts)
    ? confidenceTierMetrics.High.meanAbsoluteErrorPp < confidenceTierMetrics.Medium.meanAbsoluteErrorPp
      && confidenceTierMetrics.High.meanAbsoluteErrorPp < confidenceTierMetrics.Low.meanAbsoluteErrorPp
    : null;
  const ablation: PatchImpactAblationStageMetrics[] = PATCH_IMPACT_ABLATION_STAGES.map(({ key, label }) => {
    const metrics = backtestModelMetrics(ablationAccumulators[key].errors, ablationAccumulators[key].rankRows);
    const hasForecasts = metrics.forecastCount > 0;
    const pairedBaselineErrors = ablationAccumulators[key].rankRows.flatMap(({ id }) => {
      const error = baselineErrorByObservation.get(id);
      return error === undefined ? [] : [error];
    });
    const pairedBaselineMeanAbsoluteErrorPp = pairedBaselineErrors.length
      ? pairedBaselineErrors.reduce((sum, error) => sum + error, 0) / pairedBaselineErrors.length
      : null;
    return {
      stage: key,
      label,
      status: hasForecasts ? 'measured' : 'unavailable',
      ...(!hasForecasts ? {
        unavailableReason: key === 'roleSoftmax' ? 'no-role-pick-evidence' : 'no-eligible-transitions',
      } : {}),
      forecastCount: metrics.forecastCount,
      evidenceTransitionCount: ablationEvidenceCounts[key].transitions,
      evidenceForecastCount: ablationEvidenceCounts[key].forecasts,
      pairedBaselineForecastCount: pairedBaselineErrors.length,
      pairedBaselineMeanAbsoluteErrorPp,
      meanAbsoluteErrorDeltaVsPairedBaselinePp: pairedBaselineMeanAbsoluteErrorPp === null || !hasForecasts
        ? null
        : metrics.meanAbsoluteErrorPp - pairedBaselineMeanAbsoluteErrorPp,
      meanAbsoluteErrorPp: hasForecasts ? metrics.meanAbsoluteErrorPp : null,
      maxAbsoluteErrorPp: hasForecasts ? metrics.maxAbsoluteErrorPp : null,
      spearmanRankCorrelation: metrics.spearmanRankCorrelation,
      top10RiserHitRate: metrics.top10RiserHitRate,
      top10FallerHitRate: metrics.top10FallerHitRate,
    } as PatchImpactAblationStageMetrics;
  });
  return {
    pairedPatchCount,
    evaluationPatchCount: forecastPatches.length,
    evaluationPatchLabels: forecastPatches,
    balanceFeedMatchedPatches: forecastPatches.filter((patch) => entries.has(patch)),
    scoredTransitions,
    forecastCount: absoluteErrors.length,
    meanAbsoluteErrorPp: Number.isFinite(meanAbsoluteErrorPp) ? meanAbsoluteErrorPp : 0,
    maxAbsoluteErrorPp: Number.isFinite(maxAbsoluteErrorPp) ? maxAbsoluteErrorPp : 0,
    withinErrorBound,
    confidenceTier,
    spearmanRankCorrelation: spearman !== null && Number.isFinite(spearman) ? spearman : null,
    top10RiserHitRate: topDirectionHitRate(rankRows, 'riser'),
    top10FallerHitRate: topDirectionHitRate(rankRows, 'faller'),
    historicalDeltaTrainingPairs,
    baselineComparison,
    completeGameEvaluation,
    transitionDiagnostics,
    confidenceTierMetrics,
    confidenceTierOrderingValidated,
    ablation,
    roleSoftmaxAvailable: (ablation.find(({ stage }) => stage === 'roleSoftmax')?.forecastCount ?? 0) > 0,
    heuristicComparison: {
      forecastCount: heuristicAbsoluteErrors.length,
      meanAbsoluteErrorPp: Number.isFinite(heuristicMeanAbsoluteErrorPp) ? heuristicMeanAbsoluteErrorPp : 0,
      maxAbsoluteErrorPp: Number.isFinite(heuristicMaxAbsoluteErrorPp) ? heuristicMaxAbsoluteErrorPp : 0,
      spearmanRankCorrelation: heuristicSpearman !== null && Number.isFinite(heuristicSpearman) ? heuristicSpearman : null,
      top10RiserHitRate: topDirectionHitRate(heuristicRankRows, 'riser'),
      top10FallerHitRate: topDirectionHitRate(heuristicRankRows, 'faller'),
    },
  };
}

export function getPatchProjectionConfidenceTier(
  backtest: Pick<PatchImpactWalkForwardBacktest, 'confidenceTier' | 'forecastCount' | 'withinErrorBound'>,
  baselineGames: number,
  hasProjectionSignal: boolean,
  evidence?: PatchProjectionConfidenceEvidence,
): PatchProjectionConfidenceTier {
  const games = Number.isFinite(baselineGames) ? Math.max(0, baselineGames) : 0;
  if (!hasProjectionSignal || games < PATCH_META_MODEL_CONFIG.confidence.minimumBaselineGames
    || backtest.forecastCount < PATCH_META_MODEL_CONFIG.confidence.minimumBacktestForecasts
    || !backtest.withinErrorBound) return 'Low';
  const signalType = evidence?.signalType ?? 'direct';
  const magnitude = evidence && Number.isFinite(evidence.impactMagnitudePp)
    ? Math.abs(evidence.impactMagnitudePp)
    : hasProjectionSignal ? 2 : 0;
  const baselineVariance = Number.isFinite(evidence?.baselineVariancePp) ? Math.max(0, evidence?.baselineVariancePp ?? 0) : 0;
  if (signalType === 'baseline' || magnitude < PATCH_META_MODEL_CONFIG.confidence.minimumSignalMagnitudePp) return 'Low';
  const hasEarlySample = (evidence?.earlyGames ?? 0) > 0
    && Number.isFinite(evidence?.earlyObservedPresenceRate)
    && Number.isFinite(evidence?.projectedPresenceRate);
  const earlyDifference = hasEarlySample
    ? Math.abs((evidence?.earlyObservedPresenceRate ?? 0) - (evidence?.projectedPresenceRate ?? 0))
    : null;
  const confidence = PATCH_META_MODEL_CONFIG.confidence;
  if (backtest.confidenceTier === 'High'
    && games >= confidence.high.minimumBaselineGames
    && signalType === 'direct'
    && magnitude >= confidence.high.minimumDirectSignalPp
    && baselineVariance <= confidence.high.maximumBaselineVariancePp
    && (earlyDifference === null || earlyDifference <= confidence.high.maximumEarlyDivergencePp)) return 'High';
  if (backtest.confidenceTier !== 'Low'
    && games >= (signalType === 'direct'
      ? confidence.medium.minimumBaselineGamesDirect
      : confidence.medium.minimumBaselineGamesIndirect)
    && magnitude >= confidence.medium.minimumSignalPp
    && baselineVariance <= confidence.medium.maximumBaselineVariancePp
    && (earlyDifference === null || earlyDifference <= confidence.medium.maximumEarlyDivergencePp)) return 'Medium';
  return 'Low';
}

/** Bounded planning range, widened for thin, indirect, or disagreeing evidence. */
export function getPatchProjectionUncertaintyBandPp(evidence: PatchProjectionUncertaintyEvidence): number {
  const baselineGames = Number.isFinite(evidence.baselineGames) ? Math.max(0, evidence.baselineGames) : 0;
  const baselineVariance = Number.isFinite(evidence.baselineVariancePp) ? Math.max(0, evidence.baselineVariancePp) : 0;
  const uncertainty = PATCH_META_MODEL_CONFIG.confidence.uncertainty;
  const sampleBand = uncertainty.sampleMultiplier / Math.sqrt(baselineGames + 1);
  const signalPenalty = uncertainty.signalPenaltyPp[evidence.signalType];
  const confidenceAdjustment = uncertainty.confidenceAdjustmentPp[evidence.confidenceTier.toLowerCase() as 'high' | 'medium' | 'low'];
  const hasEarlySample = (evidence.earlyGames ?? 0) > 0
    && (evidence.earlyGames ?? 0) <= uncertainty.maximumEarlyGames
    && evidence.earlyObservedPresenceRate !== null
    && Number.isFinite(evidence.earlyObservedPresenceRate)
    && Number.isFinite(evidence.projectedPresenceRate);
  const earlyDisagreement = hasEarlySample
    ? Math.min(uncertainty.maximumEarlyDivergenceContributionPp,
      Math.abs((evidence.earlyObservedPresenceRate ?? 0) - (evidence.projectedPresenceRate ?? 0)) * uncertainty.earlyDivergenceScale)
    : 0;
  const rawBand = sampleBand + baselineVariance * uncertainty.baselineVarianceScale
    + signalPenalty + confidenceAdjustment + earlyDisagreement;
  const boundedBand = Math.max(uncertainty.minimumBandPp,
    Math.min(uncertainty.maximumBandPp, Number.isFinite(rawBand) ? rawBand : uncertainty.maximumBandPp));
  return Math.round(boundedBand * 10) / 10;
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
  const rawDelta = traversedPatches.reduce((sum, patch, index) => {
    const prior = entries.get(patch)?.champions.find((entry) => entry.championId === championId);
    if (!prior) return sum;
    const patchesAgo = traversedPatches.length - 1 - index;
    const recencyWeight = Math.pow(PATCH_RECENCY_DECAY, patchesAgo);
    return sum + prior.impactScore * patchChangeTypeWeight(prior.changeType, prior.coachTag)
      * calibration.alphaByDirection[patchImpactGroup(prior.direction)] * recencyWeight;
  }, 0);
  const deltaPp = Number.isFinite(rawDelta)
    ? Math.max(-MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP, Math.min(MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP, rawDelta))
    : 0;
  return { fromPatch: from, toPatch: to, traversedPatches, deltaPp };
}

/** Derive draft exposure and optional item-build evidence without inferring absent inventories. */
export function buildPatchExposureEvidence(
  games: readonly DraftScoutingGame[],
  rolePicks: readonly PatchRolePick[] = [],
  itemBuildRatesByChampion: PatchItemBuildRatesByChampion = new Map(),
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
    itemBuildRates: itemBuildRatesByChampion.get(championId)?.itemBuildRates ?? {},
    itemDataContextAvailable: itemBuildRatesByChampion.size > 0,
    itemDataGameCount: itemBuildRatesByChampion.get(championId)?.gameCount ?? 0,
    itemDataReferencePatches: itemBuildRatesByChampion.get(championId)?.referencePatches ?? [],
  }]));
}

function isEligiblePatchItemParticipant(
  game: DraftScoutingGame,
  participant: NonNullable<DraftScoutingGame['itemParticipants']>[number],
): boolean {
  return participant.hasItemData
    && (game.source === 'grid' || participant.source === 'grid' || participant.source === 'leaguepedia');
}

/** Build champion/item rates from observed participant inventories in recent reference patches. */
export function buildPatchItemBuildRates(
  games: readonly DraftScoutingGame[],
  referencePatches: readonly string[],
): Map<number, PatchChampionItemBuildEvidence> {
  const patches = referencePatches.map(normalizePatchKey).filter((patch): patch is string => Boolean(patch));
  const patchWeights = new Map(patches.map((patch, index) => [patch, ITEM_BUILD_RECENCY_DECAY ** (patches.length - index - 1)]));
  const mutable = new Map<number, {
    weightedGames: number;
    gameCount: number;
    weightedItems: Map<string, number>;
    itemCounts: Map<string, number>;
    itemNames: Map<string, string>;
    referencePatches: Set<string>;
  }>();

  for (const game of eligiblePatchOverviewGames(games)) {
    const patch = normalizePatchKey(game.patch);
    const weight = patch ? patchWeights.get(patch) : undefined;
    if (!patch || weight === undefined
      || (gameCalendarYear(game) ?? 0) < PATCH_SCHEMA_CONFIG.modernYearBasedStart
      || classifyLeagueTier(game.event ?? '') !== 'tier1'
      || !(game.itemParticipants ?? []).some((participant) => isEligiblePatchItemParticipant(game, participant))) continue;
    const gamePicks = patchOverviewGamePicks(game);
    const pickedChampions = new Set([...gamePicks.picksBySide.values()].flatMap((picks) => picks.map(({ championId }) => championId)));
    const seen = new Set<number>();
    for (const participant of game.itemParticipants ?? []) {
      const { championId } = participant;
      if (!isEligiblePatchItemParticipant(game, participant) || !Number.isSafeInteger(championId) || championId <= 0
        || !pickedChampions.has(championId) || seen.has(championId)) continue;
      seen.add(championId);
      const record = mutable.get(championId) ?? {
        weightedGames: 0,
        gameCount: 0,
        weightedItems: new Map<string, number>(),
        itemCounts: new Map<string, number>(),
        itemNames: new Map<string, string>(),
        referencePatches: new Set<string>(),
      };
      record.weightedGames += weight;
      record.gameCount += 1;
      record.referencePatches.add(patch);
      for (const itemLabel of new Set(participant.itemNames.map((name) => String(name).trim()).filter(Boolean))) {
        const itemKey = normalizePatchItemName(itemLabel);
        if (!itemKey) continue;
        record.weightedItems.set(itemKey, (record.weightedItems.get(itemKey) ?? 0) + weight);
        record.itemCounts.set(itemKey, (record.itemCounts.get(itemKey) ?? 0) + 1);
        record.itemNames.set(itemKey, record.itemNames.get(itemKey) ?? itemLabel);
      }
      mutable.set(championId, record);
    }
  }

  return new Map([...mutable].map(([championId, record]) => {
    const itemBuildRates = Object.fromEntries([...record.itemCounts.keys()].sort().map((itemKey) => {
      const buildCount = record.itemCounts.get(itemKey) ?? 0;
      const gameCount = record.gameCount;
      const buildRate = record.weightedGames > 0
        ? Math.max(0, Math.min(1, (record.weightedItems.get(itemKey) ?? 0) / record.weightedGames))
        : 0;
      const sampleReliability = getPatchItemBuildSampleReliability(buildCount, gameCount);
      return [itemKey, {
        itemName: record.itemNames.get(itemKey) ?? itemKey,
        buildRate,
        effectiveBuildRate: buildRate * sampleReliability,
        buildCount,
        gameCount,
        sampleReliability,
        referencePatches,
      }];
    }));
    return [championId, { gameCount: record.gameCount, referencePatches, itemBuildRates }];
  }));
}

export function getPatchItemBuildReferencePatches(
  games: readonly DraftScoutingGame[],
  beforePatch?: string,
): string[] {
  const targetPatch = normalizePatchKey(beforePatch);
  const itemBearingGames = eligiblePatchOverviewGames(games.filter((game) =>
    (gameCalendarYear(game) ?? 0) >= PATCH_SCHEMA_CONFIG.modernYearBasedStart
    && classifyLeagueTier(game.event ?? '') === 'tier1'
    && (!targetPatch || comparePatchChronology(normalizePatchKey(game.patch), targetPatch) < 0)
    && (game.itemParticipants ?? []).some((participant) => isEligiblePatchItemParticipant(game, participant))));
  return [...new Set(itemBearingGames.map((game) => normalizePatchKey(game.patch)).filter((patch): patch is string => Boolean(patch)))]
    .sort(comparePatchChronology)
    .slice(-PATCH_META_MODEL_CONFIG.baseline.referencePatchCount);
}

export function buildPatchItemDataCoverage(games: readonly DraftScoutingGame[]): PatchItemDataCoverage {
  const sourceCoverage: PatchItemDataCoverage['sourceCoverage'] = {
    grid: { games: 0, gamesWithItemData: 0 },
    oracles_elixir: { games: 0, gamesWithItemData: 0 },
    unknown: { games: 0, gamesWithItemData: 0 },
  };
  let gamesWithItemData = 0;
  for (const game of games) {
    const source = game.source === 'grid' || game.source === 'oracles_elixir' ? game.source : 'unknown';
    const hasItemData = game.hasItemData === true || (game.itemParticipants ?? []).some((participant) => participant.hasItemData);
    sourceCoverage[source].games += 1;
    sourceCoverage[source].gamesWithItemData += Number(hasItemData);
    gamesWithItemData += Number(hasItemData);
  }
  return { referenceGames: games.length, gamesWithItemData, sourceCoverage };
}

/**
 * Project item changes from observed build rates; non-item system shifts retain the role/pick proxy.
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
    causes: Array<{
      patch: string;
      direction: string;
      coachTag: string;
      itemName?: string;
      itemBuildRate?: number;
      itemBuildCount?: number;
      itemBuildGameCount?: number;
      itemSampleReliability?: number;
      itemEffectiveBuildRate?: number;
      itemBuildReferencePatches?: readonly string[];
      deltaPp: number;
    }>;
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
        const itemEvidence = shift.itemName
          ? evidence.itemBuildRates?.[normalizePatchItemName(shift.itemName)]
            ?? (evidence.itemDataGameCount
              ? {
                buildRate: 0,
                buildCount: 0,
                gameCount: evidence.itemDataGameCount,
                sampleReliability: 0,
                effectiveBuildRate: 0,
                referencePatches: evidence.itemDataReferencePatches ?? [],
              }
              : undefined)
          : undefined;
        if (shift.itemName && !itemEvidence) continue;
        const exposedGames = normalizedScopeRoles.length
          ? Math.min(evidence.gamesPlayed, normalizedScopeRoles.reduce((sum, role) => sum + (evidence.rolePickGames[role] ?? 0), 0))
          : evidence.pickGames;
        const sampleReliability = itemEvidence
          ? getPatchItemBuildSampleReliability(itemEvidence.buildCount, itemEvidence.gameCount)
          : 0;
        const effectiveBuildRate = itemEvidence
          ? itemEvidence.buildRate * sampleReliability
          : 0;
        const exposureRate = Math.max(0, Math.min(1, shift.itemName && itemEvidence
          ? effectiveBuildRate
          : exposedGames / evidence.gamesPlayed));
        if (exposureRate <= 0) continue;
        const deltaPp = shift.impactScore * patchChangeTypeWeight(shift.changeType, shift.coachTag)
          * calibration.alphaByDirection.system_shift * exposureRate * SYSTEM_EXPOSURE_DAMPING;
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
          ...(itemEvidence ? {
            itemBuildRate: itemEvidence.buildRate,
            itemBuildCount: itemEvidence.buildCount,
            itemBuildGameCount: itemEvidence.gameCount,
            itemSampleReliability: sampleReliability,
            itemEffectiveBuildRate: effectiveBuildRate,
            itemBuildReferencePatches: itemEvidence.referencePatches,
          } : {}),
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
        ...(cause.itemBuildRate !== undefined ? { itemBuildRate: cause.itemBuildRate } : {}),
        ...(cause.itemBuildCount !== undefined ? { itemBuildCount: cause.itemBuildCount } : {}),
        ...(cause.itemBuildGameCount !== undefined ? { itemBuildGameCount: cause.itemBuildGameCount } : {}),
        ...(cause.itemSampleReliability !== undefined ? { itemSampleReliability: cause.itemSampleReliability } : {}),
        ...(cause.itemEffectiveBuildRate !== undefined ? { itemEffectiveBuildRate: cause.itemEffectiveBuildRate } : {}),
        ...(cause.itemBuildReferencePatches ? { itemBuildReferencePatches: cause.itemBuildReferencePatches } : {}),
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

function isPatchAtOrBeforeLive(patch: string | undefined | null): boolean {
  const normalized = normalizePatchKey(patch);
  return Boolean(normalized && parsePatchKey(normalized)
    && comparePatchChronology(normalized, CURRENT_LIVE_PATCH) <= 0);
}

function patchOrder(games: readonly DraftScoutingGame[], patchesByRecency: readonly string[], activePatch?: string): string[] {
  const presentLabels = new Map<string, string>();
  for (const game of games) {
    if (!isPatchAtOrBeforeLive(game.patch)) continue;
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
  const uniqueGames = dedupeGamesByCanonicalKey(games)
    .filter((game) => !game.patch || isPatchAtOrBeforeLive(game.patch));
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
  return dedupeGamesByCanonicalKey(games)
    .filter((game) => isPatchAtOrBeforeLive(game.patch) && patchOverviewGamePicks(game).eligible);
}

export function tierOnePatchOverviewGames(games: readonly DraftScoutingGame[]): DraftScoutingGame[] {
  return dedupeGamesByCanonicalKey(games)
    .filter((game) => classifyLeagueTier(game.event) === 'tier1'
      && (!game.patch || isPatchAtOrBeforeLive(game.patch)));
}

function gameCalendarYear(game: DraftScoutingGame): number | undefined {
  if (typeof game.seasonYear === 'number' && Number.isFinite(game.seasonYear)) return Math.trunc(game.seasonYear);
  const timestamp = Date.parse(game.startedAt || '');
  if (Number.isFinite(timestamp)) return new Date(timestamp).getUTCFullYear();
  return parsePatchKey(game.patch)?.year;
}

function roleRecencyWeights(games: readonly DraftScoutingGame[]): Map<string, number> {
  const datedGames = games.flatMap((game) => {
    const timestamp = Date.parse(game.startedAt || '');
    return Number.isFinite(timestamp) ? [{ gameId: game.gameId, timestamp }] : [];
  });
  const newestTimestamp = datedGames.reduce((newest, { timestamp }) => Math.max(newest, timestamp), Number.NEGATIVE_INFINITY);
  const patches = [...new Set(games.map((game) => normalizePatchKey(game.patch)).filter(Boolean))]
    .sort(comparePatchChronology);
  const patchPosition = new Map(patches.map((patch, index) => [patch, index]));
  const newestPatchPosition = patches.length - 1;

  return new Map(games.map((game) => {
    const timestamp = Date.parse(game.startedAt || '');
    const patch = normalizePatchKey(game.patch);
    const position = patchPosition.get(patch);
    const weight = Number.isFinite(timestamp) && Number.isFinite(newestTimestamp)
      ? Math.pow(PATCH_META_MODEL_CONFIG.roleHistory.halfLifeDecayBase,
        Math.max(0, newestTimestamp - timestamp) / (ROLE_HISTORY_RECENCY_HALF_LIFE_DAYS * 24 * 60 * 60 * 1000))
      : position === undefined ? 1 : Math.pow(ROLE_HISTORY_PATCH_RECENCY_DECAY, newestPatchPosition - position);
    return [game.gameId, Number.isFinite(weight) ? Math.max(Number.EPSILON, Math.min(1, weight)) : 1];
  }));
}

function wilsonInterval(successes: number, sampleSize: number): [number, number] | null {
  if (!Number.isFinite(successes) || !Number.isFinite(sampleSize) || sampleSize <= 0) return null;
  const z = 1.96;
  const proportion = Math.max(0, Math.min(1, successes / sampleSize));
  const denominator = 1 + z * z / sampleSize;
  const center = (proportion + z * z / (2 * sampleSize)) / denominator;
  const margin = z * Math.sqrt((proportion * (1 - proportion) + z * z / (4 * sampleSize)) / sampleSize) / denominator;
  return [Math.max(0, center - margin), Math.min(1, center + margin)];
}

/** Chronological, Tier 1-only catalog of patches that actually have indexed games. */
export function buildTierOnePlayedPatchTimeline(games: readonly DraftScoutingGame[]): PlayedPatchTimelineEntry[] {
  const timeline = new Map<string, {
    games: number;
    dates: string[];
    grid: number;
    oraclesElixir: number;
    years: Set<number>;
  }>();
  for (const game of tierOnePatchOverviewGames(games)) {
    const patch = normalizePatchKey(game.patch);
    if (!patch) continue;
    const entry = timeline.get(patch) ?? { games: 0, dates: [], grid: 0, oraclesElixir: 0, years: new Set<number>() };
    entry.games += 1;
    const timestamp = Date.parse(game.startedAt || '');
    if (Number.isFinite(timestamp)) entry.dates.push(new Date(timestamp).toISOString());
    const source = game.source === 'oracles_elixir' || (game.source !== 'grid' && game.hasExactPickOrder === false)
      ? 'oraclesElixir'
      : 'grid';
    entry[source] += 1;
    const year = gameCalendarYear(game);
    if (year !== undefined) entry.years.add(year);
    timeline.set(patch, entry);
  }
  return [...timeline.entries()].map(([patch, entry]) => {
    const years = [...entry.years];
    const hasPreFearless = years.some((year) => year < PATCH_SCHEMA_CONFIG.modernYearBasedStart);
    const hasFearless = years.some((year) => year >= PATCH_SCHEMA_CONFIG.modernYearBasedStart);
    const sortedDates = [...entry.dates].sort();
    const era: PlayedPatchTimelineEntry['era'] = hasPreFearless && hasFearless
      ? 'Mixed'
      : hasFearless ? '2025+ Fearless' : 'Pre-Fearless';
    return {
      patch,
      games: entry.games,
      minDate: sortedDates[0] ?? null,
      maxDate: sortedDates[sortedDates.length - 1] ?? null,
      sourceMix: { grid: entry.grid, oraclesElixir: entry.oraclesElixir },
      era,
    };
  }).sort((left, right) => comparePatchChronology(left.patch, right.patch));
}

/** Count distinct indexed professional games for each normalized patch. */
export function countPatchOverviewGamesByPatch(games: readonly DraftScoutingGame[]): Record<string, number> {
  const counts = new Map<string, number>();
  for (const game of tierOnePatchOverviewGames(games)) {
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
  return normalizeLeagueList(tierOnePatchOverviewGames(games).flatMap((game) => {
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
  const allGames = tierOnePatchOverviewGames(games);
  const patches = listPatchOverviewPatches(allGames, patchesByRecency, options.patch);
  const patch = normalizePatchKey(options.patch) || patches[0] || '';
  const league = options.league?.toUpperCase() || 'GLOBAL';
  const requestedRole = normalizeOverviewRole(options.role);
  const role = requestedRole?.toUpperCase() || 'ALL';
  const side = options.side ?? 'all';
  const patchBalanceFeedSource = options.patchBalanceFeed ?? {};
  const patchBalanceFeed = options.validatePatchBalanceFeedChampionIds
    ? patchBalanceFeedForChampionCatalog(patchBalanceFeedSource, options.championById, options.onPatchBalanceWarning)
    : patchBalanceFeedSource;
  const targetGameTimestamps = allGames.filter((game) => normalizePatchKey(game.patch) === patch)
    .map((game) => game.startedAt ? Date.parse(game.startedAt) : Number.NaN)
    .filter(Number.isFinite);
  const targetCutoffTimestamp = targetGameTimestamps.length ? Math.min(...targetGameTimestamps) : null;
  const gameIsBeforeTargetCutoff = (game: DraftScoutingGame) => {
    if (targetCutoffTimestamp === null || !game.startedAt) return true;
    const timestamp = Date.parse(game.startedAt);
    return !Number.isFinite(timestamp) || timestamp < targetCutoffTimestamp;
  };
  const asOfGames = allGames.filter(gameIsBeforeTargetCutoff);
  const calibrationGames = asOfGames.filter((game) => {
    const gamePatch = normalizePatchKey(game.patch);
    return gamePatch && comparePatchChronology(gamePatch, patch) < 0 && gameIsBeforeTargetCutoff(game);
  });
  const calibration = fitPatchImpactCalibration(calibrationGames, patchBalanceFeed, { cohortLeague: league });
  const roleForChampion = (championId: number): string[] => {
    const roles = options.championById?.get(championId)?.roles ?? [];
    return [...new Set(roles.flatMap((candidate) => {
      const normalized = normalizeDraftRole(candidate);
      return normalized && DRAFT_ROLES.includes(normalized) ? [normalized] : [];
    }))].sort((left, right) => DRAFT_ROLES.indexOf(left) - DRAFT_ROLES.indexOf(right));
  };
  const isInLeague = (game: DraftScoutingGame) => league === 'GLOBAL' || patchOverviewLeague(game.event) === league;
  const projectionBacktest = runPatchImpactWalkForwardBacktest(calibrationGames, patchBalanceFeed, {
    // Confidence is available only from transitions resolved strictly before the selected target patch.
    cohortLeague: league,
    rolePicks: options.rolePicks,
  });
  const playedPatchTimeline = buildTierOnePlayedPatchTimeline(allGames);
  const currentGames = eligiblePatchOverviewGames(allGames.filter((game) =>
    normalizePatchKey(game.patch) === patch && isInLeague(game)));
  const targetPatchYear = parsePatchKey(patch)?.year ?? 0;
  const modernReferencePatchCandidates = [...new Set(asOfGames
    .filter((game) => isInLeague(game)
      && gameCalendarYear(game) !== undefined
      && (gameCalendarYear(game) ?? 0) >= PATCH_SCHEMA_CONFIG.modernYearBasedStart
      && normalizePatchKey(game.patch)
      && comparePatchChronology(normalizePatchKey(game.patch), patch) < 0)
    .map((game) => normalizePatchKey(game.patch)))]
    .filter((candidate) => eligiblePatchOverviewGames(asOfGames.filter((game) =>
      normalizePatchKey(game.patch) === candidate && isInLeague(game))).length > 0)
    .sort(comparePatchChronology);
  const projectionReferencePatches = modernReferencePatchCandidates.slice(-PATCH_META_MODEL_CONFIG.baseline.referencePatchCount);
  const projectionReferencePatchSet = new Set(projectionReferencePatches);
  const projectionBaselineGames = eligiblePatchOverviewGames(asOfGames.filter((game) => isInLeague(game)
    && projectionReferencePatchSet.has(normalizePatchKey(game.patch))
    && gameCalendarYear(game) !== undefined
    && (gameCalendarYear(game) ?? 0) >= PATCH_SCHEMA_CONFIG.modernYearBasedStart));
  const itemBuildReferencePatches = getPatchItemBuildReferencePatches(asOfGames.filter((game) => isInLeague(game)), patch);
  const itemBuildReferencePatchSet = new Set(itemBuildReferencePatches);
  const itemBuildReferenceGames = eligiblePatchOverviewGames(asOfGames.filter((game) => isInLeague(game)
    && itemBuildReferencePatchSet.has(normalizePatchKey(game.patch))
    && gameCalendarYear(game) !== undefined
    && (gameCalendarYear(game) ?? 0) >= PATCH_SCHEMA_CONFIG.modernYearBasedStart
    && (game.itemParticipants ?? []).some((participant) => isEligiblePatchItemParticipant(game, participant))));
  const itemBuildRatesByChampion = buildPatchItemBuildRates(itemBuildReferenceGames, itemBuildReferencePatches);
  const itemBuildCoverage = buildPatchItemDataCoverage(projectionBaselineGames);
  const itemBuildReferenceCoverage = buildPatchItemDataCoverage(itemBuildReferenceGames);
  const projectionEligible = targetPatchYear >= PATCH_SCHEMA_CONFIG.modernYearBasedStart
    && currentGames.length <= PATCH_META_MODEL_CONFIG.baseline.maxTargetGames
    && projectionReferencePatches.length > 0;
  const previousPatchCandidates = [...new Set(asOfGames
    .filter((game) => isInLeague(game))
    .map((game) => normalizePatchKey(game.patch))
    .filter((candidate) => candidate && comparePatchChronology(candidate, patch) < 0))]
    .sort((left, right) => comparePatchChronology(right, left));
  const previousPatch = previousPatchCandidates.find((candidate) => eligiblePatchOverviewGames(
    asOfGames.filter((game) => normalizePatchKey(game.patch) === candidate && isInLeague(game)),
  ).length > 0);
  const previousGames = previousPatch
    ? eligiblePatchOverviewGames(asOfGames.filter((game) => normalizePatchKey(game.patch) === previousPatch && isInLeague(game)))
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
  const rolePoolSeriesEvidence = buildRolePoolSeriesEvidence(projectionBaselineGames, options.rolePicks ?? []);
  type SliceRoleStats = {
    picksByChampion: Map<number, number>;
    rolesByChampion: Map<number, Map<string, number>>;
    rawRolesByChampion: Map<number, Map<string, number>>;
    roleObservationTotals: Map<number, number>;
    roleObservationWeightSquares: Map<number, number>;
  };
  const databaseEligibleRoleGames = eligiblePatchOverviewGames(asOfGames);
  const projectionHistoryGames = projectionEligible
    ? databaseEligibleRoleGames.filter((game) => {
      const gamePatch = normalizePatchKey(game.patch);
      return gamePatch && (gameCalendarYear(game) ?? 0) >= PATCH_SCHEMA_CONFIG.modernYearBasedStart
        && comparePatchChronology(gamePatch, patch) < 0 && gameIsBeforeTargetCutoff(game);
    })
    : databaseEligibleRoleGames;
  const roleWeightsByGame = roleRecencyWeights(projectionEligible ? projectionHistoryGames : databaseEligibleRoleGames);
  const modernRoleGames = (projectionEligible ? projectionHistoryGames : databaseEligibleRoleGames).filter((game) =>
    (gameCalendarYear(game) ?? 0) >= PATCH_SCHEMA_CONFIG.modernYearBasedStart);
  const modernRolePatches = [...new Set(modernRoleGames.map((game) => normalizePatchKey(game.patch)).filter(Boolean))]
    .sort(comparePatchChronology);
  const recentRolePatchCount = Math.ceil(modernRolePatches.length
    * PATCH_META_MODEL_CONFIG.roleHistory.emergingCandidateRecentPatchShare);
  const recentRolePatchSet = new Set(modernRolePatches.slice(-recentRolePatchCount));
  const emergenceRecentGames = modernRoleGames.filter((game) => recentRolePatchSet.has(normalizePatchKey(game.patch)));
  const emergenceRecentGameIds = new Set(emergenceRecentGames.map((game) => game.gameId));
  const emergenceOlderGames = (projectionEligible ? projectionHistoryGames : databaseEligibleRoleGames)
    .filter((game) => !emergenceRecentGameIds.has(game.gameId));
  const collectSliceRoleStats = (
    sliceGames: readonly DraftScoutingGame[],
    gameWeights?: ReadonlyMap<string, number>,
  ): SliceRoleStats => {
    const picksByChampion = new Map<number, number>();
    const rolesByChampion = new Map<number, Map<string, number>>();
    const rawRolesByChampion = new Map<number, Map<string, number>>();
    const roleObservationTotals = new Map<number, number>();
    const roleObservationWeightSquares = new Map<number, number>();
    for (const game of sliceGames) {
      const gamePicks = patchOverviewGamePicks(game);
      const selectedPicks = (['blue', 'red'] as const)
        .flatMap((teamSide) => gamePicks.picksBySide.get(teamSide) ?? []);
      const gameWeight = gameWeights?.get(game.gameId) ?? 1;
      const countedPicks = new Set<number>();
      for (const pick of selectedPicks) {
        if (countedPicks.has(pick.championId)) continue;
        countedPicks.add(pick.championId);
        picksByChampion.set(pick.championId, (picksByChampion.get(pick.championId) ?? 0) + 1);
        const key = `${game.gameId}\u0000${pick.teamId}\u0000${pick.championId}`;
        for (const playedRole of rolePicksByOccurrence.get(key) ?? []) {
          const roleCounts = rolesByChampion.get(pick.championId) ?? new Map<string, number>();
          roleCounts.set(playedRole, (roleCounts.get(playedRole) ?? 0) + gameWeight);
          rolesByChampion.set(pick.championId, roleCounts);
          const rawRoleCounts = rawRolesByChampion.get(pick.championId) ?? new Map<string, number>();
          rawRoleCounts.set(playedRole, (rawRoleCounts.get(playedRole) ?? 0) + 1);
          rawRolesByChampion.set(pick.championId, rawRoleCounts);
          roleObservationTotals.set(pick.championId, (roleObservationTotals.get(pick.championId) ?? 0) + gameWeight);
          roleObservationWeightSquares.set(pick.championId,
            (roleObservationWeightSquares.get(pick.championId) ?? 0) + gameWeight * gameWeight);
        }
      }
    }
    return { picksByChampion, rolesByChampion, rawRolesByChampion, roleObservationTotals, roleObservationWeightSquares };
  };
  const rolesFromStats = (stats: SliceRoleStats, championId: number): string[] =>
    [...(stats.rolesByChampion.get(championId) ?? new Map<string, number>())]
      .filter(([, playedCount]) => playedCount > 0)
      .map(([playedRole]) => playedRole)
      .sort((left, right) => DRAFT_ROLES.indexOf(left as typeof DRAFT_ROLES[number])
        - DRAFT_ROLES.indexOf(right as typeof DRAFT_ROLES[number]));
  const rankedRolesFromStats = (stats: SliceRoleStats, championId: number): string[] =>
    [...(stats.rolesByChampion.get(championId) ?? new Map<string, number>())]
      .filter(([, playedCount]) => playedCount > 0)
      .sort(([leftRole, leftCount], [rightRole, rightCount]) => rightCount - leftCount
        || DRAFT_ROLES.indexOf(leftRole as typeof DRAFT_ROLES[number])
        - DRAFT_ROLES.indexOf(rightRole as typeof DRAFT_ROLES[number]))
      .map(([playedRole]) => playedRole);
  const fallbackRoleStats = collectSliceRoleStats(previousGames);
  const currentRoleStats = collectSliceRoleStats(currentGames);
  const previousRoleStats = collectSliceRoleStats(previousGames);
  const roleLikelihoodStats = collectSliceRoleStats(
    projectionEligible ? projectionHistoryGames : databaseEligibleRoleGames,
    roleWeightsByGame,
  );
  const modernRoleLikelihoodStats = collectSliceRoleStats(modernRoleGames, roleWeightsByGame);
  const emergenceRecentRoleStats = collectSliceRoleStats(emergenceRecentGames, roleWeightsByGame);
  const emergenceOlderRoleStats = collectSliceRoleStats(emergenceOlderGames, roleWeightsByGame);
  const projectionRoleLikelihoodStats = modernRoleLikelihoodStats;
  const projectionRolePriorCounts = new Map<string, number>(DRAFT_ROLES.map((entryRole) => [entryRole, 0]));
  for (const championRoles of projectionRoleLikelihoodStats.rolesByChampion.values()) {
    for (const [entryRole, count] of championRoles) {
      projectionRolePriorCounts.set(entryRole, (projectionRolePriorCounts.get(entryRole) ?? 0) + count);
    }
  }
  const rolePriorCounts = new Map<string, number>(DRAFT_ROLES.map((entryRole) => [entryRole, 0]));
  const rolePriorStats = [...modernRoleLikelihoodStats.rolesByChampion.values()].some((roles) => roles.size > 0)
    ? modernRoleLikelihoodStats
    : roleLikelihoodStats;
  for (const championRoles of rolePriorStats.rolesByChampion.values()) {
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
  const rolePriorShare = (entryRole: string, priorCounts = rolePriorCounts) => {
    const priorTotal = [...priorCounts.values()].reduce((sum, count) => sum + count, 0);
    return priorTotal > 0
      ? (priorCounts.get(entryRole) ?? 0) / priorTotal
      : 1 / DRAFT_ROLES.length;
  };
  const roleSharesForChampion = (championId: number, candidateRoles: readonly string[], stats = modernRoleLikelihoodStats, priorCounts = rolePriorCounts): Record<string, number> => {
    const observedCounts = stats.rolesByChampion.get(championId) ?? new Map<string, number>();
    const observedTotal = [...observedCounts.values()].reduce((sum, count) => sum + count, 0);
    const shares = Object.fromEntries(DRAFT_ROLES.map((entryRole) => [entryRole.toUpperCase(), 0])) as Record<string, number>;
    if (observedTotal > 0) {
      const denominator = observedTotal + ROLE_LIKELIHOOD_PRIOR_GAMES;
      for (const entryRole of DRAFT_ROLES) {
        const count = observedCounts.get(entryRole) ?? 0;
        const share = (count + ROLE_LIKELIHOOD_PRIOR_GAMES * rolePriorShare(entryRole, priorCounts)) / denominator;
        shares[entryRole.toUpperCase()] = Number.isFinite(share) ? Math.max(0, Math.min(1, share)) : 0;
      }
      return shares;
    }

    const candidates = [...new Set(candidateRoles.flatMap((rawRole) => {
      const entryRole = normalizeDraftRole(rawRole);
      return entryRole && priorCounts.has(entryRole) ? [entryRole] : [];
    }))];
    const candidatePriorTotal = candidates.reduce((sum, entryRole) => sum + rolePriorShare(entryRole, priorCounts), 0);
    if (candidates.length) {
      for (const entryRole of candidates) {
        const share = candidatePriorTotal > 0
          ? rolePriorShare(entryRole, priorCounts) / candidatePriorTotal
          : 1 / candidates.length;
        shares[entryRole.toUpperCase()] = Number.isFinite(share) ? Math.max(0, Math.min(1, share)) : 0;
      }
    }
    return shares;
  };
  const recentRoleSharesForChampion = (championId: number, candidateRoles: readonly string[]) =>
    roleSharesForChampion(championId, candidateRoles, modernRoleLikelihoodStats, rolePriorCounts);
  const projectionRoleSharesForChampion = (championId: number, candidateRoles: readonly string[]) =>
    roleSharesForChampion(championId, candidateRoles, projectionRoleLikelihoodStats, projectionRolePriorCounts);
  const weightedRoleShare = (stats: SliceRoleStats, championId: number, roleName: string) => {
    const roleCounts = stats.rolesByChampion.get(championId);
    const total = [...(roleCounts?.values() ?? [])].reduce((sum, count) => sum + count, 0);
    return total > 0 ? (roleCounts?.get(roleName) ?? 0) / total : 0;
  };
  const effectiveRoleSampleSize = (stats: SliceRoleStats, championId: number) => {
    const total = stats.roleObservationTotals.get(championId) ?? 0;
    const weightSquares = stats.roleObservationWeightSquares.get(championId) ?? 0;
    return total > 0 && weightSquares > 0 ? total * total / weightSquares : 0;
  };
  const rawRoleSampleCount = (stats: SliceRoleStats, championId: number) =>
    [...(stats.rawRolesByChampion.get(championId)?.values() ?? [])].reduce((sum, count) => sum + count, 0);
  const earlierPreviousRoleStats = previousPatch
    ? collectSliceRoleStats(eligiblePatchOverviewGames(allGames.filter((game) =>
      normalizePatchKey(game.patch) && comparePatchChronology(normalizePatchKey(game.patch), previousPatch) < 0 && isInLeague(game))))
    : {
      picksByChampion: new Map<number, number>(),
      rolesByChampion: new Map<number, Map<string, number>>(),
      rawRolesByChampion: new Map<number, Map<string, number>>(),
      roleObservationTotals: new Map<number, number>(),
      roleObservationWeightSquares: new Map<number, number>(),
    };
  const rolesForSliceChampion = (championId: number, stats: SliceRoleStats, noPickFallback: SliceRoleStats): string[] => {
    if ((stats.picksByChampion.get(championId) ?? 0) > 0) {
      const activeRoles = rolesFromStats(stats, championId);
      if (activeRoles.length) return activeRoles;
    }
    const observedFallback = rolesFromStats(noPickFallback, championId);
    if (observedFallback.length) return observedFallback;
    const observedHistory = rolesFromStats(modernRoleLikelihoodStats, championId);
    if (observedHistory.length) return observedHistory;
    if (projectionEligible) return roleForChampion(championId);
    const allHistory = rolesFromStats(roleLikelihoodStats, championId);
    if (allHistory.length) return allHistory;
    return roleForChampion(championId);
  };

  type MutableChampion = { picks: number; bans: number; wins: number; outcomePicks: number; appearances: number };
  const collectChampionCounts = (
    sliceGames: readonly DraftScoutingGame[],
    sliceRoleStats: SliceRoleStats,
    noPickFallback: SliceRoleStats,
    applyRoleFilter = true,
    roleFilterOverride = requestedRole,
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
        if (applyRoleFilter && roleFilterOverride
          && !rolesForSliceChampion(pick.championId, sliceRoleStats, noPickFallback).includes(roleFilterOverride)) continue;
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
        if (applyRoleFilter && roleFilterOverride
          && !rolesForSliceChampion(ban.championId, sliceRoleStats, noPickFallback).includes(roleFilterOverride)) continue;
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
  const roleCurrentCounts = new Map(DRAFT_ROLES.map((entryRole) => [entryRole,
    collectChampionCounts(currentGames, currentRoleStats, fallbackRoleStats, true, entryRole)]));
  const rolePreviousCounts = new Map(DRAFT_ROLES.map((entryRole) => [entryRole,
    collectChampionCounts(previousGames, previousRoleStats, earlierPreviousRoleStats, true, entryRole)]));
  const projectionBaselineByPatch = projectionReferencePatches.map((referencePatch) => {
    const referenceGames = eligiblePatchOverviewGames(projectionBaselineGames.filter((game) => normalizePatchKey(game.patch) === referencePatch));
    const referenceRoles = collectSliceRoleStats(referenceGames);
    return {
      patch: referencePatch,
      games: referenceGames,
      counts: collectChampionCounts(referenceGames, referenceRoles, referenceRoles, false),
    };
  });
  const exactFearlessGames = projectionBaselineGames.filter((game) => game.hasExactPickOrder !== false
    && Number.isFinite(game.gameNumber) && game.gameNumber >= 1 && game.gameNumber <= 5);
  const gameOneReferenceGames = eligiblePatchOverviewGames(exactFearlessGames.filter((game) => game.gameNumber === 1));
  const deeperReferenceGames = eligiblePatchOverviewGames(exactFearlessGames.filter((game) => game.gameNumber > 1));
  const gameOneReferenceRoles = collectSliceRoleStats(gameOneReferenceGames);
  const deeperReferenceRoles = collectSliceRoleStats(deeperReferenceGames);
  const gameOneReferenceCounts = collectChampionCounts(gameOneReferenceGames, gameOneReferenceRoles, gameOneReferenceRoles, false);
  const deeperReferenceCounts = collectChampionCounts(deeperReferenceGames, deeperReferenceRoles, deeperReferenceRoles, false);
  const percent = clampPresencePercent;
  const baselinePresenceRates = (championId: number): {
    presence: number; picks: number; bans: number; games: number; championGames: number; presenceStdDevPp: number;
  } => {
    const records = projectionBaselineByPatch.filter(({ games: referenceGames }) => referenceGames.length > 0);
    const weightTotal = records.reduce((sum, _record, index) => sum
      + PATCH_BASELINE_RECENCY_DECAY ** (records.length - index - 1), 0);
    const presenceByPatch = records.map((record, index) => ({
      rate: (record.counts.get(championId)?.appearances ?? 0) / record.games.length * 100,
      weight: PATCH_BASELINE_RECENCY_DECAY ** (records.length - index - 1),
    }));
    const weighted = (key: keyof MutableChampion) => weightTotal > 0
      ? records.reduce((sum, record, index) => {
        const weight = PATCH_BASELINE_RECENCY_DECAY ** (records.length - index - 1);
        const count = record.counts.get(championId)?.[key] ?? 0;
        return sum + (count / record.games.length * 100) * weight;
      }, 0) / weightTotal
      : 0;
    const presence = percent(weighted('appearances'));
    const variance = weightTotal > 0
      ? presenceByPatch.reduce((sum, entry) => sum + (entry.rate - presence) ** 2 * entry.weight, 0) / weightTotal
      : 0;
    return {
      presence,
      picks: percent(weighted('picks')),
      bans: percent(weighted('bans')),
      games: records.reduce((sum, record) => sum + record.games.length, 0),
      championGames: records.reduce((sum, record) => sum + (record.counts.get(championId)?.appearances ?? 0), 0),
      presenceStdDevPp: Number.isFinite(variance)
        ? Math.min(PATCH_META_MODEL_CONFIG.projection.maxPresenceRatePercent, Math.sqrt(Math.max(0, variance)))
        : 0,
    };
  };
  const baselineChampionIds = new Set(projectionBaselineByPatch.flatMap(({ counts }) => [...counts.keys()]));
  const baselineRoleTotals = new Map(DRAFT_ROLES.map((role) => [role.toUpperCase(), { presence: 0, picks: 0, bans: 0, count: 0 }]));
  const baselineGlobalTotal = { presence: 0, picks: 0, bans: 0, count: 0 };
  for (const championId of baselineChampionIds) {
    const rates = baselinePresenceRates(championId);
    baselineGlobalTotal.presence += rates.presence;
    baselineGlobalTotal.picks += rates.picks;
    baselineGlobalTotal.bans += rates.bans;
    baselineGlobalTotal.count += 1;
    const roles = rolesFromStats(projectionRoleLikelihoodStats, championId);
    const normalizedRoles = roles.length ? roles : roleForChampion(championId);
    for (const role of normalizedRoles) {
      const total = baselineRoleTotals.get(role.toUpperCase());
      if (!total) continue;
      total.presence += rates.presence;
      total.picks += rates.picks;
      total.bans += rates.bans;
      total.count += 1;
    }
  }
  const baselineRoleRates = new Map([...baselineRoleTotals].map(([role, total]) => [role, {
    presence: total.count ? clampPresencePercent(total.presence / total.count) : 0,
    picks: total.count ? clampPresencePercent(total.picks / total.count) : 0,
    bans: total.count ? clampPresencePercent(total.bans / total.count) : 0,
  }]));
  const baselineGlobalRates = {
    presence: baselineGlobalTotal.count ? clampPresencePercent(baselineGlobalTotal.presence / baselineGlobalTotal.count) : 0,
    picks: baselineGlobalTotal.count ? clampPresencePercent(baselineGlobalTotal.picks / baselineGlobalTotal.count) : 0,
    bans: baselineGlobalTotal.count ? clampPresencePercent(baselineGlobalTotal.bans / baselineGlobalTotal.count) : 0,
  };
  const coldStartBaselineRates = (
    roles: readonly string[],
    roleShares: Readonly<Record<string, number>>,
    requestedRoleName?: string,
  ) => {
    if (requestedRoleName) return baselineRoleRates.get(requestedRoleName.toUpperCase()) ?? baselineGlobalRates;
    const roleEntries = roles.map((role) => ({
      rates: baselineRoleRates.get(role.toUpperCase()),
      share: Math.max(0, roleShares[role.toUpperCase()] ?? 0),
    })).filter((entry) => entry.rates && entry.share > 0);
    const shareTotal = roleEntries.reduce((sum, entry) => sum + entry.share, 0);
    if (!roleEntries.length || shareTotal <= 0) return baselineGlobalRates;
    return {
      presence: clampPresencePercent(roleEntries.reduce((sum, entry) => sum + entry.rates!.presence * entry.share, 0) / shareTotal),
      picks: clampPresencePercent(roleEntries.reduce((sum, entry) => sum + entry.rates!.picks * entry.share, 0) / shareTotal),
      bans: clampPresencePercent(roleEntries.reduce((sum, entry) => sum + entry.rates!.bans * entry.share, 0) / shareTotal),
    };
  };
  const baselineFearlessDepth = (championId: number): {
    gameOneRate: number | null;
    deeperRate: number | null;
    gameOneGames: number;
    deeperGames: number;
  } => {
    return {
      gameOneRate: gameOneReferenceGames.length
        ? percent((gameOneReferenceCounts.get(championId)?.appearances ?? 0) / gameOneReferenceGames.length * 100)
        : null,
      deeperRate: deeperReferenceGames.length
        ? percent((deeperReferenceCounts.get(championId)?.appearances ?? 0) / deeperReferenceGames.length * 100)
        : null,
      gameOneGames: gameOneReferenceGames.length,
      deeperGames: deeperReferenceGames.length,
    };
  };
  const balanceEntries = normalizedFeedEntries(patchBalanceFeed);
  const patchBalanceEntry = balanceEntries.get(patch);
  const balanceByChampion = new Map((patchBalanceEntry?.champions ?? []).map((prior) => [prior.championId, prior]));
  const projectionReferenceRecords = projectionBaselineByPatch.filter(({ games: referenceGames }) => referenceGames.length > 0);
  const referenceWeight = (index: number) => PATCH_BASELINE_RECENCY_DECAY ** (projectionReferenceRecords.length - index - 1);
  const referenceWeightTotal = projectionReferenceRecords.reduce((sum, _record, index) => sum + referenceWeight(index), 0);
  const earliestProjectionReference = projectionReferencePatches[0];
  const projectionFeedPatches = projectionEligible && earliestProjectionReference
    ? [...balanceEntries.keys()]
      .filter((candidate) => comparePatchChronology(candidate, earliestProjectionReference) > 0 && comparePatchChronology(candidate, patch) <= 0)
      .sort(comparePatchChronology)
    : [];
  const systemExposureByChampion = new Map<number, PatchSystemExposureProjection>();
  if (projectionEligible && referenceWeightTotal > 0) {
    const weightedSystemTotals = new Map<number, {
      deltaPp: number;
      exposureRate: number;
      gamesPlayed: number;
      tags: Set<string>;
      causes: Map<string, PatchSystemExposureProjection['causes'][number]>;
    }>();
    for (const [index, reference] of projectionReferenceRecords.entries()) {
      const weight = referenceWeight(index) / referenceWeightTotal;
      const gamesThroughReference = eligiblePatchOverviewGames(allGames.filter((game) => isInLeague(game)
        && gameCalendarYear(game) !== undefined
        && (gameCalendarYear(game) ?? 0) >= PATCH_SCHEMA_CONFIG.modernYearBasedStart
        && normalizePatchKey(game.patch)
        && comparePatchChronology(normalizePatchKey(game.patch), reference.patch) <= 0));
      const itemReferencePatchesThrough = projectionReferencePatches.filter((candidate) =>
        comparePatchChronology(candidate, reference.patch) <= 0);
      const exposure = calculateCumulativeSystemExposure(
        patchBalanceFeed,
        calibration,
        reference.patch,
        patch,
        buildPatchExposureEvidence(
          gamesThroughReference,
          options.rolePicks,
          buildPatchItemBuildRates(gamesThroughReference, itemReferencePatchesThrough),
        ),
      );
      for (const [championId, projection] of exposure) {
        const total = weightedSystemTotals.get(championId) ?? {
          deltaPp: 0,
          exposureRate: 0,
          gamesPlayed: 0,
          tags: new Set<string>(),
          causes: new Map<string, PatchSystemExposureProjection['causes'][number]>(),
        };
        total.deltaPp += projection.deltaPp * weight;
        total.exposureRate += projection.exposureRate * weight;
        total.gamesPlayed = Math.max(total.gamesPlayed, projection.gamesPlayed);
        projection.tags.forEach((tag) => total.tags.add(tag));
        for (const cause of projection.causes) {
          const key = `${cause.patch}:${cause.direction}:${cause.coachTag}:${cause.itemName ?? ''}`;
          const priorCause = total.causes.get(key);
          total.causes.set(key, {
            ...cause,
            estimatedShiftPp: (priorCause?.estimatedShiftPp ?? 0) + cause.estimatedShiftPp * weight,
          });
        }
        weightedSystemTotals.set(championId, total);
      }
    }
    for (const [championId, projection] of weightedSystemTotals) {
      systemExposureByChampion.set(championId, {
        championId,
        deltaPp: Math.max(-MAX_COMBINED_DRAFT_RIPPLE_PP, Math.min(MAX_COMBINED_DRAFT_RIPPLE_PP, projection.deltaPp)),
        exposureRate: clampPresencePercent(projection.exposureRate),
        gamesPlayed: projection.gamesPlayed,
        tags: [...projection.tags].sort(),
        causes: [...projection.causes.values()].sort((left, right) => comparePatchChronology(left.patch, right.patch)
          || left.coachTag.localeCompare(right.coachTag)),
      });
    }
  }
  const projectionChampionIds = new Set(projectionFeedPatches.flatMap((candidate) =>
    balanceEntries.get(candidate)?.champions.map((prior) => prior.championId) ?? []));
  for (const championId of systemExposureByChampion.keys()) projectionChampionIds.add(championId);
  const championIds = new Set<number>([
    ...currentCounts.keys(),
    ...previousCounts.keys(),
    ...balanceByChampion.keys(),
    ...projectionChampionIds,
    ...(projectionEligible ? options.championById?.keys() ?? [] : []),
  ]);
  const directAdjustmentByChampion = new Map<number, number>();
  if (projectionEligible) {
    for (const championId of championIds) {
      const directAdjustment = referenceWeightTotal > 0
        ? projectionReferenceRecords.reduce((sum, reference, index) => sum
          + calculateCumulativePatchAdjustment(patchBalanceFeed, calibration, reference.patch, patch, championId).deltaPp
            * (referenceWeight(index) / referenceWeightTotal), 0)
        : 0;
      directAdjustmentByChampion.set(championId, directAdjustment + (systemExposureByChampion.get(championId)?.deltaPp ?? 0));
    }
  }
  const matchupRipples = projectionEligible
    ? projectPatchMatchupRipples(projectionBaselineGames, options.rolePicks ?? [], directAdjustmentByChampion)
    : new Map<number, PatchMatchupRippleProjection>();
  const projectionMatchupMatrix = projectionEligible
    ? buildPatchMatchupMatrix(projectionBaselineGames, options.rolePicks ?? [])
    : { overall: {}, sameRole: {} };
  const emergenceMatchupMatrix = buildPatchMatchupMatrix(emergenceRecentGames, options.rolePicks ?? []);
  const directBuffChampions = new Set(projectionFeedPatches.flatMap((candidate) =>
    (balanceEntries.get(candidate)?.champions ?? [])
      .filter((prior) => prior.direction === 'buff')
      .map((prior) => prior.championId)));
  const synergyRipples = projectionEligible
    ? projectPatchSynergyRipples(projectionBaselineGames, options.rolePicks ?? [], directAdjustmentByChampion, directBuffChampions)
    : new Map<number, PatchSynergyRippleProjection>();
  const rolePoolProjections = projectionEligible
    ? projectRolePoolPresence([...championIds].map((championId) => {
      const historicalBaseline = baselinePresenceRates(championId);
      const roles = rolesForSliceChampion(championId, projectionRoleLikelihoodStats, projectionRoleLikelihoodStats);
      const roleShares = projectionRoleSharesForChampion(championId, roles);
      const baseline = historicalBaseline.championGames === 0
        ? coldStartBaselineRates(roles, roleShares)
        : historicalBaseline;
      const combinedDraftRipple = combinePatchDraftRipples(
        matchupRipples.get(championId)?.deltaPp ?? 0,
        synergyRipples.get(championId)?.deltaPp ?? 0,
      );
      const patchAdjustmentPp = Math.max(-MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP, Math.min(
        MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP,
        (directAdjustmentByChampion.get(championId) ?? 0) + combinedDraftRipple,
      ));
      const poolEvidence = rolePoolSeriesEvidence.get(championId);
      const balanceEntry = balanceByChampion.get(championId);
      const seedEligible = directBuffChampions.has(championId)
        || balanceEntry?.changeType === 'mechanic'
        || balanceEntry?.direction === 'rework'
        || /REWORK|MECHANIC/i.test(balanceEntry?.coachTag ?? '')
        || Math.abs(systemExposureByChampion.get(championId)?.deltaPp ?? 0) >= 2;
      return {
        championId,
        baselinePresenceRate: baseline.presence,
        baselinePickRate: baseline.picks,
        baselineBanRate: baseline.bans,
        roleShares,
        patchAdjustmentPp,
        directBuff: directBuffChampions.has(championId),
        seedEligible,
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
    const earlyObservedPresenceRate = projectionEligible && currentGames.length > 0
      && currentGames.length <= PATCH_META_MODEL_CONFIG.baseline.maxTargetGames
      ? currentPresenceRate
      : null;
    const lastProOverallPresenceRate = previousGames.length ? percent(previousProjection.appearances / previousGames.length * 100) : 0;
    const observedCurrentRoles = rolesFromStats(currentRoleStats, championId);
    const modernHistoricalRoles = rankedRolesFromStats(modernRoleLikelihoodStats, championId);
    const roles = projectionEligible && currentGames.length === 0
      ? rolesFromStats(fallbackRoleStats, championId).length
        ? rolesFromStats(fallbackRoleStats, championId)
        : modernHistoricalRoles.length ? modernHistoricalRoles : rolesForSliceChampion(championId, currentRoleStats, fallbackRoleStats)
      : rolesForSliceChampion(championId, currentRoleStats, fallbackRoleStats);
    const primaryRole = modernHistoricalRoles[0] ?? roles[0] ?? null;
    const historicalRoles = rolesFromStats(roleLikelihoodStats, championId);
    const roleShares = recentRoleSharesForChampion(championId, roles);
    const projectionRoleShares = projectionEligible
      ? projectionRoleSharesForChampion(championId, roles)
      : roleShares;
    const roleCounts = roleLikelihoodStats.rawRolesByChampion.get(championId) ?? new Map<string, number>();
    const roleHistoryCounts = Object.fromEntries(DRAFT_ROLES.map((entryRole) => [
      entryRole.toUpperCase(), roleCounts.get(entryRole) ?? 0,
    ]));
    const hasCurrentRoleEvidence = (currentRoleStats.picksByChampion.get(championId) ?? 0) > 0 && observedCurrentRoles.length > 0;
    const eligibleRoles = hasCurrentRoleEvidence
      ? observedCurrentRoles
      : [...new Set([...roles, ...(currentGames.length === 0
        ? projectionEligible ? modernHistoricalRoles : historicalRoles
        : [])])];
    if (requestedRole && !eligibleRoles.includes(requestedRole)) continue;
    const appliedRoleShare = requestedRole ? projectionRoleShares[requestedRole.toUpperCase()] ?? 0 : 1;
    const balance = balanceByChampion.get(championId);
    const directAdjustmentPp = directAdjustmentByChampion.get(championId) ?? 0;
    const matchupRipple = matchupRipples.get(championId);
    const synergyRipple = synergyRipples.get(championId);
    const systemExposure = systemExposureByChampion.get(championId);
    const recentBaseline = baselinePresenceRates(championId);
    const coldStartPriorApplied = projectionEligible && recentBaseline.championGames === 0;
    const coldStartPrior = coldStartPriorApplied
      ? coldStartBaselineRates(roles, projectionRoleShares, requestedRole)
      : null;
    const projectionBaselinePresenceRate = projectionEligible
      ? percent((coldStartPrior?.presence ?? recentBaseline.presence) * (coldStartPrior ? 1 : appliedRoleShare))
      : requestedRole ? percent(lastProOverallPresenceRate * appliedRoleShare) : lastProOverallPresenceRate;
    const baselinePickRate = projectionEligible
      ? percent((coldStartPrior?.picks ?? recentBaseline.picks) * (coldStartPrior ? 1 : appliedRoleShare))
      : currentGames.length ? percent(current.picks / currentGames.length * 100) : 0;
    const baselineBanRate = projectionEligible
      ? percent((coldStartPrior?.bans ?? recentBaseline.bans) * (coldStartPrior ? 1 : appliedRoleShare))
      : currentGames.length ? percent(current.bans / currentGames.length * 100) : 0;
    const roleAdjustedCurrentPresenceRate = currentPresenceRate;
    const roleProjection = rolePoolProjections.get(championId);
    const projectedPresenceRate = projectionEligible
      ? percent(requestedRole
        ? roleProjection?.roleProjectedPresenceRates[requestedRole.toUpperCase()] ?? projectionBaselinePresenceRate
        : roleProjection?.projectedPresenceRate ?? projectionBaselinePresenceRate)
      : roleAdjustedCurrentPresenceRate;
    const rawProjectedPickRate = projectionEligible
      ? requestedRole
        ? roleProjection?.roleProjectedPickRates[requestedRole.toUpperCase()] ?? recentBaseline.picks * appliedRoleShare
        : roleProjection?.projectedPickRate ?? recentBaseline.picks
      : currentPickRate;
    const projectedPickRate = percent(Math.min(projectedPresenceRate, rawProjectedPickRate));
    const projectedBanRate = percent(Math.max(0, projectedPresenceRate - projectedPickRate));
    if (!isValidPatchPresenceSplit(projectedPickRate, projectedBanRate, projectedPresenceRate)) {
      throw new Error(`Invalid projected pick/ban presence split for champion ${championId}`);
    }
    const estimatedPresenceShiftPp = projectionEligible
      ? Math.abs(projectedPresenceRate - projectionBaselinePresenceRate) < 0.01
        ? 0
        : Math.max(-MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP, Math.min(MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP, projectedPresenceRate - projectionBaselinePresenceRate))
      : 0;
    const expectedProImpactScore = projectionEligible
      ? Math.round(percent(Math.abs(estimatedPresenceShiftPp) / MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP * 100) * 10) / 10
      : 0;
    const roleRedistributionPp = projectionEligible
      ? requestedRole
        ? roleProjection?.roleRedistributedPresencePp[requestedRole.toUpperCase()] ?? 0
        : roleProjection?.redistributedPresencePp ?? 0
      : 0;
    const championBalanceEffects = projectionFeedPatches.flatMap((candidate) =>
      (balanceEntries.get(candidate)?.champions ?? [])
        .filter((prior) => prior.championId === championId)
        .map((prior) => ({ patch: candidate, prior })));
    const itemBuildEvidence = projectionFeedPatches.flatMap((candidate) =>
      (balanceEntries.get(candidate)?.systemShifts ?? []).flatMap((shift) => {
        if (!shift.itemName) return [];
        const championEvidence = itemBuildRatesByChampion.get(championId);
        const itemRate = championEvidence?.itemBuildRates[normalizePatchItemName(shift.itemName)];
        return [{
          patch: candidate,
          itemName: shift.itemName,
          buildRatePercent: itemRate
            ? percent(itemRate.buildRate * 100)
            : championEvidence?.gameCount ? 0 : null,
          effectiveBuildRatePercent: itemRate
            ? percent(itemRate.effectiveBuildRate * 100)
            : championEvidence?.gameCount ? 0 : null,
          buildCount: itemRate?.buildCount ?? 0,
          gameCount: itemRate?.gameCount ?? championEvidence?.gameCount ?? 0,
          sampleReliability: itemRate?.sampleReliability ?? (championEvidence?.gameCount ? 0 : null),
          referencePatches: itemRate?.referencePatches ?? championEvidence?.referencePatches ?? [],
        }];
      }));
    const olderRoleTotal = rawRoleSampleCount(emergenceOlderRoleStats, championId);
    const recentRoleEffectiveSample = effectiveRoleSampleSize(emergenceRecentRoleStats, championId);
    const olderRoleEffectiveSample = effectiveRoleSampleSize(emergenceOlderRoleStats, championId);
    const recentRoleStartPatch = modernRolePatches.slice(-recentRolePatchCount)[0];
    const rolePatterns: Record<string, RegExp> = {
      TOP: /\bTOP(?:\s+LANE)?\b/i,
      JUNGLE: /\bJUNGLE\b/i,
      MID: /\bMID(?:\s+LANE)?\b/i,
      BOT: /\b(?:BOT|BOTTOM|ADC)\b/i,
      SUPPORT: /\b(?:SUPPORT|SUPP)\b/i,
    };
    const roleMatchesNote = (roleName: string, note: string) => rolePatterns[roleName.toUpperCase()]?.test(note) ?? false;
    const roleEmergenceCandidates = DRAFT_ROLES.flatMap((emergingRole) => {
      const recentRoleGames = emergenceRecentRoleStats.rawRolesByChampion.get(championId)?.get(emergingRole) ?? 0;
      const olderRoleGames = emergenceOlderRoleStats.rawRolesByChampion.get(championId)?.get(emergingRole) ?? 0;
      if (recentRoleGames === 0 || olderRoleTotal === 0) return [];
      const recentRoleShare = weightedRoleShare(emergenceRecentRoleStats, championId, emergingRole);
      const olderRoleShare = weightedRoleShare(emergenceOlderRoleStats, championId, emergingRole);
      if (recentRoleShare <= olderRoleShare) return [];
      const recentInterval = wilsonInterval(recentRoleShare * recentRoleEffectiveSample, recentRoleEffectiveSample);
      const olderInterval = wilsonInterval(olderRoleShare * olderRoleEffectiveSample, olderRoleEffectiveSample);
      if (!recentInterval || !olderInterval || recentInterval[0] <= olderInterval[1]) return [];

      const directPatchNotes = [...balanceEntries.entries()]
        .filter(([feedPatch]) => comparePatchChronology(feedPatch, patch) <= 0
          && (!recentRoleStartPatch || comparePatchChronology(feedPatch, recentRoleStartPatch) >= 0))
        .flatMap(([feedPatch, entry]) => (entry.champions ?? [])
          .filter((prior) => prior.championId === championId && roleMatchesNote(emergingRole, prior.coachTag))
          .map((prior) => `${formatPatchLabel(feedPatch)} · ${prior.coachTag}`));
      const itemBuildEvidenceForRole = [...balanceEntries.entries()]
        .filter(([feedPatch]) => comparePatchChronology(feedPatch, patch) <= 0
          && (!recentRoleStartPatch || comparePatchChronology(feedPatch, recentRoleStartPatch) >= 0))
        .flatMap(([feedPatch, entry]) => (entry.systemShifts ?? []).flatMap((shift) => {
          if (!shift.itemName
            || !(shift.affectedRoles ?? []).some((affectedRole) => normalizeOverviewRole(affectedRole) === emergingRole)
            || (shift.affectedChampionIds?.length && !shift.affectedChampionIds.includes(championId))) return [];
          const itemRate = itemBuildRatesByChampion.get(championId)?.itemBuildRates[normalizePatchItemName(shift.itemName)];
          return itemRate && itemRate.buildCount > 0
            ? [{
              itemName: itemRate.itemName ?? shift.itemName,
              buildRatePercent: percent(itemRate.buildRate * 100),
              gameCount: itemRate.gameCount,
            }]
            : [];
        }));
      const uniqueItemBuildEvidence = [...new Map(itemBuildEvidenceForRole.map((item) => [item.itemName, item])).values()];
      const sameRoleMatchups = Object.values(emergenceMatchupMatrix.sameRole)
        .filter((evidence) => evidence.championId === championId && normalizeOverviewRole(evidence.role) === emergingRole)
        .sort((left, right) => right.gamesAgainst - left.gamesAgainst || left.opponentChampionId - right.opponentChampionId);
      const sameRoleMatchupExample = sameRoleMatchups[0];
      const sameRoleMatchupGames = sameRoleMatchups.reduce((sum, evidence) => sum + evidence.gamesAgainst, 0);
      return [{
        role: emergingRole,
        recentSharePercent: Math.round(recentRoleShare * 1000) / 10,
        olderSharePercent: Math.round(olderRoleShare * 1000) / 10,
        shareChangePp: Math.round((recentRoleShare - olderRoleShare) * 1000) / 10,
        recentGames: recentRoleGames,
        olderGames: olderRoleGames,
        directPatchNotes: [...new Set(directPatchNotes)],
        itemBuildEvidence: uniqueItemBuildEvidence,
        sameRoleMatchupGames,
        ...(sameRoleMatchupExample ? {
          sameRoleMatchupExample: {
            opponentChampionId: sameRoleMatchupExample.opponentChampionId,
            outcomeGames: sameRoleMatchupExample.outcomeGames,
            winRatePercent: sameRoleMatchupExample.championWinRate === null
              ? null
              : percent(sameRoleMatchupExample.championWinRate * 100),
          },
        } : {}),
      }];
    }).sort((left, right) => (right.shareChangePp ?? 0) - (left.shareChangePp ?? 0)
      || DRAFT_ROLES.indexOf(left.role as typeof DRAFT_ROLES[number])
      - DRAFT_ROLES.indexOf(right.role as typeof DRAFT_ROLES[number]));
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
        ...(cause.itemBuildRate !== undefined ? { itemBuildRate: cause.itemBuildRate } : {}),
        ...(cause.itemBuildCount !== undefined ? { itemBuildCount: cause.itemBuildCount } : {}),
        ...(cause.itemBuildGameCount !== undefined ? { itemBuildGameCount: cause.itemBuildGameCount } : {}),
        ...(cause.itemSampleReliability !== undefined ? { itemSampleReliability: cause.itemSampleReliability } : {}),
        ...(cause.itemEffectiveBuildRate !== undefined ? { itemEffectiveBuildRate: cause.itemEffectiveBuildRate } : {}),
        ...(cause.itemBuildReferencePatches ? { itemBuildReferencePatches: cause.itemBuildReferencePatches } : {}),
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
    const earlyCounter = earlyObservedPresenceRate === null ? undefined : Object.values(projectionMatchupMatrix.sameRole)
      .filter((entry) => entry.championId === championId
        && entry.outcomeGames >= 5
        && entry.championWinRate !== null
        && entry.championWinRate >= 0.55
        && currentGames.length > 0
        && (currentCounts.get(entry.opponentChampionId)?.appearances ?? 0) / currentGames.length >= 0.15)
      .sort((left, right) => right.outcomeGames - left.outcomeGames
        || (right.championWinRate ?? 0) - (left.championWinRate ?? 0)
        || left.opponentChampionId - right.opponentChampionId)[0];
    const directBalanceEntry = balanceByChampion.get(championId);
    const earlyDivergenceTag = earlyObservedPresenceRate === null
      ? null
      : directBalanceEntry?.direction === 'buff' && currentPresenceRate <= projectedPresenceRate - 3
        ? 'Potential sleeper'
        : directBalanceEntry?.direction === 'nerf' && currentPresenceRate >= projectedPresenceRate + 4
          ? 'Early fad / comfort lag'
          : !directBalanceEntry && currentPresenceRate >= projectionBaselinePresenceRate + 8
            ? earlyCounter
              ? `Unchanged, surging early — counter to ${options.championById?.get(earlyCounter.opponentChampionId)?.name?.trim() || `Champion ${earlyCounter.opponentChampionId}`}`
              : 'Unchanged, surging early — system/meta shift'
            : null;
    const depth = baselineFearlessDepth(championId);
    const rolePresenceRates = Object.fromEntries(DRAFT_ROLES.map((entryRole) => {
      const counts = roleCurrentCounts.get(entryRole)?.get(championId);
      return [entryRole.toUpperCase(), currentGames.length ? percent((counts?.appearances ?? 0) / currentGames.length * 100) : 0];
    }));
    const roleTrendPp = Object.fromEntries(DRAFT_ROLES.map((entryRole) => {
      const currentRole = roleCurrentCounts.get(entryRole)?.get(championId);
      const previousRole = rolePreviousCounts.get(entryRole)?.get(championId);
      const trend = currentGames.length > 0 && previousGames.length > 0
        ? percent((currentRole?.picks ?? 0) / currentGames.length * 100)
          - percent((previousRole?.picks ?? 0) / previousGames.length * 100)
        : null;
      return [entryRole.toUpperCase(), trend === null ? null : clampPresenceDeltaPp(trend)];
    }));
    const roleProjectedPresenceRates = Object.fromEntries(DRAFT_ROLES.map((entryRole) => {
      const key = entryRole.toUpperCase();
      const roleProjectionRate = roleProjection?.roleProjectedPresenceRates[key];
      return [key, projectionEligible && typeof roleProjectionRate === 'number' && Number.isFinite(roleProjectionRate)
        ? percent(roleProjectionRate)
        : rolePresenceRates[key] ?? 0];
    }));
    const roleProjectedPickRates = Object.fromEntries(DRAFT_ROLES.map((entryRole) => {
      const key = entryRole.toUpperCase();
      const roleProjectionRate = roleProjection?.roleProjectedPickRates[key];
      return [key, projectionEligible && typeof roleProjectionRate === 'number' && Number.isFinite(roleProjectionRate)
        ? percent(roleProjectionRate)
        : rolePresenceRates[key] ?? 0];
    }));
    const roleProjectedBanRates = Object.fromEntries(DRAFT_ROLES.map((entryRole) => {
      const key = entryRole.toUpperCase();
      const roleProjectionRate = roleProjection?.roleProjectedBanRates[key];
      return [key, projectionEligible && typeof roleProjectionRate === 'number' && Number.isFinite(roleProjectionRate)
        ? percent(roleProjectionRate)
        : 0];
    }));
    const roleAdjustedMatchupRipplePp = matchupRipple ? matchupRipple.deltaPp * appliedRoleShare : 0;
    const roleAdjustedSynergyRipplePp = synergyRipple ? synergyRipple.deltaPp * appliedRoleShare : 0;
    const roleAdjustedSystemExposurePp = (systemExposure?.deltaPp ?? 0) * appliedRoleShare;
    const signalType = championBalanceEffects.length > 0
      ? 'direct'
      : Math.abs(roleAdjustedMatchupRipplePp) > 0.01
        || Math.abs(roleAdjustedSynergyRipplePp) > 0.01
        || Math.abs(roleAdjustedSystemExposurePp) > 0.01
        ? 'indirect'
        : 'baseline';
    const projectionConfidence = getPatchProjectionConfidenceTier(
      projectionBacktest,
      projectionEligible ? recentBaseline.games : 0,
      Math.abs(estimatedPresenceShiftPp) >= 0.05,
      {
        signalType,
        impactMagnitudePp: Math.abs(estimatedPresenceShiftPp),
        baselineVariancePp: recentBaseline.presenceStdDevPp,
        earlyObservedPresenceRate,
        projectedPresenceRate,
        earlyGames: currentGames.length,
      },
    );
    const uncertaintyBandPp = getPatchProjectionUncertaintyBandPp({
      baselineGames: projectionEligible ? recentBaseline.games : 0,
      baselineVariancePp: recentBaseline.presenceStdDevPp,
      confidenceTier: projectionConfidence,
      signalType,
      earlyGames: currentGames.length,
      earlyObservedPresenceRate,
      projectedPresenceRate,
    });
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
    const coldStartPriorRole = coldStartPriorApplied ? requestedRole ?? primaryRole ?? roles[0] ?? null : null;
    const proImpactNote = coldStartPriorApplied
      ? `No recent history — prior from the ${coldStartPriorRole ?? 'global'} role average. ${baseProImpactNote}`
      : baseProImpactNote;
    statsById.set(championId, {
      championId,
      championName: options.championById?.get(championId)?.name?.trim() || `Champion ${championId}`,
      roles,
      primaryRole,
      emergingRoles: roleEmergenceCandidates,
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
        ? clampPresenceDeltaPp(currentPickRate - previousPickRate)
        : null,
      patchPresenceTrendPp: currentGames.length > 0 && previousGames.length > 0
        ? clampPresenceDeltaPp(currentPickRate - previousPickRate)
        : null,
      hasTrend: currentGames.length > 0 && previousGames.length > 0,
      lastProPresenceRate: projectionBaselinePresenceRate,
      coldStartPriorApplied,
      coldStartPriorRole,
      baselinePickRate,
      baselineBanRate,
      projectedPresenceRate,
      projectedPickRate,
      projectedBanRate,
      roleShares: projectionEligible ? projectionRoleShares : roleShares,
      roleHistoryCounts,
      rolePresenceRates,
      roleTrendPp,
      roleProjectedPresenceRates,
      roleProjectedPickRates,
      roleProjectedBanRates,
      expectedProImpactScore,
      estimatedPresenceShiftPp,
      uncertaintyBandPp,
      baselineAnchorGames: projectionEligible ? recentBaseline.games : previousGames.length,
      baselinePresenceStdDevPp: recentBaseline.presenceStdDevPp,
      earlyObservedPresenceRate: earlyObservedPresenceRate === null ? null : percent(earlyObservedPresenceRate),
      earlyDivergenceTag,
      earlyCounterChampionId: earlyCounter?.opponentChampionId ?? null,
      earlyCounterGames: earlyCounter?.outcomeGames ?? 0,
      earlyCounterWinRate: earlyCounter?.championWinRate === null || earlyCounter?.championWinRate === undefined
        ? null
        : percent(earlyCounter.championWinRate * 100),
      gameOneBaselinePresenceRate: depth.gameOneRate,
      deeperFearlessBaselinePresenceRate: depth.deeperRate,
      gameOneBaselineGames: depth.gameOneGames,
      deeperFearlessBaselineGames: depth.deeperGames,
      roleRedistributionPp,
      synergyRipplePp: roleAdjustedSynergyRipplePp,
      ...(synergyRipple ? { synergyRippleFrom: synergyRipple.sourceChampionId } : {}),
      projectionConfidence,
      projectionCauses,
      itemBuildEvidence,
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
    calibrationMode: calibration.mode,
    playedPatchTimeline,
    projectionReferencePatches,
    projectionEligible,
    historicalDeltaTrainingPairs: calibration.historicalDeltaTrainingPairs,
    patchCatalogIndex: buildPatchCatalogIndex(games, patchBalanceFeed),
    itemBuildCoverage,
    itemBuildReferencePatches,
    itemBuildReferenceCoverage,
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
    if (evidence.outcomeGames < PATCH_META_MODEL_CONFIG.ripples.matchupMinimumOutcomeGames) continue;

    const matchupEdgePp = normalizeMatchupEdge(
      evidence.championWinRate,
      championBaseline,
      sourceBaseline,
      evidence.outcomeGames,
    );
    if (matchupEdgePp >= 0) continue;
    const matchupStrength = Math.max(0, Math.min(1,
      -matchupEdgePp / PATCH_META_MODEL_CONFIG.ripples.matchupEdgeScalePp));
    const sampleWeight = evidence.outcomeGames
      / (evidence.outcomeGames + PATCH_META_MODEL_CONFIG.ripples.matchupSamplePrior);
    const sourceProUsageRate = sourceResults.pickedGames.size / eligibleGames.length;
    const usageWeight = Math.max(0, Math.min(1,
      sourceProUsageRate / PATCH_META_MODEL_CONFIG.ripples.matchupUsageScale));
    const contribution = -directImpact * matchupStrength * sampleWeight * usageWeight
      * PATCH_META_MODEL_CONFIG.ripples.matchupContributionScale;
    if (!Number.isFinite(contribution)
      || Math.abs(contribution) < PATCH_META_MODEL_CONFIG.ripples.minimumContributionPp) continue;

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
    const hasExactFearlessDepth = game.hasExactPickOrder !== false
      && Number.isFinite(game.gameNumber) && game.gameNumber >= 1 && game.gameNumber <= 5;
    const depth = hasExactFearlessDepth ? game.gameNumber : undefined;
    for (const side of ['blue', 'red'] as const) {
      for (const pick of gamePicks.picksBySide.get(side) ?? []) {
        const key = `${game.gameId}\u0000${pick.teamId}\u0000${pick.championId}`;
        const roles = rolesByOccurrence.get(key);
        if (roles?.size !== 1) continue;
        const role = [...roles][0];
        const picks = rolePickGamesByChampion.get(pick.championId) ?? {};
        picks[role] = (picks[role] ?? 0) + 1;
        rolePickGamesByChampion.set(pick.championId, picks);
        if (depth !== undefined) {
          const depthRecord = roleSeriesDepthTotals.get(pick.championId) ?? {};
          const current = depthRecord[role] ?? { depthTotal: 0, count: 0 };
          current.depthTotal += depth;
          current.count += 1;
          depthRecord[role] = current;
          roleSeriesDepthTotals.set(pick.championId, depthRecord);
        }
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
    if (!Number.isFinite(sourceBuffPp)
      || sourceBuffPp < PATCH_META_MODEL_CONFIG.ripples.synergyMinimumBuffPp
      || pair.pairedGames < PATCH_META_MODEL_CONFIG.ripples.synergyMinimumPairGames) continue;
    const targetRolePickGames = rolePicksByChampion.get(`${pair.championId}:${pair.role}`) ?? 0;
    const pairShare = Math.max(0, Math.min(1, pair.pairedGames / Math.max(1, targetRolePickGames)));
    const sampleWeight = pair.pairedGames / (pair.pairedGames + PATCH_META_MODEL_CONFIG.ripples.synergySamplePrior);
    const pairWinRate = pair.outcomes ? pair.wins / pair.outcomes : PATCH_META_MODEL_CONFIG.ripples.neutralWinRate;
    const rawDelta = sourceBuffPp * PATCH_META_MODEL_CONFIG.ripples.synergyContributionScale * sampleWeight * pairShare
      * (PATCH_META_MODEL_CONFIG.ripples.synergyWinRateFloor
        + PATCH_META_MODEL_CONFIG.ripples.synergyWinRateScale * pairWinRate);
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