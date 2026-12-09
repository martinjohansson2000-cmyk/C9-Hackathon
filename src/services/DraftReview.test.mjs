import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDraftReviewReport,
  isDraftReviewAnnotationComplete,
  isDraftReviewAnswerKey,
  isDraftReviewQueue,
} from './DraftReview.ts';

const reviewCase = {
  id: 'series-a:1:6',
  game: { seriesId: 'series-a', event: 'Spring Split', region: 'LCK', patch: '25.1', date: '2025-02-01', gameNumber: 1, blueTeam: 'Blue', redTeam: 'Red' },
  turn: { index: 6, number: 7, actionType: 'pick', side: 'blue', team: 'Blue' },
  board: { history: [], picks: { blue: [], red: [] }, bans: { blue: [], red: [] }, fearlessLockedCount: 0 },
  decision: {
    actionType: 'pick', lead: { id: 1, name: 'Rakan' },
    intent: { roleNeeded: 'Support', styleNeeded: 'Engage', openResponsibilities: ['Support'] },
    candidates: [],
    confidence: { level: 'moderate', sampleCount: 4, sampleSource: 'draft-turn opportunities', rankingGap: 0.3 },
    stability: { label: 'mixed', baselineAlternatives: [], alternativesAfterRemoval: [] },
  },
};

const queue = {
  schemaVersion: 1,
  bundleId: 'bundle-a',
  generatedAt: '2025-02-01T00:00:00Z',
  purpose: 'Human review',
  sample: { method: 'test', requestedDrafts: 1, includedDrafts: 1, includedTurns: 1, heldOutDateRange: null },
  limitations: [],
  cases: [reviewCase],
};

const annotation = {
  caseId: reviewCase.id,
  roleFit: 'negative',
  styleFit: 'positive',
  defensibility: 'not-defensible',
  explanationUsefulness: 'unhelpful',
  alternatives: 'not-sensible',
  banRationale: null,
  failureTags: ['wrong-role', 'poor-alternatives'],
  notes: 'The open support role was not actually the team need.',
  reviewedAt: '2025-02-01T01:00:00Z',
};

test('review validators reject malformed, leaked, duplicate, or mismatched artifacts', () => {
  assert.equal(isDraftReviewQueue(queue), true);
  assert.equal(isDraftReviewQueue({ ...queue, cases: [{ ...reviewCase, observedAction: { champion: { id: 2 } } }] }), false);
  assert.equal(isDraftReviewQueue({ ...queue, cases: [reviewCase, reviewCase] }), false);

  const withLookahead = {
    ...queue,
    cases: [{ ...reviewCase, decision: { ...reviewCase.decision, candidates: [{
      rank: 1, champion: { id: 1, name: 'Rakan' }, roles: ['Support'], whyNow: 'Engage.', evidence: [], tradeoff: 'None.',
      confidence: { level: 'moderate', sampleCount: 2, sampleSource: 'player pool' }, timing: null, pivot: null, contributions: [],
      lookaheadLine: [{ type: 'pick', side: 'red', champion: { id: 2, name: 'Azir' } }],
    }] } }],
  };
  assert.equal(isDraftReviewQueue(withLookahead), true);
  assert.equal(isDraftReviewQueue({
    ...withLookahead,
    cases: [{ ...withLookahead.cases[0], decision: { ...withLookahead.cases[0].decision, candidates: [{
      ...withLookahead.cases[0].decision.candidates[0],
      lookaheadLine: [{ type: 'pick', side: 'red', champion: { id: 2, name: 'Azir' } }, { type: 'pick', side: 'blue', champion: { id: 3, name: 'Orianna' } }, { type: 'pick', side: 'red', champion: { id: 4, name: 'Vi' } }],
    }] } }],
  }), false);

  const key = {
    schemaVersion: 1,
    bundleId: queue.bundleId,
    purpose: 'Observed actions',
    answers: [{ caseId: reviewCase.id, observedAction: { type: 'pick', side: 'blue', champion: { id: 2, name: 'Alistar' } } }],
  };
  assert.equal(isDraftReviewAnswerKey(key, queue), true);
  assert.equal(isDraftReviewAnswerKey({ ...key, bundleId: 'wrong' }, queue), false);
  assert.equal(isDraftReviewAnswerKey({ ...key, answers: [] }, queue), false);
});

test('ban reviews require a rationale while pick role/style fit can be recorded separately', () => {
  const banCase = { ...reviewCase, id: 'series-a:1:0', turn: { ...reviewCase.turn, actionType: 'ban' } };
  const incompleteBan = { ...annotation, caseId: banCase.id, banRationale: null };
  assert.equal(isDraftReviewAnnotationComplete(incompleteBan, banCase), false);
  assert.equal(isDraftReviewAnnotationComplete({ ...incompleteBan, banRationale: 'patch-priority' }, banCase), true);
  assert.equal(isDraftReviewAnnotationComplete(annotation, reviewCase), true);
});

test('review report aggregates only explicit human tags and preserves concrete examples', () => {
  const answerKey = {
    schemaVersion: 1,
    bundleId: queue.bundleId,
    purpose: 'Observed actions',
    answers: [{ caseId: reviewCase.id, observedAction: { type: 'pick', side: 'blue', champion: { id: 2, name: 'Alistar' } } }],
  };
  const report = buildDraftReviewReport(queue, { [reviewCase.id]: annotation }, 'Coach A', answerKey);

  assert.equal(report.reviewer, 'Coach A');
  assert.equal(report.progress.reviewedTurns, 1);
  assert.equal(report.progress.reviewedDrafts, 1);
  assert.equal(report.ratingCounts.byActionType.pick.turns, 1);
  assert.equal(report.ratingCounts.byActionType.ban.turns, 0);
  assert.equal(report.failureTaxonomy.categories['wrong-role'].count, 1);
  assert.equal(report.failureTaxonomy.categories['wrong-role'].source, 'human-reviewer tags; not automatically inferred');
  assert.equal(report.failureTaxonomy.categories['wrong-role'].examples[0].recommendation, 'Rakan');
  assert.deepEqual(report.failureTaxonomy.categories['wrong-role'].examples[0].observedAction.champion, { id: 2, name: 'Alistar' });
  assert.equal(report.failureTaxonomy.categories['wrong-role'].examples[0].note, annotation.notes);
});

test('review report keeps ban judgments and reviewer-selected ban basis separate from picks', () => {
  const banCase = {
    ...reviewCase,
    id: 'series-a:1:0',
    turn: { ...reviewCase.turn, actionType: 'ban' },
    decision: { ...reviewCase.decision, actionType: 'ban', intent: { ...reviewCase.decision.intent, roleNeeded: null, styleNeeded: null } },
  };
  const banQueue = { ...queue, cases: [banCase] };
  const banAnnotation = {
    ...annotation,
    caseId: banCase.id,
    roleFit: 'not-applicable',
    styleFit: 'not-applicable',
    banRationale: 'opponent-familiarity',
  };
  const report = buildDraftReviewReport(banQueue, { [banCase.id]: banAnnotation }, 'Coach B');

  assert.equal(report.ratingCounts.byActionType.ban.turns, 1);
  assert.deepEqual(report.ratingCounts.byActionType.ban.banRationale, { 'opponent-familiarity': 1 });
  assert.equal(report.ratingCounts.byActionType.pick.turns, 0);
});