import assert from 'node:assert/strict';
import test from 'node:test';
import { DraftStateService } from '../src/services/DraftStateService.ts';
import { planDraftScenarios, rankDraftCandidates } from '../src/services/DraftScenarioPlanner.ts';
import { selectStabilityCandidateSets } from '../src/services/DraftDecisionEngine.ts';
import { advanceRow, openingRow } from './draftLabState.mjs';
import { createCalibrationOutput, evaluateDraftHeuristicCalibration, fitDraftHeuristicTemperature, softmaxScores } from './draftHeuristicCalibration.mjs';
import { prepare } from './draftLab.mjs';

const catalog = Object.fromEntries(Array.from({ length: 40 }, (_, index) => [index + 1, {
  name: `Champion ${String(index + 1).padStart(2, '0')}`,
  roles: index % 2 ? ['Mid', 'Jungle'] : ['Top'],
}]));

function historical(day, shift = 0) {
  const date = `2025-02-${String(day).padStart(2, '0')}T12:00:00Z`;
  const game = {
    date,
    end: date,
    series_id: `series-${day}`,
    event: 'Test Event',
    game_number: 1,
    stage: 'Regular',
    patch: day < 5 ? '25.1' : '25.2',
    blue: 'blue-team',
    red: 'red-team',
    winner: 'blue-team',
    series_winner: 'blue-team',
    players: { 'blue-team': [], 'red-team': [] },
    actions: [],
    early: null,
  };
  let row = openingRow(game, catalog, [], day % 2 ? 'red-team' : 'blue-team');
  for (let index = 0; row; index += 1) {
    const champion = (index + shift) % 40 + 1;
    game.actions.push({ team: row.acting_team_id, kind: row.action_type, champion });
    if (row.action_type === 'pick') {
      game.players[row.acting_team_id].push({ champion, id: `${row.acting_team_id}-player-${game.players[row.acting_team_id].length}` });
    }
    row = advanceRow(row, champion, catalog);
  }
  return game;
}

test('softmax normalizes candidate scores and rejects invalid temperatures', () => {
  const probabilities = softmaxScores([{ champion: 1, score: 3 }, { champion: 2, score: 1 }], 2);

  assert.ok(Math.abs(probabilities.reduce((sum, probability) => sum + probability, 0) - 1) < 1e-12);
  assert.ok(probabilities[0] > probabilities[1]);
  assert.throws(() => softmaxScores([{ champion: 1, score: 1 }], 0), /Temperature/);
});

test('walk-forward temperature fitting improves log loss on prior out-of-fold examples', () => {
  const examples = Array.from({ length: 100 }, (_, index) => ({
    ranking: [{ champion: 1, score: 10 }, { champion: 2, score: 0 }],
    actualChampion: index < 70 ? 1 : 2,
  }));
  const fit = fitDraftHeuristicTemperature(examples, 50);
  const rawLoss = examples.reduce((sum, example) => sum - Math.log(softmaxScores(example.ranking, 1)[example.actualChampion === 1 ? 0 : 1]), 0) / examples.length;
  const calibratedLoss = examples.reduce((sum, example) => sum - Math.log(softmaxScores(example.ranking, fit.temperature)[example.actualChampion === 1 ? 0 : 1]), 0) / examples.length;

  assert.ok(fit.temperature > 1);
  assert.ok(calibratedLoss < rawLoss);
  assert.equal(fit.actions, examples.length);
  assert.equal(fitDraftHeuristicTemperature(examples.slice(0, 10), 50), undefined);
});

test('ranking helper is the same top recommendation used by live scenarios', () => {
  const service = new DraftStateService();
  service.setFirstSide('red');
  service.setUserSide('red');
  assert.equal(service.startDraft(), true);
  const input = { state: service.getState(), champions: Object.entries(catalog).map(([id, champion]) => ({
    id: Number(id), name: champion.name, title: '', roles: champion.roles, region: '', image: '',
  })) };
  const ranked = rankDraftCandidates(input);
  const scenarios = planDraftScenarios(input);

  assert.equal(ranked[0].champion.id, scenarios[0].recommendation.champion.id);
  assert.equal(ranked[0].score, scenarios[0].score);
});

test('walk-forward pick stability excludes role- and style-breaking alternatives', () => {
  const service = new DraftStateService();
  service.startDraft();
  for (let id = 1; id <= 6; id += 1) service.banChampion(id);
  const champions = [
    { id: 7, name: 'Gwen', roles: ['Top'] },
    { id: 8, name: 'Sion', roles: ['Top'] },
    { id: 9, name: 'Jinx', roles: ['Bot'] },
    { id: 10, name: 'Camille', roles: ['Top'] },
    { id: 11, name: "Kai'Sa", roles: ['Top'] },
  ].map((champion) => ({ ...champion, title: '', region: '', image: '' }));
  const input = { state: service.getState(), champions };
  const ranking = champions.map((champion, index) => ({ champion, score: 100 - index }));
  const sets = selectStabilityCandidateSets(input, ranking, ranking.slice(1));

  assert.deepEqual(sets.baseline, [7, 10, 11]);
  assert.deepEqual(sets.afterRemoval, [10, 11]);
});

test('future archive games do not change earlier held-out planner calibration folds', () => {
  const games = Array.from({ length: 8 }, (_, index) => historical(index + 1, index));
  const evaluate = (input, reviewGames) => evaluateDraftHeuristicCalibration(prepare(input, catalog, {}).days, catalog, {
    warmupDays: 2,
    minimumCalibrationActions: 20,
    maximumCalibrationActions: 100,
    refitDays: 1,
    reviewGames,
  });
  const baseline = evaluate(games, 2);
  const withFuture = evaluate([...games, historical(9, 17)]);

  assert.equal(baseline.calibration.heldOutActions, 120);
  assert.deepEqual(withFuture.walkForward.folds.slice(0, baseline.walkForward.folds.length), baseline.walkForward.folds);
  assert.equal(baseline.calibration.raw.actions, baseline.calibration.calibrated.actions);
  assert.equal(baseline.calibration.raw.topRecommendationReliability.count, 120);
  assert.equal(baseline.recommendationStability.heldOutActions, 120);
  assert.equal(baseline.recommendationStability.overall.actions, 120);
  assert.equal(baseline.recommendationStability.byActionType.pick.actions + baseline.recommendationStability.byActionType.ban.actions, 120);
  assert.ok(baseline.recommendationStability.overall.stabilityScore >= 0 && baseline.recommendationStability.overall.stabilityScore <= 1);
  assert.equal(baseline.reviewArtifacts.queue.sample.requestedDrafts, 2);
  assert.equal(baseline.reviewArtifacts.queue.sample.includedDrafts, 2);
  assert.equal(baseline.reviewArtifacts.queue.cases.length, 40);
  assert.equal(baseline.reviewArtifacts.key.answers.length, 40);
  assert.ok(baseline.reviewArtifacts.queue.cases.every((reviewCase) => Date.parse(reviewCase.game.date) >= Date.parse('2025-02-03')));
  assert.ok(baseline.reviewArtifacts.queue.cases.every((reviewCase) => !Object.hasOwn(reviewCase, 'observedAction')));
  assert.ok(baseline.reviewArtifacts.key.answers.every((answer) => baseline.reviewArtifacts.queue.cases.some(({ id }) => id === answer.caseId)));
  const calibrationFile = createCalibrationOutput({}, baseline);
  assert.equal(Object.hasOwn(calibrationFile, 'reviewArtifacts'), false);
  assert.equal(JSON.stringify(calibrationFile).includes('observedAction'), false);
});