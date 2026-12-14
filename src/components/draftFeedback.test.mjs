import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatArchivePickCoverage,
  formatBanEvidence,
  formatCurrentPatchCoverage,
  getLookaheadLabel,
  getMatchHubDataBoundary,
  getRecommendationOptionLabel,
  getRoleSlotPresentation,
  scenarioSideLabel,
} from './draftFeedback.ts';

test('role labels distinguish settled, open, and flex solver shares without claiming lane assignments', () => {
  assert.equal(getRoleSlotPresentation('Bot', 0).label, 'SETTLED');
  assert.match(getRoleSlotPresentation('Bot', 0).description, /does not bind a champion to a player/);
  assert.equal(getRoleSlotPresentation('Top', 1).label, 'OPEN');
  assert.equal(getRoleSlotPresentation('Mid', 0.5).label, 'FLEX 50%');
  assert.match(getRoleSlotPresentation('Mid', 0.5).description, /not a calibrated lane probability/);
  assert.equal(getRoleSlotPresentation('Support', Number.NaN).label, 'UNKNOWN');
});

test('recommendation labels distinguish the weighted leader, intent match, and honest trade-offs', () => {
  assert.equal(getRecommendationOptionLabel(0, 'pick', false, 1), 'TOP-WEIGHTED PICK');
  assert.equal(getRecommendationOptionLabel(1, 'pick', true, 1), 'ROLE + STYLE OPTION');
  assert.equal(getRecommendationOptionLabel(2, 'pick', false, 2), 'FLEX-ROLE TRADE-OFF');
  assert.equal(getRecommendationOptionLabel(2, 'pick', false, 1), 'ROLE / STYLE TRADE-OFF');
  assert.equal(getRecommendationOptionLabel(1, 'ban', false, 1), 'ALTERNATIVE BAN TARGET');
});

test('lookahead copy describes a bounded scenario, not a forecast or probability', () => {
  assert.equal(getLookaheadLabel(2), 'BOUNDED SCENARIO · NEXT 2 LEGAL ACTIONS · NOT A FORECAST');
  assert.equal(getLookaheadLabel(1.8), 'BOUNDED SCENARIO · NEXT 1 LEGAL ACTION · NOT A FORECAST');
});

test('archive support formats report unknown counts as unavailable rather than zero', () => {
  assert.equal(formatArchivePickCoverage(null), 'UNAVAILABLE');
  assert.equal(formatArchivePickCoverage({
    games: 3,
    championPickCounts: {},
    teams: {},
    patchGames: { '16.1': 2 },
  }), '3 games · pick count unavailable · recency-weighted count unavailable · 1 patch');
  assert.equal(formatCurrentPatchCoverage({
    games: 3,
    championPickCounts: {},
    teams: {},
    currentPatch: '16.1',
    currentPatchPickCounts: {},
  }), '16.1 · 0 recorded picks · observation count unavailable');
  assert.equal(formatCurrentPatchCoverage(null), 'UNAVAILABLE · NO PATCH COUNTS');
});

test('ban evidence prose separates observed signals from unobserved motive', () => {
  const withEvidence = formatBanEvidence(['patch-ban-history', 'opponent-player-pool']);
  assert.match(withEvidence.summary, /Recorded signals:/);
  assert.match(withEvidence.summary, /patch ban history/);
  assert.match(withEvidence.boundary, /cannot be observed or verified/);
  assert.doesNotMatch(withEvidence.boundary, /\bI (can|cannot)\b/);
  assert.match(formatBanEvidence([]).summary, /No matched recorded ban signal/);
});

test('Match Data Hub boundary copy does not imply complete replay telemetry', () => {
  const copy = getMatchHubDataBoundary();
  assert.match(copy, /no chronological pick\/ban log/);
  assert.match(copy, /cannot be verified/);
  assert.doesNotMatch(copy, /\bI (can|cannot)\b/);
});

test('lookahead perspective labels follow the selected coaching side', () => {
  assert.equal(scenarioSideLabel('blue', 'blue'), 'OUR SIDE');
  assert.equal(scenarioSideLabel('red', 'blue'), 'OPPONENT');
  assert.equal(scenarioSideLabel('red', 'red'), 'OUR SIDE');
  assert.equal(scenarioSideLabel('blue', 'red'), 'OPPONENT');
});