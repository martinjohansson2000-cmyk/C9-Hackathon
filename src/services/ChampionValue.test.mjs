import assert from 'node:assert/strict';
import test from 'node:test';
import { estimateChampionValue } from './ChampionValue.ts';

const record = (games, wins, weight = 1) => ({
  games,
  wins,
  weightedGames: games * weight,
  weightedWins: wins * weight,
  weightedGamesSquared: games * weight * weight,
});

test('meta results are strongly shrunk toward neutral and uncertainty uses weighted effective support', () => {
  const value = estimateChampionValue(1, undefined, [], {
    championPairs: {}, laneMatchups: {}, playerChampions: {}, players: {}, playerNames: {},
    champions: { '1': record(10, 10, 0.5) },
  });

  assert.ok(value.meta.rate > 0.5 && value.meta.rate < 0.6);
  assert.equal(value.meta.nEff, 5);
  assert.ok(value.meta.sd > 0);
  assert.equal(value.rate, 0.5);
  assert.equal(value.sd, undefined);
});

test('player power is measured against same-role results while unvalidated meta stays contextual', () => {
  const value = estimateChampionValue(1, 'mid', [1, 2], {
    championPairs: {}, laneMatchups: {},
    playerChampions: { 'mid:1': record(8, 7), 'mid:2': record(12, 5) },
    players: { mid: record(20, 12) }, playerNames: {},
    champions: { '1': record(30, 18) },
  });

  assert.ok(value.player.edge > 0);
  assert.ok(value.player.baseline < 0.5);
  assert.equal(value.rate, 0.5 + value.player.edge);
  assert.notEqual(value.rate, value.meta.rate + value.player.edge);
  assert.equal(value.sd, value.player.edgeSd);
});

test('no player history stays neutral even when unrelated player volume or meta records exist', () => {
  const value = estimateChampionValue(1, 'mid', [1, 2], {
    championPairs: {}, laneMatchups: {}, playerChampions: {},
    players: { mid: record(100, 90) }, playerNames: {}, champions: { '1': record(20, 16) },
  });

  assert.equal(value.rate, 0.5);
  assert.equal(value.sd, undefined);
  assert.ok(value.meta);
  assert.equal(value.player, undefined);
});
