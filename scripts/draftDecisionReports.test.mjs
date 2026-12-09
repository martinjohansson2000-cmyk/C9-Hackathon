import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildErrorTaxonomy,
  buildBanErrorTaxonomy,
  buildBanValidationReport,
  createBanIntentAccumulator,
  createIntentProfileAccumulator,
  recordBanIntentEvidence,
  recordIntentProfiles,
  summarizeBanIntentEvidence,
  summarizeIntentProfiles,
} from './draftDecisionReports.mjs';

test('error taxonomy separates comparable role/style misses from unsupported comparisons', () => {
  const report = buildErrorTaxonomy([
    { actionType: 'pick', actual: { rank: 2 }, roleComparable: true, styleComparable: true, roleEquivalentTop1: true, styleEquivalentTop1: false, patch: '25.1', region: 'LCK', position: 'B1' },
    { actionType: 'pick', actual: { rank: 3 }, roleComparable: false, styleComparable: true, roleEquivalentTop1: false, styleEquivalentTop1: true, patch: '25.1', region: 'LCK', position: 'B2' },
    { actionType: 'ban', actual: { rank: 2 }, roleComparable: false, styleComparable: false, patch: '25.2', region: 'LEC', position: 'BAN-2' },
  ]);

  assert.equal(report.totalMisses, 3);
  assert.equal(report.categories['same-role-different-style'].misses, 1);
  assert.equal(report.categories['role-not-comparable'].misses, 1);
  assert.equal(report.categories['ban-target-difference'].misses, 1);
  assert.equal(report.byPatch['25.1'].misses, 2);
  assert.equal(report.byRegion.LCK.misses, 2);
  assert.match(report.target, /observed professional actions/);
});

test('ban error taxonomy counts overlapping evidence proxies and leaves motives unknown', () => {
  const report = buildBanErrorTaxonomy([
    { actionType: 'pick' },
    { actionType: 'ban', banEvidence: { comfortBan: true, leagueBanHistory: true, patchBanHistory: false, roleEligibilityProxy: true, fearlessContext: true } },
    { actionType: 'ban', banEvidence: { pocketPick: true } },
    { actionType: 'ban', banEvidence: {} },
  ]);

  assert.equal(report.top1BanMisses, 3);
  assert.equal(report.categories.comfortBan.supportMisses, 1);
  assert.equal(report.categories.metaBan.supportMisses, 1);
  assert.equal(report.categories.metaBan.leagueHistoryMisses, 1);
  assert.equal(report.categories.fearlessDenial.supportMisses, 1);
  assert.equal(report.categories.pocketPickDenial.supportMisses, 1);
  assert.equal(report.categories.unknown.supportMisses, 1);
  assert.equal(report.categories.counterRemoval.identifiable, false);
  assert.equal(report.categories.roleEligibilityProxy.supportMisses, 1);
  assert.equal(report.intentScope.coachStatedMotiveObserved, false);
  assert.equal(report.intentScope.roleEvidenceIsProxy, true);
  assert.equal(report.intentScope.compositionOutcomeEvidenceUsed, false);
  assert.ok(report.intentScope.observableEvidence.includes('opponent-player-pool'));
  assert.match(report.target, /not a taxonomy of live-coach errors or actual coach intent/);
});

test('intent profiles aggregate held-out top-k equivalence with explicit action denominators', () => {
  const profiles = createIntentProfileAccumulator();
  const catalog = {
    1: { roles: ['Top'], styles: ['Engage'] },
    2: { roles: ['Mid'], styles: ['Engage'] },
    3: { roles: ['Mid'], styles: ['Poke'] },
  };

  recordIntentProfiles(profiles, {
    actualRoles: ['Mid'],
    actualStyles: ['Engage'],
    ranking: [1, 2, 3],
    catalog,
  });
  const summary = summarizeIntentProfiles(profiles);

  assert.equal(summary.roles.Mid.actions, 1);
  assert.equal(summary.roles.Mid.top1Equivalent, 0);
  assert.equal(summary.roles.Mid.top3Equivalent, 1);
  assert.equal(summary.styles.Engage.top1Equivalent, 1);
  assert.equal(summary.roleStyles['Mid · Engage'].top3Equivalent, 1);
  assert.match(summary.target, /not strategic intent or draft quality/);
});

test('ban validation keeps live calibration separate from action-policy feature ablations', () => {
  const calibration = {
    calibration: { byActionType: {
      pick: { raw: { actions: 4, top3Agreement: 0.5 }, calibrated: { actions: 4, top3Agreement: 0.75 } },
      ban: { raw: { actions: 2, top3Agreement: 0.25 }, calibrated: { actions: 2, top3Agreement: 0.5 } },
    } },
    walkForward: { scoredDates: 3 },
  };
  const policyFeatures = {
    target: 'historical pro-action policy',
    method: 'action-specific ablations',
    byActionType: {
      pick: { heldOutActions: 4, featureRanking: [{ id: 'player-champion-frequency', top3: { improvementPercentagePoints: 2 } }] },
      ban: { heldOutActions: 2, featureRanking: [{ id: 'player-champion-frequency', top3: { improvementPercentagePoints: 3 } }] },
    },
  };
  const intent = { actions: 2, categories: { comfortDenial: { actions: 1 } } };
  const report = buildBanValidationReport(calibration, policyFeatures, intent);

  assert.deepEqual(report.pickTop3, { actions: 4, rawTop3Agreement: 0.5, calibratedTop3Agreement: 0.75 });
  assert.deepEqual(report.banTop3, { actions: 2, rawTop3Agreement: 0.25, calibratedTop3Agreement: 0.5 });
  assert.equal(report.banFeatureImportance.heldOutActions, 2);
  assert.equal(report.banIntentAnalysis, intent);
  assert.equal(report.banIntentScope.coachStatedMotiveObserved, false);
  assert.equal(report.banIntentScope.counterRemovalIdentifiable, false);
  assert.equal(report.banIntentScope.liveBanUsesOutcomeProfiles, false);
  assert.match(report.limitations[0], /separate historical action policy/);
  assert.throws(() => buildBanValidationReport(calibration, { byActionType: {} }, intent), /action-isolated/);
  assert.throws(() => buildBanValidationReport(calibration, policyFeatures, { actions: 1 }), /denominator does not match/);
});

test('ban intent evidence is overlapping support, not a claim about coach motivation', () => {
  const accumulator = createBanIntentAccumulator();
  recordBanIntentEvidence(accumulator, {
    features: { 'player-champion-frequency': 0.8, 'league-pick-frequency': 0.2, 'patch-pick-frequency': 0.2, 'role-eligibility': 0.5 },
    fearlessLockedCount: 10,
  });
  recordBanIntentEvidence(accumulator, {
    features: { 'player-champion-frequency': 0, 'league-pick-frequency': 0, 'patch-pick-frequency': 0 },
    fearlessLockedCount: 0,
  });
  const report = summarizeBanIntentEvidence(accumulator);

  assert.equal(report.actions, 2);
  assert.equal(report.categories.comfortDenial.supportRate, 0.5);
  assert.equal(report.categories.metaDenial.supportActions, 1);
  assert.equal(report.categories.patchPriority.supportActions, 1);
  assert.equal(report.categories.roleEligibilityProxy.supportActions, 1);
  assert.equal(report.categories.counterRemoval.identifiable, false);
  assert.equal(report.categories.fearlessConstraint.contextActions, 1);
  assert.match(report.target, /not inferred reasons/);
});