import type { Champion } from '../types/Champion.ts';
import type { DraftCandidateRanking, DraftScenario, DraftScenarioInput } from './DraftScenarioPlanner.ts';
import type { DraftBanIntentStatus } from './DraftScenarioPlanner.ts';
import { rankDraftCandidates } from './DraftScenarioPlanner.ts';
import type { DraftApproachStyle } from './DraftApproaches.ts';
import {
  deriveDraftIntent,
  isIntentPreservingAlternative,
  selectDiverseDraftCandidates,
} from './DraftIntent.ts';
import type { DraftIntent } from './DraftIntent.ts';

export interface AlternativeSetComparison {
  score: number | null;
  overlapCount: number;
  baselineAlternatives: number[];
  alternativesAfterRemoval: number[];
}

export interface RecommendationStability {
  leader: Champion;
  score: number | null;
  label: 'stable' | 'mixed' | 'fragile' | 'not enough alternatives';
  baselineAlternatives: Champion[];
  alternativesAfterRemoval: Champion[];
}

export interface DraftDecision {
  actionType: 'pick' | 'ban';
  lead: DraftScenario;
  roleNeeded?: string;
  roleOptions: string[];
  styleNeeded?: DraftApproachStyle;
  styleOptions: DraftApproachStyle[];
  styleStatus?: DraftIntent['styleStatus'];
  resolvedResponsibilities: string[];
  openResponsibilities: string[];
  flexibleResponsibilities: string[];
  openRoleCount: number;
  openRoleProbabilities: Record<string, number>;
  candidates: DraftScenario[];
  evidence: DraftScenario['scoreContributions'];
  confidence: {
    level: DraftScenario['confidence'];
    sampleCount: number;
    sampleSource: DraftScenario['confidenceSampleSource'];
    rankingGap: number;
  };
  stability: RecommendationStability;
  banIntent?: DraftBanIntentStatus;
}

export interface DraftAttributionDelta {
  key: string;
  candidate: DraftScenario['featureAttributions'][keyof DraftScenario['featureAttributions']];
  baseline: DraftScenario['featureAttributions'][keyof DraftScenario['featureAttributions']];
  delta: number;
}

export function compareDraftScenarioAttributions(
  candidate: { featureAttributions: DraftScenario['featureAttributions'] } | DraftCandidateRanking,
  baseline: { featureAttributions: DraftScenario['featureAttributions'] } | DraftCandidateRanking,
): DraftAttributionDelta[] {
  return (Object.keys(baseline.featureAttributions) as Array<keyof DraftScenario['featureAttributions']>)
    .map((key) => ({
      key,
      candidate: candidate.featureAttributions[key],
      baseline: baseline.featureAttributions[key],
      delta: candidate.featureAttributions[key].scorePoints - baseline.featureAttributions[key].scorePoints,
    }))
    .sort((left, right) => Math.abs(right.delta) - Math.abs(left.delta));
}

export function compareAlternativeSets(
  originalRanking: number[],
  rankingAfterRemoval: number[],
  alternativeCount = 2,
): AlternativeSetComparison {
  const baselineAlternatives = originalRanking.slice(1, alternativeCount + 1);
  const alternativesAfterRemoval = rankingAfterRemoval.slice(0, alternativeCount);
  const union = new Set([...baselineAlternatives, ...alternativesAfterRemoval]);
  const overlapCount = baselineAlternatives.filter((championId) => alternativesAfterRemoval.includes(championId)).length;

  return {
    score: baselineAlternatives.length && alternativesAfterRemoval.length && union.size
      ? overlapCount / union.size
      : null,
    overlapCount,
    baselineAlternatives,
    alternativesAfterRemoval,
  };
}

export function selectStabilityCandidateSets(
  input: DraftScenarioInput,
  originalRanking: Array<{ champion: Champion }>,
  rankingAfterRemoval: Array<{ champion: Champion }>,
  intent?: DraftIntent,
) {
  const resolvedIntent = intent || (input.state.phase === 'pick' && originalRanking[0]
    ? deriveDraftIntent(
        input.state.picks[input.state.userSide].map(({ championId }) => championId),
        input.champions,
        originalRanking[0].champion,
        input.userRoles,
        input.resolvedRoleAssignments?.[input.state.userSide],
      )
    : undefined);
  const primary = originalRanking[0]?.champion;
  const select = (ranking: Array<{ champion: Champion }>) => input.state.phase === 'pick' && resolvedIntent && primary
    ? ranking.filter(({ champion }) => isIntentPreservingAlternative(champion, primary, resolvedIntent)).slice(0, 3)
    : ranking.slice(0, 3);

  return {
    baseline: select(originalRanking).map(({ champion }) => champion.id),
    afterRemoval: select(rankingAfterRemoval).map(({ champion }) => champion.id),
  };
}

function buildRecommendationStability(input: DraftScenarioInput, intent?: DraftIntent): RecommendationStability | undefined {
  const originalRanking = rankDraftCandidates(input);
  const leader = originalRanking[0];
  if (!leader) return undefined;

  const userSide = input.state.userSide;
  const counterfactualState = {
    ...input.state,
    bans: {
      ...input.state.bans,
      [userSide]: [...input.state.bans[userSide], leader.champion.id],
    },
  };
  const rawRankingAfterRemoval = rankDraftCandidates({ ...input, state: counterfactualState });
  const candidateSets = selectStabilityCandidateSets(input, originalRanking, rawRankingAfterRemoval, intent);
  const comparison = compareAlternativeSets(candidateSets.baseline, candidateSets.afterRemoval);
  const byId = new Map(input.champions.map((champion) => [champion.id, champion]));
  const baselineAlternatives = comparison.baselineAlternatives.flatMap((id) => {
    const champion = byId.get(id);
    return champion ? [champion] : [];
  });
  const alternativesAfterRemoval = comparison.alternativesAfterRemoval.flatMap((id) => {
    const champion = byId.get(id);
    return champion ? [champion] : [];
  });
  const hasAlternativeAfterRemoval = comparison.alternativesAfterRemoval.length > 0;
  const score = input.state.phase === 'pick'
    ? rawRankingAfterRemoval.length ? Number(hasAlternativeAfterRemoval) : null
    : comparison.score;
  const label = input.state.phase === 'pick'
    ? score === null ? 'not enough alternatives' : hasAlternativeAfterRemoval ? 'stable' : 'fragile'
    : score === null ? 'not enough alternatives' : score === 1 ? 'stable' : score >= 0.5 ? 'mixed' : 'fragile';

  return {
    leader: leader.champion,
    score,
    label,
    baselineAlternatives,
    alternativesAfterRemoval,
  };
}

export function buildDraftDecision(input: DraftScenarioInput, scenarios: DraftScenario[]): DraftDecision | undefined {
  const lead = scenarios[0];
  if (!lead) return undefined;

  const ownPicks = input.state.picks[input.state.userSide].map(({ championId }) => championId);
  const leadChampion = lead.recommendation.champion;
  const intent = lead.recommendation.type === 'pick'
    ? deriveDraftIntent(
        ownPicks,
        input.champions,
        leadChampion,
        input.userRoles,
        input.resolvedRoleAssignments?.[input.state.userSide],
      )
    : undefined;
  const candidates = intent
    ? selectDiverseDraftCandidates(scenarios.map((scenario) => ({
        champion: scenario.recommendation.champion,
        scenario,
      })), intent, 3).map(({ scenario }) => scenario)
    : scenarios.slice(0, 3);
  const stability = buildRecommendationStability(input, intent);
  if (!stability) return undefined;

  return {
    actionType: lead.recommendation.type,
    lead,
    roleNeeded: intent?.roleNeeded,
    roleOptions: intent?.roleOptions || [],
    styleNeeded: intent?.styleNeeded,
    styleOptions: intent?.styleOptions || [],
    styleStatus: intent?.styleStatus,
    resolvedResponsibilities: intent?.resolvedResponsibilities || [],
    openResponsibilities: intent?.openResponsibilities || [],
    flexibleResponsibilities: intent?.flexibleResponsibilities || [],
    openRoleCount: intent?.openRoleCount || 0,
    openRoleProbabilities: intent?.openRoleProbabilities || {},
    candidates,
    evidence: lead.scoreContributions,
    confidence: {
      level: lead.confidence,
      sampleCount: lead.confidenceSampleCount,
      sampleSource: lead.confidenceSampleSource,
      rankingGap: lead.scoreGap,
    },
    stability,
    banIntent: lead.banIntent,
  };
}