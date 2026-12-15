import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyDraftTurnAction,
  boundedBeamSearch,
  empiricalBayesMean,
  getDraftSequence,
  getCandidateRoleFitProbability,
  shrinkMean,
  rankCounterfactualBanTargets,
  rerankCandidateSet,
  requireChampionCatalogIds,
  normalizeDraftRole,
  resolveDraftRoleState,
  scoreWeightedComponents,
} from './draftCore.ts';
import { DraftStateService } from '../services/DraftStateService.ts';
import { advanceRow, openingRow } from '../../scripts/draftLabState.mjs';

const emptyDraft = (firstSide = 'blue', fearlessPool = null) => ({
  stepIndex: 0,
  firstSide,
  picks: { blue: [], red: [] },
  bans: { blue: [], red: [] },
  unavailableChampions: [],
  fearlessPool,
});

test('5x5 role assignment probabilities retain flex lanes and resolve late-draft roles', () => {
  const flexible = resolveDraftRoleState([1], { 1: { roles: ['Top', 'Mid'] } });
  assert.equal(flexible.openCount, 4);
  assert.deepEqual(flexible.flexible, ['Top', 'Mid']);
  assert.deepEqual(flexible.definitelyOpen, ['Jungle', 'Bot', 'Support']);
  assert.equal(flexible.openProbabilities.Top, 0.5);
  assert.equal(flexible.openProbabilities.Mid, 0.5);
  assert.equal(getCandidateRoleFitProbability(flexible, ['Top']), 0.5);
  assert.equal(getCandidateRoleFitProbability(flexible, ['Top', 'Mid']), 1);
  assert.equal(getCandidateRoleFitProbability(resolveDraftRoleState([], {}), ['Top']), 1);

  const lateDraft = resolveDraftRoleState(
    [1, 2, 3, 4],
    { 1: { roles: ['Top', 'Bot'] }, 2: { roles: ['Jungle'] }, 3: { roles: ['Mid'] }, 4: { roles: ['Support'] } },
    undefined,
    { 1: 'Bot', 2: 'Jungle', 3: 'Mid', 4: 'Support' },
  );
  assert.deepEqual(lateDraft.definitelyOpen, ['Top']);
  assert.deepEqual(lateDraft.flexible, []);
  assert.deepEqual(lateDraft.resolved, ['Jungle', 'Mid', 'Bot', 'Support']);

  const full = resolveDraftRoleState(
    [1, 2, 3, 4, 5],
    { 1: { roles: ['Top'] }, 2: { roles: ['Jungle'] }, 3: { roles: ['Mid'] }, 4: { roles: ['Bot'] }, 5: { roles: ['Support'] } },
  );
  assert.equal(full.openCount, 0);
  assert.deepEqual(full.open, []);
});

test('role resolution and policy scoring require an initialized, consistent champion catalog', () => {
  assert.deepEqual(requireChampionCatalogIds([200, 1, 150]), [1, 150, 200]);
  assert.throws(() => requireChampionCatalogIds([]), /must be initialized/);
  assert.throws(() => requireChampionCatalogIds([1, 1]), /must be unique/);
  assert.throws(() => requireChampionCatalogIds([0]), /positive safe integers/);
  assert.throws(() => resolveDraftRoleState([200], { 1: { roles: ['Top'] } }), /missing from the initialized champion catalog/);
  assert.throws(() => resolveDraftRoleState([1], {}), /must be initialized/);
});

test('same serialized 20-turn fixture has identical core, live-service, and offline-replay state', () => {
  const sequence = getDraftSequence('blue');
  const actions = sequence.map((turn, index) => ({
    type: turn.type,
    side: turn.side,
    team: turn.side === 'blue' ? 'blue-team' : 'red-team',
    championId: index + 1,
  }));
  const game = {
    series_id: 'parity-series',
    game_number: 1,
    date: '2026-01-01',
    patch: '16.1',
    blue: 'blue-team',
    red: 'red-team',
    players: { 'blue-team': [], 'red-team': [] },
    actions,
  };
  const catalog = Object.fromEntries(actions.map(({ championId }) => [championId, { roles: ['Top'] }]));
  const service = new DraftStateService();
  service.setFirstSide('blue');
  assert.equal(service.startDraft(), true);
  let core = emptyDraft();
  let offline = openingRow(game, catalog);

  for (const action of actions) {
    const transition = applyDraftTurnAction(core, action);
    assert.equal(transition.ok, true);
    core = transition.state;
    assert.equal(action.type === 'ban'
      ? service.banChampion(action.championId)
      : service.pickChampion(action.championId), true);
    offline = advanceRow(offline, action.championId, catalog);

    const live = service.getState();
    assert.deepEqual(live.picks.blue.map(({ championId }) => championId), core.picks.blue);
    assert.deepEqual(live.picks.red.map(({ championId }) => championId), core.picks.red);
    assert.deepEqual(live.bans, core.bans);
    if (offline) {
      assert.deepEqual(offline.picks['blue-team'], core.picks.blue);
      assert.deepEqual(offline.picks['red-team'], core.picks.red);
      assert.deepEqual(offline.bans['blue-team'], core.bans.blue);
      assert.deepEqual(offline.bans['red-team'], core.bans.red);
    }
  }
  assert.equal(core.stepIndex, 20);
  assert.equal(offline, null);
  assert.equal(service.getState().phase, 'complete');
});

test('shared reducer rejects wrong-side, reused, and Fearless-excluded actions without mutation', () => {
  const initial = emptyDraft('blue', [1, 2]);
  const wrongSide = applyDraftTurnAction(initial, { type: 'ban', side: 'red', championId: 1 });
  assert.equal(wrongSide.ok, false);
  assert.equal(wrongSide.error, 'wrong-action');
  assert.deepEqual(wrongSide.state, initial);

  const excluded = applyDraftTurnAction(initial, { type: 'ban', side: 'blue', championId: 3 });
  assert.equal(excluded.ok, false);
  assert.equal(excluded.error, 'fearless-restricted');
  const first = applyDraftTurnAction(initial, { type: 'ban', side: 'blue', championId: 1 });
  assert.equal(first.ok, true);
  if (!first.ok) return;
  const reused = applyDraftTurnAction(first.state, { type: 'ban', side: 'red', championId: 1 });
  assert.equal(reused.ok, false);
  assert.equal(reused.error, 'unavailable-champion');
});

test('empirical Bayes shrinks a sparse sample toward its prior more than repeated evidence', () => {
  const sparse = empiricalBayesMean(1, 1, 0.5, 4);
  const repeated = empiricalBayesMean(80, 100, 0.5, 4);
  assert.equal(sparse, 0.6);
  assert.ok(repeated > sparse);
  assert.ok(repeated < 0.8);
  assert.equal(empiricalBayesMean(0, 0, 0.25, 4), 0.25);
});

test('generic mean shrinkage preserves continuous values and regresses sparse samples to baseline', () => {
  assert.equal(shrinkMean(20, 1, 10, 4), 12);
  assert.equal(shrinkMean(20, 0, 10, 4), 10);
  assert.equal(shrinkMean(20, 1, 10, 0), 20);
  assert.throws(() => shrinkMean(20, -1, 10, 4), RangeError);
});

test('weighted score components produce the same additive total and evidence points', () => {
  const scored = scoreWeightedComponents([
    { id: 'role', weight: 0.25, value: 0.8 },
    { id: 'comfort', weight: 0.75, value: 0.4 },
  ]);
  assert.ok(Math.abs(scored[0].scorePoints - 20) < 1e-12);
  assert.ok(Math.abs(scored[1].scorePoints - 30) < 1e-12);
  assert.ok(Math.abs(scored.reduce((sum, component) => sum + component.scorePoints, 0) - 50) < 1e-12);
});

test('diversity reranking guarantees three choices and prioritizes intent matches then pivots', () => {
  const ranked = [
    { id: 'lead', preservesIntent: false },
    { id: 'top-preserving', preservesIntent: true },
    { id: 'best-pivot', preservesIntent: false },
    { id: 'second-preserving', preservesIntent: true },
  ];
  assert.deepEqual(rerankCandidateSet(ranked, ({ preservesIntent }) => preservesIntent).map(({ id }) => id), [
    'lead', 'top-preserving', 'best-pivot',
  ]);
  assert.equal(rerankCandidateSet(ranked.slice(0, 2), () => false).length, 2);
});

test('bounded beam search follows the best user line and the opponent response in turn order', () => {
  const result = boundedBeamSearch(
    [{ state: 'root', actions: [], utility: 0 }],
    2,
    2,
    (node, depth) => depth === 0
      ? [
          { state: 'secure-flex', actions: [...node.actions, 'secure-flex'], utility: 4 },
          { state: 'greedy-comfort', actions: [...node.actions, 'greedy-comfort'], utility: 5 },
        ]
      : node.state === 'secure-flex'
        ? [{ state: 'phase-two-ban', actions: [...node.actions, 'phase-two-ban'], utility: 1 }]
        : [{ state: 'flex-denied', actions: [...node.actions, 'flex-denied'], utility: -3 }],
    depth => depth === 0,
  );

  assert.deepEqual(result.map(({ actions, utility }) => ({ actions, utility })), [
    { actions: ['greedy-comfort', 'flex-denied'], utility: -3 },
    { actions: ['secure-flex', 'phase-two-ban'], utility: 1 },
  ]);
  assert.throws(() => boundedBeamSearch([], -1, 2, () => [], () => true), /Beam depth/);
});

test('counterfactual ban ranking combines pick-score regret, pool evidence, and role fit', () => {
  const scores = rankCounterfactualBanTargets([
    { championId: 1, playerPoolCount: 1, openRoleFit: 1 },
    { championId: 2, playerPoolCount: 20, openRoleFit: 0.25 },
    { championId: 3, playerPoolCount: 0, openRoleFit: 1 },
  ], [
    { scores: [{ championId: 1, score: 100 }, { championId: 2, score: 70 }, { championId: 3, score: 60 }] },
    { scores: [{ championId: 1, score: 90 }, { championId: 2, score: 75 }, { championId: 3, score: 50 }] },
  ]);
  const byId = new Map(scores.map((entry) => [entry.championId, entry]));
  assert.equal(byId.get(1).regret, 37.5);
  assert.equal(byId.get(2).regret, 0);
  assert.ok(byId.get(2).opponentPickProbability > byId.get(1).opponentPickProbability);
  assert.ok(byId.get(1).weightedRegret > 0);
  assert.equal(byId.get(1).normalizedRegret, 1);
});

test('normalizeDraftRole aligns catalog and GRID role spellings and refuses opaque ids', () => {
  assert.equal(normalizeDraftRole('Top'), 'Top');
  assert.equal(normalizeDraftRole('jungle'), 'Jungle');
  assert.equal(normalizeDraftRole('MID'), 'Mid');
  assert.equal(normalizeDraftRole('middle'), 'Mid');
  assert.equal(normalizeDraftRole('ADC'), 'Bot', 'catalog ADC normalizes to Bot');
  assert.equal(normalizeDraftRole('bottom'), 'Bot');
  assert.equal(normalizeDraftRole('Support'), 'Support');
  assert.equal(normalizeDraftRole('019f1759-e612-7308-b507-a491cdafebfe'), null, 'opaque UUID-style ids never resolve to a lane');
  assert.equal(normalizeDraftRole(''), null);
});