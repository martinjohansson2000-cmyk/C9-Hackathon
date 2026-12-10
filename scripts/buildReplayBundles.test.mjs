import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildReplayBundles, toGameReplayBundle } from './buildReplayBundles.mjs';
import { createReplayBuilder, isGameReplayBundle } from '../src/domain/replay/ReplayBundle.ts';

test('builds compact per-game bundles with absolute state and classified timestamped event records', () => {
  const envelopes = [{
    occurredAt: '2026-01-01T10:10:00Z',
    sequenceNumber: 8,
    events: [{
      type: 'player-killed-player',
      sequenceNumber: 8,
      actor: { id: 'player-a', state: { clock: { currentSeconds: 600 } } },
      target: { id: 'player-b' },
      seriesState: {
        id: 'series-a',
        teams: [{ id: 'blue', name: 'Blue', side: 'blue' }, { id: 'red', name: 'Red', side: 'red' }],
        games: [
          { id: 'game-a', clock: { currentSeconds: 600 }, teams: [{ id: 'blue', side: 'blue', netWorth: 1000 }] },
          { id: 'game-b', clock: { currentSeconds: 90 }, teams: [] },
        ],
      },
    }],
  }];
  const bundle = toGameReplayBundle('series-a', 'game-a', envelopes);
  assert.equal(isGameReplayBundle(bundle), true);
  assert.equal(bundle.envelopes[0].events[0].seriesState.games.length, 1);
  assert.deepEqual(bundle.events[0], {
    id: 'game-a:8:player-killed-player:player-a:player-b',
    gameSeconds: 600,
    occurredAt: '2026-01-01T10:10:00Z',
    type: 'player-killed-player',
    category: 'kill',
    actorId: 'player-a',
    targetId: 'player-b',
  });
  assert.equal(createReplayBuilder(bundle).atSeconds('game-a', 600).teams[0].netWorth, 1000);
});

test('omits unsupported, delta-only, and implausible-clock events without manufacturing timestamps', () => {
  const bundle = toGameReplayBundle('series-a', 'game-a', [{
    occurredAt: '2026-01-01T10:00:00Z',
    events: [
      { type: 'player-used-ability', seriesStateDelta: { games: [] } },
      { type: 'player-killed-player', seriesState: { games: [{ id: 'game-a', clock: { currentSeconds: 10801 } }] } },
      { type: 'game-event-without-clock', seriesState: { games: [{ id: 'game-a' }] } },
    ],
  }]);
  assert.equal(bundle.events.length, 0);
  assert.equal(bundle.envelopes.length, 1);
  assert.equal(bundle.envelopes[0].events.length, 2);
});

test('classifies objective events through the canonical GRID objective mapper', () => {
  const bundle = toGameReplayBundle('series-a', 'game-a', [{
    occurredAt: '2026-01-01T10:06:00Z',
    events: [{
      type: 'player-killed-ATierNPC',
      actor: { id: 'player-a', state: { clock: { currentSeconds: 360 } } },
      target: { id: 'SRU_Dragon_Water' },
      seriesState: { games: [{ id: 'game-a', clock: { currentSeconds: 360 } }] },
    }],
  }]);
  assert.equal(bundle.events[0].category, 'objective');
});

test('carries team-scoped kill identities and bound Match-v5 positions into a per-game bundle', () => {
  const bundle = toGameReplayBundle('series-a', 'game-a', [{
    occurredAt: '2026-01-01T10:10:00Z',
    sequenceNumber: 8,
    events: [{
      type: 'player-killed-player',
      actor: { id: 'same-player-id', state: { teamId: 'grid-blue', clock: { currentSeconds: 600 } } },
      target: { id: 'same-player-id', state: { teamId: 'grid-red' } },
      seriesState: { id: 'series-a', games: [{ id: 'game-a', clock: { currentSeconds: 600 }, teams: [] }] },
    }],
  }], {
    metadata: { matchId: 'KR_123' },
    participantBindings: [{ participantId: 1, playerId: 'same-player-id', teamId: 'grid-blue', side: 'blue' }],
    info: { frames: [{ timestamp: 600_000, participantFrames: {
      1: { participantId: 1, position: { x: 7_435, y: 7_490 } },
    } }] },
  });

  assert.equal(isGameReplayBundle(bundle), true);
  assert.equal(bundle.events[0].actorTeamId, 'grid-blue');
  assert.equal(bundle.events[0].targetTeamId, 'grid-red');
  assert.equal(bundle.matchV5Timeline.positions[0].xPct, 50);
  assert.equal(bundle.matchV5Timeline.positions[0].side, 'blue');
});

test('keeps GRID money and raw player positions in the validated per-game snapshot', () => {
  const bundle = toGameReplayBundle('series-a', 'game-a', [{
    events: [{
      type: 'grid-series-state-snapshot',
      seriesState: {
        id: 'series-a',
        startedAt: '2026-01-01T10:00:00Z',
        started: true,
        finished: false,
        games: [{
          id: 'game-a',
          sequenceNumber: 2,
          started: true,
          clock: { currentSeconds: 360 },
          teams: [{ id: 'blue-team', side: 'blue', money: 850, netWorth: 12_500, players: [{
            id: 'player-a', money: 150, netWorth: 4_300, position: { x: 7_435, y: 7_490 },
          }] }],
        }],
      },
    }],
  }], undefined, 'grid-series-state');

  assert.equal(isGameReplayBundle(bundle), true);
  assert.equal(bundle.source, 'grid-series-state');
  const seriesState = bundle.envelopes[0].events[0].seriesState;
  assert.equal(seriesState.startedAt, '2026-01-01T10:00:00Z');
  assert.equal(seriesState.started, true);
  assert.equal(seriesState.finished, false);
  const game = seriesState.games[0];
  assert.equal(game.sequenceNumber, 2);
  assert.equal(game.started, true);
  assert.equal(game.teams[0].money, 850);
  assert.equal(game.teams[0].players[0].money, 150);
  assert.deepEqual(game.teams[0].players[0].position, { x: 7_435, y: 7_490 });
});

test('builds private replay bundle files from a fetched GRID Series State without inventing timestamps', async () => {
  const outputRoot = await mkdtemp(join(tmpdir(), 'rift-grid-series-state-'));
  try {
    const result = await buildReplayBundles({
      seriesId: 'series-a',
      gameId: 'game-a',
      outputRoot,
      apiTier: 'open',
      apiKey: 'test-key',
      seriesStateFetcher: async (id, options) => {
        assert.equal(id, 'series-a');
        assert.equal(options.apiKey, 'test-key');
        return {
          id: 'series-a',
          games: [{ id: 'game-a', clock: { currentSeconds: 240 }, teams: [{ id: 'blue', side: 'blue', players: [{ id: 'player-a', position: { x: 1, y: 2 } }] }] }],
        };
      },
    });
    const bundle = JSON.parse(await readFile(join(outputRoot, 'game-a.json'), 'utf8'));
    assert.deepEqual(result, { gamesSeen: 1, bundlesWritten: 1, matchV5TimelinesIncluded: 0, source: 'grid-series-state' });
    assert.equal(isGameReplayBundle(bundle), true);
    assert.equal(bundle.source, 'grid-series-state');
    assert.equal(bundle.envelopes[0].occurredAt, undefined);
    assert.deepEqual(bundle.envelopes[0].events[0].seriesState.games[0].teams[0].players[0].position, { x: 1, y: 2 });
  } finally {
    await rm(outputRoot, { recursive: true, force: true });
  }
});