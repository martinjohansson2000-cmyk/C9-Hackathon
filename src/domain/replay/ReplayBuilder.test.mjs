import assert from 'node:assert/strict';
import test from 'node:test';
import { orderReplayEnvelopes, ReplayBuilder } from './ReplayBuilder.ts';

function envelope(gameSeconds, teams = [], options = {}) {
  return {
    occurredAt: options.occurredAt || '2026-01-01T12:00:00Z',
    sequenceNumber: options.sequenceNumber,
    events: [{
      type: options.type || 'series-state-updated',
      seriesState: {
        id: 'series-1',
        games: [{
          id: 'game-1',
          clock: { currentSeconds: gameSeconds },
          teams,
        }],
      },
    }],
  };
}

test('orders out-of-order envelopes by occurrence time, sequence, then source order', () => {
  const envelopes = [
    { occurredAt: '2026-01-01T12:02:00Z', sequenceNumber: 2, events: [{ seriesState: { id: 'last' } }] },
    { occurredAt: '2026-01-01T12:01:00Z', sequenceNumber: 4, events: [{ seriesState: { id: 'later-sequence' } }] },
    { occurredAt: '2026-01-01T12:01:00Z', sequenceNumber: 1, events: [{ seriesState: { id: 'first-sequence' } }] },
    { occurredAt: '2026-01-01T12:01:00Z', sequenceNumber: 1, events: [{ seriesState: { id: 'stable-tie' } }] },
  ];

  const ordered = orderReplayEnvelopes(envelopes);

  assert.deepEqual(ordered.map(item => item.events[0].seriesState.id), [
    'first-sequence', 'stable-tie', 'later-sequence', 'last',
  ]);
});

test('ignores a late-arriving observation with an older game clock', () => {
  const replay = new ReplayBuilder('series-1');
  replay.push(envelope(900, [{ id: 'blue', side: 'blue', totalMoneyEarned: 900 }]));
  replay.push(envelope(600, [{ id: 'blue', side: 'blue', totalMoneyEarned: 600 }]));

  assert.equal(replay.duration('game-1'), 900);
  assert.equal(replay.at('game-1', 10), null);
  assert.equal(replay.at('game-1', 15).teams[0].goldEarned, 900);
});

test('invalidation clears superseded history and validation starts a fresh timeline', () => {
  const replay = new ReplayBuilder('series-1');
  replay.push(envelope(600, [{ id: 'blue', side: 'blue', totalMoneyEarned: 600 }]));
  replay.push({ events: [{ type: 'grid-invalidated-series', seriesState: { id: 'series-1' } }] });

  assert.equal(replay.isSeriesValid(), false);
  assert.deepEqual(replay.gameIds(), []);

  replay.push(envelope(900, [{ id: 'blue', side: 'blue', totalMoneyEarned: 900 }], { type: 'grid-validated-series' }));

  assert.equal(replay.isSeriesValid(), true);
  assert.equal(replay.at('game-1', 10), null);
  assert.equal(replay.at('game-1', 15).teams[0].goldEarned, 900);
});

test('ignores implausible clocks and reports the anomaly without extending game duration', () => {
  const replay = new ReplayBuilder('series-1');
  replay.push(envelope(600, [{ id: 'blue', side: 'blue', totalMoneyEarned: 600 }]));
  replay.push(envelope(10_801, [{ id: 'blue', side: 'blue', totalMoneyEarned: 10_801 }]));

  assert.equal(replay.clockAnomalyCount(), 1);
  assert.equal(replay.hasClockAnomaly('game-1'), true);
  assert.equal(replay.duration('game-1'), 600);
  assert.equal(replay.at('game-1', 10).teams[0].goldEarned, 600);
});

test('merges partial entity updates while keeping inventory observations event-local', () => {
  const replay = new ReplayBuilder('series-1');
  replay.push(envelope(600, [{
    id: 'blue',
    side: 'blue',
    totalMoneyEarned: 100,
    objectives: [{ id: 'dragon-1', type: 'dragon' }],
    players: [{
      id: 'player-1',
      name: 'Player One',
      character: { id: 'champion-1', name: 'Champion One' },
      totalMoneyEarned: 20,
      inventory: { items: [{ id: 'old-item', quantity: 1 }] },
    }],
  }]));
  replay.push(envelope(900, [{
    id: 'blue',
    players: [{
      id: 'player-1',
      totalMoneyEarned: 30,
      inventory: { items: [{ id: 'new-item', quantity: 2 }] },
    }],
  }]));

  const snapshot = replay.at('game-1', 15);
  const player = snapshot.teams[0].players[0];

  assert.equal(player.name, 'Player One');
  assert.equal(player.champion, 'Champion One');
  assert.equal(player.goldEarned, 30);
  assert.deepEqual(player.items.map(item => item.id), ['new-item']);
  assert.equal(player.inventoryObserved, true);
  assert.equal(snapshot.teams[0].objectives.dragons, 1);
  assert.equal(snapshot.teams[0].objectivesObserved, true);
});

test('freezes a game after its ended event despite later entity updates', () => {
  const replay = new ReplayBuilder('series-1');
  replay.push(envelope(900, [{ id: 'blue', side: 'blue', totalMoneyEarned: 900 }], { type: 'series-ended-game' }));
  replay.push(envelope(1_200, [{ id: 'blue', side: 'blue', totalMoneyEarned: 1_200 }]));

  assert.equal(replay.duration('game-1'), 900);
  assert.equal(replay.at('game-1', 20).teams[0].goldEarned, 900);
});

test('historical snapshots use team metadata from the matching point in time', () => {
  const replay = new ReplayBuilder('series-1');
  const update = (seconds, name) => ({
    occurredAt: `2026-01-01T12:${String(seconds / 60).padStart(2, '0')}:00Z`,
    events: [{
      type: 'series-state-updated',
      seriesState: {
        id: 'series-1',
        teams: [{ id: 'blue', name }],
        games: [{
          id: 'game-1',
          clock: { currentSeconds: seconds },
          teams: [{ id: 'blue', totalMoneyEarned: seconds }],
        }],
      },
    }],
  });
  replay.push(update(600, 'Blue at ten'));
  replay.push(update(900, 'Blue at fifteen'));

  assert.equal(replay.at('game-1', 11).teams[0].name, 'Blue at ten');
  assert.equal(replay.at('game-1', 15).teams[0].name, 'Blue at fifteen');
});