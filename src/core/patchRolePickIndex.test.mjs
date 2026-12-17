import assert from 'node:assert/strict';
import test from 'node:test';
import {
  indexPatchRolePicksFromRosterRows,
  resolveUnambiguousPlayerRole,
} from './patchRolePickIndex.ts';

function makeGame(gameId, patch, event = 'LCK 2026', hasExactPickOrder = true) {
  return {
    gameId,
    seriesId: `series-${gameId}`,
    gameNumber: 1,
    patch,
    event,
    team1Id: 'blue-team',
    team2Id: 'red-team',
    hasExactPickOrder,
    actions: [
      { sequenceNumber: 1, teamId: 'blue-team', side: 'blue', type: 'pick', championId: 1 },
      { sequenceNumber: 2, teamId: 'red-team', side: 'red', type: 'pick', championId: 2 },
    ],
  };
}

test('role index joins observed champion picks only for exact-order modern Tier 1 games', () => {
  const eligibleGame = makeGame('eligible', '26.9');
  delete eligibleGame.team1Id;
  delete eligibleGame.team2Id;
  const games = [
    eligibleGame,
    makeGame('tier2', '26.9', 'HLL 2026'),
    makeGame('inexact', '26.9', 'LCK 2026', false),
    makeGame('future', '27.1'),
    makeGame('pre-modern', '14.24', 'LCK 2024'),
  ];
  const rows = [
    { title: 'lol', game_id: 'eligible', team_id: 'blue-team', character_id: 'grid-1', participation_status: 'active', role: 'MID' },
    { title: 'lol', game_id: 'eligible', team_id: 'red-team', character_id: 'grid-2', participation_status: 'active', role: 'BOT' },
    { title: 'lol', game_id: 'eligible', team_id: 'blue-team', character_id: 'grid-1', participation_status: 'active', role: 'MID' },
    { title: 'lol', game_id: 'tier2', team_id: 'blue-team', character_id: 'grid-1', role: 'TOP' },
    { title: 'lol', game_id: 'inexact', team_id: 'blue-team', character_id: 'grid-1', role: 'TOP' },
    { title: 'lol', game_id: 'future', team_id: 'blue-team', character_id: 'grid-1', role: 'TOP' },
    { title: 'lol', game_id: 'pre-modern', team_id: 'blue-team', character_id: 'grid-1', role: 'TOP' },
    { title: 'lol', game_id: 'eligible', team_id: 'blue-team', character_id: 'grid-1', participation_status: 'inactive', role: 'TOP' },
    { title: 'lol', game_id: 'eligible', team_id: 'wrong-team', character_id: 'grid-1', role: 'TOP' },
    { title: 'lol', game_id: 'eligible', team_id: 'blue-team', character_id: 'not-mapped', role: 'TOP' },
    { title: 'lol', game_id: 'eligible', team_id: 'blue-team', character_id: 'grid-3', role: 'TOP' },
  ];

  const rolePicks = indexPatchRolePicksFromRosterRows(rows, games, new Map([
    ['grid-1', 1], ['grid-2', 2], ['grid-3', 3],
  ]));

  assert.deepEqual(rolePicks, [
    { gameId: 'eligible', teamId: 'blue-team', championId: 1, role: 'Mid' },
    { gameId: 'eligible', teamId: 'red-team', championId: 2, role: 'Bot' },
  ]);
});

test('ambiguous roles for one picked champion-game occurrence are omitted', () => {
  const game = makeGame('ambiguous', '26.10');
  const rolePicks = indexPatchRolePicksFromRosterRows([
    { game_id: 'ambiguous', team_id: 'blue-team', character_id: 'grid-1', role: 'TOP' },
    { game_id: 'ambiguous', team_id: 'blue-team', character_id: 'grid-1', role: 'JUNGLE' },
  ], [game], new Map([['grid-1', 1]]));

  assert.deepEqual(rolePicks, []);
});

test('player-role fallback matches profile-first and unambiguous-manual precedence', () => {
  assert.equal(resolveUnambiguousPlayerRole(['mid']), 'Mid');
  assert.equal(resolveUnambiguousPlayerRole(['mid', 'support'], ['jungle']), 'Jungle');
  assert.equal(resolveUnambiguousPlayerRole(['mid', 'support'], ['jungle', 'top']), null);
});