import { createHash } from 'node:crypto';
import { SerializedDraftTurnStateSchema } from '../src/core/ingestionSchemas.ts';

const gameKey = (game) => `${game.series_id}:${game.game_number}`;

export function selectDraftReviewEntries(days, warmupDays, requestedGames = 50) {
  if (!Number.isSafeInteger(warmupDays) || warmupDays < 1) throw new RangeError('warmupDays must be a positive integer');
  if (!Number.isSafeInteger(requestedGames) || requestedGames < 1) throw new RangeError('requestedGames must be a positive integer');

  const heldOutDates = [...days.keys()].sort().slice(warmupDays);
  const uniqueSeries = new Map();
  for (const date of heldOutDates) {
    const entries = [...(days.get(date) || [])].sort((left, right) =>
      left.game.series_id.localeCompare(right.game.series_id)
      || left.game.game_number - right.game.game_number);
    for (const entry of entries) {
      if (!uniqueSeries.has(entry.game.series_id)) uniqueSeries.set(entry.game.series_id, entry);
    }
  }

  const candidates = [...uniqueSeries.values()].sort((left, right) =>
    left.game.date.localeCompare(right.game.date)
    || left.game.series_id.localeCompare(right.game.series_id)
    || left.game.game_number - right.game.game_number);
  if (candidates.length <= requestedGames) return candidates;

  return Array.from({ length: requestedGames }, (_, index) => {
    const sampleIndex = Math.floor(((index + 0.5) * candidates.length) / requestedGames);
    return candidates[sampleIndex];
  });
}

const championLabel = (championId, catalog) => ({
  id: championId,
  name: catalog[championId]?.name || `#${championId}`,
});

function displayContributions(contributions) {
  return (contributions || []).map(({ id, label, supportCount, supportSource, explanation, reliability }) => ({
    id,
    label,
    supportCount,
    supportSource,
    explanation,
    ...(Number.isFinite(reliability) ? { reliability } : {}),
  }));
}

export function createDraftReviewCase({ entry, row, input, decision, catalog }) {
  const { game } = entry;
  const sideName = (side) => side === 'blue' ? game.blue : game.red;
  const serializedState = SerializedDraftTurnStateSchema.parse({
    stepIndex: input.state.history.length,
    firstSide: input.state.firstSide,
    picks: Object.fromEntries(['blue', 'red'].map((side) => [side, input.state.picks[side].map(({ championId }) => championId)])),
    bans: input.state.bans,
    unavailableChampions: [...input.state.picks.blue, ...input.state.picks.red].map(({ championId }) => championId)
      .concat(input.state.bans.blue, input.state.bans.red),
    fearlessPool: input.state.fearlessPool,
  });
  const candidates = decision.candidates.map((scenario, index) => ({
    rank: index + 1,
    champion: championLabel(scenario.recommendation.champion.id, catalog),
    roles: scenario.recommendation.champion.roles || [],
    whyNow: scenario.whyNow,
    evidence: scenario.evidence,
    tradeoff: scenario.tradeoff,
    confidence: {
      level: scenario.confidence,
      sampleCount: scenario.confidenceSampleCount,
      sampleSource: scenario.confidenceSampleSource,
    },
    contributions: displayContributions(scenario.scoreContributions),
    timing: scenario.timing?.summary || null,
    pivot: scenario.pivot?.summary || null,
    lookaheadLine: (scenario.lookaheadLine || []).map((action) => ({
      type: action.type,
      side: action.side,
      champion: championLabel(action.champion.id, catalog),
    })),
    ...(scenario.recommendation.type === 'ban' ? {
      banProxies: {
        counterfactualRegret: scenario.banIntent?.counterfactual.rawRegret ?? null,
        weightedRegret: scenario.banIntent?.counterfactual.weightedRegret ?? null,
        opponentPickProbability: scenario.banIntent?.counterfactual.opponentPickProbability ?? null,
        opponentOpenRoleCompatibility: scenario.banIntent?.counterfactual.openRoleCompatibility ?? null,
        observableSignals: scenario.banIntent?.observableSignals || [],
        unobservableSignals: scenario.banIntent?.unobservableSignals || [],
        coachMotiveObserved: scenario.banIntent?.coachStatedMotiveObserved ?? false,
        counterRemovalIdentifiable: scenario.banIntent?.counterRemovalIdentifiable ?? false,
      },
    } : {}),
  }));
  const id = `${game.series_id}:${game.game_number}:${row.step_index}`;

  return {
    id,
    game: {
      seriesId: game.series_id,
      event: game.event || 'Unknown event',
      region: game.region || 'unknown',
      patch: game.patch || 'unknown',
      date: game.date,
      gameNumber: game.game_number,
      blueTeam: input.teamNames?.blue || game.blue,
      redTeam: input.teamNames?.red || game.red,
    },
    turn: {
      index: row.step_index,
      number: row.step_index + 1,
      actionType: row.action_type,
      side: row.side,
      team: input.teamNames?.[row.side] || sideName(row.side),
    },
    board: {
      history: input.state.history.map((action) => ({
        type: action.type,
        side: action.side,
        team: input.teamNames?.[action.side] || sideName(action.side),
        champion: championLabel(action.championId, catalog),
      })),
      picks: Object.fromEntries(['blue', 'red'].map((side) => [side, serializedState.picks[side].map((championId) => championLabel(championId, catalog))])),
      bans: Object.fromEntries(['blue', 'red'].map((side) => [side, serializedState.bans[side].map((championId) => championLabel(championId, catalog))])),
      fearlessLockedCount: input.state.fearlessPool === null
        ? 0
        : Math.max(0, Object.keys(catalog).length - input.state.fearlessPool.length),
    },
    decision: {
      actionType: decision.actionType,
      lead: championLabel(decision.lead.recommendation.champion.id, catalog),
      intent: {
        roleNeeded: decision.roleNeeded || null,
        roleOptions: decision.roleOptions || [],
        styleNeeded: decision.styleNeeded || null,
        styleOptions: decision.styleOptions || [],
        styleStatus: decision.styleStatus || 'unresolved',
        openResponsibilities: decision.openResponsibilities,
        flexibleResponsibilities: decision.flexibleResponsibilities || [],
        openRoleCount: decision.openRoleCount || 0,
        openRoleProbabilities: decision.openRoleProbabilities || {},
      },
      candidates,
      confidence: decision.confidence,
      stability: {
        label: decision.stability.label,
        baselineAlternatives: decision.stability.baselineAlternatives.map(({ id: championId }) => championLabel(championId, catalog)),
        alternativesAfterRemoval: decision.stability.alternativesAfterRemoval.map(({ id: championId }) => championLabel(championId, catalog)),
      },
      ...(decision.banIntent ? { banIntent: decision.banIntent } : {}),
    },
  };
}

export function createDraftReviewAnswer({ caseId, row, catalog }) {
  return {
    caseId,
    observedAction: {
      type: row.action_type,
      side: row.side,
      champion: championLabel(row.champion_id, catalog),
    },
  };
}

export function createDraftReviewArtifacts({ cases, answers, requestedGames, heldOutDates }) {
  const queueWithoutId = {
    schemaVersion: 1,
    purpose: 'Human review of point-in-time live draft recommendations; not an action-agreement or draft-quality score.',
    sample: {
      method: 'Deterministic evenly spaced sample of at most one eligible draft per series, restricted to walk-forward held-out dates after the configured warm-up.',
      requestedDrafts: requestedGames,
      includedDrafts: new Set(cases.map(({ game }) => game.seriesId)).size,
      includedTurns: cases.length,
      heldOutDateRange: heldOutDates.length ? { first: heldOutDates[0], last: heldOutDates.at(-1) } : null,
    },
    limitations: [
      'Recommendation context uses only verified prior series completed before the target UTC start date; the target game outcome is not included.',
      'The historical target roster is a proxy for the pre-draft announced roster because GRID does not provide announcement timestamps.',
      'The queue intentionally omits the current observed action. The matching answer key is a separate file and should not be loaded until all reviews are saved.',
      'Review judgments are human assessments, not training labels or proof that an observed professional action was strategically correct.',
      'The displayed evidence and stability are descriptive; they are not calibrated strategic confidence, win probability, or causal explanations.',
      'Ban-support signals are observable player-pool, role-tag, next-pick, or Fearless-context proxies; coach-stated ban motives and counter-removal intent are not observed.',
      'Historical turn rows do not provide point-in-time player-to-pick role assignments; role flexibility remains possible rather than being resolved from final-game lineup data.',
    ],
    cases,
  };
  const bundleId = createHash('sha256').update(JSON.stringify(queueWithoutId)).digest('hex').slice(0, 20);
  const queue = { ...queueWithoutId, bundleId, generatedAt: new Date().toISOString() };
  const key = {
    schemaVersion: 1,
    bundleId,
    purpose: 'Observed historical actions keyed to the matching review queue; keep separate until review annotations are complete.',
    answers,
  };
  return { queue, key };
}

export function isDraftReviewQueue(value) {
  return value?.schemaVersion === 1
    && typeof value.bundleId === 'string'
    && Array.isArray(value.cases)
    && value.cases.every((entry) => typeof entry.id === 'string'
      && entry.game && entry.turn && entry.board && entry.decision
      && !Object.hasOwn(entry, 'observedAction')
      && !Object.hasOwn(entry, 'actualChampion'));
}

export function isDraftReviewAnswerKey(value, bundleId) {
  return value?.schemaVersion === 1
    && value.bundleId === bundleId
    && Array.isArray(value.answers)
    && value.answers.every((entry) => typeof entry.caseId === 'string'
      && entry.observedAction?.champion
      && Number.isInteger(entry.observedAction.champion.id));
}

export function reviewGameKey(entry) {
  return gameKey(entry.game);
}