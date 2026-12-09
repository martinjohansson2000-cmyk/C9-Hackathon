import assert from 'node:assert/strict';
import test from 'node:test';
import { useDraftStore } from './useDraftStore.ts';
import { TEAMS } from '../data/teams.ts';

const championIds = Array.from({ length: 30 }, (_, index) => index + 1);

function resetStore() {
  useDraftStore.getState().reset();
  useDraftStore.setState({ seriesLength: 1, firstPickSide: 'blue', coachingSide: 'blue' });
}

test('draft store validates setup and starts a series with its first game active', () => {
  resetStore();
  const store = useDraftStore.getState();
  const [blueTeam, redTeam] = TEAMS;
  assert.equal(store.blueTeam, null);
  assert.equal(store.redTeam, null);
  assert.equal(store.start(championIds), false);
  store.setTeam('blue', blueTeam);
  store.setTeam('red', blueTeam);
  assert.equal(store.start(championIds), false);
  store.setTeam('red', redTeam);
  assert.equal(store.start([]), false);
  assert.equal(useDraftStore.getState().series, null);

  assert.equal(store.start(championIds), true);
  const series = useDraftStore.getState().series;
  assert.equal(series?.length, 1);
  assert.equal(series?.[0].status, 'drafting');
  assert.equal(series?.[0].firstPickSide, 'blue');
});

test('draft store applies validated actions and undo restores the prior board', () => {
  resetStore();
  const store = useDraftStore.getState();
  store.setTeam('blue', TEAMS[0]);
  store.setTeam('red', TEAMS[1]);
  assert.equal(store.start(championIds), true);
  assert.equal(store.applyAction('ban', 1, championIds), true);
  assert.equal(useDraftStore.getState().series?.[0].bans.blue.includes(1), true);
  assert.equal(useDraftStore.getState().series?.[0].history.length, 1);

  assert.equal(useDraftStore.getState().undo(), true);
  assert.equal(useDraftStore.getState().series?.[0].bans.blue.length, 0);
  assert.equal(useDraftStore.getState().series?.[0].history.length, 0);
});

test('draft store selects only started games and reset preserves setup preferences', () => {
  resetStore();
  useDraftStore.getState().setSeriesLength(3);
  useDraftStore.getState().setFirstPickSide('red');
  useDraftStore.getState().setTeam('blue', TEAMS[0]);
  useDraftStore.getState().setTeam('red', TEAMS[1]);
  assert.equal(useDraftStore.getState().start(championIds), true);

  useDraftStore.getState().chooseGame(1);
  assert.equal(useDraftStore.getState().activeGameIndex, 0);

  useDraftStore.getState().applyAction('ban', 1, championIds);
  useDraftStore.getState().chooseGame(1);
  assert.equal(useDraftStore.getState().activeGameIndex, 0);
  useDraftStore.getState().reset();
  assert.equal(useDraftStore.getState().series, null);
  assert.equal(useDraftStore.getState().activeGameIndex, 0);
  assert.equal(useDraftStore.getState().blueTeam, null);
  assert.equal(useDraftStore.getState().redTeam, null);
  assert.equal(useDraftStore.getState().seriesLength, 3);
  assert.equal(useDraftStore.getState().firstPickSide, 'red');
});