import assert from 'node:assert/strict';
import test from 'node:test';
import { ReplayBuilder } from './ReplayBuilder.ts';
import { formatNetWorth, formatReplayClock, getAvailableMilestones, getObservedNetWorthPoints, getObservedPlayerNetWorthPoints, getReplayObservation, parseReplayClock, seekToReplayEvent } from './replayViewModel.ts';

function state(seconds, blueNetWorth, redNetWorth) {
  return {
    occurredAt: `2026-01-01T00:${String(Math.floor(seconds / 60)).padStart(2, '0')}:00Z`,
    events: [{ type: 'series-state-updated', seriesState: {
      id: 'series-1',
      games: [{ id: 'game-1', clock: { currentSeconds: seconds }, teams: [
        { id: 'blue', side: 'blue', netWorth: blueNetWorth, players: [{ id: 'player-1', netWorth: blueNetWorth / 5 }] },
        { id: 'red', side: 'red', netWorth: redNetWorth },
      ] }],
    } }],
  };
}

test('formats and parses clocks without changing ReplayBuilder numeric-minute semantics', () => {
  assert.equal(formatReplayClock(605), '10:05');
  assert.equal(parseReplayClock('10:05'), 605);
  assert.equal(parseReplayClock('10:99'), null);
});

test('scrubbing uses the last observation at or before the clock and exposes staleness without interpolation', () => {
  const replay = new ReplayBuilder('series-1');
  replay.push(state(600, 1000, 900));
  replay.push(state(900, 2000, 1900));

  const observation = getReplayObservation(replay, 'game-1', 750);
  assert.equal(observation.observedSeconds, 600);
  assert.equal(observation.ageSeconds, 150);
  assert.equal(observation.snapshot.teams[0].netWorth, 1000);
  assert.equal(getReplayObservation(replay, 'game-1', 300), null);
});

test('net-worth chart points are exact observations and milestones are bounded by observed duration', () => {
  const replay = new ReplayBuilder('series-1');
  replay.push(state(600, 1000, 900));
  replay.push(state(900, 2000, 1900));
  assert.deepEqual(getObservedNetWorthPoints(replay, 'game-1'), [
    { seconds: 600, blueNetWorth: 1000, redNetWorth: 900 },
    { seconds: 900, blueNetWorth: 2000, redNetWorth: 1900 },
  ]);
  assert.deepEqual(getObservedPlayerNetWorthPoints(replay, 'game-1', 'player-1'), [
    { seconds: 600, netWorth: 200 },
    { seconds: 900, netWorth: 400 },
  ]);
  assert.deepEqual(getAvailableMilestones(1500), [600, 900, 1200, 1500]);
});

test('player net-worth selection can be scoped by team when player IDs repeat', () => {
  const replay = new ReplayBuilder('series-1');
  replay.push({
    events: [{ type: 'series-state-updated', seriesState: {
      id: 'series-1', games: [{ id: 'game-1', clock: { currentSeconds: 600 }, teams: [
        { id: 'blue', side: 'blue', players: [{ id: 'player-1', netWorth: 1000 }] },
        { id: 'red', side: 'red', players: [{ id: 'player-1', netWorth: 2000 }] },
      ] }],
    } }],
  });

  assert.deepEqual(getObservedPlayerNetWorthPoints(replay, 'game-1', 'player-1', 180, 'blue'), [{ seconds: 600, netWorth: 1000 }]);
  assert.deepEqual(getObservedPlayerNetWorthPoints(replay, 'game-1', 'player-1', 180, 'red'), [{ seconds: 600, netWorth: 2000 }]);
});

test('player net-worth selection stays side-scoped even when team and player IDs overlap', () => {
  const replay = new ReplayBuilder('series-1');
  replay.push({ events: [{ type: 'series-state-updated', seriesState: {
    id: 'series-1', games: [{ id: 'game-1', clock: { currentSeconds: 600 }, teams: [
      { id: 'shared-team', side: 'blue', players: [{ id: 'shared-player', netWorth: 1000 }] },
      { id: 'shared-team', side: 'red', players: [{ id: 'shared-player', netWorth: 2000 }] },
    ] }],
  } }] });

  assert.deepEqual(getObservedPlayerNetWorthPoints(replay, 'game-1', 'shared-player', 180, 'shared-team', 'blue'), [{ seconds: 600, netWorth: 1000 }]);
  assert.deepEqual(getObservedPlayerNetWorthPoints(replay, 'game-1', 'shared-player', 180, 'shared-team', 'red'), [{ seconds: 600, netWorth: 2000 }]);
});

test('event seeking and missing metric formatters preserve explicit unavailable values', () => {
  assert.equal(seekToReplayEvent({ gameSeconds: 420, type: 'kill' }), 420);
  assert.equal(formatNetWorth(null), 'Not recorded');
  assert.equal(formatNetWorth(14300), '14.3k');
});