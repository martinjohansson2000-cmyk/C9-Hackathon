import assert from 'node:assert/strict';
import test from 'node:test';
import { POLICY_FEATURE_COUNT } from '../core/draftCore.ts';
import { isDraftPolicySnapshot, loadOptionalDraftPolicySnapshot } from './OptionalDraftPolicySnapshot.ts';

function snapshot(ids) {
  return {
    schemaVersion: 1,
    cutoffDate: '2026-01-01',
    cutoffDay: Math.floor(Date.parse('2026-01-01T00:00:00Z') / 86400000),
    latestPatch: '16.1',
    ids,
    roles: Object.fromEntries(ids.map((id) => [id, ['Mid']])),
    weights: Array(2 * POLICY_FEATURE_COUNT + 25 * ids.length).fill(0),
    counts: { 'total:pick': 2 },
    teams: ['team-1'],
    players: ['player-1'],
  };
}

test('accepts a complete policy snapshot matching the current champion catalog', () => {
  const value = snapshot([1, 2, 3]);
  assert.equal(isDraftPolicySnapshot(value, [1, 2, 3]), true);
  assert.equal(isDraftPolicySnapshot(value, [1, 2]), false);
});

test('rejects malformed weights and non-finite policy counts', () => {
  const malformedWeights = snapshot([1, 2]);
  malformedWeights.weights.pop();
  assert.equal(isDraftPolicySnapshot(malformedWeights, [1, 2]), false);

  const malformedCounts = snapshot([1, 2]);
  malformedCounts.counts['total:pick'] = Number.NaN;
  assert.equal(isDraftPolicySnapshot(malformedCounts, [1, 2]), false);
});

test('optional policy loader distinguishes missing and valid public artifacts', async () => {
  const missing = await loadOptionalDraftPolicySnapshot([1], '/missing', async () => ({ ok: false }));
  assert.equal(missing.status, 'unavailable');
  assert.equal(missing.snapshot, undefined);

  const value = snapshot([1]);
  const loaded = await loadOptionalDraftPolicySnapshot([1], '/policy', async () => ({
    ok: true,
    json: async () => value,
  }));
  assert.equal(loaded.status, 'ready');
  assert.equal(loaded.snapshot, value);
});