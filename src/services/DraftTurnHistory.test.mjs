import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DRAFT_TURN_INDEX_VERSION,
  buildDraftPickEvidence,
  describeDraftPickEvidence,
  getDraftPickSignal,
  getDraftTurnEvidenceKey,
  isDraftTurnHistoryIndex,
} from './DraftTurnHistory.ts';
import { getDraftSequence } from '../core/draftCore.ts';

const referenceTime = Date.parse('2026-03-01T00:00:00Z');
let scoutingPickSlot = 0;
const scoutingGame = {
  seriesId: 'series-a',
  gameId: 'game-a',
  gameNumber: 1,
  patch: '16.23',
  startedAt: '2026-02-28T00:00:00Z',
  winnerTeamId: 'team-a',
  actions: getDraftSequence('blue').map(({ side, type }, index) => ({
    sequenceNumber: index + 1,
    teamId: side === 'blue' ? 'team-a' : 'team-b',
    side,
    type,
    championId: index + 1,
    ...(type === 'pick' ? { pickSlot: ++scoutingPickSlot } : {}),
  })),
};
const index = {
  version: DRAFT_TURN_INDEX_VERSION,
  generatedAt: '2026-03-01T00:00:00Z',
  latestPatch: '16.23',
  completedGames: 3,
  indexedGames: 3,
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
  objectiveGames: [],
  scoutingGames: [scoutingGame],
};

test('turn index v5 validates scouting chronology and retains v3/v4 compatibility', () => {
  assert.equal(DRAFT_TURN_INDEX_VERSION, 5);
  assert.equal(isDraftTurnHistoryIndex(index), true);
  assert.equal(isDraftTurnHistoryIndex({ ...index, version: 4 }), true);
  assert.equal(isDraftTurnHistoryIndex({ ...index, version: 3, scoutingGames: undefined }), true);
  assert.equal(isDraftTurnHistoryIndex({ ...index, version: 5, scoutingGames: [{ ...scoutingGame, winnerTeamId: 'team-a' }] }), true, 'v5 persists scouting winnerTeamId');
  assert.equal(isDraftTurnHistoryIndex({ ...index, version: 5, scoutingGames: [{ ...scoutingGame, winnerTeamId: '' }] }), false, 'a present v5 winnerTeamId must be non-empty');
  assert.equal(isDraftTurnHistoryIndex({ ...index, version: 5, scoutingGames: [{ ...scoutingGame, winnerTeamId: undefined }] }), true, 'winnerTeamId stays optional for v3/v4-era payloads served as v5');
  assert.equal(isDraftTurnHistoryIndex({ ...index, scoutingGames: undefined }), false);
  assert.equal(isDraftTurnHistoryIndex({ ...index, version: 2 }), false);
  assert.equal(isDraftTurnHistoryIndex({ ...index, objectiveGames: undefined }), false);
  assert.equal(isDraftTurnHistoryIndex({ ...index, completedGames: -1 }), false);
  assert.equal(isDraftTurnHistoryIndex({ ...index, completedGames: 2, indexedGames: 3 }), false);

  const turn = {
    teamId: 'team-a', side: 'blue', gameNumber: 1, turnIndex: 6,
    opportunities: 1, weightedOpportunities: 0.75,
    blockedChampionCounts: {}, weightedBlockedChampionCounts: {},
    pickedChampionCounts: { 1: 1 }, weightedPickedChampionCounts: { 1: 0.75 },
    unknownAvailabilityPicks: {}, latestPickDates: { 1: '2026-02-28T00:00:00Z' }, patches: { 1: ['16.23'] },
  };
  assert.equal(isDraftTurnHistoryIndex({ ...index, turns: { 'team-a:blue:1:6': turn } }), true);
  assert.equal(isDraftTurnHistoryIndex({ ...index, turns: { 'team-a:blue:1:6': { ...turn, blockedChampionCounts: null } } }), false);
  assert.equal(isDraftTurnHistoryIndex({ ...index, turns: { 'team-a:blue:1:20': { ...turn, turnIndex: 20 } } }), false);
  assert.equal(isDraftTurnHistoryIndex({ ...index, turns: { 'team-a:blue:1:7': turn } }), false);
  const invalidScoutingGame = {
    ...scoutingGame,
    actions: scoutingGame.actions.map((action, actionIndex) => actionIndex === 6 ? { ...action, pickSlot: 2 } : action),
  };
  assert.equal(isDraftTurnHistoryIndex({ ...index, scoutingGames: [invalidScoutingGame] }), false);
  assert.equal(isDraftTurnHistoryIndex({ ...index, scoutingGames: [scoutingGame, scoutingGame] }), false);
});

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