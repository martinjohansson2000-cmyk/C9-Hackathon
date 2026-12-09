import assert from 'node:assert/strict';
import test from 'node:test';
import { auditDraftReviewBundle, selectAuditDrafts } from './auditDraftRecommendationBaseline.mjs';

function fixture() {
  const cases = [];
  const answers = [];
  for (let game = 0; game < 4; game += 1) {
    for (let turn = 1; turn <= 20; turn += 1) {
      const actionType = turn % 2 ? 'pick' : 'ban';
      const caseId = `s${game}:1:${turn - 1}`;
      cases.push({
        id: caseId,
        game: { seriesId: `s${game}`, gameNumber: 1, date: `2025-01-0${game + 1}` },
        turn: { index: turn - 1, number: turn, actionType, side: 'blue' },
        board: { picks: { blue: [], red: [] }, bans: { blue: [], red: [] } },
        decision: {
          intent: {
            roleNeeded: 'Top', roleOptions: ['Top'], styleNeeded: 'engage', styleOptions: ['engage'],
            flexibleResponsibilities: game === 1 ? ['Top', 'Mid'] : [],
            openRoleProbabilities: game === 1 ? { Top: 0.5, Mid: 0.5 } : { Top: 1 },
          },
          candidates: [{
            rank: 1, champion: { id: 1, name: 'Rakan' }, roles: ['Top'], confidence: { sampleCount: 2 }, contributions: [],
            stability: { label: 'stable' }, lookaheadLine: [{ type: 'pick', side: 'red' }, { type: 'ban', side: 'blue' }],
            ...(actionType === 'ban' ? { banProxies: { coachMotiveObserved: false, counterRemovalIdentifiable: false } } : {}),
          }],
        },
      });
      answers.push({ caseId, observedAction: { type: actionType, side: 'blue', champion: { id: 1, name: 'Rakan' } } });
    }
  }
  return {
    queue: { schemaVersion: 1, bundleId: 'fixture', sample: { requestedDrafts: 4 }, cases },
    key: { schemaVersion: 1, bundleId: 'fixture', answers },
  };
}

const uiSources = {
  coach: 'draftDecision.openRoleProbabilities draftDecision.flexibleResponsibilities compareDraftScenarioAttributions comparisonDeltas.map scenario.lookaheadLine.map TWO-PLY BEAM Coach-stated motive, counter-removal intent Ban motive not observed.',
  picker: 'onCompareChampion Why this champion?',
};

test('audit selection forces flex evidence and a Turn 20 case into the bounded sample', () => {
  const { queue } = fixture();
  const selected = selectAuditDrafts(queue, 3);

  assert.equal(selected.length, 3);
  assert.ok(selected.some(({ flexScore }) => flexScore > 0));
  assert.ok(selected.some(({ entries }) => entries.some(({ turn }) => turn.number === 20)));
});

test('draft audit separates pre-reveal context, structural checks, and revealed action proxies', () => {
  const { queue, key } = fixture();
  const report = auditDraftReviewBundle(queue, key, { 1: { name: 'Rakan', roles: ['Top'] } }, uiSources, 3);

  assert.equal(report.turnsReviewedBeforeReveal.length, 60);
  assert.equal(report.revealedActions.length, 60);
  assert.equal(report.structuralMetrics.twoActionLines, 60);
  assert.equal(report.uiComponentAudit.allChecksPass, true);
  assert.equal(report.observedAgreement.styleAgreementReported, false);
  assert.ok(report.revealedActions.every(({ roleAgreementProxy }) => roleAgreementProxy === 'role-proxy-overlap' || roleAgreementProxy === 'not-applicable-for-ban'));
});

test('draft audit remains usable without a frontend source tree', () => {
  const { queue, key } = fixture();
  const report = auditDraftReviewBundle(queue, key, { 1: { name: 'Rakan', roles: ['Top'] } }, null, 3);

  assert.equal(report.uiComponentAudit.status, 'not-applicable');
  assert.equal(report.uiComponentAudit.allChecksPass, null);
  assert.equal(report.selection.includesTurn20, true);
});