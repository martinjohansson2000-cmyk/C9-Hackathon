export const DRAFT_OUTCOME_FEATURES = [
  'teamEloDifference400',
  'teamSide',
  'firstPickPriority',
  'gameNumberScaled',
  'stageRegular',
  'stageGroups',
  'stagePlayoffs',
  'playerComfortEdge',
  'allyPairEdge',
  'sameRoleMatchupEdge',
  'championBaselineEdge',
] as const;

export const DRAFT_OUTCOME_BASELINE_FEATURE_COUNT = 7;

export type DraftOutcomeFeatureName = typeof DRAFT_OUTCOME_FEATURES[number];

export function normalizeDraftOutcomeFeatures(
  values: readonly number[],
  means: readonly number[],
  scales: readonly number[],
) {
  if (values.length !== DRAFT_OUTCOME_FEATURES.length || means.length !== values.length || scales.length !== values.length) {
    throw new RangeError(`Expected ${DRAFT_OUTCOME_FEATURES.length} draft outcome features and matching scaling metadata`);
  }
  return values.map((value, index) => {
    if (!Number.isFinite(value) || !Number.isFinite(means[index]) || !Number.isFinite(scales[index]) || scales[index] <= 0) {
      throw new TypeError(`Invalid draft outcome feature or scaling value at index ${index}`);
    }
    return (value - means[index]) / scales[index];
  });
}

export function sigmoid(value: number) {
  if (value >= 0) return 1 / (1 + Math.exp(-value));
  const exp = Math.exp(value);
  return exp / (1 + exp);
}