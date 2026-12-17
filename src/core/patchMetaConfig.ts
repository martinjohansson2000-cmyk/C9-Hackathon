/**
 * Shared patch-schema and Patch Overview model settings.
 *
 * Riot's historical labels need era-aware interpretation: 2014 uses `4.x`,
 * 2024 aliases `14.x` normalize to `24.x`, and the first three 2025 releases
 * retain their themed names before annual numbering resumes at `25.4`. The
 * current live cutoff controls forecast eligibility; parsing still recognizes
 * later year-based labels so the audit can quarantine them explicitly.
 */
export const PATCH_SCHEMA_CONFIG = Object.freeze({
  modernYearBasedStart: 2025,
  currentLivePatch: '26.24',
  earliestAuditedYear: 2014,
  latestAuditedYear: 2026,
  auditDateStart: '2014-01-01',
  auditDateEndExclusive: '2027-01-01',
  twoDigitYearPrefixStart: 20,
  legacyYearPrefixStart: 3,
  legacyYearPrefixEnd: 19,
  legacyYearBase: 2010,
  calendarYearPrefixBase: 2000,
  numberingTransitionYear: 2024,
  minRegularPatchNumber: 1,
  maxRegularPatchNumber: 25,
  max2024PatchNumber: 24,
  maxModernYearPatchNumber: 24,
  annualPatchNumberLimitsByYear: {
    2022: 23,
  },
  legacyPatchNumberLimitsByYear: {
    2013: 15,
    2014: 20,
  },
  maxSeasonSegment: 3,
  maxTwoDigitYearPrefix: 99,
  /** Annual patch-number at which each known thematic season began. */
  thematicSeasonPatchStarts: {
    2025: [1, 9, 17],
    2026: [1, 9, 15],
  },
  /** 2025 S1 compatibility labels ended after the first three releases; later IDs use annual numbering. */
  themedPatchLabelThrough: {
    2025: 3,
  },
} as const);

/** Official season transitions; dates are independent of annual patch numbering. */
export const THEMATIC_SEASON_BOUNDARIES = Object.freeze([
  { annualCycleYear: 2025, thematicSeason: 1, effectiveDate: '2025-01-08', patch: '25.S1.1', sourceUrl: 'https://www.leagueoflegends.com/en-us/news/game-updates/patch-25-s1-1-notes' },
  { annualCycleYear: 2025, thematicSeason: 2, effectiveDate: '2025-04-30', patch: '25.9', sourceUrl: 'https://www.leagueoflegends.com/en-us/news/game-updates/patch-25-09-notes' },
  { annualCycleYear: 2025, thematicSeason: 3, effectiveDate: '2025-08-27', patch: '25.17', sourceUrl: 'https://www.leagueoflegends.com/en-us/news/game-updates/patch-25-17-notes' },
  { annualCycleYear: 2026, thematicSeason: 1, effectiveDate: '2026-01-08', patch: '26.1', sourceUrl: 'https://www.leagueoflegends.com/en-us/news/game-updates/league-of-legends-patch-26-1-notes' },
  { annualCycleYear: 2026, thematicSeason: 2, effectiveDate: '2026-04-29', patch: '26.9', sourceUrl: 'https://www.leagueoflegends.com/en-us/news/game-updates/league-of-legends-patch-26-9-notes' },
  { annualCycleYear: 2026, thematicSeason: 3, effectiveDate: '2026-07-29', patch: '26.15', sourceUrl: 'https://www.leagueoflegends.com/en-us/news/game-updates/league-of-legends-patch-26-15-notes' },
] as const);

/** Limits and reporting thresholds for the read-only patch database audit. */
export const PATCH_AUDIT_CONFIG = Object.freeze({
  earliestSeasonYear: PATCH_SCHEMA_CONFIG.earliestAuditedYear,
  latestSeasonYear: PATCH_SCHEMA_CONFIG.latestAuditedYear,
  duplicateGameIdSampleSize: 20,
} as const);

/** Typed, documented knobs for projection, calibration, ripples, and confidence. */
const MAX_PATCH_PRESENCE_DELTA_PP = 15;
const ZERO_BASELINE_SEED_RATE_PERCENT = 0.5;

export const PATCH_META_MODEL_CONFIG = Object.freeze({
  baseline: {
    modernStartYear: PATCH_SCHEMA_CONFIG.modernYearBasedStart,
    referencePatchCount: 3,
    recencyDecay: 0.72,
    maxTargetGames: 10,
  },
  patchNotes: {
    /** Each intervening patch step multiplies older note influence by 0.75. */
    recencyDecay: 0.75,
    maxAdjustmentPp: MAX_PATCH_PRESENCE_DELTA_PP,
  },
  projection: {
    minPresenceRatePercent: 0,
    maxPresenceRatePercent: 100,
    maxDeltaPp: MAX_PATCH_PRESENCE_DELTA_PP,
    baselineLogitSeedRatePercent: ZERO_BASELINE_SEED_RATE_PERCENT,
    logitProbabilityEpsilon: 0.0001,
    maxLogitMagnitude: 20,
    logitScalePp: 25,
  },
  calibration: {
    sparsePriorAlpha: 7,
    minimumEmpiricalTransitions: 2,
    minimumRidgeRows: 6,
    ridgeLambda: 4,
    cohortPriorObservations: 12,
  },
  ripples: {
    matchupCapPp: 3,
    matchupMinimumOutcomeGames: 2,
    matchupEdgeScalePp: 25,
    matchupUsageScale: 0.2,
    matchupContributionScale: 0.25,
    matchupSamplePrior: 4,
    synergyCapPp: 2,
    synergyMinimumBuffPp: 2,
    synergyMinimumPairGames: 2,
    synergyContributionScale: 0.2,
    synergySamplePrior: 4,
    synergyWinRateFloor: 0.65,
    synergyWinRateScale: 0.35,
    neutralWinRate: 0.5,
    minimumContributionPp: 0.01,
    combinedDraftCapPp: 4,
    systemExposureCapPp: 3,
    systemExposureDamping: 0.5,
  },
  itemBuild: {
    gameSamplePrior: 12,
    buildCountSamplePrior: 3,
  },
  rolePool: {
    /** Softmax utility shift per signal percentage point. */
    softmaxBeta: 0.08,
    likelihoodPriorGames: 2,
    zeroBaselineSeedPp: ZERO_BASELINE_SEED_RATE_PERCENT,
    minimumSystemSeedPp: 2,
    positiveBanSignalShare: 0.25,
    negativeBanAbsorptionBase: 0.35,
    negativeBanAbsorptionPresenceScale: 0.65,
  },
  roleHistory: {
    recencyHalfLifeDays: 180,
    halfLifeDecayBase: 0.5,
    patchRecencyDecay: 0.5,
    emergingCandidateRecentPatchShare: 0.5,
  },
  confidence: {
    minimumBaselineGames: 3,
    minimumBacktestForecasts: 4,
    minimumSignalMagnitudePp: 0.5,
    high: {
      minimumPairedPatches: 3,
      minimumForecasts: 12,
      maximumMeanAbsoluteErrorPp: 6,
      minimumBaselineGames: 10,
      minimumDirectSignalPp: 2,
      maximumBaselineVariancePp: 10,
      maximumEarlyDivergencePp: 5,
    },
    medium: {
      minimumPairedPatches: 2,
      minimumForecasts: 4,
      maximumMeanAbsoluteErrorPp: 10,
      maximumAbsoluteErrorPp: 20,
      minimumBaselineGamesDirect: 8,
      minimumBaselineGamesIndirect: 12,
      minimumSignalPp: 1,
      maximumBaselineVariancePp: 20,
      maximumEarlyDivergencePp: 10,
    },
    tierOrderingMinimumForecasts: 4,
    uncertainty: {
      sampleMultiplier: 16,
      baselineVarianceScale: 0.2,
      signalPenaltyPp: { direct: 0.75, indirect: 2, baseline: 3.5 },
      confidenceAdjustmentPp: { high: -1, medium: 0, low: 1.5 },
      maximumEarlyGames: 10,
      earlyDivergenceScale: 0.3,
      maximumEarlyDivergenceContributionPp: 6,
      minimumBandPp: 0.5,
      maximumBandPp: 25,
    },
  },
} as const);

/** Fixed order used for reproducible walk-forward stage ablations. */
export const PATCH_IMPACT_ABLATION_STAGES = Object.freeze([
  { key: 'baseline', label: 'Recency-weighted 2025+ baseline' },
  { key: 'direct', label: '+ Direct patch notes' },
  { key: 'systemItem', label: '+ Observed system / GRID item ripples' },
  { key: 'counterSynergy', label: '+ Counter / synergy ripples' },
  { key: 'roleSoftmax', label: '+ Role-pool softmax' },
] as const);

export type PatchImpactAblationStageKey = typeof PATCH_IMPACT_ABLATION_STAGES[number]['key'];

// Compatibility exports keep existing call sites stable while storing the
// actual tuning values in one typed configuration module.
export const CURRENT_LIVE_PATCH = PATCH_SCHEMA_CONFIG.currentLivePatch;
export const DEFAULT_PATCH_IMPACT_ALPHA = PATCH_META_MODEL_CONFIG.calibration.sparsePriorAlpha;
export const PATCH_RECENCY_DECAY = PATCH_META_MODEL_CONFIG.patchNotes.recencyDecay;
export const PATCH_BASELINE_RECENCY_DECAY = PATCH_META_MODEL_CONFIG.baseline.recencyDecay;
export const ITEM_BUILD_RECENCY_DECAY = PATCH_META_MODEL_CONFIG.baseline.recencyDecay;
export const MAX_CUMULATIVE_PATCH_ADJUSTMENT_PP = PATCH_META_MODEL_CONFIG.projection.maxDeltaPp;
export const MAX_MATCHUP_RIPPLE_PP = PATCH_META_MODEL_CONFIG.ripples.matchupCapPp;
export const MAX_SYNERGY_RIPPLE_PP = PATCH_META_MODEL_CONFIG.ripples.synergyCapPp;
export const MAX_COMBINED_DRAFT_RIPPLE_PP = PATCH_META_MODEL_CONFIG.ripples.combinedDraftCapPp;
export const MAX_SYSTEM_EXPOSURE_RIPPLE_PP = PATCH_META_MODEL_CONFIG.ripples.systemExposureCapPp;
export const SYSTEM_EXPOSURE_DAMPING = PATCH_META_MODEL_CONFIG.ripples.systemExposureDamping;
export const ROLE_LIKELIHOOD_PRIOR_GAMES = PATCH_META_MODEL_CONFIG.rolePool.likelihoodPriorGames;
export const COHORT_SENSITIVITY_PRIOR_OBSERVATIONS = PATCH_META_MODEL_CONFIG.calibration.cohortPriorObservations;
export const ROLE_SOFTMAX_BETA = PATCH_META_MODEL_CONFIG.rolePool.softmaxBeta;
export const PATCH_IMPACT_RIDGE_LAMBDA = PATCH_META_MODEL_CONFIG.calibration.ridgeLambda;
export const ROLE_HISTORY_RECENCY_HALF_LIFE_DAYS = PATCH_META_MODEL_CONFIG.roleHistory.recencyHalfLifeDays;
export const ROLE_HISTORY_PATCH_RECENCY_DECAY = PATCH_META_MODEL_CONFIG.roleHistory.patchRecencyDecay;