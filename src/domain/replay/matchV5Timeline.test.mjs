import assert from 'node:assert/strict';
import test from 'node:test';
import { isMatchV5ReplayTimeline, normalizeMatchV5Timeline } from './matchV5Timeline.ts';

test('normalizes and clamps Match-v5 participant coordinates into minimap percentages', () => {
  const timeline = normalizeMatchV5Timeline({
    metadata: { matchId: 'KR_123' },
    participantBindings: [
      { participantId: 1, playerId: 'blue-1', teamId: 'grid-blue', side: 'blue' },
      { participantId: 6, playerId: 'red-1', teamId: 'grid-red', side: 'red' },
    ],
    info: { frames: [{
      timestamp: 1_000,
      participantFrames: {
        1: { participantId: 1, position: { x: -40, y: 14_980 } },
        6: { participantId: 6, position: { x: 7_435, y: 7_490 } },
      },
      events: [{ type: 'CHAMPION_KILL', timestamp: 1_000, position: { x: 14_870, y: 0 } }],
    }] },
  });

  assert.equal(isMatchV5ReplayTimeline(timeline), true);
  assert.equal(timeline.matchId, 'KR_123');
  assert.deepEqual(timeline.positions.map(({ playerId, side, xPct, yPct }) => ({ playerId, side, xPct, yPct })), [
    { playerId: 'blue-1', side: 'blue', xPct: 0, yPct: 0 },
    { playerId: 'red-1', side: 'red', xPct: 50, yPct: 50 },
  ]);
  assert.deepEqual(timeline.eventPositions[0], {
    gameSeconds: 1,
    type: 'CHAMPION_KILL',
    xPct: 100,
    yPct: 100,
  });
});

test('rejects unlinked timelines and never infers team/player identity from participant ordering', () => {
  const timeline = normalizeMatchV5Timeline({
    metadata: { matchId: 'KR_456' },
    info: { frames: [{ timestamp: 2_000, participantFrames: {
      1: { participantId: 1, position: { x: 1, y: 2 } },
    } }] },
  });
  assert.equal(timeline, null);
  assert.equal(normalizeMatchV5Timeline({ info: { frames: [] } }), null);
});

test('observed positions are selected at or before the scrub time without interpolation', async () => {
  const { getObservedMapPosition } = await import('./matchV5Timeline.ts');
  const timeline = normalizeMatchV5Timeline({
    matchId: 'KR_789',
    participantBindings: [{ participantId: 1, playerId: 'p1', teamId: 'blue-id', side: 'blue' }],
    info: { frames: [
      { timestamp: 1_000, participantFrames: { 1: { participantId: 1, position: { x: 1_487, y: 1_498 } } } },
      { timestamp: 5_000, participantFrames: { 1: { participantId: 1, position: { x: 2_974, y: 2_996 } } } },
    ] },
  });
  assert.deepEqual(getObservedMapPosition(timeline, 'blue-id', 'p1', 3), {
    participantId: 1, playerId: 'p1', teamId: 'blue-id', side: 'blue', gameSeconds: 1,
    x: 1_487, y: 1_498, xPct: 10, yPct: 90, source: 'match-v5',
  });
  assert.equal(getObservedMapPosition(timeline, 'blue-id', 'p1', 0), null);
  assert.equal(getObservedMapPosition(timeline, 'blue-id', 'p1', 3, 'red'), null);
  assert.equal(isMatchV5ReplayTimeline({ ...timeline, positions: [{ ...timeline.positions[0], xPct: 90 }] }), false);
});