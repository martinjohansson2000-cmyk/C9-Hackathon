import assert from 'node:assert/strict';
import test from 'node:test';
import { getDraftSequence } from '../core/draftCore.ts';
import { DraftStateService } from './DraftStateService.ts';
import { runDraftAutopsy, runDraftTreeSearch } from './DraftTreeSearch.ts';

const champions = Array.from({ length: 28 }, (_, index) => ({
  id: index + 1,
  name: `Champion ${index + 1}`,
  title: 'Test champion',
  roles: ['Top', 'Mid', 'Support'],
  region: 'Runeterra',
  image: `Champion${index + 1}.png`,
  gamesPlayed: 30 - index,
}));

function makeInput(state = new DraftStateService().getState()) {
  return {
    state,
    champions,
    insights: { games: 0, championPickCounts: {}, teams: {} },
  };
}

test('MCTS explores up to three legal branches and returns a replayable principal variation', () => {
  const service = new DraftStateService();
  service.startDraft();
  const input = makeInput(service.getState());
  const result = runDraftTreeSearch(input, { horizon: 4, iterations: 8, seed: 42 });

  assert.ok(result);
  assert.equal(result.horizon, 4);
  assert.equal(result.rootCandidates.length, 3);
  assert.equal(result.principalVariation.length, 4);
  assert.equal(result.branchWidth, 3);
  assert.equal(result.opponentModel, 'planner-score heuristic prior');
  assert.match(result.probabilityDisclaimer, /not trained opponent probabilities/i);
  assert.ok(Math.abs(result.rootCandidates.reduce((sum, candidate) => sum + candidate.priorProbability, 0) - 1) < 1e-9);
  for (const candidate of result.rootCandidates) {
    assert.equal(candidate.state.history.length, 1);
    assert.equal(candidate.state.bans.blue.length + candidate.state.bans.red.length, 1);
    assert.ok(candidate.visits > 0);
    assert.ok(candidate.state.history[0].championId === candidate.action.championId);
    assert.ok(candidate.featureAttributions.roleFit);
    assert.ok(Math.abs(candidate.scoreContributions.reduce((sum, contribution) => sum + contribution.scorePoints, 0) - candidate.heuristicScore) < 1e-8);
  }
  assert.equal(result.rootCandidates[0].action.type, 'ban');
  assert.equal(result.rootCandidates[0].action.side, 'blue');
  assert.deepEqual(result.principalVariation.map(({ action }) => action.side), getDraftSequence('blue').slice(0, 4).map(({ side }) => side));
});

test('search is reproducible for a fixed serialized board and seed', () => {
  const service = new DraftStateService();
  service.startDraft();
  for (let id = 1; id <= 6; id += 1) service.banChampion(id);
  service.pickChampion(7);
  const input = makeInput(service.getState());
  const options = { horizon: 4, iterations: 10, seed: 987 };
  const first = runDraftTreeSearch(input, options);
  const second = runDraftTreeSearch(input, options);

  assert.ok(first && second);
  assert.deepEqual(first.rootCandidates.map(({ action, visits, priorProbability }) => [action.championId, visits, priorProbability]),
    second.rootCandidates.map(({ action, visits, priorProbability }) => [action.championId, visits, priorProbability]));
  assert.deepEqual(first.principalVariation.map(({ action }) => action.championId),
    second.principalVariation.map(({ action }) => action.championId));
});

test('autopsy refuses a final-picks-only import without a chronological 20-action history', () => {
  const state = new DraftStateService().getState();
  state.phase = 'complete';
  state.picks = {
    blue: Array.from({ length: 5 }, (_, slot) => ({ championId: slot + 1, order: slot + 1, slot })),
    red: Array.from({ length: 5 }, (_, slot) => ({ championId: slot + 6, order: slot + 1, slot })),
  };
  assert.equal(runDraftAutopsy(makeInput(state)), null);
});

test('autopsy grades a completed 20-action draft and exposes legal counterfactual branches', () => {
  const service = new DraftStateService();
  service.startDraft();
  const sequence = getDraftSequence('blue');
  sequence.forEach((action, index) => {
    const accepted = action.type === 'ban'
      ? service.banChampion(index + 1)
      : service.pickChampion(index + 1);
    assert.equal(accepted, true);
  });
  const state = service.getState();
  assert.equal(state.phase, 'complete');
  assert.equal(state.history.length, 20);

  const report = runDraftAutopsy(makeInput(state));
  assert.ok(report);
  assert.equal(report.turns.length, 20);
  assert.equal(report.outcomeProbabilityAvailable, false);
  assert.equal(report.scoreBasis, 'planner heuristic points');
  assert.equal(report.turns[0].actualChampionId, 1);
  assert.ok(report.turns[0].branches.length > 0);
  assert.ok(report.turns[0].branches.every(({ state: branch }) => branch.history.length === 1));
  assert.match(report.note, /not a win-probability delta/i);
  assert.match(report.note, /may include the reviewed game/i);
});