import assert from 'node:assert/strict';
import test from 'node:test';
import { DraftStateService } from './DraftStateService.ts';
import { getDraftSequence } from './DraftOrder.ts';
import { replaySeries } from '../../scripts/draftLabState.mjs';

const catalog = Object.fromEntries(Array.from({length: 40}, (_, index) => [index + 1, {roles: ['Mid']} ]));

function playThrough(firstSide, gameNumber, blue, red, championOffset) {
  const service = new DraftStateService(gameNumber);
  service.setFirstSide(firstSide);
  assert.equal(service.startDraft(), true);
  for (const [index, turn] of getDraftSequence(firstSide).entries()) {
    assert.equal(service.getState().side, turn.side);
    const champion = championOffset + index + 1;
    assert.equal(turn.type === 'ban' ? service.banChampion(champion) : service.pickChampion(champion), true);
    if (index === 0) {
      assert.equal(service.undo(), true);
      assert.equal(service.redo(), true);
    }
  }
  return service.getState().history.map(action => ({
    side: action.side,
    kind: action.type,
    team: action.side === 'blue' ? blue : red,
    champion: action.championId,
  }));
}

test('app and offline replay share every acting team and action for both priority sides', () => {
  for (const firstSide of ['blue', 'red']) {
    const actions = playThrough(firstSide, 1, 'A', 'B', 0);
    const game = {series_id: `first-${firstSide}`, game_number: 1, blue: 'A', red: 'B', actions,
      players: {A: [], B: []}, date: '2025-01-01', patch: 'test'};
    const {entries: [replayed]} = replaySeries([game], catalog, {});

    assert.deepEqual(replayed.rows.map(row => [row.side, row.action_type, row.acting_team_id, row.first_pick]),
      getDraftSequence(firstSide).map(turn => [turn.side, turn.type, turn.side === 'blue' ? 'A' : 'B', turn.first]));
  }
});

test('first-selection choice survives series game changes and reset', () => {
  const service = new DraftStateService();
  service.setFirstSide('red');
  service.setGameNumber(2);
  assert.equal(service.getState().firstSide, 'red');
  assert.equal(service.startDraft(), true);
  assert.equal(service.getState().side, 'red');
  assert.equal(service.banChampion(1), true);
  service.reset();
  assert.equal(service.getState().firstSide, 'red');
  service.setGameNumber(3);
  assert.equal(service.getState().firstSide, 'red');
});

test('priority follows the selected team through a side swap and Fearless locks remain legal', () => {
  const firstGame = playThrough('blue', 1, 'A', 'B', 0);
  const secondGame = playThrough('red', 2, 'B', 'A', 20);
  const game1 = {series_id: 'series', game_number: 1, blue: 'A', red: 'B', actions: firstGame, players: {A: [], B: []}};
  const game2 = {series_id: 'series', game_number: 2, blue: 'B', red: 'A', actions: secondGame, players: {A: [], B: []}};
  const {entries} = replaySeries([game1, game2], catalog, {series: 'fearless'});

  assert.equal(entries.length, 2);
  assert.equal(entries[0].rows[6].acting_team_id, 'A');
  assert.equal(entries[1].rows[0].acting_team_id, 'A');
  assert.equal(entries[1].rows[0].unavailable_champs.length, 10);
  assert.ok(entries[1].rows.every(row => !row.unavailable_champs.includes(row.champion_id)));
});