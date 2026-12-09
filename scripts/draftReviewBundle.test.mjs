import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createDraftReviewAnswer,
  createDraftReviewArtifacts,
  createDraftReviewCase,
  isDraftReviewAnswerKey,
  isDraftReviewQueue,
  selectDraftReviewEntries,
} from './draftReviewBundle.mjs';

function entry(date, seriesId, gameNumber = 1) {
  const game = { date, series_id: seriesId, game_number: gameNumber };
  return { game, rows: [] };
}

test('review sample excludes warmup dates, uses unique series, and selects evenly across held-out games', () => {
  const days = new Map([
    ['2025-01-01', [entry('2025-01-01T00:00:00Z', 'warmup')]],
    ['2025-01-02', [entry('2025-01-02T00:00:00Z', 'series-a'), entry('2025-01-02T01:00:00Z', 'series-a', 2)]],
    ['2025-01-03', [entry('2025-01-03T00:00:00Z', 'series-b')]],
    ['2025-01-04', [entry('2025-01-04T00:00:00Z', 'series-c')]],
    ['2025-01-05', [entry('2025-01-05T00:00:00Z', 'series-d')]],
    ['2025-01-06', [entry('2025-01-06T00:00:00Z', 'series-e')]],
  ]);

  const sample = selectDraftReviewEntries(days, 1, 3);

  assert.deepEqual(sample.map(({ game }) => game.series_id), ['series-a', 'series-c', 'series-e']);
  assert.equal(new Set(sample.map(({ game }) => game.series_id)).size, sample.length);
  assert.ok(sample.every(({ game }) => game.series_id !== 'warmup'));
  assert.throws(() => selectDraftReviewEntries(days, 0, 3), /warmupDays/);
});

test('review queue omits the current observed action and separates the answer key', () => {
  const catalog = {
    1: { name: 'Rakan', roles: ['Support'] },
    2: { name: 'Alistar', roles: ['Support'] },
    3: { name: 'ObservedChampion', roles: ['Support'] },
  };
  const entryValue = {
    game: {
      series_id: 'series-a', event: 'Spring Split', region: 'LCK', patch: '25.1',
      date: '2025-02-01T12:00:00Z', game_number: 1, blue: 'blue-id', red: 'red-id',
    },
  };
  const row = { step_index: 6, action_type: 'pick', side: 'blue', champion_id: 3 };
  const input = {
    teamNames: { blue: 'Blue Team', red: 'Red Team' },
    state: {
      firstSide: 'blue',
      history: [{ type: 'ban', side: 'red', championId: 1 }],
      picks: { blue: [], red: [] },
      bans: { blue: [], red: [1] },
      fearlessPool: null,
    },
  };
  const decision = {
    actionType: 'pick',
    lead: { recommendation: { champion: { id: 1 } } },
    roleNeeded: 'Support',
    roleOptions: ['Support'],
    styleNeeded: 'Engage',
    styleOptions: ['Engage'],
    styleStatus: 'uncovered',
    openResponsibilities: ['Support'],
    flexibleResponsibilities: [],
    openRoleCount: 1,
    candidates: [{
      recommendation: { champion: { id: 1, roles: ['Support'] } },
      whyNow: 'Fills initiation.', evidence: ['Prior evidence.'], tradeoff: 'No urgency.',
      confidence: 'moderate', confidenceSampleCount: 4, confidenceSampleSource: 'draft-turn opportunities',
      scoreContributions: [{ id: 'phase', label: 'Draft phase', scorePoints: 1.2, supportCount: 4, supportSource: 'history', explanation: 'Comparable turns.', reliability: 0.8 }],
      lookaheadLine: [{ type: 'pick', side: 'red', champion: { id: 2 } }],
    }],
    confidence: { level: 'moderate', sampleCount: 4, sampleSource: 'draft-turn opportunities', rankingGap: 0.3 },
    stability: {
      label: 'stable',
      baselineAlternatives: [{ id: 2 }],
      alternativesAfterRemoval: [{ id: 2 }],
    },
  };
  const reviewCase = createDraftReviewCase({ entry: entryValue, row, input, decision, catalog });
  const answer = createDraftReviewAnswer({ caseId: reviewCase.id, row, catalog });
  const { queue, key } = createDraftReviewArtifacts({
    cases: [reviewCase], answers: [answer], requestedGames: 50, heldOutDates: ['2025-02-01'],
  });

  assert.equal(isDraftReviewQueue(queue), true);
  assert.equal(isDraftReviewAnswerKey(key, queue.bundleId), true);
  assert.equal(isDraftReviewAnswerKey(key, 'another-bundle'), false);
  assert.equal(reviewCase.turn.team, 'Blue Team');
  assert.deepEqual(reviewCase.board.history[0].champion, { id: 1, name: 'Rakan' });
  assert.equal(reviewCase.decision.intent.roleNeeded, 'Support');
  assert.deepEqual(reviewCase.decision.intent.roleOptions, ['Support']);
  assert.deepEqual(reviewCase.decision.intent.styleOptions, ['Engage']);
  assert.equal(reviewCase.decision.intent.openRoleCount, 1);
  assert.equal(reviewCase.decision.candidates[0].champion.name, 'Rakan');
  assert.equal(reviewCase.decision.candidates[0].contributions[0].reliability, 0.8);
  assert.deepEqual(reviewCase.decision.candidates[0].lookaheadLine, [{ type: 'pick', side: 'red', champion: { id: 2, name: 'Alistar' } }]);
  assert.equal(Object.hasOwn(reviewCase, 'observedAction'), false);
  assert.equal(Object.hasOwn(reviewCase.decision.candidates[0], 'score'), false);
  assert.equal(Object.hasOwn(reviewCase.decision.candidates[0].contributions[0], 'scorePoints'), false);
  assert.deepEqual(key.answers[0].observedAction, {
    type: 'pick', side: 'blue', champion: { id: 3, name: 'ObservedChampion' },
  });
  assert.ok(!JSON.stringify(queue).includes('ObservedChampion'));

  const legacyQueue = structuredClone(queue);
  delete legacyQueue.cases[0].decision.intent.roleOptions;
  delete legacyQueue.cases[0].decision.intent.styleStatus;
  delete legacyQueue.cases[0].decision.intent.styleOptions;
  delete legacyQueue.cases[0].decision.intent.flexibleResponsibilities;
  delete legacyQueue.cases[0].decision.intent.openRoleCount;
  delete legacyQueue.cases[0].decision.candidates[0].contributions[0].reliability;
  assert.equal(isDraftReviewQueue(legacyQueue), true);
});

test('review candidates expose ban proxies without claiming the coach motive', () => {
  const catalog = { 1: { name: 'Rakan', roles: ['Support'] } };
  const entryValue = { game: { series_id: 'series-a', game_number: 1, blue: 'blue', red: 'red' } };
  const decision = {
    actionType: 'ban',
    candidates: [{
      recommendation: { type: 'ban', champion: { id: 1, roles: ['Support'] } },
      whyNow: 'Observed opponent-pool signal.', evidence: [], tradeoff: 'Unknown motive.', confidence: 'limited',
      scoreContributions: [], counterfactualRegret: 0.2, weightedRegret: 0.1, opponentPickProbability: 0.4, opponentOpenRoleFit: 0.5,
      banIntent: {
        coachStatedMotiveObserved: false,
        counterRemovalIdentifiable: false,
        observableSignals: ['opponent-player-pool'],
        unobservableSignals: ['coach-motive'],
        counterfactual: { rawRegret: 0.2, weightedRegret: 0.1, opponentPickProbability: 0.4, openRoleCompatibility: 0.5 },
      },
    }],
    lead: { recommendation: { champion: { id: 1 } } },
    roleNeeded: null,
    roleOptions: [],
    styleNeeded: null,
    styleOptions: [],
    styleStatus: 'unresolved',
    openResponsibilities: [],
    flexibleResponsibilities: [],
    openRoleCount: 0,
    openRoleProbabilities: {},
    confidence: { level: 'limited', sampleCount: 0, sampleSource: 'none' },
    stability: { label: 'fragile', baselineAlternatives: [], alternativesAfterRemoval: [] },
  };
  const reviewCase = createDraftReviewCase({
    entry: { ...entryValue, game: { ...entryValue.game, blue: 'blue', red: 'red' } },
    row: { step_index: 0, action_type: 'ban', side: 'blue' },
    input: { state: { firstSide: 'blue', history: [], picks: { blue: [], red: [] }, bans: { blue: [], red: [] }, fearlessPool: null } },
    decision,
    catalog,
  });

  assert.deepEqual(reviewCase.decision.candidates[0].banProxies, {
    counterfactualRegret: 0.2,
    weightedRegret: 0.1,
    opponentPickProbability: 0.4,
    opponentOpenRoleCompatibility: 0.5,
    observableSignals: ['opponent-player-pool'],
    unobservableSignals: ['coach-motive'],
    coachMotiveObserved: false,
    counterRemovalIdentifiable: false,
  });
});