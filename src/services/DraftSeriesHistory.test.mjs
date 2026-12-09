import assert from 'node:assert/strict';
import test from 'node:test';
import { getSeriesFearlessPool, getSeriesMatchupId, recordCompletedSeriesGame } from './DraftSeriesHistory.ts';

test('carries completed picks into every later game for the same matchup, independent of side swaps', () => {
  const championIds = Array.from({ length: 30 }, (_, index) => index + 1);
  const blueTeam = { teamId: 'cloud9' };
  const redTeam = { teamId: 'flyquest' };
  const matchupId = getSeriesMatchupId(blueTeam, redTeam);
  const swappedMatchupId = getSeriesMatchupId(redTeam, blueTeam);
  assert.equal(swappedMatchupId, matchupId);

  let games = recordCompletedSeriesGame([], matchupId, 1, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  let pool = getSeriesFearlessPool(games, swappedMatchupId, 2, championIds);
  assert.ok(pool);
  assert.equal(pool.length, 20);
  assert.ok(!pool.includes(1));
  assert.ok(!pool.includes(10));

  games = recordCompletedSeriesGame(games, matchupId, 2, [11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
  pool = getSeriesFearlessPool(games, matchupId, 4, championIds);
  assert.equal(pool.length, 10);
  assert.ok(!pool.includes(1));
  assert.ok(!pool.includes(20));
  assert.ok(pool.includes(21));
  assert.equal(getSeriesFearlessPool(games, 'other-team::another-team', 4, championIds), null);
  assert.equal(getSeriesFearlessPool([], matchupId, 1, championIds), null);
});

test('re-recording a game replaces its old pick history without erasing other games', () => {
  const matchupId = 'c9::fly';
  const championIds = Array.from({ length: 10 }, (_, index) => index + 1);
  let games = recordCompletedSeriesGame([], matchupId, 1, [1, 2]);
  games = recordCompletedSeriesGame(games, matchupId, 2, [3, 4]);
  games = recordCompletedSeriesGame(games, matchupId, 1, [5, 6]);

  assert.equal(games.length, 2);
  const pool = getSeriesFearlessPool(games, matchupId, 2, championIds);
  assert.ok(pool);
  assert.ok(!pool.includes(5));
  assert.ok(!pool.includes(6));
  assert.ok(pool.includes(1));
  assert.ok(pool.includes(3));
});

test('new Fearless game records retain picks by team while legacy combined picks stay intact', () => {
  const game = recordCompletedSeriesGame(
    [],
    'blue::red',
    1,
    [1, 2, 3, 4],
    { blue: [1, 3], red: [2, 4] },
    { blue: 'T1', red: 'Gen.G' },
  )[0];

  assert.deepEqual(game.picks, [1, 2, 3, 4]);
  assert.deepEqual(game.sidePicks, { blue: [1, 3], red: [2, 4] });
  assert.deepEqual(game.teamNames, { blue: 'T1', red: 'Gen.G' });
  assert.deepEqual(recordCompletedSeriesGame([], 'blue::red', 1, [1])[0].sidePicks, undefined);
});

test('Fearless pool is built from the current champion catalog, including newer IDs', () => {
  const matchupId = 'c9::fly';
  const games = recordCompletedSeriesGame([], matchupId, 1, [1, 200]);
  const pool = getSeriesFearlessPool(games, matchupId, 2, [1, 2, 200, 201]);

  assert.deepEqual(pool, [2, 201]);
});