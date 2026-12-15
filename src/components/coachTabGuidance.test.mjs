import assert from 'node:assert/strict';
import test from 'node:test';
import { COACH_TABS, getCoachTabGuidance, shouldAutoActivateLiveTab } from './coachTabGuidance.ts';

test('Coach navigation places Patch Overview directly before Draft Approach', () => {
  assert.deepEqual(COACH_TABS.map(({ id }) => id), ['opponent', 'patch-overview', 'approach', 'live', 'review']);
  assert.equal(COACH_TABS[0].label, 'OPPONENT');
  assert.equal(COACH_TABS[1].label, 'PATCH OVERVIEW');
  assert.equal(COACH_TABS[2].label, 'DRAFT APPROACH');
});

test('each tab explains how to unlock its content before teams are selected', () => {
  const readiness = { hasTeams: false, gameStatus: null, actionCount: 0 };
  assert.match(getCoachTabGuidance('opponent', readiness).message, /Choose Blue Side and Red Side/);
  assert.equal(getCoachTabGuidance('patch-overview', readiness), null, 'patch meta is available without matchup teams');
  assert.match(getCoachTabGuidance('approach', readiness).message, /recorded draft history/);
  assert.match(getCoachTabGuidance('live', readiness).message, /start the draft.*opening ban/);
  assert.match(getCoachTabGuidance('review', readiness).message, /complete a draft game/);
});

test('Opponent and Draft Approach remain available after drafting begins and Live is ready at Turn 0', () => {
  const readiness = { hasTeams: true, gameStatus: 'drafting', actionCount: 0 };
  assert.equal(getCoachTabGuidance('opponent', readiness), null);
  assert.equal(getCoachTabGuidance('approach', readiness), null);
  assert.equal(getCoachTabGuidance('live', readiness), null, 'Turn-0 Live analysis renders without a recorded first action');
  assert.match(getCoachTabGuidance('review', readiness).message, /Complete this game/);
});

test('auto Live activation fires only on the draft-start edge', () => {
  assert.equal(shouldAutoActivateLiveTab(false, true), true);
  assert.equal(shouldAutoActivateLiveTab(true, true), false, 'manual tab switches mid-draft are never overridden');
  assert.equal(shouldAutoActivateLiveTab(true, false), false);
  assert.equal(shouldAutoActivateLiveTab(false, false), false);
});

test('live analysis and review become available at their respective game states', () => {
  assert.equal(getCoachTabGuidance('live', { hasTeams: true, gameStatus: 'drafting', actionCount: 1 }), null);
  assert.equal(getCoachTabGuidance('review', { hasTeams: true, gameStatus: 'complete', actionCount: 20 }), null);
  assert.match(getCoachTabGuidance('live', { hasTeams: true, gameStatus: 'complete', actionCount: 20 }).message, /game is complete/);
});