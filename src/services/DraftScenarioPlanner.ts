import type { Champion } from '../types/Champion.ts';
import type { DraftAction, DraftState, TeamSide } from '../types/Draft.ts';
import { fearlessDraftRules } from './FearlessDraftRules.ts';
import type { DraftInsights, TeamDraftProfile } from './DraftAnalysis.ts';
import { describeDraftPickEvidence, getDraftPickSignal, getDraftTurnEvidenceKey } from './DraftTurnHistory.ts';
import type { DraftPickEvidence, DraftPickEvidenceMap } from './DraftTurnHistory.ts';
import { assessDraftCandidate, estimatePlayerChampion } from './DraftTacticalAnalysis.ts';
import type { DraftTacticalEvidence } from './DraftTacticalAnalysis.ts';
import { getDraftApproachStyles } from './DraftApproaches.ts';
import {
  boundedBeamSearch,
  empiricalBayesMean,
  getCandidateRoleFitProbability,
  getDraftPolicyRoleState,
  normalizeDraftRole,
  rankCounterfactualBanTargets,
  scoreWeightedComponents,
  scoreDraftPolicySnapshot,
} from '../core/draftCore.ts';
import type { DraftPolicyRow, DraftPolicySnapshot } from '../core/draftCore.ts';
import type { DraftTurn } from './FearlessDraftRules.ts';
import { deriveDraftIntent, isIntentPreservingAlternative, selectDiverseDraftCandidates } from './DraftIntent.ts';

export interface DraftBanIntentStatus {
  coachStatedMotiveObserved: false;
  counterRemovalIdentifiable: false;
  roleEvidenceIsProxy: true;
  compositionOutcomeEvidenceUsed: false;
  observableSignals: string[];
  unobservableSignals: string[];
  counterfactual: {
    rawRegret: number;
    weightedRegret: number;
    opponentPickProbability: number;
    openRoleCompatibility: number;
    lookaheadPickWindows: number;
  };
  explanation: string;
}

export interface DraftScenarioAction {
  type: 'ban' | 'pick';
  side: TeamSide;
  champion: Champion;
  modelProbability?: number;
  leagueProbability?: number;
  featureAttributions?: Record<DraftFeatureAttributionKey, DraftFeatureAttribution>;
}

export interface DraftScenarioTimingThreat {
  label: string;
  type: 'ban' | 'pick';
  championRank: number;
}

export interface DraftScenarioTimingCost {
  player: string;
  fromRate: number;
  fromSd: number;
  toRate: number;
  toSd: number;
  toChampion: Champion;
}

export interface DraftScenarioTiming {
  verdict: 'take-now' | 'can-wait' | 'contested' | 'no-window' | 'last-pick';
  survival: 'likely' | 'at-risk' | 'unlikely' | null;
  nextTurnLabel: string;
  threats: DraftScenarioTimingThreat[];
  cost?: DraftScenarioTimingCost;
  source: 'policy' | 'heuristic';
  summary: string;
}

export interface DraftScenarioPivotOption {
  champion: Champion;
  rank: number;
  estimate?: { rate: number; sd: number };
}

export interface DraftScenarioPivot {
  turnLabel: string;
  bannedRank?: number;
  options: DraftScenarioPivotOption[];
  player?: string;
  source: 'policy' | 'heuristic';
  summary: string;
}

export interface DraftEvidenceContribution {
  id: string;
  label: string;
  scorePoints: number;
  supportCount: number;
  supportSource: string;
  explanation: string;
  reliability?: number;
}

export type DraftFeatureAttributionKey =
  | 'roleFit'
  | 'compSynergy'
  | 'winCondition'
  | 'playerComfort'
  | 'metaPriority'
  | 'banRegretDelta'
  | 'counterSafety'
  | 'lookaheadDelta'
  | 'draftTurnPriority'
  | 'optionalModelPrior';

export interface DraftFeatureAttribution {
  scorePoints: number;
  supportCount: number;
  supportSource: string;
  basis: 'observed-sample' | 'composition' | 'counterfactual' | 'lookahead' | 'model-prior' | 'not-modeled';
  explanation: string;
}

export interface DraftScenario {
  rank: number;
  recommendation: DraftScenarioAction;
  score: number;
  scoreContributions: DraftEvidenceContribution[];
  featureAttributions: Record<DraftFeatureAttributionKey, DraftFeatureAttribution>;
  lookaheadLine: DraftScenarioAction[];
  lookaheadDelta: number;
  prefix: DraftScenarioAction[];
  ownContinuation: DraftScenarioAction[];
  ownContinuationOptions: DraftScenarioAction[][];
  opponentReply: DraftScenarioAction[];
  worstReply: DraftScenarioAction[];
  whyNow: string;
  evidence: string[];
  tradeoff: string;
  worstOutcome: string;
  confidence: 'limited' | 'moderate' | 'strong';
  confidenceSampleCount: number;
  confidenceSampleSource: 'draft-turn opportunities' | 'opponent player picks' | 'latest patch observations' | 'latest patch ban observations' | 'coached-team ban observations' | 'composition outcome games' | 'no comparable sample';
  scoreGap: number;
  timing?: DraftScenarioTiming;
  pivot?: DraftScenarioPivot;
  banIntent?: DraftBanIntentStatus;
}

export interface DraftScenarioInput {
  state: DraftState;
  champions: Champion[];
  insights?: DraftInsights;
  userProfile?: TeamDraftProfile;
  opponentProfile?: TeamDraftProfile;
  userRoles?: string[];
  opponentRoles?: string[];
  resolvedRoleAssignments?: Partial<Record<TeamSide, Record<number, string>>>;
  userPlayerIds?: string[];
  opponentPlayerIds?: string[];
  playerNames?: Record<string, string>;
  teamIds?: Partial<Record<TeamSide, string>>;
  teamNames?: Partial<Record<TeamSide, string>>;
  draftPickEvidence?: DraftPickEvidenceMap;
  draftTacticalEvidence?: DraftTacticalEvidence;
  policySnapshot?: DraftPolicySnapshot;
  optionalModelScores?: { source: string; scoresByChampion: Record<number, number> };
}

interface CandidateScore {
  champion: Champion;
  score: number;
  comfort: number;
  comfortCount: number;
  comfortPlayer?: string;
  comfortPlayerId?: string;
  opponentComfort: number;
  opponentCount: number;
  opponentEffectiveCount: number;
  opponentPlayer?: string;
  opponentPlayerId?: string;
  globalSignal: number;
  currentPatchSignal: number;
  hasCurrentPatchSample: boolean;
  roleFlex: number;
  compositionSignal: number;
  styleNeedFit: number;
  roles: string[];
  counterfactualRegret: number;
  weightedRegret: number;
  opponentPickProbability: number;
  opponentOpenRoleFit: number;
  counterfactualActions: number;
  normalizedRegret: number;
  patchBanSignal: number;
  patchBanCount: number;
  patchBanPatch?: string;
  teamBanSignal: number;
  teamBanCount: number;
  teamBanTeamId?: string;
  historicalEvidence?: DraftPickEvidence;
  historicalSignal: number;
  historicalTeamName: string;
  tacticalSignal: number;
  tacticalGames: number;
  tacticalReasons: string[];
  scoreContributions: DraftEvidenceContribution[];
  lookaheadLine: DraftScenarioAction[];
  lookaheadDelta: number;
}

interface SimulatedDraft {
  picks: Record<TeamSide, number[]>;
  bans: Record<TeamSide, number[]>;
}

interface ComfortSignal {
  value: number;
  count: number;
  effectiveCount: number;
  player?: string;
  playerId?: string;
}

function normalizedRoles(roles: string[]) {
  return roles.map((role) => normalizeDraftRole(role) || role);
}

function appliedAction(draft: SimulatedDraft, action: DraftScenarioAction) {
  if (action.type === 'ban') draft.bans[action.side].push(action.champion.id);
  else draft.picks[action.side].push(action.champion.id);
}

function isAvailable(input: DraftScenarioInput, draft: SimulatedDraft, champion: Champion) {
  return !draft.bans.blue.includes(champion.id)
    && !draft.bans.red.includes(champion.id)
    && !draft.picks.blue.includes(champion.id)
    && !draft.picks.red.includes(champion.id)
    && (input.state.fearlessPool === null || input.state.fearlessPool.includes(champion.id));
}

function createComfortIndex(
  profile: TeamDraftProfile | undefined,
  playerNames: Record<string, string>,
  champions: Champion[],
  selectedPlayerIds?: string[],
  selectedPlayerRoles?: string[],
): Map<number, ComfortSignal> {
  const index = new Map<number, ComfortSignal>();
  if (!profile) return index;

  const selectedIds = new Set(selectedPlayerIds || []);
  const hasSelectedRoster = selectedIds.size > 0;
  const players = Object.entries(profile.playerChampionPicks)
    .filter(([playerId]) => !hasSelectedRoster || selectedIds.has(playerId))
    .map(([playerId, counts]) => {
      const weightedCounts = profile.weightedPlayerChampionPicks?.[playerId];
      const recentCounts = profile.recentPlayerChampionPicks?.[playerId] || {};
      return {
        playerId,
        role: selectedPlayerRoles?.[selectedPlayerIds?.indexOf(playerId) ?? -1] || 'Unassigned',
        counts,
        weightedCounts,
        max: Math.max(0, ...Object.values(weightedCounts || counts)),
        recentCounts,
        recentMax: Math.max(0, ...Object.values(recentCounts)),
        hasWeightedCounts: !!weightedCounts,
      };
    });
  const teamCounts = profile.weightedChampionPicks || profile.championPicks;
  const teamMax = Math.max(0, ...Object.values(teamCounts));
  const recentTeamPicks = profile.recentChampionPicks || {};
  const recentTeamMax = Math.max(0, ...Object.values(recentTeamPicks));

  champions.forEach((champion) => {
    const championId = champion.id;
    const championRoles = normalizedRoles(champion.roles);
    const eligiblePlayers = players.filter(({ role }) => role === 'Unassigned'
      || championRoles.length === 0
      || championRoles.includes(normalizedRoles([role])[0]));
    let best: ComfortSignal = {
      value: 0,
      count: 0,
      effectiveCount: 0,
    };
    eligiblePlayers.forEach(({ playerId, counts, weightedCounts, max, recentCounts, recentMax, hasWeightedCounts }) => {
      const count = counts[championId] || 0;
      const effectiveCount = weightedCounts?.[championId] ?? count;
      const longTerm = max > 0 ? effectiveCount / max : 0;
      const recentCount = recentCounts[championId] || 0;
      const recent = recentMax > 0 ? recentCount / recentMax : 0;
      const baseSignal = !hasWeightedCounts && recentMax > 0 ? 0.55 * longTerm + 0.45 * recent : longTerm;
      const value = empiricalBayesMean(baseSignal * effectiveCount, effectiveCount, 0, 2);
      if (value > best.value || (value === best.value && effectiveCount > best.effectiveCount)) {
        best = {
          value,
          count,
          effectiveCount,
          player: playerNames[playerId] || profile.playerNames?.[playerId] || playerId,
          playerId,
        };
      }
    });

    if (best.count === 0 && !hasSelectedRoster) {
      const count = profile.championPicks[championId] || 0;
      const effectiveCount = teamCounts[championId] || count;
      const longTerm = teamMax > 0 ? effectiveCount / teamMax : 0;
      const recentCount = recentTeamPicks[championId] || 0;
      const recent = recentTeamMax > 0 ? recentCount / recentTeamMax : 0;
      const baseSignal = !profile.weightedChampionPicks && recentTeamMax > 0
        ? 0.55 * longTerm + 0.45 * recent
        : longTerm;
      best = {
        value: empiricalBayesMean(baseSignal * effectiveCount, effectiveCount, 0, 2),
        count,
        effectiveCount,
      };
    }

    index.set(championId, best);
  });
  return index;
}

interface PlanningContext {
  userComfort: Map<number, ComfortSignal>;
  opponentComfort: Map<number, ComfortSignal>;
  roleCatalog: Record<number, { roles: string[] }>;
  championsById: Map<number, Champion>;
  stylesByChampion: Map<number, string[]>;
  candidateScoreCache: Map<string, CandidateScore[]>;
}

function buildPlanningContext(input: DraftScenarioInput): PlanningContext {
  return {
    userComfort: createComfortIndex(input.userProfile, input.playerNames || {}, input.champions, input.userPlayerIds, input.userRoles),
    opponentComfort: createComfortIndex(input.opponentProfile, input.playerNames || {}, input.champions, input.opponentPlayerIds, input.opponentRoles),
    roleCatalog: Object.fromEntries(input.champions.map(({ id, roles }) => [id, { roles }])),
    championsById: new Map(input.champions.map((champion) => [champion.id, champion])),
    stylesByChampion: new Map(input.champions.map((champion) => [champion.id, getDraftApproachStyles(champion)])),
    candidateScoreCache: new Map(),
  };
}

export interface DraftCandidateRanking {
  champion: Champion;
  score: number;
  scoreContributions: DraftEvidenceContribution[];
  featureAttributions: Record<DraftFeatureAttributionKey, DraftFeatureAttribution>;
  lookaheadLine: DraftScenarioAction[];
  lookaheadDelta: number;
  counterfactualRegret: number;
  weightedRegret: number;
  opponentPickProbability: number;
  opponentOpenRoleFit: number;
}

function getComfort(index: Map<number, ComfortSignal>, championId: number): ComfortSignal {
  return index.get(championId) || { value: 0, count: 0, effectiveCount: 0 };
}

function estimateBanCounterfactuals(
  input: DraftScenarioInput,
  draft: SimulatedDraft,
  actingSide: TeamSide,
  context: PlanningContext,
  turnIndex: number,
  candidates: CandidateScore[],
) {
  const opponentSide: TeamSide = actingSide === 'blue' ? 'red' : 'blue';
  const order = fearlessDraftRules.getDraftOrder(input.state.gameNumber, input.state.firstSide);
  const futurePickTurns = order
    .map((turn, index) => ({ turn, index }))
    .filter(({ turn, index }) => index > turnIndex && turn.side === opponentSide && turn.type === 'pick')
    .slice(0, 2);
  const pickRankings = futurePickTurns.map(({ index }) =>
    getCandidateScores(input, draft, 'pick', opponentSide, context, index));
  const catalog = Object.fromEntries(input.champions.map(({ id, roles }) => [id, { roles }]));
  const roleState = getDraftPolicyRoleState(
    draft.picks[opponentSide],
    catalog,
    undefined,
    input.resolvedRoleAssignments?.[opponentSide],
  );
  const targets = candidates.map((candidate) => {
    const roles = normalizedRoles(candidate.champion.roles);
    const openRoleFit = getCandidateRoleFitProbability(roleState, roles);
    return { championId: candidate.champion.id, playerPoolCount: candidate.opponentEffectiveCount, openRoleFit };
  });
  const scores = rankCounterfactualBanTargets(targets, pickRankings.map((ranking) => ({
    scores: ranking.map(({ champion, score }) => ({ championId: champion.id, score })),
  })));
  return new Map(scores.map(({ championId, regret, weightedRegret, opponentPickProbability, openRoleFit, normalizedRegret }) => [
    championId,
    {
      counterfactualRegret: regret,
      weightedRegret,
      opponentPickProbability,
      opponentOpenRoleFit: openRoleFit,
      counterfactualActions: pickRankings.length,
      normalizedRegret,
    },
  ]));
}

interface PolicyBanSignal {
  patchValue: number;
  patchCount: number;
  patch?: string;
  teamValue: number;
  teamCount: number;
  teamId?: string;
}

function emptyPolicyBanSignal(): PolicyBanSignal {
  return { patchValue: 0.5, patchCount: 0, teamValue: 0.5, teamCount: 0 };
}

function getPolicyBanSignals(
  input: DraftScenarioInput,
  actingSide: TeamSide,
  legal: Champion[],
): Map<number, PolicyBanSignal> {
  const signals = new Map(legal.map(({ id }) => [id, emptyPolicyBanSignal()]));
  const snapshot = input.policySnapshot;
  if (!snapshot || snapshot.ids.length === 0) return signals;

  const policyCounts = snapshot.counts;
  const count = (key: string) => Math.max(0, policyCounts[key] || 0);
  const patches = [input.insights?.currentPatch, snapshot.latestPatch].filter((patch): patch is string => !!patch);
  let patch: string | undefined;
  let patchCounts = new Map<number, number>();
  let patchTotal = 0;
  for (const candidatePatch of patches) {
    const candidateCounts = new Map(snapshot.ids.map((id) => [id, count(`patch:${candidatePatch}:ban:${id}`)]));
    const candidateTotal = [...candidateCounts.values()].reduce((sum, value) => sum + value, 0);
    if (candidateTotal > 0) {
      patch = candidatePatch;
      patchCounts = candidateCounts;
      patchTotal = candidateTotal;
      break;
    }
  }

  const baseline = 1 / snapshot.ids.length;
  const patchRates = new Map(snapshot.ids.map((id) => [
    id,
    patchTotal > 0
      ? empiricalBayesMean(patchCounts.get(id) || 0, patchTotal, baseline, 8)
      : baseline,
  ]));
  const legalPatchRates = legal.map(({ id }) => patchRates.get(id) || baseline);
  const maximumPatchRate = Math.max(baseline, ...legalPatchRates);
  const teamId = input.teamIds?.[actingSide];
  const teamTotal = teamId ? count(`teamtotal:${teamId}:ban`) : 0;
  const teamCounts = new Map(legal.map(({ id }) => [id, teamId ? count(`team:${teamId}:ban:${id}`) : 0]));
  const teamLifts = new Map(legal.map(({ id }) => [
    id,
    teamTotal > 0
      ? Math.max(0, empiricalBayesMean(teamCounts.get(id) || 0, teamTotal, patchRates.get(id) || baseline, 8) - (patchRates.get(id) || baseline))
      : 0,
  ]));
  const maximumTeamLift = Math.max(0, ...teamLifts.values());

  for (const { id } of legal) {
    const patchCount = patchCounts.get(id) || 0;
    const patchRate = patchRates.get(id) || baseline;
    const patchValue = patchTotal > 0 && maximumPatchRate > baseline
      ? Math.max(0, Math.min(1, (patchRate - baseline) / (maximumPatchRate - baseline))) * (patchTotal / (patchTotal + 8))
      : 0.5;
    const teamCount = teamCounts.get(id) || 0;
    const teamLift = teamLifts.get(id) || 0;
    const teamValue = teamTotal > 0 && maximumTeamLift > 0
      ? 0.5 + 0.5 * (teamLift / maximumTeamLift) * (teamCount / (teamCount + 4)) * (teamTotal / (teamTotal + 8))
      : 0.5;
    signals.set(id, { patchValue, patchCount, patch, teamValue, teamCount, teamId });
  }
  return signals;
}

function getCandidateScores(
  input: DraftScenarioInput,
  draft: SimulatedDraft,
  type: 'ban' | 'pick',
  actingSide: TeamSide,
  context: PlanningContext,
  turnIndex: number,
  includeCounterfactual = true,
): CandidateScore[] {
  const cacheKey = JSON.stringify([
    type,
    actingSide,
    turnIndex,
    includeCounterfactual,
    draft.picks.blue,
    draft.picks.red,
    draft.bans.blue,
    draft.bans.red,
  ]);
  const cached = context.candidateScoreCache.get(cacheKey);
  if (cached) return [...cached];

  const isUser = actingSide === input.state.userSide;
  const enemySide = actingSide === 'blue' ? 'red' : 'blue';
  const roleSide = type === 'ban' ? enemySide : actingSide;
  const roleOwner = roleSide === input.state.userSide;
  const roles = normalizedRoles(roleOwner ? input.userRoles || [] : input.opponentRoles || []);
  const weightedGlobalCounts = input.insights?.weightedChampionPickCounts || {};
  const globalMax = Math.max(0, ...Object.values(weightedGlobalCounts));
  const currentPatchCounts = input.insights?.currentPatchPickCounts || {};
  const currentPatchMax = Math.max(0, ...Object.values(currentPatchCounts));
  const currentPatchObservations = input.insights?.currentPatchObservations || 0;
  const legal = input.champions.filter((champion) => isAvailable(input, draft, champion));
  const banSignals = type === 'ban' ? getPolicyBanSignals(input, actingSide, legal) : new Map<number, PolicyBanSignal>();
  const openRoleState = getDraftPolicyRoleState(
    draft.picks[roleSide],
    context.roleCatalog,
    undefined,
    input.resolvedRoleAssignments?.[roleSide],
  );

  const comfortIndex = isUser ? context.userComfort : context.opponentComfort;
  const opponentComfortIndex = isUser ? context.opponentComfort : context.userComfort;
  const historySide = type === 'ban' ? (actingSide === 'blue' ? 'red' : 'blue') : actingSide;
  const historyTurnIndex = type === 'ban'
    ? fearlessDraftRules.getDraftOrder(input.state.gameNumber, input.state.firstSide)
      .findIndex((turn, index) => index > turnIndex && turn.type === 'pick' && turn.side === historySide)
    : turnIndex;
  const historyTeamId = input.teamIds?.[historySide];
  const historyKey = historyTeamId && historyTurnIndex >= 0
    ? getDraftTurnEvidenceKey(historyTeamId, historySide, historyTurnIndex, input.state.gameNumber)
    : undefined;
  const historyTeamName = input.teamNames?.[historySide]
    || (historySide === input.state.userSide ? 'Our team' : 'The opponent');
  const relevantRoles = roles.filter((role) => role !== 'Unassigned');
  const existingStyles = new Set(draft.picks[actingSide].flatMap((id) => context.stylesByChampion.get(id) || []));
  const scored = legal.map((champion) => {
    const comfort = getComfort(comfortIndex, champion.id);
    const opponentComfort = getComfort(opponentComfortIndex, champion.id);
    const weightedGlobalCount = weightedGlobalCounts[champion.id] || 0;
    const globalSignal = globalMax > 0
      ? empiricalBayesMean((weightedGlobalCount / globalMax) * weightedGlobalCount, weightedGlobalCount, 0, 4)
      : 0;
    const hasCurrentPatchSample = currentPatchObservations > 0;
    const currentPatchCount = currentPatchCounts[champion.id] || 0;
    const currentPatchSignal = currentPatchMax > 0
      ? empiricalBayesMean((currentPatchCount / currentPatchMax) * currentPatchCount, currentPatchCount, 0, 4)
      : 0;
    const championRoles = normalizedRoles(champion.roles);
    const banSignal = banSignals.get(champion.id) || emptyPolicyBanSignal();
    const historicalEvidence = historyKey ? input.draftPickEvidence?.[historyKey]?.[champion.id] : undefined;
    const historicalSignal = getDraftPickSignal(historicalEvidence);
    const tactical = type === 'pick'
      ? assessDraftCandidate(
          champion.id,
          draft.picks[actingSide],
          draft.picks[enemySide],
          actingSide,
          input.champions,
          input.draftTacticalEvidence,
          comfort.playerId,
        )
      : { signal: 0.5, games: 0, reasons: [] };
    const rosterRoleFit = relevantRoles.length > 0
      ? championRoles.filter((role) => relevantRoles.includes(role)).length / relevantRoles.length
      : championRoles.length > 1 ? 0.75 : 0.5;
    const openRoleFit = getCandidateRoleFitProbability(openRoleState, championRoles);
    const roleFlex = 0.6 * openRoleFit + 0.4 * rosterRoleFit;
    const candidateStyles = context.stylesByChampion.get(champion.id) || [];
    const styleNeedFit = candidateStyles.length
      ? candidateStyles.filter((style) => !existingStyles.has(style)).length / candidateStyles.length
      : 0.5;
    const compositionSignal = 0.5 * tactical.signal + 0.5 * (0.35 + 0.65 * styleNeedFit);

    return {
      champion,
      score: 0,
      comfort: comfort.value,
      comfortCount: comfort.count,
      comfortPlayer: comfort.player,
      comfortPlayerId: comfort.playerId,
      opponentComfort: opponentComfort.value,
      opponentCount: opponentComfort.count,
      opponentEffectiveCount: opponentComfort.effectiveCount,
      opponentPlayer: opponentComfort.player,
      opponentPlayerId: opponentComfort.playerId,
      globalSignal,
      currentPatchSignal,
      hasCurrentPatchSample,
      roleFlex,
      compositionSignal,
      styleNeedFit,
      roles: championRoles.filter((role) => relevantRoles.includes(role)),
      counterfactualRegret: 0,
      weightedRegret: 0,
      opponentPickProbability: 0,
      opponentOpenRoleFit: 0,
      counterfactualActions: 0,
      normalizedRegret: 0,
      patchBanSignal: banSignal.patchValue,
      patchBanCount: banSignal.patchCount,
      patchBanPatch: banSignal.patch,
      teamBanSignal: banSignal.teamValue,
      teamBanCount: banSignal.teamCount,
      teamBanTeamId: banSignal.teamId,
      historicalEvidence,
      historicalSignal,
      historicalTeamName: historyTeamName,
      tacticalSignal: tactical.signal,
      tacticalGames: tactical.games,
      tacticalReasons: tactical.reasons,
      scoreContributions: [],
      lookaheadLine: [],
      lookaheadDelta: 0,
    };
  });

  const banCounterfactuals = includeCounterfactual && type === 'ban' && actingSide === input.state.userSide
    ? estimateBanCounterfactuals(input, draft, actingSide, context, turnIndex, scored)
    : new Map();

  const ranked = scored.map((candidate) => {
    const counterfactual = banCounterfactuals.get(candidate.champion.id) || {
      counterfactualRegret: 0,
      weightedRegret: 0,
      opponentPickProbability: 0,
      opponentOpenRoleFit: 0,
      counterfactualActions: 0,
      normalizedRegret: 0,
    };
    const latestPatchSignal = type === 'pick'
      ? candidate.hasCurrentPatchSample ? candidate.currentPatchSignal : candidate.globalSignal * 0.25
      : 0;
    const baseWeightedComponents = type === 'ban'
      ? [
          { id: 'opponent-player-pool', weight: 0.40, value: candidate.opponentComfort },
          { id: 'opponent-open-role-fit', weight: 0.30, value: candidate.roleFlex },
          { id: 'patch-ban-frequency', weight: 0.20, value: candidate.patchBanSignal },
          { id: 'team-ban-tendency', weight: 0.10, value: candidate.teamBanSignal },
        ]
      : [
          { id: 'role-eligibility', weight: 0.25, value: candidate.roleFlex },
          { id: 'composition-synergy', weight: 0.25, value: candidate.compositionSignal },
          { id: 'player-comfort-pool', weight: 0.20, value: candidate.comfort },
          { id: 'patch-frequency', weight: 0.20, value: latestPatchSignal },
          { id: 'draft-turn-frequency', weight: 0.10, value: candidate.historicalSignal },
        ];
    const optionalModelScore = input.optionalModelScores?.scoresByChampion[candidate.champion.id];
    const hasOptionalModelScore = type === 'pick'
      && actingSide === input.state.userSide
      && turnIndex === input.state.history.length
      && Number.isFinite(optionalModelScore);
    const modelWeight = hasOptionalModelScore ? 0.05 : 0;
    const weightedComponents = hasOptionalModelScore
      ? [
          ...baseWeightedComponents.map((component) => ({ ...component, weight: component.weight * (1 - modelWeight) })),
          { id: 'optional-onnx-model', weight: modelWeight, value: Math.max(0, Math.min(1, optionalModelScore!)) },
        ]
      : baseWeightedComponents;
    const scoredComponents = scoreWeightedComponents(weightedComponents);
    const pointsById = new Map(scoredComponents.map(({ id, scorePoints }) => [id, scorePoints]));
    const score = scoredComponents.reduce((sum, component) => sum + component.scorePoints, 0);
    const scoreContributions: DraftEvidenceContribution[] = type === 'ban'
      ? [
          { id: 'counterfactual-opponent-regret', label: 'Counterfactual pick-score regret · diagnostic only', scorePoints: 0, supportCount: counterfactual.counterfactualActions, supportSource: 'production pick evaluator over next opponent pick windows', reliability: counterfactual.counterfactualActions ? candidate.opponentPickProbability : 0, explanation: counterfactual.counterfactualActions ? `Diagnostic only: removing this champion lowers the opponent\'s best available pick score by ${candidate.counterfactualRegret.toFixed(2)} points over up to ${counterfactual.counterfactualActions} future pick windows; regret does not contribute to the ban rank.` : 'No opponent pick window remains to estimate counterfactual regret; this diagnostic does not contribute to the ban rank.' },
          { id: 'opponent-player-pool', label: 'Opponent player-pool evidence', scorePoints: pointsById.get('opponent-player-pool')!, supportCount: candidate.opponentCount, supportSource: 'selected-opponent player picks', reliability: candidate.opponentEffectiveCount / (candidate.opponentEffectiveCount + 2), explanation: candidate.opponentCount ? `${candidate.opponentPlayer || 'A selected opponent player'} has ${candidate.opponentCount} recorded games on this champion; the pool signal is sample-shrunk.` : 'No selected-opponent player-use sample; this term is neutral.' },
          { id: 'opponent-open-role-fit', label: 'Opponent role eligibility', scorePoints: pointsById.get('opponent-open-role-fit')!, supportCount: candidate.roles.length, supportSource: 'opponent role tags and five-role assignment state', reliability: candidate.roleFlex, explanation: candidate.roles.length ? `This champion can fill the opponent\'s remaining ${candidate.roles.join(' or ')} role options; role assignment remains uncertain and is not evidence of ban motive.` : 'No opponent role options are available for this proxy.' },
          { id: 'patch-ban-frequency', label: 'Patch ban frequency', scorePoints: pointsById.get('patch-ban-frequency')!, supportCount: candidate.patchBanCount, supportSource: candidate.patchBanPatch ? `weighted ban counts for patch ${candidate.patchBanPatch} in the public policy snapshot` : 'patch ban counts unavailable in the public policy snapshot', reliability: candidate.patchBanCount / (candidate.patchBanCount + 4), explanation: candidate.patchBanPatch ? `Patch ${candidate.patchBanPatch} ban history supplies ${candidate.patchBanCount.toFixed(1)} effective observations for this champion; sparse counts are shrunk toward the catalog-wide baseline.` : 'No compatible patch-ban history is available; this component remains neutral.' },
          { id: 'team-ban-tendency', label: 'Coached-team ban tendency', scorePoints: pointsById.get('team-ban-tendency')!, supportCount: candidate.teamBanCount, supportSource: candidate.teamBanTeamId ? `weighted prior bans by selected team ${candidate.teamBanTeamId}` : 'no selected-team ban history in the public policy snapshot', reliability: candidate.teamBanCount / (candidate.teamBanCount + 4), explanation: candidate.teamBanCount ? `The selected team has ${candidate.teamBanCount.toFixed(1)} effective prior bans on this champion, shrunk toward patch frequency; this describes that team\'s past actions, not opponent intent.` : 'No selected-team ban history is available; this component remains neutral.' },
        ]
      : [
          { id: 'role-eligibility', label: 'Role fit', scorePoints: pointsById.get('role-eligibility')!, supportCount: roles.length, supportSource: 'selected roster role slots', explanation: roles.length ? `${candidate.roles.length} eligible role${candidate.roles.length === 1 ? '' : 's'} among ${roles.length} selected roster role slots.` : 'No selected roster roles; the catalog role-flex fallback is used.' },
          { id: 'composition-synergy', label: 'Composition synergy and style coverage', scorePoints: pointsById.get('composition-synergy')!, supportCount: candidate.tacticalGames, supportSource: 'current locked champions, curated styles, and historical lane/pair context', explanation: `${candidate.tacticalReasons.length ? candidate.tacticalReasons.join(' ') : 'No comparable tactical sample; this component uses a neutral tactical baseline.'} Curated style coverage rewards unfilled archetype needs and reduces redundant style pressure.` },
          { id: 'player-comfort-pool', label: 'Player comfort and pool', scorePoints: pointsById.get('player-comfort-pool')!, supportCount: candidate.comfortCount, supportSource: 'selected roster player champion picks', reliability: candidate.comfortCount / (candidate.comfortCount + 2), explanation: candidate.comfortCount ? `${candidate.comfortPlayer || 'A selected player'} has ${candidate.comfortCount} recorded games on the champion; the pool frequency is sample-shrunk.` : 'No selected-player pool evidence; this component is neutral.' },
          { id: 'patch-frequency', label: 'Patch meta priority', scorePoints: pointsById.get('patch-frequency')!, supportCount: currentPatchObservations, supportSource: 'latest indexed patch observations', explanation: candidate.hasCurrentPatchSample ? `${currentPatchObservations} latest-patch observations inform this frequency.` : 'Latest-patch observations are unavailable; the score uses a reduced all-patch fallback.' },
          { id: 'draft-turn-frequency', label: 'Team draft-turn tendency', scorePoints: pointsById.get('draft-turn-frequency')!, supportCount: candidate.historicalEvidence?.opportunities || 0, supportSource: 'team-by-turn pick sample', explanation: candidate.historicalEvidence?.opportunities ? `${candidate.historicalTeamName} picked it ${candidate.historicalEvidence.picks} times in ${candidate.historicalEvidence.opportunities} comparable draft turns.` : 'No comparable team turn sample is available.' },
          ...(hasOptionalModelScore ? [{ id: 'optional-onnx-model', label: 'Optional learned prior', scorePoints: pointsById.get('optional-onnx-model')!, supportCount: 0, supportSource: input.optionalModelScores?.source || 'optional score provider', explanation: 'A walk-forward-gated full-game outcome score is included as a five-percent prior on the current pick only; it is not a calibrated draft-action probability.' }] : []),
        ];
    return {
      ...candidate,
      ...counterfactual,
      score,
      scoreContributions,
    };
  }).sort((a, b) => b.score - a.score || a.champion.name.localeCompare(b.champion.name));
  context.candidateScoreCache.set(cacheKey, ranked);
  return [...ranked];
}

function buildFeatureAttributions(candidate: CandidateScore, type: 'ban' | 'pick'): Record<DraftFeatureAttributionKey, DraftFeatureAttribution> {
  const contributions = new Map(candidate.scoreContributions.map((contribution) => [contribution.id, contribution]));
  const empty = (basis: DraftFeatureAttribution['basis'], explanation: string): DraftFeatureAttribution => ({
    scorePoints: 0,
    supportCount: 0,
    supportSource: 'not available',
    basis,
    explanation,
  });
  const fromContribution = (
    id: string,
    basis: DraftFeatureAttribution['basis'],
    explanation?: string,
  ): DraftFeatureAttribution => {
    const contribution = contributions.get(id);
    if (!contribution) return empty('not-modeled', explanation || 'This signal is not modeled for this action.');
    return {
      scorePoints: contribution.scorePoints,
      supportCount: contribution.supportCount,
      supportSource: contribution.supportSource,
      basis,
      explanation: explanation || contribution.explanation,
    };
  };
  const compositionPoints = contributions.get('composition-synergy')?.scorePoints || 0;
  const compSynergy = type === 'pick' ? 12.5 * candidate.tacticalSignal : 0;
  const winCondition = type === 'pick' ? compositionPoints - compSynergy : 0;
  return {
    roleFit: fromContribution(type === 'ban' ? 'opponent-open-role-fit' : 'role-eligibility', 'observed-sample'),
    compSynergy: type === 'pick'
      ? {
          scorePoints: compSynergy,
          supportCount: candidate.tacticalGames,
          supportSource: 'GRID player/champion pair and role-tagged matchup context',
          basis: 'composition',
          explanation: candidate.tacticalReasons.join(' ') || 'No comparable pair or matchup sample; the tactical component is neutral.',
        }
      : empty('not-modeled', 'Composition pairing is not used to rank ban targets.'),
    winCondition: type === 'pick'
      ? {
          scorePoints: winCondition,
          supportCount: 0,
          supportSource: 'current locked champions and curated champion styles',
          basis: 'composition',
          explanation: 'A style-coverage heuristic rewards unrepresented approach styles; it is not an outcome-trained win-condition probability.',
        }
      : empty('not-modeled', 'Outcome profiles and composition win rates are not used in live ban scoring.'),
    playerComfort: fromContribution(type === 'ban' ? 'opponent-player-pool' : 'player-comfort-pool', 'observed-sample'),
    metaPriority: fromContribution(type === 'pick' ? 'patch-frequency' : 'patch-ban-frequency', 'observed-sample'),
    banRegretDelta: type === 'ban'
      ? fromContribution('counterfactual-opponent-regret', 'counterfactual', 'Diagnostic counterfactual regret is shown for context and has zero weight in ban ranking.')
      : empty('not-modeled', 'Ban regret is not applicable to a pick candidate.'),
    counterSafety: empty('not-modeled', 'No separately validated counter-safety model is available; matchup intent is not inferred.'),
    lookaheadDelta: fromContribution('lookahead-delta', 'lookahead'),
    draftTurnPriority: fromContribution(type === 'ban' ? 'team-ban-tendency' : 'draft-turn-frequency', 'observed-sample'),
    optionalModelPrior: fromContribution('optional-onnx-model', 'model-prior', 'Optional full-game outcome-model scores are ranking priors only, not calibrated draft-action probabilities; they are used only on the current pick when explicitly enabled and eligible.'),
  };
}

function buildLookaheadFeatureAttributions(
  type: 'ban' | 'pick',
  components: readonly { id: string; scorePoints: number }[],
  support: { comfort: number; patch: number; turn: number },
): Record<DraftFeatureAttributionKey, DraftFeatureAttribution> {
  const byId = new Map(components.map((component) => [component.id, component]));
  const empty = (explanation: string, basis: DraftFeatureAttribution['basis'] = 'not-modeled'): DraftFeatureAttribution => ({
    scorePoints: 0,
    supportCount: 0,
    supportSource: 'not available in this projected branch',
    basis,
    explanation,
  });
  const component = (
    id: string,
    supportCount: number,
    supportSource: string,
    explanation: string,
    basis: DraftFeatureAttribution['basis'] = 'observed-sample',
  ): DraftFeatureAttribution => {
    const scored = byId.get(id);
    return scored ? {
      scorePoints: scored.scorePoints,
      supportCount,
      supportSource,
      basis,
      explanation,
    } : empty(explanation);
  };
  return {
    roleFit: component('role', 0, 'champion role catalog', 'Catalog role compatibility in this projected state.'),
    compSynergy: empty('Pairwise tactical synergy is not part of the bounded branch scorer.'),
    winCondition: type === 'pick'
      ? component('composition', 0, 'locked champions and curated style tags', 'Projected style coverage heuristic; not an outcome-trained win-condition estimate.', 'composition')
      : empty('Composition outcome profiles are not used to rank projected ban actions.'),
    playerComfort: component(
      type === 'ban' ? 'pool' : 'comfort',
      support.comfort,
      type === 'ban' ? 'selected opponent-player champion-use history' : 'selected-player history',
      'Empirical-Bayes-shrunk player-pool evidence.',
    ),
    metaPriority: type === 'pick'
      ? component('patch', support.patch, 'current-patch pick history', 'Patch frequency, falling back to a discounted global pick signal when patch evidence is absent.')
      : component('patch', support.patch, 'patch ban history from the validated policy snapshot', 'Empirical-Bayes-shrunk patch ban frequency; it is historical priority evidence, not coach intent.'),
    banRegretDelta: empty('Counterfactual ban regret is calculated for root recommendations, not nested branch actions.'),
    counterSafety: empty('Counter-safety is not modeled in projected branch scoring.'),
    lookaheadDelta: empty('No recursive lookahead adjustment is applied inside a projected branch action.', 'lookahead'),
    draftTurnPriority: type === 'ban'
      ? component('turn', support.turn, 'acting team ban history from the validated policy snapshot', 'Sample-backed tendency in the acting team’s prior bans; it does not establish ban motive.')
      : component('turn', support.turn, 'historical draft-turn evidence', 'Availability-aware evidence for this projected draft turn.'),
    optionalModelPrior: empty('No optional learned prior is applied to projected branch actions.'),
  };
}

interface ScoredLookaheadAction extends DraftScenarioAction {
  scoredComponents: Array<{ id: string; scorePoints: number }>;
  featureSupport: { comfort: number; patch: number; turn: number };
}

function getLookaheadCandidateScores(
  input: DraftScenarioInput,
  draft: SimulatedDraft,
  type: 'ban' | 'pick',
  actingSide: TeamSide,
  context: PlanningContext,
  turnIndex: number,
) {
  const isUser = actingSide === input.state.userSide;
  const targetSide = type === 'ban' ? (actingSide === 'blue' ? 'red' : 'blue') : actingSide;
  const targetIsUser = targetSide === input.state.userSide;
  const roles = normalizedRoles(targetIsUser ? input.userRoles || [] : input.opponentRoles || [])
    .filter((role) => role !== 'Unassigned');
  const roleState = getDraftPolicyRoleState(
    draft.picks[targetSide],
    context.roleCatalog,
    undefined,
    input.resolvedRoleAssignments?.[targetSide],
  );
  const comfortIndex = type === 'ban'
    ? targetIsUser ? context.userComfort : context.opponentComfort
    : isUser ? context.userComfort : context.opponentComfort;
  const currentPatchCounts = input.insights?.currentPatchPickCounts || {};
  const currentPatchMax = Math.max(0, ...Object.values(currentPatchCounts));
  const currentPatchObservations = input.insights?.currentPatchObservations || 0;
  const globalCounts = input.insights?.weightedChampionPickCounts || {};
  const globalMax = Math.max(0, ...Object.values(globalCounts));
  const legalChampions = input.champions.filter((champion) => isAvailable(input, draft, champion));
  const policyBanSignals = type === 'ban'
    ? getPolicyBanSignals(input, actingSide, legalChampions)
    : new Map<number, PolicyBanSignal>();
  const historySide = targetSide;
  const historyIndex = type === 'ban'
    ? fearlessDraftRules.getDraftOrder(input.state.gameNumber, input.state.firstSide)
      .findIndex((turn, index) => index > turnIndex && turn.type === 'pick' && turn.side === historySide)
    : turnIndex;
  const historyTeamId = input.teamIds?.[historySide];
  const historyKey = historyTeamId && historyIndex >= 0
    ? getDraftTurnEvidenceKey(historyTeamId, historySide, historyIndex, input.state.gameNumber)
    : undefined;
  const existingStyles = new Set(draft.picks[targetSide].flatMap((id) => context.stylesByChampion.get(id) || []));

  return legalChampions.map((champion) => {
    const championRoles = normalizedRoles(champion.roles);
    const roleFit = getCandidateRoleFitProbability(roleState, championRoles);
    const rosterFit = roles.length
      ? championRoles.filter((role) => roles.includes(role)).length / roles.length
      : championRoles.length > 1 ? 0.75 : 0.5;
    const comfortEvidence = getComfort(comfortIndex, champion.id);
    const comfort = comfortEvidence.value;
    const styles = context.stylesByChampion.get(champion.id) || [];
    const styleNeedFit = styles.length
      ? styles.filter((style) => !existingStyles.has(style)).length / styles.length
      : 0.5;
    const patchCount = currentPatchCounts[champion.id] || 0;
    const hasPatchSample = currentPatchObservations > 0;
    const patchSignal = currentPatchMax
      ? empiricalBayesMean((patchCount / currentPatchMax) * patchCount, patchCount, 0, 4)
      : 0;
    const globalCount = globalCounts[champion.id] || 0;
    const globalSignal = globalMax
      ? empiricalBayesMean((globalCount / globalMax) * globalCount, globalCount, 0, 4)
      : 0;
    const historicalEvidence = historyKey ? input.draftPickEvidence?.[historyKey]?.[champion.id] : undefined;
    const historicalSignal = getDraftPickSignal(historicalEvidence);
    const policyBanSignal = policyBanSignals.get(champion.id) || emptyPolicyBanSignal();
    const roleFlex = 0.6 * roleFit + 0.4 * rosterFit;
    const compositionSignal = 0.5 * 0.5 + 0.5 * (0.35 + 0.65 * styleNeedFit);
    const components = type === 'ban'
      ? [
          { id: 'pool', weight: 0.40, value: comfort },
          { id: 'role', weight: 0.30, value: roleFlex },
          { id: 'patch', weight: 0.20, value: policyBanSignal.patchValue },
          { id: 'turn', weight: 0.10, value: policyBanSignal.teamValue },
        ]
      : [
          { id: 'role', weight: 0.25, value: roleFlex },
          { id: 'composition', weight: 0.25, value: compositionSignal },
          { id: 'comfort', weight: 0.20, value: comfort },
          { id: 'patch', weight: 0.20, value: hasPatchSample ? patchSignal : globalSignal * 0.25 },
          { id: 'turn', weight: 0.10, value: historicalSignal },
        ];
    const scoredComponents = scoreWeightedComponents(components);
    return {
      champion,
      score: scoredComponents.reduce((sum, component) => sum + component.scorePoints, 0),
      scoredComponents,
      featureSupport: {
        comfort: comfortEvidence.count,
        patch: type === 'ban' ? policyBanSignal.patchCount : patchCount,
        turn: type === 'ban' ? policyBanSignal.teamCount : historicalEvidence?.opportunities || 0,
      },
    };
  }).sort((left, right) => right.score - left.score || left.champion.name.localeCompare(right.champion.name));
}

function applyLookahead(
  input: DraftScenarioInput,
  draft: SimulatedDraft,
  type: 'ban' | 'pick',
  side: TeamSide,
  context: PlanningContext,
  turnIndex: number,
  ranked: CandidateScore[],
): CandidateScore[] {
  const order = fearlessDraftRules.getDraftOrder(input.state.gameNumber, input.state.firstSide);
  const depth = Math.min(2, Math.max(0, order.length - turnIndex - 1));
  const measured = new Map<number, { utility: number; line: DraftScenarioAction[] }>();

  for (const candidate of ranked.slice(0, 3)) {
    const afterRoot = cloneSimulatedDraft(draft);
    appliedAction(afterRoot, toAction(type, side, candidate.champion));
    const beam = boundedBeamSearch<SimulatedDraft, ScoredLookaheadAction>(
      [{ state: afterRoot, actions: [], utility: 0 }],
      depth,
      4,
      (node, ply) => {
        const nextIndex = turnIndex + ply + 1;
        const turn = order[nextIndex];
        if (!turn) return [];
        const futureCandidates = getLookaheadCandidateScores(input, node.state, turn.type, turn.side, context, nextIndex);
        return futureCandidates.slice(0, 4).map((future) => {
          const nextState = cloneSimulatedDraft(node.state);
          const action = {
            ...toAction(turn.type, turn.side, future.champion),
            scoredComponents: future.scoredComponents,
            featureSupport: future.featureSupport,
          };
          appliedAction(nextState, action);
          const direction = turn.side === input.state.userSide ? 1 : -1;
          return {
            state: nextState,
            actions: [...node.actions, action],
            utility: node.utility + direction * future.score / 100,
          };
        });
      },
      (ply) => order[turnIndex + ply + 1]?.side === input.state.userSide,
    );
    const actions = beam[0]?.actions || [];
    measured.set(candidate.champion.id, {
      utility: beam[0]?.utility || 0,
      line: actions.map(({ scoredComponents, featureSupport, ...action }) => ({
        ...action,
        featureAttributions: buildLookaheadFeatureAttributions(action.type, scoredComponents, featureSupport),
      })),
    });
  }

  const utilities = [...measured.values()].map(({ utility }) => utility);
  const averageUtility = utilities.length ? utilities.reduce((sum, utility) => sum + utility, 0) / utilities.length : 0;
  return ranked.map((candidate) => {
    const result = measured.get(candidate.champion.id);
    const lookaheadDelta = result && depth
      ? Math.max(-1, Math.min(1, (result.utility - averageUtility) * 10))
      : 0;
    const scorePoints = lookaheadDelta * 5;
    const scoreContribution: DraftEvidenceContribution = {
      id: 'lookahead-delta',
      label: 'Bounded multi-turn lookahead delta',
      scorePoints,
      supportCount: result?.line.length || 0,
      supportSource: '4-wide fast additive scorer over up to the next two legal draft turns',
      explanation: depth
        ? type === 'ban'
          ? `The projected line contributes ${scorePoints.toFixed(2)} heuristic points relative to the evaluated candidate set. Ban branches use role fit, sample-shrunk opponent player-pool evidence, patch ban history, and acting-team ban history in actual draft order; counterfactual regret is not included in the branch score. This is a scenario, not a forecast.`
          : `The projected line contributes ${scorePoints.toFixed(2)} heuristic points relative to the evaluated candidate set. Pick branches use role, style, sample-shrunk comfort, patch pick frequency, and draft-turn priority in actual draft order; pairwise tactics remain in the full root scorer. This is a scenario, not a forecast.`
        : 'No later legal turn remains in the search horizon; no lookahead adjustment is applied.',
    };
    return {
      ...candidate,
      score: candidate.score + scorePoints,
      scoreContributions: [...candidate.scoreContributions, scoreContribution],
      lookaheadLine: result?.line || [],
      lookaheadDelta,
    };
  }).sort((left, right) => right.score - left.score || left.champion.name.localeCompare(right.champion.name));
}

function selectPickCandidates(
  input: DraftScenarioInput,
  draft: SimulatedDraft,
  side: TeamSide,
  ranked: CandidateScore[],
) {
  const lead = ranked[0];
  if (!lead) return [];
  const roles = side === input.state.userSide ? input.userRoles : input.opponentRoles;
  const intent = deriveDraftIntent(
    draft.picks[side],
    input.champions,
    lead.champion,
    roles,
    input.resolvedRoleAssignments?.[side],
  );
  return selectDiverseDraftCandidates(ranked, intent, 3);
}

export function rankDraftCandidates(input: DraftScenarioInput): DraftCandidateRanking[] {
  if (input.state.phase !== 'ban' && input.state.phase !== 'pick') return [];

  const history = input.state.history || [];
  const order = fearlessDraftRules.getDraftOrder(input.state.gameNumber, input.state.firstSide);
  const turnIndex = order.findIndex((turn, index) => index >= history.length && turn.side === input.state.userSide);
  if (turnIndex < 0) return [];

  const turn = order[turnIndex];
  if (turn.type !== input.state.phase) return [];

  const context = buildPlanningContext(input);

  const ranked = applyLookahead(
    input,
    cloneDraft(input),
    turn.type,
    turn.side,
    context,
    turnIndex,
    getCandidateScores(input, cloneDraft(input), turn.type, turn.side, context, turnIndex),
  );
  return ranked.map((candidate) => ({
    champion: candidate.champion,
    score: candidate.score,
    scoreContributions: candidate.scoreContributions,
    featureAttributions: buildFeatureAttributions(candidate, turn.type),
    lookaheadLine: candidate.lookaheadLine,
    lookaheadDelta: candidate.lookaheadDelta,
    counterfactualRegret: candidate.counterfactualRegret,
    weightedRegret: candidate.weightedRegret,
    opponentPickProbability: candidate.opponentPickProbability,
    opponentOpenRoleFit: candidate.opponentOpenRoleFit,
  }));
}

function toAction(type: 'ban' | 'pick', side: TeamSide, champion: Champion): DraftScenarioAction {
  return { type, side, champion };
}

function buildPolicyRow(input: DraftScenarioInput, draft: SimulatedDraft, turnIndex: number, turn: DraftTurn): DraftPolicyRow {
  const teamId = (side: TeamSide) => input.teamIds?.[side] || side;
  const rosters: Record<string, string[]> = {};
  const openRoleSlots: Record<string, string[]> = {};
  const definitelyOpenRoleSlots: Record<string, string[]> = {};
  const flexibleRoleSlots: Record<string, string[]> = {};
  const openRoleCount: Record<string, number> = {};
  const flexCount: Record<string, number> = {};
  const openRoleProbabilities: Record<string, Record<string, number>> = {};
  const catalog = Object.fromEntries(input.champions.map(({ id, roles }) => [id, { roles }]));
  for (const side of ['blue', 'red'] as const) {
    const id = teamId(side);
    const ours = side === input.state.userSide;
    const playerIds = ours ? input.userPlayerIds : input.opponentPlayerIds;
    rosters[id] = [...(playerIds || [])];
    const slots = getDraftPolicyRoleState(draft.picks[side], catalog, undefined, input.resolvedRoleAssignments?.[side]);
    openRoleSlots[id] = slots.open;
    definitelyOpenRoleSlots[id] = slots.definitelyOpen;
    flexibleRoleSlots[id] = slots.flexible;
    openRoleCount[id] = slots.openCount;
    flexCount[id] = slots.flex;
    openRoleProbabilities[id] = slots.openProbabilities;
  }
  const unavailable = new Set([
    ...draft.picks.blue, ...draft.picks.red, ...draft.bans.blue, ...draft.bans.red,
  ]);
  if (input.state.fearlessPool !== null) {
    input.champions.forEach(({id}) => { if (!input.state.fearlessPool?.includes(id)) unavailable.add(id); });
  }
  return {
    action_type: turn.type,
    step_index: turnIndex,
    game_number: input.state.gameNumber,
    date: new Date().toISOString(),
    patch: input.insights?.currentPatch || input.policySnapshot?.latestPatch || '',
    acting_team_id: teamId(turn.side),
    opposing_team_id: teamId(turn.side === 'blue' ? 'red' : 'blue'),
    side: turn.side,
    first_pick: turn.first,
    unavailable_champs: [...unavailable],
    picks: {
      [teamId('blue')]: [...draft.picks.blue],
      [teamId('red')]: [...draft.picks.red],
    },
    open_role_slots: openRoleSlots,
    definitely_open_role_slots: definitelyOpenRoleSlots,
    flexible_role_slots: flexibleRoleSlots,
    open_role_probabilities: openRoleProbabilities,
    open_role_count: openRoleCount,
    flex_count: flexCount,
    rosters,
  };
}

function cloneDraft(input: DraftScenarioInput): SimulatedDraft {
  return {
    picks: {
      blue: input.state.picks.blue.map((pick) => pick.championId),
      red: input.state.picks.red.map((pick) => pick.championId),
    },
    bans: { blue: [...input.state.bans.blue], red: [...input.state.bans.red] },
  };
}

function playerContext(candidate: CandidateScore, perspective: 'our' | 'opponent', profile?: TeamDraftProfile) {
  const isOur = perspective === 'our';
  const count = isOur ? candidate.comfortCount : candidate.opponentCount;
  const player = isOur ? candidate.comfortPlayer : candidate.opponentPlayer;
  const playerId = isOur ? candidate.comfortPlayerId : candidate.opponentPlayerId;
  if (count === 0) return 'We do not have a recorded game with this champion on the selected roster.';
  if (!player) return undefined;
  const games = playerId ? profile?.playerGameCounts?.[playerId] : undefined;
  const sample = games ? ` in ${games} recorded player-games` : '';
  return `${player} has played it in ${count} completed game${count === 1 ? '' : 's'}${sample}; that supports familiarity, not a result claim.`;
}

function buildEvidence(candidate: CandidateScore, input: DraftScenarioInput, type: 'ban' | 'pick') {
  const opponentProfile = input.opponentProfile;
  const opponentPlayerEvidence = playerContext(candidate, 'opponent', opponentProfile);
  const ourPlayerEvidence = playerContext(candidate, 'our', input.userProfile);
  const rows = type === 'ban'
    ? opponentPlayerEvidence ? [`Opponent champion-pool evidence: ${opponentPlayerEvidence}`] : []
    : ['Selected-player history is a sample-shrunk comfort/pool signal, not a measure of champion strength.'];
  if (type === 'pick' && candidate.comfortCount > 0 && ourPlayerEvidence) rows.push(`Player-pool comfort: ${ourPlayerEvidence}`);
  const historicalReason = describeDraftPickEvidence(
    candidate.historicalEvidence,
    candidate.historicalTeamName,
    candidate.champion.name,
    input.state.gameNumber,
  );
  if (historicalReason && type === 'pick') rows.push(historicalReason);
  if (type === 'pick') rows.push(...candidate.tacticalReasons);
  if (candidate.roles.length > 0) {
    rows.push(type === 'ban'
      ? `Its role tags overlap the selected opponent's ${candidate.roles.join(' or ')} role options; this is a role-eligibility proxy, not a resolved assignment.`
      : `It can fit our ${candidate.roles.join(' or ')} slots; the role tag leaves the assignment open rather than locking a player into a lane.`);
  } else {
    rows.push(type === 'ban'
      ? 'The selected opponent roles are unavailable, so no role-proxy claim is made.'
      : 'We cannot confirm a role fit for the selected roster, so do not use this as a lane assignment.');
  }
  if (type === 'ban') {
    rows.push(candidate.patchBanPatch
      ? `Patch ${candidate.patchBanPatch} ban history: ${candidate.patchBanCount.toFixed(1)} effective prior observations after sample shrinkage.`
      : 'Patch ban frequency is neutral because no compatible snapshot evidence is available.');
    rows.push(candidate.teamBanTeamId
      ? `Selected-team ban history: ${candidate.teamBanCount.toFixed(1)} effective prior observations after sample shrinkage.`
      : 'Selected-team ban tendency is neutral because no matching team snapshot history is available.');
    rows.push(`Counterfactual pick-score regret is diagnostic only (${candidate.counterfactualRegret.toFixed(2)} over ${candidate.counterfactualActions} next-pick windows); it has zero ban-rank weight.`);
    rows.push(`Opponent role eligibility is ${(candidate.roleFlex * 100).toFixed(1)}%; this remains a role-assignment proxy, not a lane lock or evidence of counter-removal intent.`);
  } else if (candidate.opponentCount > 0) {
    rows.push(`Taking it also removes a champion their selected players have used: ${opponentPlayerEvidence}`);
  }
  if (type === 'pick' && input.insights?.currentPatch) {
    const latestDate = input.insights.dateRange?.last?.slice(0, 10);
    if (latestDate) rows.push(`Our newest sample is patch ${input.insights.currentPatch} from ${latestDate}; it may not match the event patch, so older evidence carries less weight.`);
  }
  return rows;
}

function predictEnemyTurn(
  input: DraftScenarioInput,
  draft: SimulatedDraft,
  turnIndex: number,
  context: PlanningContext,
  mode: 'likely' | 'worst' = 'likely',
  deniedChampionId?: number,
) {
  const turn = fearlessDraftRules.getCurrentAction(input.state.gameNumber, turnIndex, input.state.firstSide);
  if (!turn || turn.side === input.state.userSide) return null;
  const candidates = getCandidateScores(input, draft, turn.type, turn.side, context, turnIndex);
  let modelPick: {champion: number; p: number} | undefined;
  let leaguePick: {champion: number; p: number} | undefined;
  if (mode === 'likely' && input.policySnapshot) {
    const row = buildPolicyRow(input, draft, turnIndex, turn);
    const ranked = scoreDraftPolicySnapshot(row, input.policySnapshot)
      .sort((a, b) => b.p - a.p || a.champion - b.champion);
    const candidateIds = new Set(candidates.map(({champion}) => champion.id));
    modelPick = ranked.find(({champion}) => candidateIds.has(champion));
    if (modelPick) leaguePick = scoreDraftPolicySnapshot(row, input.policySnapshot, true)
      .find(({champion}) => champion === modelPick?.champion);
  }
  const candidate = mode === 'worst'
    ? candidates.sort((a, b) => {
        const worstScore = (entry: CandidateScore) => entry.score * 0.65
          + entry.opponentComfort * 25
          + (entry.champion.id === deniedChampionId ? 15 : 0);
        return worstScore(b) - worstScore(a);
      })[0]
    : candidates.find(({champion}) => champion.id === modelPick?.champion) || candidates[0];
  if (!candidate) return null;
  const action = toAction(turn.type, turn.side, candidate.champion);
  if (modelPick) {
    action.modelProbability = modelPick.p;
    action.leagueProbability = leaguePick?.p;
  }
  appliedAction(draft, action);
  return action;
}

function turnLabel(order: DraftTurn[], turnIndex: number) {
  const turn = order[turnIndex];
  if (!turn) return 'Draft ends';
  const ordinal = order.slice(0, turnIndex + 1)
    .filter((entry) => entry.side === turn.side && entry.type === turn.type).length;
  return `${turn.side === 'blue' ? 'B' : 'R'}${ordinal} ${turn.type}`;
}

function cloneSimulatedDraft(draft: SimulatedDraft): SimulatedDraft {
  return {
    picks: { blue: [...draft.picks.blue], red: [...draft.picks.red] },
    bans: { blue: [...draft.bans.blue], red: [...draft.bans.red] },
  };
}

function policyRanking(input: DraftScenarioInput, draft: SimulatedDraft, turnIndex: number, turn: DraftTurn) {
  if (!input.policySnapshot) return [];
  return scoreDraftPolicySnapshot(buildPolicyRow(input, draft, turnIndex, turn), input.policySnapshot)
    .sort((a, b) => b.p - a.p || a.champion - b.champion);
}

function hasOneOfRoles(champion: Champion, roles: string[]) {
  const championRoles = normalizedRoles(champion.roles);
  return roles.some((role) => championRoles.includes(role));
}

function playerForRole(input: DraftScenarioInput, role: string, side: 'user' | 'opponent') {
  const roles = side === 'user' ? input.userRoles || [] : input.opponentRoles || [];
  const playerIds = side === 'user' ? input.userPlayerIds || [] : input.opponentPlayerIds || [];
  const index = roles.findIndex((entry) => normalizedRoles([entry])[0] === role);
  return index >= 0 ? playerIds[index] : undefined;
}

function estimateForRole(input: DraftScenarioInput, playerId: string | undefined, championId: number, role: string) {
  if (!playerId) return undefined;
  const baselineIds = input.champions
    .filter((champion) => normalizedRoles(champion.roles).includes(role))
    .map(({ id }) => id);
  return estimatePlayerChampion(playerId, championId, input.draftTacticalEvidence, baselineIds);
}

function getTimingCost(
  input: DraftScenarioInput,
  candidate: CandidateScore,
  before: SimulatedDraft,
  predictedOpponentActions: DraftScenarioAction[],
): DraftScenarioTimingCost | undefined {
  if (!input.draftTacticalEvidence) return undefined;
  const blockedByOpponent = new Set(predictedOpponentActions.map(({ champion }) => champion.id));
  const roleOptions = candidate.roles.length ? candidate.roles : normalizedRoles(candidate.champion.roles);
  const costs: DraftScenarioTimingCost[] = [];

  roleOptions.forEach((role) => {
    const playerId = playerForRole(input, role, 'user');
    const ownEstimate = estimateForRole(input, playerId, candidate.champion.id, role);
    if (!playerId || !ownEstimate) return;
    const alternatives = input.champions
      .filter((champion) => champion.id !== candidate.champion.id
        && !blockedByOpponent.has(champion.id)
        && isAvailable(input, before, champion)
        && normalizedRoles(champion.roles).includes(role))
      .flatMap((champion) => {
        const estimate = estimateForRole(input, playerId, champion.id, role);
        return estimate ? [{ champion, estimate }] : [];
      })
      .sort((a, b) => b.estimate.posterior - a.estimate.posterior);
    const alternative = alternatives[0];
    if (!alternative) return;
    const player = input.playerNames?.[playerId]
      || input.draftTacticalEvidence?.playerNames?.[playerId]
      || input.userProfile?.playerNames?.[playerId]
      || playerId;
    costs.push({
      player,
      fromRate: ownEstimate.posterior,
      fromSd: ownEstimate.sd,
      toRate: alternative.estimate.posterior,
      toSd: alternative.estimate.sd,
      toChampion: alternative.champion,
    });
  });

  return costs.sort((a, b) => (b.fromRate - b.toRate) - (a.fromRate - a.toRate))[0];
}

function buildPickTiming(
  input: DraftScenarioInput,
  before: SimulatedDraft,
  focusIndex: number,
  candidate: CandidateScore,
  rankedCandidates: CandidateScore[],
  context: PlanningContext,
): DraftScenarioTiming {
  const order = fearlessDraftRules.getDraftOrder(input.state.gameNumber, input.state.firstSide);
  const nextOwnIndex = order.findIndex((turn, index) => index > focusIndex && turn.side === input.state.userSide);
  const nextTurnLabel = nextOwnIndex < 0 ? 'No later own action' : turnLabel(order, nextOwnIndex);
  const source: DraftScenarioTiming['source'] = input.policySnapshot ? 'policy' : 'heuristic';
  const alternative = rankedCandidates.find(({ champion }) => champion.id !== candidate.champion.id);
  const waitingDraft = cloneSimulatedDraft(before);
  if (alternative) appliedAction(waitingDraft, toAction(order[focusIndex].type, input.state.userSide, alternative.champion));

  if (nextOwnIndex < 0) {
    return {
      verdict: 'last-pick',
      survival: null,
      nextTurnLabel,
      threats: [],
      cost: getTimingCost(input, candidate, before, []),
      source,
      summary: 'This is your last pick in the sequence. Waiting means giving up the chance to lock this champion; there is no later own turn to compare.',
    };
  }

  if (nextOwnIndex === focusIndex + 1) {
    return {
      verdict: 'no-window',
      survival: null,
      nextTurnLabel,
      threats: [],
      cost: getTimingCost(input, candidate, before, []),
      source,
      summary: `You act again at ${nextTurnLabel} before the opponent can pick or ban ${candidate.champion.name}; there is no reason to rush it on this action alone.`,
    };
  }

  const threats: DraftScenarioTimingThreat[] = [];
  const predictedOpponentActions: DraftScenarioAction[] = [];
  let survivalRate = 1;
  let usesPolicyForAllTurns = Boolean(input.policySnapshot);
  let heuristicThreatRank = Number.POSITIVE_INFINITY;
  for (let turnIndex = focusIndex + 1; turnIndex < nextOwnIndex; turnIndex += 1) {
    const turn = order[turnIndex];
    if (turn.side === input.state.userSide) continue;
    const candidates = getCandidateScores(input, waitingDraft, turn.type, turn.side, context, turnIndex);
    const candidateIds = new Set(candidates.map(({ champion }) => champion.id));
    const ranked = policyRanking(input, waitingDraft, turnIndex, turn);
    const hasPolicy = ranked.length > 0 && input.policySnapshot?.ids.includes(candidate.champion.id);
    let predictedId: number | undefined;

    if (hasPolicy) {
      const targetIndex = ranked.findIndex(({ champion }) => champion === candidate.champion.id);
      const target = targetIndex >= 0 ? ranked[targetIndex] : undefined;
      survivalRate *= 1 - (target?.p || 0);
      if (target && candidateIds.has(candidate.champion.id) && targetIndex < 3) {
        threats.push({ label: turnLabel(order, turnIndex), type: turn.type, championRank: targetIndex + 1 });
      }
      predictedId = ranked.find(({ champion }) => champion !== candidate.champion.id && candidateIds.has(champion))?.champion;
    } else {
      usesPolicyForAllTurns = false;
      const targetIndex = candidates.findIndex(({ champion }) => champion.id === candidate.champion.id);
      if (targetIndex >= 0 && targetIndex < 3) {
        heuristicThreatRank = Math.min(heuristicThreatRank, targetIndex + 1);
        threats.push({ label: turnLabel(order, turnIndex), type: turn.type, championRank: targetIndex + 1 });
      }
      predictedId = candidates.find(({ champion }) => champion.id !== candidate.champion.id)?.champion.id;
    }

    const predicted = candidates.find(({ champion }) => champion.id === predictedId);
    if (predicted) {
      const action = toAction(turn.type, turn.side, predicted.champion);
      appliedAction(waitingDraft, action);
      predictedOpponentActions.push(action);
    }
  }

  const survival: NonNullable<DraftScenarioTiming['survival']> = usesPolicyForAllTurns
    ? survivalRate >= 0.75 ? 'likely' : survivalRate >= 0.4 ? 'at-risk' : 'unlikely'
    : heuristicThreatRank === 1 ? 'unlikely' : Number.isFinite(heuristicThreatRank) ? 'at-risk' : 'likely';
  const verdict: DraftScenarioTiming['verdict'] = survival === 'likely' ? 'can-wait' : survival === 'at-risk' ? 'contested' : 'take-now';
  const threatSummary = threats.length
    ? ` ${candidate.champion.name} appears among the opponent's top three ${threats.map(({ label, type, championRank }) => `${label} ${type} options (#${championRank})`).join(' and ')}.`
    : ` ${candidate.champion.name} is outside the opponent's top three options before ${nextTurnLabel}.`;
  const summary = usesPolicyForAllTurns
    ? `${survival === 'likely' ? 'The policy suggests it can wait' : survival === 'at-risk' ? 'The policy leaves it contested' : 'The policy suggests taking it now'}.${threatSummary} Policy shares are relative rankings, not calibrated odds.`
    : `${survival === 'likely' ? 'The heuristic suggests it can wait' : survival === 'at-risk' ? 'The heuristic flags some risk if you wait' : 'The heuristic puts it first in an opponent turn'}.${threatSummary} This is a ranking fallback, not a probability.`;

  return {
    verdict,
    survival,
    nextTurnLabel,
    threats,
    cost: getTimingCost(input, candidate, before, predictedOpponentActions),
    source: usesPolicyForAllTurns ? 'policy' : 'heuristic',
    summary,
  };
}

function buildBanPivot(
  input: DraftScenarioInput,
  initialDraft: SimulatedDraft,
  startIndex: number,
  banned: CandidateScore,
  context: PlanningContext,
): DraftScenarioPivot | undefined {
  const order = fearlessDraftRules.getDraftOrder(input.state.gameNumber, input.state.firstSide);
  const draft = cloneSimulatedDraft(initialDraft);
  let pickIndex = -1;
  for (let turnIndex = startIndex; turnIndex < order.length; turnIndex += 1) {
    const turn = order[turnIndex];
    if (turn.side !== input.state.userSide && turn.type === 'pick') {
      pickIndex = turnIndex;
      break;
    }
    if (turn.side !== input.state.userSide) {
      predictEnemyTurn(input, draft, turnIndex, context);
      continue;
    }
    const ownCandidates = getCandidateScores(input, draft, turn.type, turn.side, context, turnIndex);
    if (ownCandidates[0]) appliedAction(draft, toAction(turn.type, turn.side, ownCandidates[0].champion));
  }
  if (pickIndex < 0) return undefined;

  const turn = order[pickIndex];
  const candidates = getCandidateScores(input, draft, 'pick', turn.side, context, pickIndex);
  const candidateIds = new Set(candidates.map(({ champion }) => champion.id));
  const roles = banned.roles.length ? banned.roles : normalizedRoles(banned.champion.roles);
  const ranked = policyRanking(input, draft, pickIndex, turn);
  const usePolicy = ranked.length > 0 && Boolean(input.policySnapshot);
  const orderedCandidates = usePolicy
    ? ranked.filter(({ champion }) => candidateIds.has(champion))
    : candidates.map(({ champion }) => ({ champion: champion.id }));
  const roleOptions = orderedCandidates.flatMap((entry, index) => {
    const champion = input.champions.find(({ id }) => id === entry.champion);
    if (!champion || !hasOneOfRoles(champion, roles)) return [];
    const matchingRole = roles.find((role) => normalizedRoles(champion.roles).includes(role));
    const estimate = matchingRole
      ? estimateForRole(input, banned.opponentPlayerId, champion.id, matchingRole)
      : undefined;
    return [{
      champion,
      rank: usePolicy
        ? (ranked.findIndex(({ champion: id }) => id === entry.champion) + 1)
        : index + 1,
      estimate: estimate ? { rate: estimate.posterior, sd: estimate.sd } : undefined,
    }];
  }).slice(0, 3);

  let bannedRank: number | undefined;
  if (usePolicy && input.policySnapshot?.ids.includes(banned.champion.id)) {
    const withoutBan = cloneSimulatedDraft(draft);
    withoutBan.bans[input.state.userSide] = withoutBan.bans[input.state.userSide].filter((id) => id !== banned.champion.id);
    const counterfactual = policyRanking(input, withoutBan, pickIndex, turn);
    const index = counterfactual.findIndex(({ champion }) => champion === banned.champion.id);
    if (index >= 0) bannedRank = index + 1;
  } else if (!usePolicy) {
    const withoutBan = cloneSimulatedDraft(draft);
    withoutBan.bans[input.state.userSide] = withoutBan.bans[input.state.userSide].filter((id) => id !== banned.champion.id);
    const counterfactual = getCandidateScores(input, withoutBan, 'pick', turn.side, context, pickIndex);
    const index = counterfactual.findIndex(({ champion }) => champion.id === banned.champion.id);
    if (index >= 0) bannedRank = index + 1;
  }

  const player = banned.opponentPlayer
    || (banned.opponentPlayerId ? input.playerNames?.[banned.opponentPlayerId] : undefined)
    || undefined;
  const turnLabelText = turnLabel(order, pickIndex);
  return {
    turnLabel: turnLabelText,
    bannedRank,
    options: roleOptions,
    player,
    source: usePolicy ? 'policy' : 'heuristic',
    summary: roleOptions.length
      ? `${usePolicy ? 'Policy-ranked' : 'Heuristic'} same-role pivots at ${turnLabelText}; the sequence stops at this pick, and ranks are not pick odds.`
      : `No legal same-role pivot is available at the opponent's next pick (${turnLabelText}).`,
  };
}

export function planDraftScenarios(input: DraftScenarioInput): DraftScenario[] {
  if (input.state.phase !== 'ban' && input.state.phase !== 'pick') return [];

  const order = fearlessDraftRules.getDraftOrder(input.state.gameNumber, input.state.firstSide);
  const history: DraftAction[] = input.state.history || [];
  const context = buildPlanningContext(input);
  const focusIndex = order.findIndex((turn, index) => index >= history.length && turn.side === input.state.userSide);
  if (focusIndex === -1) return [];

  const before = cloneDraft(input);
  const prefix: DraftScenarioAction[] = [];
  for (let turnIndex = history.length; turnIndex < focusIndex; turnIndex += 1) {
    const action = predictEnemyTurn(input, before, turnIndex, context);
    if (!action) break;
    prefix.push(action);
  }

  const focusTurn = order[focusIndex];
  const rankedCandidates = applyLookahead(
    input,
    before,
    focusTurn.type,
    focusTurn.side,
    context,
    focusIndex,
    getCandidateScores(input, before, focusTurn.type, focusTurn.side, context, focusIndex),
  );
  const candidates = focusTurn.type === 'pick'
    ? selectPickCandidates(input, before, focusTurn.side, rankedCandidates)
    : rankedCandidates.slice(0, 3);
  const scenarios: DraftScenario[] = candidates.map((candidate, candidateIndex) => {
    const draftAfterRecommendation = {
      picks: { blue: [...before.picks.blue], red: [...before.picks.red] },
      bans: { blue: [...before.bans.blue], red: [...before.bans.red] },
    };
    const recommendation = toAction(focusTurn.type, focusTurn.side, candidate.champion);
    appliedAction(draftAfterRecommendation, recommendation);
    const fallback = candidates.find((entry) => entry.champion.id !== candidate.champion.id);

    const worstDraft = {
      picks: { blue: [...draftAfterRecommendation.picks.blue], red: [...draftAfterRecommendation.picks.red] },
      bans: { blue: [...draftAfterRecommendation.bans.blue], red: [...draftAfterRecommendation.bans.red] },
    };
    const ownContinuation: DraftScenarioAction[] = [];
    const ownContinuationOptions: DraftScenarioAction[][] = [];
    let responseStartIndex = focusIndex + 1;
    while (order[responseStartIndex]?.side === input.state.userSide) {
      const continuationTurn = order[responseStartIndex];
      const continuationCandidates = getCandidateScores(input, draftAfterRecommendation, continuationTurn.type, continuationTurn.side, context, responseStartIndex);
      const continuationPool = continuationTurn.type === 'pick'
        ? selectPickCandidates(input, draftAfterRecommendation, continuationTurn.side, continuationCandidates)
        : continuationCandidates.slice(0, 3);
      const continuationOptions = continuationPool
        .map(({ champion }) => toAction(continuationTurn.type, continuationTurn.side, champion));
      const continuationCandidate = continuationPool[0];
      if (!continuationCandidate) break;
      const continuation = toAction(continuationTurn.type, continuationTurn.side, continuationCandidate.champion);
      appliedAction(draftAfterRecommendation, continuation);
      appliedAction(worstDraft, continuation);
      ownContinuation.push(continuation);
      ownContinuationOptions.push(continuationOptions);
      responseStartIndex += 1;
    }

    const timing = focusTurn.type === 'pick'
      ? buildPickTiming(input, before, focusIndex, candidate, candidates, context)
      : undefined;
    const pivot = focusTurn.type === 'ban'
      ? buildBanPivot(input, draftAfterRecommendation, responseStartIndex, candidate, context)
      : undefined;

    const opponentReply: DraftScenarioAction[] = [];
    const worstReply: DraftScenarioAction[] = [];
    let nextOwnTurn = false;
    for (let turnIndex = responseStartIndex; turnIndex < order.length; turnIndex += 1) {
      const turn = order[turnIndex];
      if (turn.side === input.state.userSide) {
        nextOwnTurn = true;
        break;
      }
      const reply = predictEnemyTurn(input, draftAfterRecommendation, turnIndex, context);
      if (!reply) break;
      opponentReply.push(reply);
      const worstAction = predictEnemyTurn(input, worstDraft, turnIndex, context, 'worst', fallback?.champion.id);
      if (worstAction) worstReply.push(worstAction);
    }

    const fallbackTaken = fallback && opponentReply.some((action) => action.champion.id === fallback.champion.id);
    const fallbackSecuredByUs = fallback && ownContinuation.some((action) => action.champion.id === fallback.champion.id);
    const fallbackRemainsLegal = fallback && isAvailable(input, draftAfterRecommendation, fallback.champion);
    const worstFallbackTaken = fallback && worstReply.some((action) => action.champion.id === fallback.champion.id);
    const worstFallbackRemainsLegal = fallback && isAvailable(input, worstDraft, fallback.champion);
    const tradeoff = fallback
      ? fallbackSecuredByUs
        ? `The line secures ${candidate.champion.name} now and follows with ${fallback.champion.name} on our consecutive same-side action before the opponent responds.`
        : fallbackTaken
        ? `Waiting on ${candidate.champion.name} risks losing ${fallback.champion.name} to the modeled reply. Choose this line only if its composition fit or matchup evidence is more valuable than keeping that alternative available.`
        : fallbackRemainsLegal
          ? `${fallback.champion.name} remains legal after the modeled reply. There is no urgency to lock this line unless its composition fit, observed matchup, or draft priority is specifically preferred.`
          : `The fallback ${fallback.champion.name} is removed by the modeled reply; taking ${candidate.champion.name} now avoids losing this particular option, but does not establish that it is the better composition.`
      : 'No second legal option is present in the available champion catalog.';

    const replySummary = opponentReply.length > 0
      ? opponentReply.map((action) => `${action.type} ${action.champion.name}`).join(', then ')
      : nextOwnTurn
        ? 'No opponent action occurs before your next turn.'
        : 'No opponent reply remains in the verified draft sequence.';
    const worstReplySummary = worstReply.length > 0
      ? worstReply.map((action) => `${action.type} ${action.champion.name}`).join(', then ')
      : 'no opponent action remains before our next turn';
    const worstOutcome = worstReply.length > 0
      ? `Worst-case reply: the opponent prioritizes ${worstReplySummary}${worstFallbackTaken && fallback ? `, also removing ${fallback.champion.name} from our options` : ''}. ${fallbackSecuredByUs && fallback ? `Our consecutive action already locks ${fallback.champion.name}, so this reply cannot deny it.` : fallback && worstFallbackRemainsLegal ? `Our ${fallback.champion.name} fallback remains legal even on this reply.` : ''} This tests downside; it is not a forecast or a probability.`
      : 'No reply is available before the next decision point; do not infer an opponent response beyond this draft horizon.';
    const whyNow = focusTurn.type === 'ban'
      ? `${candidate.champion.name} is ranked from observable ban evidence: ${candidate.opponentCount > 0 ? `${candidate.opponentPlayer || 'selected opponent players'} have ${candidate.opponentCount} recorded picks` : 'no matched opponent player-pool sample'}, ${candidate.roles.length ? `role eligibility for ${candidate.roles.join(' or ')}` : 'no supported opponent role fit'}, ${candidate.patchBanCount > 0 ? `${candidate.patchBanCount.toFixed(1)} effective patch-ban observations` : 'no compatible patch-ban history'}, and ${candidate.teamBanCount > 0 ? `${candidate.teamBanCount.toFixed(1)} effective coached-team ban observations` : 'no coached-team ban history'}. Counterfactual pick-score regret is diagnostic only and has zero weight; GRID does not record coach-stated ban motive.`
      : `${candidate.champion.name} ${candidate.roles.length ? `keeps ${candidate.roles.join(' or ')} role options available` : 'has no verified role fit for the selected roster'}.${candidate.opponentCount > 0 ? ' Taking it also removes a champion the opponent has selected in GRID games.' : ''} ${candidate.tacticalReasons.length ? 'The GRID pair and lane results below provide historical context for the current composition, not a counter guarantee.' : 'No comparable GRID pair or lane result is available for this line, so its tactical fit remains a coach judgment.'} Change course if the role assignment or team plan does not fit; roster frequency is not evidence that the pick improves the chance of winning.`;

    const banConfidenceSources = [
      { count: candidate.opponentCount, source: 'opponent player picks' as const },
      { count: candidate.patchBanCount, source: 'latest patch ban observations' as const },
      { count: candidate.teamBanCount, source: 'coached-team ban observations' as const },
    ].sort((left, right) => right.count - left.count);
    const confidenceSample = focusTurn.type === 'ban'
      ? banConfidenceSources[0].count
      : candidate.historicalEvidence?.opportunities || candidate.opponentCount || candidate.tacticalGames || 0;
    const confidenceSampleSource = focusTurn.type === 'ban'
      ? confidenceSample > 0 ? banConfidenceSources[0].source : 'no comparable sample'
      : candidate.opponentCount
        ? 'opponent player picks'
      : candidate.historicalEvidence?.opportunities
        ? 'draft-turn opportunities'
        : candidate.tacticalGames
          ? 'composition outcome games'
          : 'no comparable sample';
    const confidence = confidenceSample >= 10 ? 'strong' : confidenceSample >= 4 ? 'moderate' : 'limited';
    const banIntent: DraftBanIntentStatus | undefined = focusTurn.type === 'ban' ? {
      coachStatedMotiveObserved: false,
      counterRemovalIdentifiable: false,
      roleEvidenceIsProxy: true,
      compositionOutcomeEvidenceUsed: false,
      observableSignals: [
        ...(candidate.opponentCount > 0 ? ['opponent-player-pool'] : []),
        ...(candidate.roles.length > 0 ? ['opponent-role-eligibility-proxy'] : []),
        ...(candidate.patchBanCount > 0 ? ['patch-ban-history'] : []),
        ...(candidate.teamBanCount > 0 ? ['coached-team-ban-history'] : []),
        ...(input.state.fearlessPool !== null ? ['fearless-draft-context'] : []),
      ],
      unobservableSignals: ['coach-stated-ban-motive', 'counter-removal-intent', 'matchup-protection-intent'],
      counterfactual: {
        rawRegret: candidate.counterfactualRegret,
        weightedRegret: candidate.weightedRegret,
        opponentPickProbability: candidate.opponentPickProbability,
        openRoleCompatibility: candidate.opponentOpenRoleFit,
        lookaheadPickWindows: candidate.counterfactualActions,
      },
      explanation: 'Ban ranking uses opponent player-pool evidence, opponent role eligibility, patch ban frequency, and coached-team ban tendency when available. Counterfactual pick-score regret is diagnostic only and has zero rank weight. GRID does not record coach-stated motives; matchup-protection intent and composition outcome profiles are not used in live ban scoring.',
    } : undefined;
    const scoreGap = candidateIndex === 0
      ? Math.max(0, candidate.score - (candidates[1]?.score ?? candidate.score))
      : Math.max(0, candidates[0].score - candidate.score);

    return {
      rank: candidateIndex + 1,
      recommendation,
      score: candidate.score,
      scoreContributions: candidate.scoreContributions,
      featureAttributions: buildFeatureAttributions(candidate, focusTurn.type),
      lookaheadLine: candidate.lookaheadLine,
      lookaheadDelta: candidate.lookaheadDelta,
      prefix: prefix.map((action) => ({ ...action })),
      ownContinuation,
      ownContinuationOptions,
      opponentReply,
      worstReply,
      whyNow,
      evidence: buildEvidence(candidate, input, focusTurn.type),
      tradeoff,
      worstOutcome,
      confidence,
      confidenceSampleCount: confidenceSample,
      confidenceSampleSource,
      scoreGap,
      timing,
      pivot,
      banIntent,
    };
  });

  return scenarios;
}
