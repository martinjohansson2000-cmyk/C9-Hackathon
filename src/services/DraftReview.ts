export type DraftReviewRating = 'positive' | 'mixed' | 'negative' | 'not-applicable';

export type DraftReviewFailureTag =
  | 'wrong-role'
  | 'wrong-style'
  | 'unsupported-patch-priority'
  | 'weak-team-player-context'
  | 'unsupported-ban-rationale'
  | 'poor-alternatives'
  | 'concerning-stability'
  | 'other';

export interface DraftReviewCandidate {
  rank: number;
  champion: { id: number; name: string };
  roles: string[];
  whyNow: string;
  evidence: string[];
  tradeoff: string;
  confidence: { level: string; sampleCount: number; sampleSource: string };
  contributions: { id: string; label: string; supportCount: number; supportSource: string; explanation: string; reliability?: number }[];
  lookaheadLine?: { type: 'pick' | 'ban'; side: 'blue' | 'red'; champion: { id: number; name: string } }[];
  timing: string | null;
  pivot: string | null;
}

export interface DraftReviewCase {
  id: string;
  game: {
    seriesId: string;
    event: string;
    region: string;
    patch: string;
    date: string;
    gameNumber: number;
    blueTeam: string;
    redTeam: string;
  };
  turn: { index: number; number: number; actionType: 'pick' | 'ban'; side: 'blue' | 'red'; team: string };
  board: {
    history: { type: 'pick' | 'ban'; side: 'blue' | 'red'; team: string; champion: { id: number; name: string } }[];
    picks: Record<'blue' | 'red', { id: number; name: string }[]>;
    bans: Record<'blue' | 'red', { id: number; name: string }[]>;
    fearlessLockedCount: number;
  };
  decision: {
    actionType: 'pick' | 'ban';
    lead: { id: number; name: string };
    intent: {
      roleNeeded: string | null;
      roleOptions?: string[];
      styleNeeded: string | null;
      styleOptions?: string[];
      styleStatus?: 'unresolved' | 'uncovered' | 'already-represented';
      openResponsibilities: string[];
      flexibleResponsibilities?: string[];
      openRoleCount?: number;
      openRoleProbabilities?: Record<string, number>;
    };
    candidates: DraftReviewCandidate[];
    confidence: { level: string; sampleCount: number; sampleSource: string; rankingGap: number };
    stability: {
      label: string;
      baselineAlternatives: { id: number; name: string }[];
      alternativesAfterRemoval: { id: number; name: string }[];
    };
    banIntent?: {
      coachStatedMotiveObserved: false;
      counterRemovalIdentifiable: false;
      roleEvidenceIsProxy?: true;
      compositionOutcomeEvidenceUsed?: false;
      observableSignals: string[];
      unobservableSignals?: string[];
      counterfactual?: {
        rawRegret: number;
        weightedRegret: number;
        opponentPickProbability: number;
        openRoleCompatibility: number;
        lookaheadPickWindows: number;
      };
      explanation: string;
    };
  };
}

export interface DraftReviewQueue {
  schemaVersion: 1;
  bundleId: string;
  generatedAt: string;
  purpose: string;
  sample: {
    method: string;
    requestedDrafts: number;
    includedDrafts: number;
    includedTurns: number;
    heldOutDateRange: { first: string; last: string } | null;
  };
  limitations: string[];
  cases: DraftReviewCase[];
}

export interface DraftReviewAnswerKey {
  schemaVersion: 1;
  bundleId: string;
  purpose: string;
  answers: {
    caseId: string;
    observedAction: { type: 'pick' | 'ban'; side: 'blue' | 'red'; champion: { id: number; name: string } };
  }[];
}

export interface DraftReviewAnnotation {
  caseId: string;
  roleFit: DraftReviewRating;
  styleFit: DraftReviewRating;
  defensibility: 'defensible' | 'mixed' | 'not-defensible';
  explanationUsefulness: 'clear' | 'partial' | 'unhelpful';
  alternatives: 'sensible' | 'mixed' | 'not-sensible' | 'not-applicable';
  banRationale: string | null;
  failureTags: DraftReviewFailureTag[];
  notes: string;
  reviewedAt: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const hasOwn = (value: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(value, key);
const isChampionLabel = (value: unknown) => isRecord(value)
  && Number.isInteger(value.id)
  && typeof value.name === 'string';
const isStringList = (value: unknown) => Array.isArray(value) && value.every((item) => typeof item === 'string');
const isProbabilityMap = (value: unknown) => isRecord(value)
  && Object.values(value).every((probability) => typeof probability === 'number'
    && Number.isFinite(probability) && probability >= 0 && probability <= 1);
const isCounterfactual = (value: unknown) => isRecord(value)
  && ['rawRegret', 'weightedRegret', 'opponentPickProbability', 'openRoleCompatibility', 'lookaheadPickWindows']
    .every((key) => typeof value[key] === 'number' && Number.isFinite(value[key]));

export function isDraftReviewQueue(value: unknown): value is DraftReviewQueue {
  if (!isRecord(value) || value.schemaVersion !== 1 || typeof value.bundleId !== 'string' || typeof value.generatedAt !== 'string' || !Array.isArray(value.cases)) return false;
  if (!isRecord(value.sample) || !Number.isInteger(value.sample.requestedDrafts) || !Number.isInteger(value.sample.includedDrafts)
    || !Number.isInteger(value.sample.includedTurns) || !Array.isArray(value.limitations)
    || !value.limitations.every((limitation) => typeof limitation === 'string')) return false;
  const ids = new Set<string>();
  return value.cases.length > 0 && value.cases.every((entry) => {
    if (!isRecord(entry) || typeof entry.id !== 'string' || ids.has(entry.id)) return false;
    ids.add(entry.id);
    const game = entry.game;
    const turn = entry.turn;
    const board = entry.board;
    const decision = entry.decision;
    if (!isRecord(game) || !isRecord(turn) || !isRecord(board) || !isRecord(decision)) return false;
    const validSide = (side: unknown) => side === 'blue' || side === 'red';
    const validActions = (actions: unknown) => Array.isArray(actions) && actions.every((action) => isRecord(action)
      && (action.type === 'pick' || action.type === 'ban')
      && validSide(action.side)
      && typeof action.team === 'string'
      && isChampionLabel(action.champion));
    const validChampionLists = (lists: unknown) => isRecord(lists)
      && ['blue', 'red'].every((side) => Array.isArray(lists[side]) && lists[side].every(isChampionLabel));
    const validLookaheadLine = (line: unknown) => Array.isArray(line) && line.length <= 2 && line.every((action) => isRecord(action)
      && (action.type === 'pick' || action.type === 'ban')
      && validSide(action.side)
      && isChampionLabel(action.champion));
    const validCandidates = (candidates: unknown) => Array.isArray(candidates) && candidates.every((candidate) => isRecord(candidate)
      && Number.isInteger(candidate.rank)
      && isChampionLabel(candidate.champion)
      && isStringList(candidate.roles)
      && typeof candidate.whyNow === 'string'
      && isStringList(candidate.evidence)
      && typeof candidate.tradeoff === 'string'
      && isRecord(candidate.confidence)
      && typeof candidate.confidence.level === 'string'
      && Number.isFinite(candidate.confidence.sampleCount)
      && typeof candidate.confidence.sampleSource === 'string'
      && (candidate.timing === null || typeof candidate.timing === 'string')
      && (candidate.pivot === null || typeof candidate.pivot === 'string')
      && (candidate.lookaheadLine === undefined || validLookaheadLine(candidate.lookaheadLine))
      && Array.isArray(candidate.contributions)
      && candidate.contributions.every((contribution) => isRecord(contribution)
        && typeof contribution.id === 'string'
        && typeof contribution.label === 'string'
        && Number.isFinite(contribution.supportCount)
        && typeof contribution.supportSource === 'string'
        && typeof contribution.explanation === 'string'
        && (contribution.reliability === undefined || (typeof contribution.reliability === 'number'
          && Number.isFinite(contribution.reliability) && contribution.reliability >= 0 && contribution.reliability <= 1))));
    return typeof game.seriesId === 'string'
      && typeof game.event === 'string'
      && typeof game.region === 'string'
      && typeof game.patch === 'string'
      && typeof game.date === 'string'
      && Number.isInteger(game.gameNumber)
      && typeof game.blueTeam === 'string'
      && typeof game.redTeam === 'string'
      && Number.isInteger(turn.index)
      && Number.isInteger(turn.number)
      && (turn.actionType === 'pick' || turn.actionType === 'ban')
      && validSide(turn.side)
      && typeof turn.team === 'string'
      && validActions(board.history)
      && validChampionLists(board.picks)
      && validChampionLists(board.bans)
      && Number.isFinite(board.fearlessLockedCount)
      && (decision.actionType === 'pick' || decision.actionType === 'ban')
      && isChampionLabel(decision.lead)
      && isRecord(decision.intent)
      && isStringList(decision.intent.openResponsibilities)
      && (decision.intent.roleOptions === undefined || isStringList(decision.intent.roleOptions))
      && (decision.intent.styleOptions === undefined || isStringList(decision.intent.styleOptions))
      && (decision.intent.flexibleResponsibilities === undefined || isStringList(decision.intent.flexibleResponsibilities))
      && (decision.intent.openRoleCount === undefined || (typeof decision.intent.openRoleCount === 'number'
        && Number.isInteger(decision.intent.openRoleCount) && decision.intent.openRoleCount >= 0))
      && (decision.intent.openRoleProbabilities === undefined || isProbabilityMap(decision.intent.openRoleProbabilities))
      && (decision.intent.styleStatus === undefined || (typeof decision.intent.styleStatus === 'string'
        && ['unresolved', 'uncovered', 'already-represented'].includes(decision.intent.styleStatus)))
      && validCandidates(decision.candidates)
      && isRecord(decision.confidence)
      && typeof decision.confidence.level === 'string'
      && Number.isFinite(decision.confidence.sampleCount)
      && typeof decision.confidence.sampleSource === 'string'
      && Number.isFinite(decision.confidence.rankingGap)
      && isRecord(decision.stability)
      && typeof decision.stability.label === 'string'
      && Array.isArray(decision.stability.baselineAlternatives)
      && decision.stability.baselineAlternatives.every(isChampionLabel)
      && Array.isArray(decision.stability.alternativesAfterRemoval)
      && decision.stability.alternativesAfterRemoval.every(isChampionLabel)
      && (decision.banIntent === undefined || (isRecord(decision.banIntent)
        && decision.banIntent.coachStatedMotiveObserved === false
        && decision.banIntent.counterRemovalIdentifiable === false
        && (decision.banIntent.roleEvidenceIsProxy === undefined || decision.banIntent.roleEvidenceIsProxy === true)
        && (decision.banIntent.compositionOutcomeEvidenceUsed === undefined || decision.banIntent.compositionOutcomeEvidenceUsed === false)
        && isStringList(decision.banIntent.observableSignals)
        && (decision.banIntent.unobservableSignals === undefined || isStringList(decision.banIntent.unobservableSignals))
        && (decision.banIntent.counterfactual === undefined || isCounterfactual(decision.banIntent.counterfactual))
        && typeof decision.banIntent.explanation === 'string'))
      && !hasOwn(entry, 'observedAction')
      && !hasOwn(entry, 'actualChampion');
  });
}

export function isDraftReviewAnswerKey(value: unknown, bundle: DraftReviewQueue): value is DraftReviewAnswerKey {
  if (!isRecord(value) || value.schemaVersion !== 1 || value.bundleId !== bundle.bundleId || !Array.isArray(value.answers)) return false;
  const expected = new Set(bundle.cases.map(({ id }) => id));
  if (value.answers.length !== expected.size) return false;
  for (const answer of value.answers) {
    if (!isRecord(answer) || typeof answer.caseId !== 'string' || !expected.delete(answer.caseId)) return false;
    if (!isRecord(answer.observedAction) || !isRecord(answer.observedAction.champion)) return false;
    if ((answer.observedAction.type !== 'pick' && answer.observedAction.type !== 'ban')
      || (answer.observedAction.side !== 'blue' && answer.observedAction.side !== 'red')
      || !Number.isInteger(answer.observedAction.champion.id)
      || typeof answer.observedAction.champion.name !== 'string') return false;
  }
  return expected.size === 0;
}

export function isDraftReviewAnnotationComplete(annotation: DraftReviewAnnotation | undefined, reviewCase: DraftReviewCase) {
  if (!annotation || annotation.caseId !== reviewCase.id) return false;
  if (!Array.isArray(annotation.failureTags) || typeof annotation.notes !== 'string') return false;
  const rated = (value: string) => value === 'positive' || value === 'mixed' || value === 'negative' || value === 'not-applicable';
  if (!annotation.failureTags.every((tag) => ['wrong-role', 'wrong-style', 'unsupported-patch-priority', 'weak-team-player-context', 'unsupported-ban-rationale', 'poor-alternatives', 'concerning-stability', 'other'].includes(tag))) return false;
  if (typeof annotation.reviewedAt !== 'string') return false;
  const banRationaleValid = reviewCase.turn.actionType !== 'ban' || Boolean(annotation.banRationale);
  const failureEvidenceValid = annotation.defensibility !== 'not-defensible' || annotation.failureTags.length > 0;
  const failureNotesValid = annotation.failureTags.length === 0 || Boolean(annotation.notes.trim());
  return rated(annotation.roleFit)
    && rated(annotation.styleFit)
    && ['defensible', 'mixed', 'not-defensible'].includes(annotation.defensibility)
    && ['clear', 'partial', 'unhelpful'].includes(annotation.explanationUsefulness)
    && ['sensible', 'mixed', 'not-sensible', 'not-applicable'].includes(annotation.alternatives)
    && banRationaleValid
    && failureEvidenceValid
    && failureNotesValid;
}

export function buildDraftReviewReport(
  bundle: DraftReviewQueue,
  annotations: Record<string, DraftReviewAnnotation>,
  reviewer: string,
  answerKey?: DraftReviewAnswerKey,
) {
  const casesById = new Map(bundle.cases.map((reviewCase) => [reviewCase.id, reviewCase]));
  const answersById = new Map(answerKey?.answers.map((answer) => [answer.caseId, answer]) || []);
  const reviewed = bundle.cases.filter((reviewCase) => isDraftReviewAnnotationComplete(annotations[reviewCase.id], reviewCase));
  const pickReviews = reviewed.filter(({ turn }) => turn.actionType === 'pick');
  const banReviews = reviewed.filter(({ turn }) => turn.actionType === 'ban');
  const tags = new Set(annotatedTags(reviewed, annotations));
  const failureTaxonomy = Object.fromEntries([...tags].sort().map((tag) => {
    const examples = reviewed
      .filter((reviewCase) => annotations[reviewCase.id].failureTags.includes(tag as DraftReviewFailureTag))
      .map((reviewCase) => ({
        caseId: reviewCase.id,
        seriesId: reviewCase.game.seriesId,
        event: reviewCase.game.event,
        patch: reviewCase.game.patch,
        gameNumber: reviewCase.game.gameNumber,
        turnNumber: reviewCase.turn.number,
        actionType: reviewCase.turn.actionType,
        side: reviewCase.turn.side,
        recommendation: reviewCase.decision.lead.name,
        note: annotations[reviewCase.id].notes.trim(),
        observedAction: answersById.get(reviewCase.id)?.observedAction || null,
      }));
    return [tag, { source: 'human-reviewer tags; not automatically inferred', count: examples.length, examples }];
  }));
  const ratingCounts = {
    overall: {
      defensibility: countBy(reviewed.map(({ id }) => annotations[id].defensibility)),
      explanationUsefulness: countBy(reviewed.map(({ id }) => annotations[id].explanationUsefulness)),
      alternatives: countBy(reviewed.map(({ id }) => annotations[id].alternatives)),
    },
    byActionType: {
      pick: {
        turns: pickReviews.length,
        defensibility: countBy(pickReviews.map(({ id }) => annotations[id].defensibility)),
        explanationUsefulness: countBy(pickReviews.map(({ id }) => annotations[id].explanationUsefulness)),
        alternatives: countBy(pickReviews.map(({ id }) => annotations[id].alternatives)),
        roleFit: countBy(pickReviews.map(({ id }) => annotations[id].roleFit)),
        styleFit: countBy(pickReviews.map(({ id }) => annotations[id].styleFit)),
      },
      ban: {
        turns: banReviews.length,
        defensibility: countBy(banReviews.map(({ id }) => annotations[id].defensibility)),
        explanationUsefulness: countBy(banReviews.map(({ id }) => annotations[id].explanationUsefulness)),
        alternatives: countBy(banReviews.map(({ id }) => annotations[id].alternatives)),
        banRationale: countBy(banReviews.map(({ id }) => annotations[id].banRationale || 'unreported')),
      },
    },
  };

  return {
    schemaVersion: 1,
    bundleId: bundle.bundleId,
    reviewer: reviewer.trim() || 'unspecified',
    exportedAt: new Date().toISOString(),
    sample: bundle.sample,
    progress: {
      reviewedTurns: reviewed.length,
      totalTurns: bundle.cases.length,
      reviewedDrafts: new Set(reviewed.map(({ game }) => `${game.seriesId}:${game.gameNumber}`)).size,
      totalDrafts: new Set(bundle.cases.map(({ game }) => `${game.seriesId}:${game.gameNumber}`)).size,
    },
    target: 'Human assessment of the usefulness and defensibility of displayed live-heuristic decisions. Ratings are not model probabilities or proof of strategic correctness.',
    ratingCounts,
    annotations: reviewed.map(({ id }) => ({ ...annotations[id], case: casesById.get(id) })),
    failureTaxonomy: {
      definition: 'Categories and examples are entered by reviewers; this report does not infer a failure cause from model scores or observed actions.',
      categories: failureTaxonomy,
    },
    ...(answerKey ? {
      observedActions: answerKey.answers.map((answer) => ({ caseId: answer.caseId, ...answer.observedAction })),
      observedActionCaveat: 'Observed action agreement is descriptive context only; it is not a judgment of recommendation quality.',
    } : {}),
  };
}

function annotatedTags(reviewed: DraftReviewCase[], annotations: Record<string, DraftReviewAnnotation>) {
  return reviewed.flatMap(({ id }) => annotations[id].failureTags);
}

function countBy(values: string[]) {
  return Object.fromEntries([...new Set(values)].sort().map((value) => [value, values.filter((entry) => entry === value).length]));
}