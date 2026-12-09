import assert from 'node:assert/strict';
import test from 'node:test';

test('legacy DraftAnalysis recommendation and duplicate role evaluator are not exported', async () => {
  const analysis = await import('./DraftAnalysis.ts');

  assert.equal(analysis.recommendDraft, undefined);
  assert.equal(analysis.evaluateDraftRoles, undefined);
});