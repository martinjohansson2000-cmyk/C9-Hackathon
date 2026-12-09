import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDraftPickEvidence,
  describeDraftPickEvidence,
  getDraftPickSignal,
  getDraftTurnEvidenceKey,
} from './DraftTurnHistory.ts';

const referenceTime = Date.parse('2026-03-01T00:00:00Z');
const index = {
  version: 2,
  generatedAt: '2026-03-01T00:00:00Z',
  latestPatch: '16.23',
  patchesByRecency: ['16.23', '16.22'],
  turns: {
    'team-a:blue:1:6': {
      teamId: 'team-a', side: 'blue', gameNumber: 1, turnIndex: 6,
      opportunities: 2, weightedOpportunities: 1.203,
      blockedChampionCounts: { 1: 1, 2: 1 },
      weightedBlockedChampionCounts: { 1: 0.218, 2: 0.985 },
      pickedChampionCounts: { 1: 1, 3: 1 },
      weightedPickedChampionCounts: { 1: 0.985, 3: 0.218 },
      unknownAvailabilityPicks: {},
      latestPickDates: { 1: '2026-02-28T00:00:00Z', 3: '2025-12-31T00:00:00Z' },
      patches: { 1: ['16.23'], 3: ['16.22'] },
    },
    'team-a:blue:1:7': {
      teamId: 'team-a', side: 'blue', gameNumber: 1, turnIndex: 7,
      opportunities: 1, weightedOpportunities: 0.985,
      blockedChampionCounts: {}, weightedBlockedChampionCounts: {},
      pickedChampionCounts: { 2: 1 }, weightedPickedChampionCounts: { 2: 0.985 },
      unknownAvailabilityPicks: {}, latestPickDates: { 2: '2026-02-28T00:00:00Z' }, patches: { 2: ['16.23'] },
    },
    'team-a:blue:2:6': {
      teamId: 'team-a', side: 'blue', gameNumber: 2, turnIndex: 6,
      opportunities: 0, weightedOpportunities: 0,
      blockedChampionCounts: {}, weightedBlockedChampionCounts: {},
      pickedChampionCounts: {}, weightedPickedChampionCounts: {},
      unknownAvailabilityPicks: { 1: 1 }, latestPickDates: {}, patches: {},
    },
  },
};

test('counts only the selected team, side, game and exact draft turn', () => {
  const evidence = buildDraftPickEvidence(index, { blue: 'team-a', red: 'team-b' }, 1, [1, 2, 3], referenceTime);
  const turn = evidence[getDraftTurnEvidenceKey('team-a', 'blue', 6, 1)];

  assert.equal(turn[1].opportunities, 1);
  assert.equal(turn[1].picks, 1);
  assert.equal(turn[1].unknownAvailabilityPicks, 0);
  assert.equal(turn[2].opportunities, 1);
  assert.equal(turn[2].picks, 0);
  assert.equal(evidence[getDraftTurnEvidenceKey('team-a', 'blue', 7, 1)][2].picks, 1);
});

test('reduces the influence of older patches and dates when ranking same-slot priority', () => {
  const evidence = buildDraftPickEvidence(index, { blue: 'team-a' }, 1, [1, 2, 3], referenceTime);
  const turn = evidence[getDraftTurnEvidenceKey('team-a', 'blue', 6, 1)];

  assert.ok(getDraftPickSignal(turn[1]) > getDraftPickSignal(turn[3]));
  assert.deepEqual(turn[1].patches, ['16.23']);
  assert.deepEqual(turn[3].patches, ['16.22']);
});

test('does not turn unverified later-game Fearless eligibility into an opportunity rate', () => {
  const evidence = buildDraftPickEvidence(index, { blue: 'team-a' }, 2, [1], referenceTime);
  const pick = evidence[getDraftTurnEvidenceKey('team-a', 'blue', 6, 2)][1];

  assert.equal(pick.opportunities, 0);
  assert.equal(pick.picks, 0);
  assert.equal(pick.unknownAvailabilityPicks, 1);
  assert.equal(getDraftPickSignal(pick), 0);
  assert.match(describeDraftPickEvidence(pick, 'Team A', 'Champion 1', 2), /Fearless availability is not verified/);
});