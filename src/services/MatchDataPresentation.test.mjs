import assert from 'node:assert/strict';
import test from 'node:test';
import { createSelectedTeam, filterGridSeries, getGridGameSides, getMatchDataHubView, groupGridGamesBySeries, orderPlayersByDraftRole } from './MatchDataPresentation.ts';

test('Match Data Hub waits for the GRID request before choosing an empty or populated view', () => {
  assert.equal(getMatchDataHubView(true, 0), 'loading');
  assert.equal(getMatchDataHubView(false, 0), 'empty');
  assert.equal(getMatchDataHubView(false, 1), 'populated');
  assert.equal(getMatchDataHubView(false, 744), 'populated');
});

const game = (gameNumber, team1Side = 'blue', seriesId = 'series-1') => ({
  seriesId,
  gameId: `${seriesId}-game-${gameNumber}`,
  gameNumber,
  map: '',
  patch: '16.1',
  startedAt: '2026-01-01T00:00:00Z',
  finished: true,
  winnerTeamId: 'team-1',
  team1Id: 'team-1',
  team1Name: 'Team One',
  team1Side,
  team1Score: 1,
  team2Id: 'team-2',
  team2Name: 'Team Two',
  team2Side: team1Side === 'blue' ? 'red' : 'blue',
  team2Score: 0,
});

test('GRID game side labels follow the recorded map-side assignment', () => {
  assert.deepEqual(getGridGameSides(game(1)), {
    blue: { teamId: 'team-1', name: 'Team One' },
    red: { teamId: 'team-2', name: 'Team Two' },
  });
  assert.deepEqual(getGridGameSides(game(2, 'red')), {
    blue: { teamId: 'team-2', name: 'Team Two' },
    red: { teamId: 'team-1', name: 'Team One' },
  });
});

test('selected team context maps GRID roster identities and roles to the recorded game side', () => {
  const selectedGame = game(1, 'red');
  const lineup = {
    blue: ['Top', 'Jungle', 'Mid', 'Bot', 'Support'].map((role, index) => ({
      championId: 99,
      playerId: `blue-player-${index}`,
      playerName: `Blue Player ${index}`,
      role,
    })),
    red: ['Top', 'Jungle', 'Mid', 'Bot', 'Support'].map((role, index) => ({
      championId: 99,
      playerId: `red-player-${index}`,
      playerName: `Red Player ${index}`,
      role,
    })),
  };
  const blue = createSelectedTeam(selectedGame, lineup, 'blue', { teamId: 'team-2', name: 'Team Two', region: 'LCK' });
  const red = createSelectedTeam(selectedGame, lineup, 'red', { teamId: 'team-1', name: 'Team One', region: 'LEC' });

  assert.equal(blue.teamId, 'team-2');
  assert.equal(blue.name, 'Team Two');
  assert.equal(blue.region, 'LCK');
  assert.equal(blue.players.length, 5);
  assert.deepEqual(blue.players[0], { playerId: 'blue-player-0', name: 'Blue Player 0', role: 'Top' });
  assert.equal(red.teamId, 'team-1');
  assert.equal(red.name, 'Team One');
  assert.equal(red.players.length, 5);
  assert.deepEqual(red.players[1], { playerId: 'red-player-1', name: 'Red Player 1', role: 'Jungle' });
});

test('team player ordering preserves unique players and resolves duplicate roles through valid flex roles', () => {
  const players = [
    { playerId: 'adc', name: 'ADC', role: 'Bot', roleCandidates: ['Bot'] },
    { playerId: 'top', name: 'Top', role: 'Top' },
    { playerId: 'duplicate-adc', name: 'Duplicate ADC', role: 'Bot', roleCandidates: ['Bot', 'Support'] },
    { playerId: 'jungle', name: 'Jungle', role: 'Jungle' },
    { playerId: 'mid', name: 'Mid', role: 'Mid' },
    { playerId: 'mid', name: 'Duplicate player', role: 'Support' },
  ];

  const ordered = orderPlayersByDraftRole(players);
  assert.deepEqual(ordered.map(({ playerId }) => playerId), [
    'top', 'jungle', 'mid', 'adc', 'duplicate-adc',
  ]);
  assert.deepEqual(ordered.map(({ role }) => role), ['Top', 'Jungle', 'Mid', 'Bot', 'Support']);
  assert.equal(new Set(ordered.map(({ role }) => role)).size, 5);
});

test('team player ordering keeps unassigned players after known roles without assigning a lane', () => {
  const players = [
    { playerId: 'unknown', role: 'Unassigned' },
    { playerId: 'support', role: 'Support' },
    { playerId: 'adc', role: 'ADC' },
    { playerId: 'top', role: 'Top' },
    { playerId: 'mid', role: 'Mid' },
    { playerId: 'jungle', role: 'Jungle' },
  ];

  assert.deepEqual(orderPlayersByDraftRole(players).map(({ playerId }) => playerId), [
    'top', 'jungle', 'mid', 'adc', 'support', 'unknown',
  ]);
  assert.equal(orderPlayersByDraftRole(players.slice(0, 3)).at(-1)?.role, 'Unassigned');
});

test('explicit roster roles take precedence over champion role metadata', () => {
  const [player] = orderPlayersByDraftRole([{
    playerId: 'player-1',
    role: 'Bot',
    roleCandidates: ['Top', 'Mid', 'Bot'],
  }]);
  assert.equal(player.role, 'Bot');
  assert.equal(player.roleSource, 'recorded');
});

test('player identity and role assignment state are scoped to each team independently', () => {
  const blue = orderPlayersByDraftRole([{ playerId: 'shared', name: 'Blue', role: 'Top' }]);
  const red = orderPlayersByDraftRole([{ playerId: 'shared', name: 'Red', role: 'Support' }]);
  assert.deepEqual([blue[0]?.name, blue[0]?.role], ['Blue', 'Top']);
  assert.deepEqual([red[0]?.name, red[0]?.role], ['Red', 'Support']);
});

test('selected team roster refuses duplicate role collisions rather than presenting a false five-lane lineup', () => {
  const lineup = {
    blue: ['Top', 'Jungle', 'Mid', 'Bot', 'ADC'].map((role, index) => ({
      championId: 99,
      playerId: `blue-player-${index}`,
      playerName: `Blue Player ${index}`,
      role,
    })),
    red: [],
  };
  assert.deepEqual(createSelectedTeam(game(1), lineup, 'blue').players, []);
});

test('selected team role resolution uses champion metadata to assign a duplicate lane to its valid flex role', () => {
  const lineup = {
    blue: ['Top', 'Jungle', 'Mid', 'Bot', 'Bot'].map((role, index) => ({
      championId: index + 1,
      playerId: `blue-player-${index}`,
      playerName: `Blue Player ${index}`,
      role,
    })),
    red: [],
  };
  const metadataRoles = new Map([[1, ['Top']], [2, ['Jungle']], [3, ['Mid']], [4, ['Bot']], [5, ['Bot', 'Support']]]);
  const team = createSelectedTeam(game(1), lineup, 'blue', undefined, metadataRoles);
  assert.deepEqual(team.players.map(({ role }) => role), ['Top', 'Jungle', 'Mid', 'Bot', 'Support']);
});

test('GRID game navigation is ordered by game number and scoped to the selected series', () => {
  const games = [game(3), game(1), game(2), game(1, 'blue', 'series-2')];
  const grouped = groupGridGamesBySeries(games);
  assert.deepEqual(grouped.get('series-1').map(({ gameNumber }) => gameNumber), [1, 2, 3]);
  assert.deepEqual(grouped.get('series-2').map(({ gameNumber }) => gameNumber), [1]);
});

test('series search matches real game patch and sorts newest series first without mutating input', () => {
  const series = [
    { seriesId: 'older', event: 'Regional', stage: 'Final', scheduledStart: '2025-01-01', teams: 'Alpha vs Beta', file: '' },
    { seriesId: 'newer', event: 'International', stage: 'Final', scheduledStart: '2026-01-01', teams: 'Gamma vs Delta', file: '' },
  ];
  const games = [game(1, 'blue', 'older'), { ...game(1, 'blue', 'newer'), patch: '16.4' }];
  const gamesBySeries = groupGridGamesBySeries(games);
  assert.deepEqual(filterGridSeries(series, gamesBySeries, '16.4').map(({ seriesId }) => seriesId), ['newer']);
  assert.deepEqual(filterGridSeries(series, gamesBySeries, '').map(({ seriesId }) => seriesId), ['newer', 'older']);
  assert.deepEqual(series.map(({ seriesId }) => seriesId), ['older', 'newer']);
});