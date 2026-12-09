import assert from 'node:assert/strict';
import test from 'node:test';
import { DRAFT_OUTCOME_FEATURES, normalizeDraftOutcomeFeatures } from '../src/core/draftOutcomeModel.ts';
import {
  buildCausalPerGameDataset,
  benchmarkOnnxRuntime,
  createLinearSigmoidOnnx,
  evaluateWalkForward,
  fitLogisticRegression,
  verifyOnnxRuntime,
} from './buildDraftOutcomeModel.mjs';

const roles = ['Top', 'Jungle', 'Mid', 'Bot', 'Support'];

function makeGame({ gameId, seriesId, date, end, gameNumber, winner, seriesWinner, blueChampionBase, redChampionBase }) {
  const players = {};
  const roleRecords = {};
  for (const [side, team, offset] of [['blue', 'B', blueChampionBase], ['red', 'R', redChampionBase]]) {
    players[team] = roles.map((_, index) => ({ id: `${team}p${index}`, champion: offset + index }));
    roleRecords[team] = { players: Object.fromEntries(players[team].map((player, index) => [player.id, { role: roles[index] }])) };
  }
  return {
    series_id: seriesId,
    game_id: gameId,
    date,
    end,
    game_number: gameNumber,
    patch: '16.1',
    stage: 'Regular season',
    blue: 'B',
    red: 'R',
    winner,
    series_winner: seriesWinner,
    players,
    actions: Array.from({ length: 20 }, (_, index) => ({ kind: index < 6 || (index >= 12 && index < 16) ? 'ban' : 'pick', team: index === 6 ? 'R' : index % 2 ? 'R' : 'B' })),
    roleRecords,
  };
}

test('per-game feature rows use only strictly earlier completed series, never same-series results', () => {
  const games = [
    makeGame({ gameId: 'g1', seriesId: 's1', date: '2025-01-01T10:00:00.000Z', end: '2025-01-02T10:00:00.000Z', gameNumber: 1, winner: 'B', seriesWinner: 'B', blueChampionBase: 1, redChampionBase: 11 }),
    makeGame({ gameId: 'g2', seriesId: 's1', date: '2025-01-02T09:00:00.000Z', end: '2025-01-02T10:00:00.000Z', gameNumber: 2, winner: 'R', seriesWinner: 'B', blueChampionBase: 21, redChampionBase: 31 }),
    makeGame({ gameId: 'g3', seriesId: 's2', date: '2025-01-03T10:00:00.000Z', end: '2025-01-05T10:00:00.000Z', gameNumber: 1, winner: 'B', seriesWinner: 'B', blueChampionBase: 41, redChampionBase: 51 }),
    makeGame({ gameId: 'g4', seriesId: 's2', date: '2025-01-04T10:00:00.000Z', end: '2025-01-05T10:00:00.000Z', gameNumber: 2, winner: 'B', seriesWinner: 'B', blueChampionBase: 41, redChampionBase: 51 }),
    makeGame({ gameId: 'g5', seriesId: 's3', date: '2025-01-06T10:00:00.000Z', end: '2025-01-07T10:00:00.000Z', gameNumber: 1, winner: 'B', seriesWinner: 'B', blueChampionBase: 41, redChampionBase: 51 }),
  ];
  const catalog = Object.fromEntries(Array.from({ length: 100 }, (_, index) => [index + 1, { roles }]));
  const { rows, diagnostics } = buildCausalPerGameDataset(games, catalog);

  assert.equal(rows.length, 5);
  assert.equal(rows[0].priorCompletedGames, 0);
  assert.equal(rows[1].priorCompletedGames, 0);
  assert.equal(rows[2].priorCompletedGames, 2);
  assert.equal(rows[3].priorCompletedGames, 2);
  assert.equal(rows[4].priorCompletedGames, 4);
  assert.equal(rows[3].features.blue[8], 0);
  assert.equal(rows[4].maxPriorSeriesCompletion, '2025-01-05T10:00:00.000Z');
  assert.equal(diagnostics.sameSeriesHistoryLeakage, 0);
  assert.equal(diagnostics.maxPriorEndViolations, 0);
  assert.equal(rows[0].features.blue.length, DRAFT_OUTCOME_FEATURES.length);
  assert.equal(rows[0].features.red[1], -1);
  assert.equal(rows[0].features.red[2], 1);
  assert.ok(rows[4].features.blue[7] > 0);
  assert.ok(rows[4].features.blue[8] > 0);
});

test('feature normalization rejects malformed metadata and preserves the declared feature order', () => {
  const values = Array(DRAFT_OUTCOME_FEATURES.length).fill(0);
  assert.equal(normalizeDraftOutcomeFeatures(values, values, Array(values.length).fill(1)).length, DRAFT_OUTCOME_FEATURES.length);
  assert.throws(() => normalizeDraftOutcomeFeatures(values.slice(1), values, Array(values.length).fill(1)), /Expected/);
});

test('walk-forward folds train only on earlier UTC start dates and keep same-date games together', () => {
  const games = Array.from({ length: 30 }, (_, index) => {
    const date = new Date(Date.UTC(2025, 0, index + 1, 12)).toISOString();
    const features = Array.from({ length: DRAFT_OUTCOME_FEATURES.length }, (_, feature) => Math.sin((index + 1) * (feature + 1) / 11));
    return {
      gameId: `g${index}`,
      date,
      labels: { blue: Number(features[0] + features[2] > 0), red: Number(features[0] + features[2] <= 0) },
      features: { blue: features, red: features.map((value) => -value) },
    };
  });
  const evaluation = evaluateWalkForward(games, { warmupGames: 10, refitDates: 5 });

  assert.ok(evaluation.folds.length > 0);
  assert.ok(evaluation.folds.every(({ lastTrainDate, startDate }) => lastTrainDate < startDate));
  assert.ok(evaluation.folds.every(({ testGames }) => testGames <= 5));
  assert.equal(evaluation.baseline.games, evaluation.full.games);
});

test('exported compact ONNX logistic model matches the JavaScript score', async () => {
  const trainingRows = Array.from({ length: 80 }, (_, index) => {
    const features = Array.from({ length: DRAFT_OUTCOME_FEATURES.length }, (_, feature) => Math.sin((index + 1) * (feature + 1) / 17));
    return { features, label: Number(features[0] + features[3] > 0) };
  });
  const model = fitLogisticRegression(trainingRows, { epochs: 200 });
  const sample = trainingRows[0].features;
  const modelBytes = createLinearSigmoidOnnx(model);
  const verification = await verifyOnnxRuntime(modelBytes, model, sample);
  const benchmark = await benchmarkOnnxRuntime(modelBytes, model, Array(16).fill(sample), { warmups: 1, runs: 3 });

  assert.ok(modelBytes.byteLength > 100);
  assert.ok(verification.parityAbsoluteError < 1e-5);
  assert.equal(benchmark.batchSize, 16);
  assert.equal(benchmark.runs, 3);
  assert.ok(Number.isFinite(benchmark.p95Ms));
});