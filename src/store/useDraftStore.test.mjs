import assert from 'node:assert/strict';
import test from 'node:test';
import { gameUrlFor, isReloadNavigation, useDraftStore } from './useDraftStore.ts';
import { TEAMS } from '../data/teams.ts';
import { getDraftSequence } from '../core/draftCore.ts';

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

test('completing a draft keeps the next game pending until it is opened with chosen first pick', () => {
  resetStore();
  useDraftStore.getState().setSeriesLength(3);
  useDraftStore.getState().setFirstPickSide('blue');
  useDraftStore.getState().setTeam('blue', TEAMS[0]);
  useDraftStore.getState().setTeam('red', TEAMS[1]);
  assert.equal(useDraftStore.getState().start(championIds), true);

  const sequence = getDraftSequence('blue');
  sequence.forEach((turn, index) => {
    assert.equal(useDraftStore.getState().applyAction(turn.type, index + 1, championIds), true, `turn ${index + 1} applies`);
  });
  let series = useDraftStore.getState().series;
  assert.equal(series?.[0].status, 'complete');
  assert.equal(series?.[1].status, 'pending', 'next game is not auto-started');
  assert.equal(useDraftStore.getState().activeGameIndex, 0);
  // Game 2 alternates to red first by default; change it back to blue before opening.
  assert.equal(series?.[1].firstPickSide, 'red');
  useDraftStore.getState().setGameFirstPickSide(1, 'blue');
  assert.equal(useDraftStore.getState().series?.[1].firstPickSide, 'blue');
  // Swap which team plays blue/red in game 2, chosen under the finished draft.
  useDraftStore.getState().setGameTeamSides(1, { blue: TEAMS[1], red: TEAMS[0] });
  assert.equal(useDraftStore.getState().series?.[1].teamSides?.blue.id, TEAMS[1].id);
  assert.equal(useDraftStore.getState().series?.[1].teamSides?.red.id, TEAMS[0].id);
  // A started game cannot have its first pick rewritten.
  useDraftStore.getState().setGameFirstPickSide(0, 'red');
  assert.equal(useDraftStore.getState().series?.[0].firstPickSide, 'blue');

  // Role assignments set on the finished draft persist on that game only.
  useDraftStore.getState().setGameRoleAssignment(1, 'blue', { Top: 11 });
  assert.equal(useDraftStore.getState().series?.[1].completedRoleAssignments, undefined, 'pending games cannot carry role assignments');
  useDraftStore.getState().setGameRoleAssignment(0, 'blue', { Top: 11, Mid: 13 });
  assert.equal(useDraftStore.getState().series?.[0].completedRoleAssignments?.blue.Top, 11);
  assert.equal(useDraftStore.getState().series?.[0].completedRoleAssignments?.blue.Mid, 13);

  // In a non-browser environment there is no window to open: the request is
  // a safe no-op and the game stays pending for the new tab to start.
  assert.equal(useDraftStore.getState().openGameInNewTab(1), false);
  assert.equal(useDraftStore.getState().series?.[1].status, 'pending');

  assert.equal(useDraftStore.getState().openGame(1, championIds), true);
  series = useDraftStore.getState().series;
  assert.equal(useDraftStore.getState().activeGameIndex, 1);
  assert.equal(series?.[1].status, 'drafting');
  assert.equal(series?.[1].firstPickSide, 'blue');
  assert.equal(series?.[1].teamSides?.blue.id, TEAMS[1].id, 'chosen team sides carry into the opened game');
  // Before the first action the current game can still be reconfigured…
  useDraftStore.getState().setGameTeamSides(1, { blue: TEAMS[0], red: TEAMS[1] });
  assert.equal(useDraftStore.getState().series?.[1].teamSides?.blue.id, TEAMS[0].id, 'team sides remain configurable before the first action');
  useDraftStore.getState().setGameTeamSides(1, { blue: TEAMS[1], red: TEAMS[0] });
  useDraftStore.getState().setGameFirstPickSide(1, 'red');
  assert.equal(useDraftStore.getState().series?.[1].firstPickSide, 'red', 'first pick remains configurable before the first action');
  useDraftStore.getState().setGameFirstPickSide(1, 'blue');
  // …and locks as soon as the draft starts.
  assert.equal(useDraftStore.getState().applyAction('ban', 1, championIds), true);
  useDraftStore.getState().setGameTeamSides(1, { blue: TEAMS[0], red: TEAMS[1] });
  assert.equal(useDraftStore.getState().series?.[1].teamSides?.blue.id, TEAMS[1].id, 'team sides lock once the first action is taken');
  useDraftStore.getState().setGameFirstPickSide(1, 'red');
  assert.equal(useDraftStore.getState().series?.[1].firstPickSide, 'blue', 'first pick locks once the first action is taken');
  useDraftStore.getState().setGameRoleAssignment(1, 'blue', { Top: 99 });
  assert.equal(useDraftStore.getState().series?.[1].completedRoleAssignments, undefined, 'drafting games cannot carry completed role assignments');
  assert.equal(useDraftStore.getState().series?.[0].completedRoleAssignments?.blue.Top, 11, 'finished-draft role assignment is retained');
  assert.equal(series?.[1].phase, 'ban', 'opened game starts fresh at the ban phase, not on the previous draft');
  assert.deepEqual(series?.[1].picks, { blue: [], red: [] });
  assert.equal(series?.[1].history.length, 0);
  const gameOnePicks = [...(series?.[0].picks.blue ?? []), ...(series?.[0].picks.red ?? [])].map((pick) => pick.championId);
  assert.equal(gameOnePicks.length, 10);
  for (const championId of gameOnePicks) {
    assert.equal(series?.[1].fearlessPool?.includes(championId), false, `champion ${championId} locked from game 1 stays unavailable`);
  }
  // Switching back to the completed game preserves its record.
  useDraftStore.getState().chooseGame(0);
  assert.equal(useDraftStore.getState().activeGameIndex, 0);
  assert.equal(useDraftStore.getState().series?.[0].status, 'complete');
});

test('only reload navigations count as refreshes that reset persisted teams', () => {
  assert.equal(isReloadNavigation([{ type: 'reload' }]), true);
  assert.equal(isReloadNavigation([{ type: 'navigate' }]), false);
  assert.equal(isReloadNavigation([{ type: 'back_forward' }]), false);
  assert.equal(isReloadNavigation([]), false);
  assert.equal(isReloadNavigation(undefined), false);
  assert.equal(isReloadNavigation(null), false);
});

test('each series game gets a distinct URL', () => {
  assert.equal(gameUrlFor('http://localhost:5173/?foo=bar', 1), 'http://localhost:5173/?foo=bar&game=1');
  assert.equal(gameUrlFor('http://localhost:5173/?game=1', 2), 'http://localhost:5173/?game=2');
  assert.notEqual(gameUrlFor('http://localhost:5173/', 2), gameUrlFor('http://localhost:5173/', 3));
});

test('a five-game series opens each next game in turn with prior picks locked', () => {
  resetStore();
  const pool = Array.from({ length: 200 }, (_, index) => index + 1);
  useDraftStore.getState().setSeriesLength(5);
  useDraftStore.getState().setFirstPickSide('blue');
  useDraftStore.getState().setTeam('blue', TEAMS[0]);
  useDraftStore.getState().setTeam('red', TEAMS[1]);
  assert.equal(useDraftStore.getState().start(pool), true);
  assert.equal(useDraftStore.getState().series?.length, 5);

  let nextChampionId = 1;
  const completeCurrentGame = () => {
    const active = useDraftStore.getState().series?.[useDraftStore.getState().activeGameIndex];
    assert.ok(active);
    for (const turn of getDraftSequence(active.firstPickSide)) {
      assert.equal(useDraftStore.getState().applyAction(turn.type, nextChampionId, pool), true);
      nextChampionId += 1;
    }
    assert.equal(useDraftStore.getState().series?.[active.index].status, 'complete');
  };

  for (let gameIndex = 0; gameIndex < 4; gameIndex += 1) {
    completeCurrentGame();
    const state = useDraftStore.getState();
    assert.equal(state.series?.[gameIndex + 1].status, 'pending', `game ${gameIndex + 2} stays pending until opened`);
    state.chooseGame(gameIndex + 1);
    assert.equal(useDraftStore.getState().activeGameIndex, gameIndex, 'pending next game cannot be selected directly');
    assert.equal(useDraftStore.getState().openGame(gameIndex + 1, pool), true);
    const opened = useDraftStore.getState().series?.[gameIndex + 1];
    assert.equal(opened?.status, 'drafting');
    assert.equal(opened?.phase, 'ban', 'opened game starts fresh');
    assert.deepEqual(opened?.picks, { blue: [], red: [] });
    assert.equal(opened?.history.length, 0);
  }

  const finalState = useDraftStore.getState();
  assert.equal(finalState.activeGameIndex, 4);
  assert.equal(finalState.series?.[4].gameNumber, 5);
  assert.equal(finalState.series?.[4].status, 'drafting');
  finalState.chooseGame(0);
  assert.equal(useDraftStore.getState().activeGameIndex, 0, 'switching back to game 1 works in the same tab');
  assert.equal(useDraftStore.getState().series?.[0].status, 'complete');
  useDraftStore.getState().chooseGame(4);
  assert.equal(useDraftStore.getState().activeGameIndex, 4, 'switching forward to game 5 works in the same tab');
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