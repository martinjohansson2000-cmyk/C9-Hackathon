import assert from 'node:assert/strict';
import test from 'node:test';
import { createReplayBuilder, isGameReplayBundle } from './ReplayBundle.ts';

const bundle = {
  version: 1,
  seriesId: 'series-1',
  gameId: 'game-1',
  envelopes: [{
    occurredAt: '2026-01-01T10:00:00Z',
    events: [{ type: 'series-state-updated', seriesState: {
      id: 'series-1',
      games: [{ id: 'game-1', clock: { currentSeconds: 600 }, teams: [{ id: 'blue', side: 'blue', netWorth: 1000 }] }],
    } }],
  }],
  events: [{ id: 'event-1', gameSeconds: 600, type: 'player-killed-player', category: 'kill' }],
};

test('validates versioned replay bundles and builds the shared ReplayBuilder', () => {
  assert.equal(isGameReplayBundle(bundle), true);
  const replay = createReplayBuilder(bundle);
  assert.deepEqual(replay.gameIds(), ['game-1']);
  assert.equal(replay.atSeconds('game-1', 600).teams[0].netWorth, 1000);
});

test('rejects malformed or mismatched replay data instead of treating deltas as observations', () => {
  assert.equal(isGameReplayBundle({ ...bundle, version: 2 }), false);
  assert.equal(isGameReplayBundle({ ...bundle, events: [{ ...bundle.events[0], gameSeconds: -1 }] }), false);
  assert.equal(isGameReplayBundle({ ...bundle, envelopes: [{ events: [{ type: 'update', seriesStateDelta: { games: [] } }] }] }), true);
  const wrongGame = { ...bundle, envelopes: [{ events: [{ type: 'update', seriesState: { id: 'series-1', games: [{ id: 'game-2' }] } }] }] };
  assert.equal(isGameReplayBundle(wrongGame), false);
});

test('validates optional explicitly-bound Match-v5 coordinates inside a bundle', () => {
  const withTimeline = {
    ...bundle,
    matchV5Timeline: {
      matchId: 'KR_123',
      positions: [{
        participantId: 1, playerId: 'blue-player', teamId: 'blue-grid-id', side: 'blue',
        gameSeconds: 30, x: 7_435, y: 7_490, xPct: 50, yPct: 50, source: 'match-v5',
      }],
      eventPositions: [],
    },
  };
  assert.equal(isGameReplayBundle(withTimeline), true);
  assert.equal(isGameReplayBundle({ ...withTimeline, matchV5Timeline: { ...withTimeline.matchV5Timeline, positions: [{ ...withTimeline.matchV5Timeline.positions[0], x: 20_000 }] } }), false);
});

test('validates source provenance for archive-event and Series State snapshot bundles', () => {
  assert.equal(isGameReplayBundle({ ...bundle, source: 'grid-events' }), true);
  assert.equal(isGameReplayBundle({ ...bundle, source: 'grid-series-state' }), true);
  assert.equal(isGameReplayBundle({ ...bundle, source: 'grid-series-state', sources: ['grid-series-state', 'grid-file-download'] }), true);
  assert.equal(isGameReplayBundle({ ...bundle, source: 'grid-series-state', sources: ['grid-file-download'] }), false);
  assert.equal(isGameReplayBundle({ ...bundle, source: 'untrusted-source' }), false);
  assert.equal(isGameReplayBundle({ ...bundle, sources: ['grid-events', 'grid-events'] }), false);
});