import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPatchMatchupMatrix,
  buildPatchMetaByChampion,
  comparePatchChronology,
  CURRENT_LIVE_PATCH,
  formatPatchLabel,
  isCurrentLivePatch,
  parsePatchKey,
} from './patchMeta.ts';

function game(gameId, patch, winnerTeamId, picks, bans = []) {
  let pickSlot = 0;
  const actions = [
    ...picks.map(([side, teamId, championId]) => ({ side, teamId, championId, type: 'pick', pickSlot: ++pickSlot })),
    ...bans.map(([side, teamId, championId]) => ({ side, teamId, championId, type: 'ban' })),
  ];
  return { gameId, seriesId: `series-${gameId}`, gameNumber: 1, patch, winnerTeamId, actions };
}

test('normalizes legacy season patches and year-format patches to one canonical label', () => {
  assert.deepEqual(parsePatchKey('15.17'), { year: 2025, patch: 17 });
  assert.deepEqual(parsePatchKey('16.17'), { year: 2026, patch: 17 });
  assert.deepEqual(parsePatchKey('26.24'), parsePatchKey('16.24'));
  assert.equal(formatPatchLabel('15.17'), '25.17');
  assert.equal(formatPatchLabel('16.17'), '26.17');
  assert.equal(formatPatchLabel('26.24'), '26.24');
  assert.equal(formatPatchLabel('16.1'), '26.1');
  assert.equal(formatPatchLabel('not-a-patch'), 'not-a-patch');
  assert.ok(comparePatchChronology('16.3', '15.24') > 0);
  assert.ok(comparePatchChronology('26.2', '16.10') < 0);
  assert.equal(comparePatchChronology('16.24', '26.24'), 0);
  assert.equal(CURRENT_LIVE_PATCH, '26.24');
  assert.equal(isCurrentLivePatch('26.24'), true);
  assert.equal(isCurrentLivePatch('16.24'), true, 'legacy season format of the live patch still identifies as current');
  assert.equal(isCurrentLivePatch('16.17'), false, 'historical patches are not mislabeled as the live patch');
  assert.equal(isCurrentLivePatch('15.17'), false);
});

test('aggregates patch-wide picks, bans, pick slots, outcomes, and strength labels', () => {
  const games = [
    ...Array.from({ length: 7 }, (_, index) => game(`power-${index}`, '16.2', index < 4 ? 'blue' : 'red', [['blue', 'blue', 1], ['red', 'red', 2]])),
    ...Array.from({ length: 7 }, (_, index) => game(`staple-${index}`, '16.2', index < 3 ? 'blue' : 'red', [['blue', 'blue', 4], ['red', 'red', 5]])),
    game('ban-1', '16.2', 'blue', [['blue', 'blue', 8], ['red', 'red', 9]], [['blue', 'blue', 10]]),
  ];
  const result = buildPatchMetaByChampion(games, ['16.2'], { minimumPatchGames: 2, leagues: ['LPL', 'LCK', 'LEC'] });
  assert.equal(result.patchGamesTotal, 15);
  assert.equal(result.patchWindow, 'Patch 26.2');
  assert.deepEqual(result.leagues, ['LCK', 'LEC', 'LPL']);
  assert.equal(result.cohortLabel, '15 indexed Patch 26.2 games across LCK/LEC/LPL');
  assert.equal(result.champions[1].patchPickCount, 7);
  assert.equal(result.champions[1].patchWins, 4);
  assert.equal(result.champions[1].patchWinRate, 4 / 7);
  assert.equal(result.champions[1].patchPresenceRate, 7 / 15);
  assert.equal(result.champions[1].patchAvgPickOrder, 1);
  assert.equal(result.champions[1].patchTierLabel, 'Patch Power Pick');
  assert.equal(result.champions[4].patchTierLabel, 'Contested Staple');
  assert.equal(result.champions[5].patchTierLabel, 'Patch Power Pick');
  assert.equal(result.champions[10].patchTierLabel, 'Pocket / Comfort Pick');
  assert.equal(result.champions[10].patchBanCount, 1);
});

test('falls back across recent patches until the minimum sample is met and tolerates missing patch tags', () => {
  const games = [game('new-1', '16.2', 'blue', [['blue', 'blue', 1], ['red', 'red', 2]])]
    .concat(Array.from({ length: 3 }, (_, index) => game(`old-${index}`, '16.1', 'red', [['blue', 'blue', 4], ['red', 'red', 2]])));
  const fallback = buildPatchMetaByChampion(games, ['16.2', '16.1'], { minimumPatchGames: 4 });
  assert.equal(fallback.activePatch, '26.2');
  assert.deepEqual(fallback.patches, ['26.2', '26.1']);
  assert.equal(fallback.patchGamesTotal, 4);
  assert.equal(fallback.usedFallback, true);
  assert.match(fallback.patchWindow, /recent-patch sample/);
  assert.equal(fallback.cohortLabel, '4 indexed Patches 26.2 + 26.1 games');

  const untagged = buildPatchMetaByChampion([game('untagged', undefined, 'blue', [['blue', 'blue', 1], ['red', 'red', 2]])], [], { minimumPatchGames: 10 });
  assert.equal(untagged.patchGamesTotal, 1);
  assert.equal(untagged.patchWindow, 'All indexed games · patch tags unavailable');
  assert.equal(untagged.champions[1].patchWinRate, 1);
});

test('honors explicit current, last-two-patches, and all-indexed cohort scopes', () => {
  const scopedGame = (gameId, patch) => game(gameId, patch, 'blue', [['blue', 'blue', 1], ['red', 'red', 2]]);
  const games = [
    ...Array.from({ length: 3 }, (_, index) => scopedGame(`cur-${index}`, '16.3')),
    ...Array.from({ length: 2 }, (_, index) => scopedGame(`prev-${index}`, '16.2')),
    scopedGame('old-0', '16.1'),
  ];
  const current = buildPatchMetaByChampion(games, ['16.3', '16.2', '16.1'], { scope: 'current' });
  assert.deepEqual(current.patches, ['26.3']);
  assert.equal(current.patchGamesTotal, 3);
  assert.equal(current.cohortLabel, '3 indexed Patch 26.3 games');

  const lastTwo = buildPatchMetaByChampion(games, ['16.3', '16.2', '16.1'], { scope: 'last-two' });
  assert.deepEqual(lastTwo.patches, ['26.3', '26.2']);
  assert.equal(lastTwo.patchGamesTotal, 5);

  const all = buildPatchMetaByChampion(games, ['16.3', '16.2', '16.1'], { scope: 'all' });
  assert.deepEqual(all.patches, ['26.3', '26.2', '26.1']);
  assert.equal(all.patchGamesTotal, 6);
  assert.match(all.patchWindow, /All indexed patches \(3\)/);
});

test('does not turn missing winner metadata into losses or fabricate finite win rates', () => {
  const result = buildPatchMetaByChampion([game('missing', '16.2', undefined, [['blue', 'blue', 1], ['red', 'red', 2]])], ['16.2']);
  assert.equal(result.champions[1].patchPickCount, 1);
  assert.equal(result.champions[1].patchOutcomePicks, 0);
  assert.equal(result.champions[1].patchWinRate, null);
  assert.ok(Number.isFinite(result.champions[1].patchPresenceRate));
  assert.equal(result.champions[1].patchTierLabel, 'High Presence · WR unavailable');
});

test('builds directional overall and explicitly-role-matched matchup evidence from indexed games', () => {
  const games = [
    game('g1', '16.2', 'blue-team', [['blue', 'blue-team', 1], ['red', 'red-team', 2]]),
    game('g2', '16.1', 'red-team', [['blue', 'blue-team', 1], ['red', 'red-team', 2]]),
  ];
  const rolePicks = games.flatMap((entry) => [
    { gameId: entry.gameId, teamId: 'blue-team', championId: 1, role: 'Top' },
    { gameId: entry.gameId, teamId: 'red-team', championId: 2, role: 'TOP' },
  ]);
  const matrix = buildPatchMatchupMatrix(games, rolePicks);
  assert.deepEqual(matrix.overall['1:2'], {
    championId: 1, opponentChampionId: 2, gamesAgainst: 2, outcomeGames: 2,
    championWins: 1, opponentWins: 1, championWinRate: 0.5, opponentWinRate: 0.5,
  });
  assert.equal(matrix.sameRole['Top:1:2'].gamesAgainst, 2);
  assert.equal(matrix.sameRole['Top:1:2'].championWins, 1);
  assert.equal(matrix.sameRole['Top:2:1'].championWins, 1);
  const noRoleEvidence = buildPatchMatchupMatrix(games);
  assert.equal(Object.keys(noRoleEvidence.sameRole).length, 0);

  const collidedRoles = buildPatchMatchupMatrix(games, [
    ...rolePicks,
    { gameId: 'g1', teamId: 'blue-team', championId: 3, role: 'Top' },
  ]);
  assert.equal(collidedRoles.sameRole['Top:1:2'].gamesAgainst, 1, 'the ambiguous game is excluded while the unique game remains');
});