import assert from 'node:assert/strict';
import test from 'node:test';
import { DraftStateService } from './DraftStateService.ts';
import { getDraftSequence, getDraftPolicyRoleState } from '../core/draftCore.ts';
import { buildDraftDecision, compareAlternativeSets, compareDraftScenarioAttributions } from './DraftDecisionEngine.ts';
import { isIntentPreservingAlternative, isIntentPreservingCandidate, selectDiverseDraftCandidates } from './DraftIntent.ts';
import { planDraftScenarios } from './DraftScenarioPlanner.ts';

const champions = Array.from({ length: 8 }, (_, index) => ({
  id: index + 1,
  name: `Champion ${index + 1}`,
  title: 'The test champion',
  roles: ['Top', 'Mid'],
  region: 'Runeterra',
  image: `Champion${index + 1}.png`,
}));

function makeInput() {
  const service = new DraftStateService();
  service.startDraft();
  for (let id = 1; id <= 6; id += 1) service.banChampion(id);
  return {
    state: service.getState(),
    champions,
    userRoles: ['Top', 'Mid'],
  };
}

test('alternative-set stability is exact for retained options and zero for a full replacement', () => {
  const unchanged = compareAlternativeSets([1, 2, 3, 4], [2, 3, 5]);
  const replaced = compareAlternativeSets([1, 2, 3, 4], [5, 6, 7]);

  assert.equal(unchanged.score, 1);
  assert.deepEqual(unchanged.baselineAlternatives, [2, 3]);
  assert.deepEqual(unchanged.alternativesAfterRemoval, [2, 3]);
  assert.equal(replaced.score, 0);
});

test('diverse pick alternatives preserve both the target role and archetype before selecting a pivot', () => {
  const primary = { id: 1, name: 'Nautilus', roles: ['Support'] };
  const candidates = [
    { champion: primary },
    { champion: { id: 2, name: 'Lulu', roles: ['Support'] } },
    { champion: { id: 3, name: 'Leona', roles: ['Mid'] } },
    { champion: { id: 4, name: 'Alistar', roles: ['Support'] } },
  ];
  const intent = { roleOptions: ['Support'], styleOptions: ['engage'], styleNeeded: 'engage' };

  assert.equal(isIntentPreservingAlternative(candidates[1].champion, primary, intent), false);
  assert.equal(isIntentPreservingAlternative(candidates[2].champion, primary, intent), false);
  assert.equal(isIntentPreservingAlternative(candidates[3].champion, primary, intent), true);
  assert.deepEqual(selectDiverseDraftCandidates(candidates, intent).map(({ champion }) => champion.id), [1, 4, 2]);
});

test('role state separates definitely open slots from flex-dependent open options', () => {
  const catalog = {
    1: { roles: ['Bot'] },
    2: { roles: ['Jungle'] },
    3: { roles: ['Mid'] },
    4: { roles: ['Top', 'Support'] },
  };

  const roleState = getDraftPolicyRoleState([1, 2, 3, 4], catalog);

  assert.deepEqual(roleState.open, ['Top', 'Support']);
  assert.deepEqual(roleState.definitelyOpen, []);
  assert.deepEqual(roleState.flexible, ['Top', 'Support']);
  assert.equal(roleState.openCount, 1);
  assert.ok(!roleState.open.includes('Bot'));

  const resolved = getDraftPolicyRoleState([1, 2, 3, 4], catalog, undefined, {
    1: 'Bot', 2: 'Jungle', 3: 'Mid', 4: 'Support',
  });
  assert.deepEqual(resolved.open, ['Top']);
  assert.deepEqual(resolved.definitelyOpen, ['Top']);
  assert.equal(resolved.openCount, 1);

  const conflicting = getDraftPolicyRoleState([1, 2], {
    1: { roles: ['Top'] },
    2: { roles: ['Jungle'] },
  }, undefined, { 1: 'Top', 2: 'Top' });
  assert.equal(conflicting.openCount, 3);
  assert.deepEqual(conflicting.open, ['Mid', 'Bot', 'Support']);
});

test('late-draft open responsibilities exclude roles already locked by picks', () => {
  const state = {
    ...makeInput().state,
    phase: 'pick',
    userSide: 'red',
    side: 'red',
    history: getDraftSequence('blue').slice(0, 19).map(({ type, side }, index) => ({
      type,
      side,
      championId: index + 1,
      timestamp: index,
    })),
    bans: { blue: [1, 2, 3], red: [4, 5, 6] },
    picks: {
      blue: [],
      red: [
        { order: 0, championId: 9, slot: 0 },
        { order: 1, championId: 10, slot: 1 },
        { order: 2, championId: 11, slot: 2 },
        { order: 3, championId: 12, slot: 3 },
      ],
    },
  };
  const roleCatalog = [
    ...champions,
    { ...champions[0], id: 9, roles: ['Bot'] },
    { ...champions[1], id: 10, roles: ['Jungle'] },
    { ...champions[2], id: 11, roles: ['Mid'] },
    { ...champions[3], id: 12, roles: ['Support'] },
  ];
  const input = {
    state,
    champions: roleCatalog,
    userRoles: ['Top', 'Jungle', 'Mid', 'Bot', 'Support'],
    resolvedRoleAssignments: { red: { 9: 'Bot', 10: 'Jungle', 11: 'Mid', 12: 'Support' } },
  };
  const decision = buildDraftDecision(input, planDraftScenarios(input));

  assert.ok(decision);
  assert.deepEqual(decision.openResponsibilities, ['Top']);
  assert.ok(!decision.openResponsibilities.includes('Bot'));
  assert.equal(decision.roleNeeded, 'Top');
});

test('builds a decision with open responsibilities, same-intent candidates, evidence, and a removal sensitivity check', () => {
  const input = makeInput();
  const scenarios = planDraftScenarios(input);
  const decision = buildDraftDecision(input, scenarios);

  assert.ok(decision);
  assert.equal(decision.actionType, 'pick');
  assert.equal(decision.roleNeeded, undefined);
  assert.deepEqual(decision.roleOptions, ['Top', 'Mid']);
  assert.deepEqual(decision.openResponsibilities, ['Top', 'Jungle', 'Mid', 'Bot', 'Support']);
  assert.equal(decision.candidates[0].recommendation.champion.id, scenarios[0].recommendation.champion.id);
  assert.equal(decision.evidence, scenarios[0].scoreContributions);
  assert.deepEqual(decision.resolvedResponsibilities, []);
  assert.equal(decision.confidence.level, scenarios[0].confidence);
  assert.equal(decision.stability.label, 'stable');
  for (const champion of [...decision.stability.baselineAlternatives, ...decision.stability.alternativesAfterRemoval]) {
    assert.ok(isIntentPreservingCandidate(champion, {
      roleOptions: decision.roleOptions,
      styleNeeded: decision.styleNeeded,
      styleOptions: decision.styleOptions,
    }));
  }
  assert.deepEqual(
    decision.stability.baselineAlternatives.map(({ id }) => id),
    decision.stability.alternativesAfterRemoval.map(({ id }) => id),
  );
  const baseline = decision.candidates[0];
  const alternative = decision.candidates[1];
  const alteredAlternative = {
    ...alternative,
    featureAttributions: {
      ...alternative.featureAttributions,
      roleFit: { ...alternative.featureAttributions.roleFit, scorePoints: alternative.featureAttributions.roleFit.scorePoints + 4 },
    },
  };
  const contrast = compareDraftScenarioAttributions(alteredAlternative, baseline);
  assert.equal(contrast.length, 10);
  assert.equal(contrast[0].key, 'roleFit');
  assert.equal(contrast[0].delta, 4);
});