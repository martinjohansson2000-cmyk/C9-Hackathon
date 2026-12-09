import assert from 'node:assert/strict';
import test from 'node:test';
import { DRAFT_OUTCOME_FEATURES } from '../core/draftOutcomeModel.ts';
import { buildDraftOutcomeCandidateFeatures, loadOptionalDraftOutcomeModel } from './OnnxDraftOutcomeModel.ts';

function metadata(eligibleForOptionalRanking) {
  return {
    schemaVersion: 1,
    modelType: 'causal-team-game-logistic-regression',
    featureNames: [...DRAFT_OUTCOME_FEATURES],
    means: Array(DRAFT_OUTCOME_FEATURES.length).fill(0),
    scales: Array(DRAFT_OUTCOME_FEATURES.length).fill(1),
    weights: Array(DRAFT_OUTCOME_FEATURES.length + 1).fill(0),
    deployment: { eligibleForOptionalRanking },
  };
}

test('live candidate vectors follow the exported feature order and shrink evidence', () => {
  const input = {
    state: {
      userSide: 'blue', firstSide: 'blue', gameNumber: 1,
      picks: { blue: [{ championId: 2 }], red: [{ championId: 3 }] },
    },
    champions: [
      { id: 1, roles: ['Top'] },
      { id: 2, roles: ['Top'] },
      { id: 3, roles: ['Top'] },
    ],
    userPlayerIds: ['player'],
    draftTacticalEvidence: {
      playerChampions: { 'player:1': { games: 4, wins: 4, weightedGames: 4, weightedWins: 4 } },
      championPairs: { '1:2': { games: 4, wins: 4, weightedGames: 4, weightedWins: 4 } },
      laneMatchups: { 'Top:1:3': { games: 4, wins: 4, weightedGames: 4, weightedWins: 4, blueWins: 4, weightedBlueWins: 4 } },
      players: {},
      playerNames: {},
      champions: { '1': { games: 4, wins: 4, weightedGames: 4, weightedWins: 4 } },
    },
  };
  const features = buildDraftOutcomeCandidateFeatures(input, input.champions[0], 'blue');

  assert.equal(features.length, DRAFT_OUTCOME_FEATURES.length);
  assert.equal(features[0], 0);
  assert.equal(features[1], 1);
  assert.equal(features[2], 1);
  assert.ok(features.slice(7).every((feature) => feature > 0));
});

test('missing or ineligible model artifacts never initialize ONNX inference', async () => {
  let fetchCount = 0;
  const ineligible = await loadOptionalDraftOutcomeModel('/private-model', async () => {
    fetchCount += 1;
    return { ok: true, json: async () => metadata(false) };
  });
  assert.equal(ineligible.status, 'ineligible');
  assert.equal(ineligible.model, undefined);
  assert.equal(fetchCount, 1);

  const missing = await loadOptionalDraftOutcomeModel('/missing', async () => ({ ok: false }));
  assert.equal(missing.status, 'unavailable');
});

test('malformed feature metadata is rejected before fetching the ONNX binary', async () => {
  let fetchCount = 0;
  const result = await loadOptionalDraftOutcomeModel('/wrong-order', async () => {
    fetchCount += 1;
    return { ok: true, json: async () => ({ ...metadata(true), featureNames: ['wrong'] }) };
  });
  assert.equal(result.status, 'error');
  assert.equal(fetchCount, 1);
});