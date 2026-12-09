import assert from 'node:assert/strict';
import test from 'node:test';
import { getDraftSetupValidationError, getFearlessLockedByChampion, getPreviousGamePicks, createDraftSeries, createPendingSeriesGames, replaceSeriesGameDraft, startSeriesGame, toDraftState } from './DraftSeriesState.ts';
import { DraftStateService } from './DraftStateService.ts';
import { getDraftSequence } from '../core/draftCore.ts';

test('initializes series games with alternating first-pick sides and only Game 1 drafting', () => {
  const games = createDraftSeries(5, 'red', 'blue', Array.from({ length: 60 }, (_, index) => index + 1));

  assert.deepEqual(games.map(({ firstPickSide }) => firstPickSide), ['red', 'blue', 'red', 'blue', 'red']);
  assert.deepEqual(games.map(({ status }) => status), ['drafting', 'pending', 'pending', 'pending', 'pending']);
  assert.equal(games[0].phase, 'ban');
  assert.equal(games[0].fearlessPool?.length, 60);
});

test('setup validation blocks missing or duplicate teams and pending games wait for explicit start', () => {
  assert.equal(getDraftSetupValidationError(null, 'red-team'), 'missing-blue-team');
  assert.equal(getDraftSetupValidationError('blue-team', null), 'missing-red-team');
  assert.equal(getDraftSetupValidationError('same-team', 'same-team'), 'teams-must-differ');
  assert.equal(getDraftSetupValidationError('blue-team', 'red-team'), null);

  const pendingGames = createPendingSeriesGames(3, 'blue');
  assert.deepEqual(pendingGames.map(({ status, phase }) => [status, phase]), [
    ['pending', 'setup'],
    ['pending', 'setup'],
    ['pending', 'setup'],
  ]);
});

test('next game locks previous picks cumulatively but allows champions only banned in prior games', () => {
  const championIds = Array.from({ length: 60 }, (_, index) => index + 1);
  const games = createDraftSeries(3, 'blue', 'blue', championIds);
  const gameOne = new DraftStateService(1);
  gameOne.setState(toDraftState(games[0], 'blue'));

  getDraftSequence('blue').forEach(({ type, side }, index) => {
    const championId = index + 1;
    assert.equal(type === 'ban' ? gameOne.banChampion(championId) : gameOne.pickChampion(championId), true);
    assert.equal(gameOne.getState().history.at(-1)?.side, side);
  });

  const completedGames = replaceSeriesGameDraft(games, 0, gameOne.getState());
  assert.equal(completedGames[0].status, 'complete');
  const secondGame = startSeriesGame(completedGames[1], completedGames, championIds, 'blue');
  const pickedInGameOne = new Set([
    ...gameOne.getState().picks.blue.map(({ championId }) => championId),
    ...gameOne.getState().picks.red.map(({ championId }) => championId),
  ]);
  const bannedInGameOne = [...gameOne.getState().bans.blue, ...gameOne.getState().bans.red];

  assert.equal(secondGame.status, 'drafting');
  assert.equal(secondGame.firstPickSide, 'red');
  assert.ok(pickedInGameOne.size > 0);
  assert.ok([...pickedInGameOne].every((id) => !secondGame.fearlessPool?.includes(id)));
  assert.ok(bannedInGameOne.every((id) => secondGame.fearlessPool?.includes(id)));
  assert.deepEqual(getPreviousGamePicks(completedGames, 1), [[
    ...gameOne.getState().picks.blue.map(({ championId }) => championId),
    ...gameOne.getState().picks.red.map(({ championId }) => championId),
  ]]);
  assert.equal(getFearlessLockedByChampion(completedGames, 1).size, 10);
});

test('Fearless lock provenance reports the earliest previous game and ignores bans', () => {
  const games = createDraftSeries(3, 'blue', 'blue', Array.from({ length: 60 }, (_, index) => index + 1));
  const firstGame = {
    ...games[0],
    picks: { blue: [{ championId: 7, order: 1, slot: 0 }], red: [] },
    bans: { blue: [8], red: [] },
  };
  const secondGame = {
    ...games[1],
    picks: { blue: [{ championId: 7, order: 1, slot: 0 }], red: [{ championId: 9, order: 2, slot: 0 }] },
    bans: { blue: [], red: [10] },
  };
  const lockMap = getFearlessLockedByChampion([firstGame, secondGame], 2);

  assert.deepEqual([...lockMap], [[7, 1], [9, 2]]);
  assert.deepEqual(getPreviousGamePicks([firstGame, secondGame], 2), [[7], [7, 9]]);
  assert.equal(lockMap.has(8), false);
  assert.equal(lockMap.has(10), false);
});