import assert from 'node:assert/strict';
import test from 'node:test';
import { estimatePlayerPosition, getEstimatedPlayerTrail, getPlayerMapTrack, getStructureMapPosition, isPlayerMarkedDead } from './replayMap.ts';

test('maps recognized structures from their IDs and ignores unlocatable records', () => {
  assert.deepEqual(getStructureMapPosition('blue-turret-top-1'), { x: 15, y: 55 });
  assert.deepEqual(getStructureMapPosition('red-inhibitor-mid'), { x: 84, y: 16 });
  assert.deepEqual(getStructureMapPosition('blue-nexus'), { x: 10, y: 90 });
  assert.equal(getStructureMapPosition('structure-without-lane'), null);
});

test('estimated champion positions are role-and-clock based, side-aware, and bounded', () => {
  const beforeStart = estimatePlayerPosition('blue', 'Top', -5, 'player-a');
  const early = estimatePlayerPosition('blue', 'Top', 180, 'player-a');
  const late = estimatePlayerPosition('blue', 'Top', 1_200, 'player-a');
  const red = estimatePlayerPosition('red', 'Bot', 180, 'player-b');

  assert.deepEqual(beforeStart, { x: 8, y: 92, area: 'Blue base', estimated: true });
  assert.notDeepEqual(early, late);
  assert.notDeepEqual(early, red);
  for (const point of [early, late, red]) {
    assert.ok(point.x >= 0 && point.x <= 100);
    assert.ok(point.y >= 0 && point.y <= 100);
    assert.equal(point.estimated, true);
  }
});

test('normalizes alternate bot labels and returns a labeled fallback for unknown roles', () => {
  assert.equal(estimatePlayerPosition('blue', 'ADC', 300, 'player-a').area, 'Bottom lane route');
  assert.equal(estimatePlayerPosition('blue', 'Unknown', 300, 'player-a').area, 'Blue side route · role not recorded');
});

test('estimated movement trails provide multiple distinct points for every player, including unknown roles', () => {
  const top = getEstimatedPlayerTrail('blue', 'Top', 600, 'blue-player');
  const unknown = getEstimatedPlayerTrail('red', '', 600, 'red-player');
  assert.equal(top.length, 6);
  assert.equal(unknown.length, 6);
  assert.ok(new Set(top.map(({ x, y }) => `${x.toFixed(2)}:${y.toFixed(2)}`)).size > 1);
  assert.ok(top.every(({ x, y }) => x >= 0 && x <= 100 && y >= 0 && y <= 100));
  assert.ok(unknown.every(({ estimated }) => estimated));
});

test('map tracks select observed samples by both team and player identity, with estimate fallback', () => {
  const timeline = {
    matchId: 'KR_1',
    positions: [
      { playerId: 'same-id', teamId: 'blue-id', side: 'blue', gameSeconds: 20, xPct: 10, yPct: 20 },
      { playerId: 'same-id', teamId: 'blue-id', side: 'blue', gameSeconds: 30, xPct: 20, yPct: 30 },
      { playerId: 'same-id', teamId: 'blue-id', side: 'red', gameSeconds: 20, xPct: 70, yPct: 60 },
      { playerId: 'same-id', teamId: 'blue-id', side: 'red', gameSeconds: 30, xPct: 80, yPct: 70 },
    ],
    eventPositions: [],
  };
  const blue = getPlayerMapTrack(timeline, { playerId: 'same-id', teamId: 'blue-id', side: 'blue', role: 'Top' }, 45);
  const red = getPlayerMapTrack(timeline, { playerId: 'same-id', teamId: 'blue-id', side: 'red', role: 'Support' }, 45);
  const fallback = getPlayerMapTrack(timeline, { playerId: 'missing', teamId: 'blue-id', side: 'blue', role: null }, 600);
  assert.deepEqual(blue.points, [{ x: 10, y: 20 }, { x: 20, y: 30 }]);
  assert.deepEqual(red.points, [{ x: 70, y: 60 }, { x: 80, y: 70 }]);
  assert.equal(blue.source, 'observed');
  assert.equal(red.source, 'observed');
  assert.equal(fallback.source, 'estimated');
  assert.equal(fallback.points.length, 6);
});

test('all ten roster players receive non-empty portrait positions and multi-step estimated trails without raw coordinates', () => {
  const players = ['blue', 'red'].flatMap((side) => Array.from({ length: 5 }, (_, index) => ({
    playerId: `player-${index}`,
    teamId: `${side}-team`,
    side,
    role: ['Top', 'Jungle', 'Mid', 'Bot', 'Support'][index],
  })));
  const tracks = players.map((player) => getPlayerMapTrack(null, player, 600));
  assert.equal(tracks.length, 10);
  assert.ok(tracks.every((track) => track.marker && track.points.length === 6 && track.source === 'estimated'));
});

test('a single Match-v5 point remains observed while its missing movement history is shown as estimated', () => {
  const timeline = {
    matchId: 'KR_2',
    positions: [{ playerId: 'p1', teamId: 'blue', side: 'blue', gameSeconds: 20, xPct: 42, yPct: 58 }],
    eventPositions: [],
  };
  const track = getPlayerMapTrack(timeline, { playerId: 'p1', teamId: 'blue', side: 'blue', role: 'Mid' }, 45);
  assert.equal(track.source, 'mixed');
  assert.equal(track.markerSource, 'observed');
  assert.deepEqual(track.marker, { x: 42, y: 58 });
  assert.equal(track.points.length, 6);
});

test('GRID coordinates normalize to map percentages and take priority over a Match-v5 sidecar', () => {
  const timeline = {
    matchId: 'KR_3',
    positions: [{ playerId: 'p1', teamId: 'team-1', side: 'blue', gameSeconds: 30, x: 1, y: 1, xPct: 10, yPct: 20, source: 'match-v5' }],
    eventPositions: [],
  };
  const observations = [
    { playerId: 'p1', teamId: 'team-1', side: 'blue', gameSeconds: 30, x: 0, y: 14_980 },
    { playerId: 'p1', teamId: 'team-1', side: 'blue', gameSeconds: 60, x: 14_870, y: 0 },
  ];
  const track = getPlayerMapTrack(timeline, { playerId: 'p1', teamId: 'team-1', side: 'blue', role: 'Mid' }, 60, 6, {}, observations);

  assert.equal(track.source, 'observed');
  assert.equal(track.markerSource, 'observed');
  assert.equal(track.coordinateSource, 'grid');
  assert.deepEqual(track.points, [{ x: 0, y: 0 }, { x: 100, y: 100 }]);
  assert.deepEqual(track.marker, { x: 100, y: 100 });
});

test('one raw GRID coordinate stays observed while missing movement history remains estimated', () => {
  const track = getPlayerMapTrack(null, { playerId: 'p1', teamId: 'team-1', side: 'blue', role: 'Mid' }, 60, 6, {}, [
    { playerId: 'p1', teamId: 'team-1', side: 'blue', gameSeconds: 45, x: 7_435, y: 7_490 },
  ]);
  assert.equal(track.source, 'mixed');
  assert.equal(track.markerSource, 'observed');
  assert.equal(track.coordinateSource, 'grid');
  assert.deepEqual(track.marker, { x: 50, y: 50 });
  assert.equal(track.points.length, 6);
});

test('estimated trails account for recorded deaths, objective focus, and destroyed enemy structures', () => {
  const player = { playerId: 'blue-1', teamId: 'blue-id', side: 'blue', role: 'Jungle' };
  const base = estimatePlayerPosition('blue', 'Jungle', 600, 'blue-1');
  const objective = estimatePlayerPosition('blue', 'Jungle', 600, 'blue-1', { objectiveFocus: { x: 72, y: 72 } });
  const structure = estimatePlayerPosition('blue', 'Jungle', 600, 'blue-1', { destroyedEnemyStructures: 5 });
  const dead = estimatePlayerPosition('blue', 'Jungle', 600, 'blue-1', { isDead: true });
  assert.notDeepEqual(objective, base);
  assert.notDeepEqual(structure, base);
  assert.match(dead.area, /Death event recorded/);
  assert.equal(dead.estimated, true);
});

test('death and respawn events are resolved with team and side scope', () => {
  const roster = [
    { playerId: 'shared', teamId: 'blue-id', side: 'blue' },
    { playerId: 'shared', teamId: 'red-id', side: 'red' },
  ];
  const events = [
    { category: 'kill', gameSeconds: 30, targetId: 'shared', targetTeamId: 'blue-id', targetSide: 'blue' },
    { category: 'respawn', gameSeconds: 45, actorId: 'shared', actorTeamId: 'blue-id', actorSide: 'blue' },
  ];
  assert.equal(isPlayerMarkedDead(events, roster[0], roster, 40), true);
  assert.equal(isPlayerMarkedDead(events, roster[0], roster, 50), false);
  assert.equal(isPlayerMarkedDead(events, roster[1], roster, 40), false);
});