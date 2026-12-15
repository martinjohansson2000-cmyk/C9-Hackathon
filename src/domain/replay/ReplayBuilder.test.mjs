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
    objectives: [
      { id: 'dragon-1', type: 'slayMountainDrake' },
      { id: 'elder-1', type: 'slayElderDragon' },
      { id: 'herald-1', type: 'slayRiftHerald' },
      { id: 'grub-1', type: 'slayVoidGrub' },
      { id: 'grub-2', type: 'slayVoidGrub' },
      { id: 'atakhan-1', type: 'slayVoraciousAtakhan' },
      { id: 'baron-1', type: 'slayBaron' },
    ],
    players: [{
      id: 'player-1',
      name: 'Player One',
      character: { id: 'champion-1', name: 'Champion One' },
      totalMoneyEarned: 20,
      inventory: { items: [{ id: 'old-item', name: 'Old Item', quantity: 1, equipped: 1, stashed: 0 }] },
    }],
  }]));
  replay.push(envelope(900, [{
    id: 'blue',
    players: [{
      id: 'player-1',
      totalMoneyEarned: 30,
      inventory: { items: [{ id: 'new-item', quantity: 2, equipped: 1, stashed: 0 }] },
    }],
  }]));

  const snapshot = replay.at('game-1', 15);
  const player = snapshot.teams[0].players[0];

  assert.equal(player.name, 'Player One');
  assert.equal(player.champion, 'Champion One');
  assert.equal(player.championId, 'champion-1');
  assert.equal(player.goldEarned, 30);
  assert.deepEqual(player.items.map(item => item.id), ['new-item']);
  assert.equal(player.inventoryObserved, true);
  assert.equal(player.items[0].equipped, true);
  assert.equal(player.items[0].stashed, false);
  assert.equal(snapshot.observed, true);
  assert.equal(snapshot.inventoryCompleteness, 'partial');
  assert.deepEqual(snapshot.teams[0].objectives, { dragons: 1, barons: 1, elders: 1, heralds: 1, voidGrubs: 2, atakhans: 1 }, 'drake variants, elders, Herald, Void Grubs, Atakhan, and Baron are counted separately');
  assert.equal(snapshot.teams[0].objectivesObserved, true);
});

test('snapshot carries explicit GRID role ids and participation status without inventing lanes', () => {
  const replay = new ReplayBuilder('series-1');
  replay.push(envelope(600, [{
    id: 'blue',
    side: 'blue',
    players: [
      { id: 'player-1', name: 'One', roles: [{ id: 'top-lane' }], participationStatus: 'active', character: { id: 'champ-1', name: 'Champion One' } },
      { id: 'player-2', name: 'Two', roles: [], participationStatus: 'inactive' },
      { id: 'player-3', name: 'Three', roles: ['opaque-uuid-role'], participationStatus: 'bogus' },
    ],
  }]));

  const players = replay.at('game-1', 15).teams[0].players;
  assert.deepEqual(players[0].roles, ['top-lane']);
  assert.equal(players[0].participationStatus, 'active');
  assert.equal(players[0].role, undefined, 'no lane is synthesized from the raw role id at snapshot time');
  assert.equal(players[1].roles, undefined, 'an empty roles list stays absent rather than becoming a lane');
  assert.equal(players[1].participationStatus, 'inactive');
  assert.deepEqual(players[2].roles, ['opaque-uuid-role']);
  assert.equal(players[2].participationStatus, undefined, 'unknown participation values are dropped');
});

test('exposes recorded KDA, level, gold, and lane-plus-jungle CS while leaving absent metrics null', () => {
  const replay = new ReplayBuilder('series-1');
  replay.push(envelope(600, [{
    id: 'blue', side: 'blue', players: [{
      id: 'player-1', kills: 2, deaths: 1, assists: 7, level: 13,
      totalMoneyEarned: 9_200, netWorth: 8_100, minionsKilled: 143, neutralMinionsKilled: 21,
    }, { id: 'player-2', name: 'No telemetry' }],
  }]));
  replay.push(envelope(900, [{ id: 'blue', players: [{ id: 'player-1', assists: 8 }] }]));

  const player = replay.atSeconds('game-1', 900).teams[0].players[0];
  assert.deepEqual({
    kills: player.kills,
    deaths: player.deaths,
    assists: player.assists,
    level: player.level,
    goldEarned: player.goldEarned,
    netWorth: player.netWorth,
    cs: player.cs,
  }, { kills: 2, deaths: 1, assists: 8, level: 13, goldEarned: 9_200, netWorth: 8_100, cs: 164 });

  const unrecorded = replay.atSeconds('game-1', 900).teams[0].players.find(({ playerId }) => playerId === 'player-2');
  assert.equal(unrecorded?.cs, null);
  assert.equal(unrecorded?.assists, null);
  assert.equal(player.items.length, 0);
});

test('preserves per-player character identity and structure state by entity id across sparse envelopes', () => {
  const replay = new ReplayBuilder('series-1');
  replay.push({
    occurredAt: '2026-01-01T12:00:00Z',
    events: [{ type: 'series-state-updated', seriesState: {
      id: 'series-1',
      games: [{
        id: 'game-1',
        clock: { currentSeconds: 300 },
        structures: [
          { id: 'blue-turret-top-1', type: 'tower', teamId: 'blue', destroyed: false },
          { id: 'red-inhibitor-mid', type: 'inhibitor', teamId: 'red', destroyed: true },
        ],
        teams: [{ id: 'blue', side: 'blue', players: [{
          id: 'player-1', name: 'Player One', character: { id: 'champion-grid-id', name: 'Champion One' },
        }] }],
      }],
    } }],
  });
  replay.push({
    occurredAt: '2026-01-01T12:05:00Z',
    events: [{ type: 'game-set-npcRespawnClock', seriesState: {
      id: 'series-1',
      games: [{
        id: 'game-1',
        clock: { currentSeconds: 600 },
        teams: [{ id: 'blue', players: [{ id: 'player-1', name: 'Player One' }] }],
      }],
    } }],
  });

  const snapshot = replay.atSeconds('game-1', 600);
  assert.equal(snapshot.teams[0].players[0].championId, 'champion-grid-id');
  assert.equal(snapshot.teams[0].players[0].champion, 'Champion One');
  assert.equal(snapshot.structuresObserved, true);
  assert.deepEqual(snapshot.structures.map(({ id, destroyed }) => ({ id, destroyed })), [
    { id: 'blue-turret-top-1', destroyed: false },
    { id: 'red-inhibitor-mid', destroyed: true },
  ]);
});

test('keeps teams and identical player IDs separate by side through sparse replay updates', () => {
  const replay = new ReplayBuilder('series-1');
  replay.push({ events: [{ type: 'series-state-updated', seriesState: {
    id: 'series-1',
    teams: [
      { id: 'shared-team', side: 'blue', name: 'Blue Name' },
      { id: 'shared-team', side: 'red', name: 'Red Name' },
    ],
    games: [{ id: 'game-1', clock: { currentSeconds: 300 }, teams: [
      { id: 'shared-team', side: 'blue', netWorth: 1000, players: [{ id: 'shared-player', netWorth: 400, character: { id: 'blue-champion', name: 'Blue Champion' } }] },
      { id: 'shared-team', side: 'red', netWorth: 2000, players: [{ id: 'shared-player', netWorth: 800, character: { id: 'red-champion', name: 'Red Champion' } }] },
    ] }],
  } }] });
  replay.push({ events: [{ type: 'series-state-updated', seriesState: {
    id: 'series-1',
    games: [{ id: 'game-1', clock: { currentSeconds: 600 }, teams: [
      { id: 'shared-team', side: 'blue', netWorth: 1100, players: [{ id: 'shared-player', netWorth: 500 }] },
    ] }],
  } }] });

  const teams = replay.atSeconds('game-1', 600).teams;
  assert.equal(teams.length, 2);
  const blue = teams.find(({ side }) => side === 'blue');
  const red = teams.find(({ side }) => side === 'red');
  assert.deepEqual([blue.name, blue.netWorth, blue.players[0].championId, blue.players[0].netWorth], ['Blue Name', 1100, 'blue-champion', 500]);
  assert.deepEqual([red.name, red.netWorth, red.players[0].championId, red.players[0].netWorth], ['Red Name', 2000, 'red-champion', 800]);
});

test('records only explicitly observed positions and scopes duplicate player IDs by team', () => {
  const replay = new ReplayBuilder('series-1');
  replay.push({ events: [{ type: 'series-state-updated', seriesState: {
    id: 'series-1',
    games: [{ id: 'game-1', clock: { currentSeconds: 300 }, teams: [
      { id: 'blue-team', side: 'blue', players: [{ id: 'shared-player', position: { x: 7_435, y: 7_490 } }] },
      { id: 'red-team', side: 'red', players: [{ id: 'shared-player', position: { x: 14_870, y: 0 } }] },
    ] }],
  } }] });
  replay.push({ events: [{ type: 'series-state-updated', seriesState: {
    id: 'series-1',
    games: [{ id: 'game-1', clock: { currentSeconds: 600 }, teams: [
      { id: 'blue-team', side: 'blue', players: [{ id: 'shared-player', kills: 1 }] },
    ] }],
  } }] });

  assert.deepEqual(replay.gridPositionObservations('game-1').map(({ teamId, side, playerId, gameSeconds }) => [teamId, side, playerId, gameSeconds]), [
    ['blue-team', 'blue', 'shared-player', 300],
    ['red-team', 'red', 'shared-player', 300],
  ]);
  const bluePlayer = replay.atSeconds('game-1', 600).teams.find(({ side }) => side === 'blue').players[0];
  assert.deepEqual(bluePlayer.position, { x: 7_435, y: 7_490 });
});

test('merges same-ID structures by team and preserves the other team through partial updates', () => {
  const replay = new ReplayBuilder('series-1');
  replay.push({ events: [{ type: 'series-state-updated', seriesState: {
    id: 'series-1',
    games: [{ id: 'game-1', clock: { currentSeconds: 300 }, structures: [
      { id: 'shared-turret', type: 'tower', teamId: 'blue', destroyed: false },
      { id: 'shared-turret', type: 'tower', teamId: 'red', destroyed: false },
    ] }],
  } }] });
  replay.push({ events: [{ type: 'series-state-updated', seriesState: {
    id: 'series-1',
    games: [{ id: 'game-1', clock: { currentSeconds: 600 }, structures: [
      { id: 'shared-turret', destroyed: true, teamId: 'blue' },
    ] }],
  } }] });

  const structures = replay.atSeconds('game-1', 600).structures;
  assert.deepEqual(structures.map(({ teamId, destroyed }) => [teamId, destroyed]), [
    ['blue', true],
    ['red', false],
  ]);
});

test('atSeconds preserves fractional requested time while returning the prior observed state', () => {
  const replay = new ReplayBuilder('series-1');
  replay.push(envelope(600));
  const snapshot = replay.atSeconds('game-1', 600.5);
  assert.equal(snapshot.gameSeconds, 600.5);
  assert.equal(snapshot.stateAgeSeconds, 0.5);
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