import assert from 'node:assert/strict';
import test from 'node:test';
import { compareAlternativeSets } from './DraftDecisionEngine.ts';
import { deriveDraftIntent, selectIntentPreservingCandidates } from './DraftIntent.ts';

const champion = (id, name, roles) => ({ id, name, title: 'Test champion', roles, region: 'Runeterra', image: `${name}.png` });

test('intent alternatives preserve both the target role and style and can reach three candidates', () => {
  const ranked = [
    champion(1, 'Gwen', ['Top']),
    champion(2, 'Sion', ['Top']),
    champion(3, 'Jinx', ['ADC']),
    champion(4, 'Camille', ['Top']),
    champion(5, "Kai'Sa", ['Top']),
  ].map((entry) => ({ champion: entry }));
  const intent = { roleOptions: ['Top'], styleNeeded: 'dive' };

  const baseline = selectIntentPreservingCandidates(ranked, intent, 3);
  const afterLeaderRemoval = selectIntentPreservingCandidates(ranked.slice(1), intent, 3);
  assert.deepEqual(baseline.map(({ champion: value }) => value.id), [1, 4, 5]);
  assert.deepEqual(afterLeaderRemoval.map(({ champion: value }) => value.id), [4, 5]);
  assert.equal(compareAlternativeSets(
    baseline.map(({ champion: value }) => value.id),
    afterLeaderRemoval.map(({ champion: value }) => value.id),
  ).score, 1);
});

test('a style already represented by locked picks is not reported as an unmet need', () => {
  const locked = champion(10, 'Jarvan IV', ['Jungle']);
  const lead = champion(11, 'Sion', ['Top', 'Support']);
  const intent = deriveDraftIntent([locked.id], [locked, lead], lead);

  assert.equal(intent.styleNeeded, undefined);
  assert.equal(intent.styleStatus, 'already-represented');
});

test('a flex pick keeps both definite and flex-dependent role options visible', () => {
  const locked = champion(10, 'Jarvan IV', ['Top', 'Mid']);
  const lead = champion(11, 'Sion', ['Top', 'Support']);
  const intent = deriveDraftIntent([locked.id], [locked, lead], lead);

  assert.equal(intent.roleNeeded, undefined);
  assert.deepEqual(intent.roleOptions, ['Top', 'Support']);
  assert.deepEqual(intent.openResponsibilities, ['Jungle', 'Bot', 'Support']);
  assert.deepEqual(intent.flexibleResponsibilities, ['Top', 'Mid']);
  assert.equal(intent.openRoleCount, 4);
  assert.equal(intent.styleStatus, 'already-represented');
});