import assert from 'node:assert/strict';
import test from 'node:test';
import { buildRosterIntelligence } from './rosterResolver.ts';

const game = (gameId, seriesId, startedAt, gameNumber = 1, winnerTeamId = 'team-a') => ({
  gameId,
  seriesId,
  startedAt,
  gameNumber,
  finished: true,
  winnerTeamId,
});

const row = (teamId, gameId, playerId, championId, role, playerName = playerId) => ({
  teamId,
  gameId,
  playerId,
  playerName,
  championId,
  role,
});

function five(teamId, gameId, topId, championOffset = 0) {
  return [
    row(teamId, gameId, topId, 10 + championOffset, 'Top'),
    row(teamId, gameId, 'jungle', 20 + championOffset, 'Jungle'),
    row(teamId, gameId, 'mid', 30 + championOffset, 'Mid'),
    row(teamId, gameId, 'bot', 40 + championOffset, 'ADC'),
    row(teamId, gameId, 'support', 50 + championOffset, 'Support'),
  ];
}

test('active five comes from the latest completed game and is returned in lane order', () => {
  const games = [
    game('old', 'series-old', '2026-01-01T00:00:00Z'),
    game('latest', 'series-latest', '2026-02-01T00:00:00Z'),
  ];
  const rows = [
    ...five('team-a', 'old', 'old-top'),
    ...five('team-a', 'latest', 'new-top', 1).reverse(),
  ];

  const result = buildRosterIntelligence(rows, games);
  const team = result.teams['team-a'];
  assert.equal(team.activeRosterGameId, 'latest');
  assert.equal(team.activeStarterCount, 5);
  assert.deepEqual(team.activeRoster.map(({ role }) => role), ['Top', 'Jungle', 'Mid', 'Bot', 'Support']);
  assert.deepEqual(team.activeRoster.map(({ playerId }) => playerId), ['new-top', 'jungle', 'mid', 'bot', 'support']);
});

test('active roles fall back to verified player lanes when roster rows carry no role', () => {
  const games = [game('latest', 'series-latest', '2026-02-01T00:00:00Z')];
  const blankRow = (playerId, championId) => row('team-a', 'latest', playerId, championId, '');
  const rows = [
    blankRow('curty', 10),
    blankRow('yampi', 20),
    blankRow('fu', 30),
    row('team-a', 'latest', 'bot', 40, 'Bot'),
    blankRow('sup-flex', 50),
    blankRow('sup-second', 60),
  ];
  const playerLanes = new Map([
    ['curty', 'Top'],
    ['yampi', 'Jungle'],
    ['fu', 'Mid'],
    ['bot', 'Support'],
    ['sup-flex', 'Support'],
    ['sup-second', 'Support'],
  ]);

  const result = buildRosterIntelligence(rows, games, new Map(), playerLanes);
  const roster = result.teams['team-a'].activeRoster;
  assert.deepEqual(roster.map(({ playerId }) => playerId), ['curty', 'yampi', 'fu', 'bot', 'sup-flex', 'sup-second']);
  assert.deepEqual(roster.map(({ role }) => role), ['Top', 'Jungle', 'Mid', 'Bot', 'Support', null], 'explicit row role wins; verified lanes fill the rest; a duplicate fallback lane stays unassigned');
});

test('active player history carries picks across teams and reports current/prior-team tenure', () => {
  const games = [
    game('prior-1', 'series-prior-1', '2025-11-01T00:00:00Z', 1, 'team-b'),
    game('prior-2', 'series-prior-2', '2025-12-01T00:00:00Z', 1, 'team-b'),
    game('current-1', 'series-current-1', '2026-01-01T00:00:00Z'),
  ];
  const rows = [
    ...five('team-b', 'prior-1', 'new-top'),
    ...five('team-b', 'prior-2', 'new-top', 1),
    ...five('team-a', 'current-1', 'new-top', 2),
  ];

  const result = buildRosterIntelligence(rows, games);
  const player = result.playersById['new-top'];
  assert.equal(player.currentTeamId, 'team-a');
  assert.equal(player.currentTeamGames, 1);
  assert.equal(player.priorTeamGames, 2);
  assert.equal(player.recentAcquisition, true);
  assert.equal(player.championPicks[10], 1);
  assert.equal(player.priorTeamChampionPicks[10], 1);
  assert.equal(player.currentTeamChampionPicks[12], 1);

  const team = result.teams['team-a'];
  assert.equal(team.activeRoster[0].playerId, 'new-top');
  assert.equal(team.activeRoster[0].currentTeamGames, 1);
  assert.equal(team.activeRoster[0].priorTeamGames, 2);
});

test('a returning player starts a new current-team stint after an intervening transfer', () => {
  const games = [
    game('first-a', 'series-first-a', '2025-01-01T00:00:00Z', 1, 'team-a'),
    game('middle-b', 'series-middle-b', '2025-06-01T00:00:00Z', 1, 'team-b'),
    game('return-a', 'series-return-a', '2026-01-01T00:00:00Z', 1, 'team-a'),
  ];
  const rows = [
    row('team-a', 'first-a', 'returning-player', 10, 'Top'),
    row('team-b', 'middle-b', 'returning-player', 20, 'Mid'),
    row('team-a', 'return-a', 'returning-player', 30, 'Top'),
  ];
  const player = buildRosterIntelligence(rows, games).playersById['returning-player'];

  assert.equal(player.currentTeamId, 'team-a');
  assert.equal(player.currentTeamGames, 1);
  assert.equal(player.priorTeamGames, 2);
  assert.deepEqual(player.currentTeamChampionPicks, { 30: 1 });
  assert.deepEqual(player.priorTeamChampionPicks, { 10: 1, 20: 1 });
  assert.equal(player.recentAcquisition, true);
});

test('historical lineups are classified against active starters with continuity weights', () => {
  const games = [
    game('prior-top-1', 'series-prior-1', '2025-08-01T00:00:00Z', 1, 'team-b'),
    game('prior-top-2', 'series-prior-2', '2025-09-01T00:00:00Z', 1, 'team-b'),
    game('prior-lineup', 'series-1', '2025-11-01T00:00:00Z'),
    game('partial-lineup', 'series-2', '2025-12-01T00:00:00Z'),
    game('current-lineup', 'series-3', '2026-01-01T00:00:00Z'),
  ];
  const rows = [
    row('team-b', 'prior-top-1', 'new-top', 9, 'Top'),
    row('team-b', 'prior-top-2', 'new-top', 9, 'Top'),
    row('team-a', 'prior-lineup', 'old-top', 1, 'Top'),
    row('team-a', 'prior-lineup', 'old-jungle', 2, 'Jungle'),
    row('team-a', 'prior-lineup', 'old-mid', 3, 'Mid'),
    row('team-a', 'prior-lineup', 'old-bot', 4, 'Bot'),
    row('team-a', 'prior-lineup', 'old-support', 5, 'Support'),
    ...five('team-a', 'partial-lineup', 'new-top', 1).filter(({ playerId }) => playerId !== 'support'),
    ...five('team-a', 'current-lineup', 'new-top', 2),
  ];

  const team = buildRosterIntelligence(rows, games).teams['team-a'];
  const byGame = Object.fromEntries(team.gameContinuity.map((entry) => [entry.gameId, entry]));
  assert.deepEqual(
    [byGame['current-lineup'].classification, byGame['current-lineup'].weight],
    ['CURRENT_LINEUP', 1],
  );
  assert.deepEqual(
    [byGame['partial-lineup'].classification, byGame['partial-lineup'].weight],
    ['PARTIAL_LINEUP', 0.6],
  );
  assert.deepEqual(
    [byGame['prior-lineup'].classification, byGame['prior-lineup'].weight],
    ['PRIOR_ROSTER', 0.2],
  );
  assert.equal(team.weightedGames, 1.8);
  assert.equal(team.continuityBadge, 'Roster Update: Top · 2G with team + 2G prior');
});

test('incomplete roster history stays explicitly incomplete instead of filling unknown roles', () => {
  const result = buildRosterIntelligence(
    [row('team-a', 'game-1', 'p1', 1, 'Top'), row('team-a', 'game-1', 'p2', 2, '')],
    [game('game-1', 'series-1', '2026-01-01T00:00:00Z')],
  );

  assert.equal(result.teams['team-a'].activeStarterCount, 2);
  assert.equal(result.teams['team-a'].activeRoster[1].role, null);
  assert.match(result.teams['team-a'].continuityBadge, /2\/5 active starters/);
});

test('uses normalized nickname fallback only when player.id is absent while keeping player.id primary', () => {
  const games = [
    game('g1', 's1', '2026-01-01T00:00:00Z'),
    game('g2', 's2', '2026-01-02T00:00:00Z'),
  ];
  const rows = [
    { teamId: 'team-a', gameId: 'g1', playerId: 'grid-p1', playerName: 'Chovy', championId: 10, role: 'Mid' },
    { teamId: 'team-a', gameId: 'g2', playerId: '', playerName: 'chovy', championId: 11, role: 'Mid' },
    { teamId: 'team-a', gameId: 'g2', playerName: 'Oner', championId: 20, role: 'Jungle' },
  ];
  const result = buildRosterIntelligence(rows, games);
  assert.equal(result.playersById['grid-p1'].gamesPlayed, 2);
  assert.deepEqual(result.playersById['grid-p1'].championPicks, { 10: 1, 11: 1 });
  assert.equal(result.playersById['name:oner'].gamesPlayed, 1);
  assert.deepEqual(result.playersById['name:oner'].championPicks, { 20: 1 });
});