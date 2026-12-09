import assert from 'node:assert/strict';
import test from 'node:test';
import { DraftStateService } from './DraftStateService.ts';

test('requires an explicit start before draft actions are accepted', () => {
  const service = new DraftStateService();

  assert.equal(service.getState().phase, 'setup');
  assert.equal(service.banChampion(1), false);
  assert.equal(service.startDraft(), true);
  assert.equal(service.getState().phase, 'ban');
});

test('coaching perspective can change during a draft without changing the active turn', () => {
  const service = new DraftStateService();
  service.startDraft();
  service.banChampion(1);
  const before = service.getState();

  service.setUserSide('red');

  const after = service.getState();
  assert.equal(after.userSide, 'red');
  assert.equal(after.side, before.side);
  assert.equal(after.phase, before.phase);
  assert.deepEqual(after.history, before.history);
  assert.deepEqual(after.bans, before.bans);
});

test('does not mutate the reducer input when applying a draft action', () => {
  const service = new DraftStateService();
  service.startDraft();
  const reducerInput = service.getState();
  service.setState(reducerInput);

  assert.equal(service.banChampion(1), true);
  assert.deepEqual(reducerInput.bans.blue, []);
  assert.deepEqual(reducerInput.history, []);
  assert.equal(service.getState().history.length, 1);
});

test('follows interleaved ban and pick phases in legal side order', () => {
  const service = new DraftStateService();
  service.startDraft();

  for (let championId = 1; championId <= 6; championId += 1) {
    assert.equal(service.banChampion(championId), true);
  }
  assert.equal(service.getState().phase, 'pick');

  for (let championId = 11; championId <= 15; championId += 1) {
    assert.equal(service.pickChampion(championId), true);
  }
  assert.equal(service.getState().phase, 'pick');
  assert.equal(service.getState().side, 'red');
  assert.equal(service.pickChampion(16), true);
  assert.equal(service.getState().phase, 'ban');
  assert.equal(service.getState().side, 'red');

  for (let championId = 21; championId <= 24; championId += 1) {
    assert.equal(service.banChampion(championId), true);
  }
  assert.equal(service.getState().phase, 'pick');

  for (let championId = 31; championId <= 34; championId += 1) {
    assert.equal(service.pickChampion(championId), true);
  }

  const state = service.getState();
  assert.equal(state.phase, 'complete');
  assert.equal(state.picks.blue.length, 5);
  assert.equal(state.picks.red.length, 5);
  assert.deepEqual(state.history.map(({ side }) => side), [
    'blue', 'red', 'blue', 'red', 'blue', 'red',
    'blue', 'red', 'red', 'blue', 'blue', 'red',
    'red', 'blue', 'red', 'blue',
    'red', 'blue', 'blue', 'red',
  ]);
  assert.equal(service.pickChampion(21), false);
});

test('rejects wrong action types and preserves undo/redo across an interleaved phase boundary', () => {
  const service = new DraftStateService();
  service.startDraft();
  assert.equal(service.pickChampion(11), false);
  for (let championId = 1; championId <= 6; championId += 1) service.banChampion(championId);

  assert.equal(service.banChampion(11), false);
  for (let championId = 11; championId <= 15; championId += 1) service.pickChampion(championId);
  assert.equal(service.banChampion(17), false);
  service.pickChampion(16);
  assert.equal(service.banChampion(17), true);
  assert.equal(service.getState().phase, 'ban');
  assert.equal(service.getState().side, 'blue');
  assert.equal(service.pickChampion(17), false);

  assert.equal(service.undo(), true);
  assert.equal(service.getState().phase, 'ban');
  assert.equal(service.getState().side, 'red');
  assert.equal(service.redo(), true);
  assert.equal(service.getState().phase, 'ban');
  assert.equal(service.getState().side, 'blue');
  assert.equal(service.banChampion(11), false);

  for (let championId = 22; championId <= 24; championId += 1) service.banChampion(championId);
  assert.equal(service.pickChampion(25), true);
  assert.equal(service.getState().picks.red[3].championId, 25);
  assert.equal(service.pickChampion(25), false);
  assert.equal(service.undo(), true);
  assert.equal(service.getState().picks.red.length, 3);
  assert.equal(service.getState().side, 'red');
  assert.equal(service.redo(), true);
  assert.equal(service.getState().picks.red[3].championId, 25);
  assert.equal(service.getState().side, 'blue');
});

test('allows series game four and excludes earlier game picks from its available pool', async () => {
  const { fearlessDraftRules } = await import('./FearlessDraftRules.ts');
  const pool = fearlessDraftRules.getAvailableChampions(4, [[1, 2], [3, 4], [5]], [1, 2, 3, 4, 5, 6, 7]);

  assert.ok(pool.includes(6));
  assert.deepEqual(pool, [6, 7]);
  assert.ok(!pool.includes(1));
  assert.ok(!pool.includes(5));
  assert.throws(() => fearlessDraftRules.getAvailableChampions(4, [[1]], undefined), /catalog/);
  assert.equal(fearlessDraftRules.getTotalBans(4), 10);
  assert.equal(fearlessDraftRules.getTotalPicks(4), 10);
});

test('reset preserves the active Fearless pool and blocks restricted champions afterward', () => {
  const service = new DraftStateService(2);
  service.setFearlessPool([7, 8, 9]);
  service.startDraft();
  assert.equal(service.banChampion(1), false);

  service.reset();
  assert.deepEqual(service.getState().fearlessPool, [7, 8, 9]);
  assert.equal(service.startDraft(), true);
  assert.equal(service.banChampion(1), false);
  assert.equal(service.banChampion(7), true);
  assert.equal(service.banChampion(7), false);
});

test('rejects banned, already-picked and Fearless-restricted champions across pick turns', () => {
  const service = new DraftStateService();
  service.startDraft();
  service.setFearlessPool([1, 2, 3, 4, 5, 6, 7, 8]);
  for (let championId = 1; championId <= 6; championId += 1) service.banChampion(championId);

  assert.equal(service.pickChampion(1), false);
  assert.equal(service.pickChampion(9), false);
  assert.equal(service.pickChampion(7), true);
  assert.equal(service.pickChampion(7), false);
  assert.equal(service.pickChampion(8), true);
});

test('allows post-draft lane trades without changing draft history and supports undo and redo', () => {
  const service = new DraftStateService();
  service.startDraft();
  for (let championId = 1; championId <= 6; championId += 1) service.banChampion(championId);
  for (let championId = 11; championId <= 15; championId += 1) service.pickChampion(championId);
  service.pickChampion(16);
  for (let championId = 21; championId <= 24; championId += 1) service.banChampion(championId);
  for (let championId = 31; championId <= 34; championId += 1) service.pickChampion(championId);

  const original = service.getState();
  const originalHistory = original.history;
  assert.equal(original.phase, 'complete');
  assert.equal(service.swapPickSlots('blue', 0, 1), true);

  let state = service.getState();
  assert.equal(state.picks.blue.find(({ slot }) => slot === 0)?.championId, original.picks.blue.find(({ slot }) => slot === 1)?.championId);
  assert.equal(state.picks.blue.find(({ slot }) => slot === 1)?.championId, original.picks.blue.find(({ slot }) => slot === 0)?.championId);
  assert.deepEqual(state.history, originalHistory);
  assert.deepEqual(state.picks.blue.map(({ championId }) => championId), original.picks.blue.map(({ championId }) => championId));

  assert.equal(service.undo(), true);
  state = service.getState();
  assert.equal(state.picks.blue.find(({ slot }) => slot === 0)?.championId, original.picks.blue.find(({ slot }) => slot === 0)?.championId);
  assert.equal(service.redo(), true);
  assert.equal(service.getState().picks.blue.find(({ slot }) => slot === 0)?.championId, original.picks.blue.find(({ slot }) => slot === 1)?.championId);
  assert.equal(service.swapPickSlots('blue', 0, 5), false);
});