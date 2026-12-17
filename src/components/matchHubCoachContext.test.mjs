import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMatchHubCoachContext } from './matchHubCoachContext.ts';

const series = {
  seriesId: 'series-1',
  event: 'Regional Playoffs',
  stage: 'Finals',
  scheduledStart: '2026-01-01',
  teams: 'North vs. South',
  file: 'series.csv',
};

const game = {
  seriesId: 'series-1',
  gameId: 'game-1',
  gameNumber: 1,
  map: 'Summoner Rift',
  patch: '16.1',
  startedAt: '2026-01-01T10:00:00Z',
  finished: true,
  winnerTeamId: 'north-id',
  team1Id: 'north-id',
  team1Name: 'North',
  team1Side: 'red',
  team1Score: 0,
  team2Id: 'south-id',
  team2Name: 'South',
  team2Side: 'blue',
  team2Score: 1,
};

const teams = {
  blue: { teamId: 'south-id', name: 'South', region: 'LCK', players: [{ playerId: 'p-blue', name: 'Blue Player', role: 'Mid' }] },
  red: { teamId: 'north-id', name: 'North', region: 'LEC', players: [{ playerId: 'p-red', name: 'Red Player', role: 'Support' }] },
};

test('builds Coach context from the selected GRID game side mapping and recorded roster', () => {
  const context = buildMatchHubCoachContext(series, game, teams);

  assert.deepEqual(context.teams, {
    blue: { name: 'South', region: 'LCK' },
    red: { name: 'North', region: 'LEC' },
  });
  assert.deepEqual(context.gridTeamIds, { blue: 'south-id', red: 'north-id' });
  assert.deepEqual(context.lineups, {
    'south-id': [{ playerId: 'p-blue', name: 'Blue Player', role: 'Mid' }],
    'north-id': [{ playerId: 'p-red', name: 'Red Player', role: 'Support' }],
  });
  assert.match(context.label, /Regional Playoffs/);
  assert.match(context.label, /GAME 1/);
  assert.match(context.label, /PATCH 26\.01/);
});

test('updates the visible scouting context when a different game is selected', () => {
  const nextGame = { ...game, gameId: 'game-2', gameNumber: 2, patch: '16.2' };

  const first = buildMatchHubCoachContext(series, game, teams);
  const second = buildMatchHubCoachContext(series, nextGame, teams);

  assert.notEqual(first.label, second.label);
  assert.match(second.label, /GAME 2/);
  assert.match(second.label, /PATCH 26\.02/);
});