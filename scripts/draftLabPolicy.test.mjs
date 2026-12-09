import assert from 'node:assert/strict';
import test from 'node:test';
import {Policy} from './draftLabPolicy.mjs';
import {openingRow} from './draftLabState.mjs';
import {scoreDraftPolicySnapshot} from '../src/core/draftCore.ts';

const catalog = Object.fromEntries(Array.from({length: 24}, (_, i) => [i + 1, {roles: ['Mid']}]));
const date = '2025-06-01';
const game = {series_id: 's1', game_number: 1, date, patch: '1', blue: 'A', red: 'B', winner: 'A',
  players: {A: [{id: 'x', champion: 9}], B: [{id: 'y', champion: 8}]}, early: {A: [3, 0, 1], B: [1, 1, 0]}};
const row = openingRow(game, catalog, [2], 'A');
const later = {...row, date: '2025-06-02'};

test('masked softmax is deterministic, normalized and does not read the label', () => {
  const p = new Policy(catalog), rank = p.rank(row);
  assert.equal(rank.length, 23);
  assert.ok(!rank.some(r => r.champion === 2));
  assert.ok(Math.abs(rank.reduce((s,r) => s+r.p, 0)-1) < 1e-12);
  assert.deepEqual(rank, p.rank({...row, champion_id: 15}));
  assert.deepEqual(rank, [...rank].sort((a,b) => b.p-a.p || a.champion-b.champion));
  assert.deepEqual(p.rank({...row, unavailable_champs: Object.keys(catalog).map(Number)}), []);
});

test('action-specific feature masks leave the other action model unchanged', () => {
  const pickAblation = new Policy(catalog, [4], 'pick');
  const banAblation = new Policy(catalog, [4], 'ban');

  assert.equal(pickAblation.featureMasks.pick[4], false);
  assert.equal(pickAblation.featureMasks.ban[4], true);
  assert.equal(banAblation.featureMasks.pick[4], true);
  assert.equal(banAblation.featureMasks.ban[4], false);
});

test('prepared feature rows preserve scores and can be shared across same-history policies', () => {
  const featureSource = new Policy(catalog);
  const cached = new Policy(catalog, [4]);
  const uncached = new Policy(catalog, [4]);
  const pickRow = {
    ...row,
    action_type: 'pick',
    step_index: 6,
    unavailable_champs: [2],
    picks: {A: [9], B: [8]},
    open_role_slots: {A: ['Mid'], B: ['Mid']},
    flex_count: {A: 0, B: 0},
  };
  const trainingRows = [{...row, champion_id: 12}, {...pickRow, champion_id: 13}];
  const entries = [{game, rows: trainingRows}];
  const prepared = new Map(trainingRows.map(trainingRow => [trainingRow, featureSource.prepareFeatures(trainingRow)]));

  assert.deepEqual(featureSource.rank(row), featureSource.rank(row, false, featureSource.prepareFeatures(row)));
  assert.deepEqual(cached.rank(row, false, featureSource.prepareFeatures(row)), cached.rank(row));
  assert.deepEqual(cached.rank(pickRow, false, featureSource.prepareFeatures(pickRow)), cached.rank(pickRow));

  featureSource.observeDay(entries);
  cached.observeDay(entries, prepared);
  uncached.observeDay(entries);
  assert.deepEqual(cached.rank(later), uncached.rank(later));
  assert.deepEqual(cached.rank({...pickRow, date: later.date}), uncached.rank({...pickRow, date: later.date}));
});

test('updates are visible only after day close; outcome priors shrink and decay', () => {
  const p = new Policy(catalog), before = p.rank(row);
  p.observe(game, [{...row, champion_id: 12}]);
  assert.deepEqual(p.rank(row), before);
  assert.equal(p.staticRank(later)[0], 12);
  assert.equal(p.rank(later)[0].champion, 12);
  assert.equal(p.comfort('x',9,date), 0.5);
  const recent = p.comfort('x',9,later.date);
  assert.ok(recent > 0.5 && recent < 1);
  assert.ok(Math.abs(p.comfort('x',9,later.date)-0.6) < 0.01, 'one player win is shrunk toward the Mid role-tag average');
  assert.ok(p.comfort('x',9,'2026-06-02') < recent);
  assert.deepEqual(p.earlyProfile('A',date), [0,0,0]);
  const early = p.earlyProfile('A',later.date);
  assert.ok(early[0] > 0 && early[0] < 2 && early[1] < 0);
  assert.deepEqual(p.earlyProfile('B',later.date), early.map(x => -x));
  const pick = {...later, action_type: 'pick'};
  assert.notDeepEqual(p.rank(pick), p.rank(pick,true));
  assert.deepEqual(p.rank(pick,true), p.rank({...pick, rosters: {}},true));
});

test('a frozen day batch is independent of series order', () => {
  const a = new Policy(catalog), b = new Policy(catalog);
  const entries = [9,11].map(id => ({game: {...game, series_id: `s${id}`}, rows: [{...row, champion_id: id}]}));
  a.observeDay(entries); b.observeDay(entries.reverse());
  assert.deepEqual(a.rank(later), b.rank(later));
});

test('exported snapshot scores exactly like the trained offline policy and filters unrelated rosters', () => {
  const p = new Policy(catalog);
  p.observe(game, [{...row, champion_id:12}]);
  const snapshot = p.snapshot({teams:['A','B'],players:['x','y']});
  const board = {...row, date:'2025-06-02'};
  const expected = p.rank(board);
  const actual = scoreDraftPolicySnapshot(board, snapshot).sort((a,b) => b.p-a.p || a.champion-b.champion)
    .map(({champion,p}) => ({champion,p}));

  assert.deepEqual(actual, expected);
  assert.deepEqual(snapshot.teams, ['A','B']);
  assert.deepEqual(snapshot.players, ['x','y']);
  assert.equal(snapshot.cutoffDate, '2025-06-01');
  assert.ok(!Object.keys(snapshot.counts).some(key => key.includes('unselected')));
});

test('game number has champion-specific effects instead of a cancelling shared intercept', () => {
  const firstGame = new Policy(catalog), laterGame = new Policy(catalog);
  firstGame.observe({...game, game_number: 1}, [{...row, game_number: 1, champion_id: 12}]);
  laterGame.observe({...game, game_number: 3}, [{...row, game_number: 3, champion_id: 12}]);
  assert.notDeepEqual(firstGame.rank({...later, game_number: 3}), laterGame.rank({...later, game_number: 3}));
});

test('training changes the role coefficient even for champions never observed', () => {
  const p = new Policy({...catalog, 1:{roles:['Top']}, 2:{roles:['Top']}});
  const board = {...row, step_index:6, action_type:'pick', unavailable_champs:[], open_role_slots:{A:['Mid']}};
  const odds = ranked => ranked.find(r => r.champion === 2).p / ranked.find(r => r.champion === 3).p;
  const cold = odds(p.rank(board,true));
  p.observe(game,[{...board, champion_id:1}]);
  assert.equal(odds(p.rank(board,true)), cold);
  assert.ok(odds(p.rank({...board, date:later.date},true)) > cold);
});

test('pools use earlier player history, omit unavailable champions, and retain cold players', () => {
  const p = new Policy(catalog);
  p.observe(game, [{...row, champion_id: 12}]);
  assert.ok(p.pools(row).every(player => !player.champions.length));
  const players = p.pools({...later, unavailable_champs: [8]});
  assert.deepEqual(players.map(x => [x.player,x.champions.map(c => c.champion)]), [['x',[9]],['y',[]]]);
  assert.equal(players[0].champions[0].comfort, p.comfort('x',9,later.date));
  const prior = p.earlyProfile('A',later.date);
  p.observe({...game, date: later.date, early:null}, []);
  assert.ok(p.earlyProfile('A','2025-06-03')[0] > prior[0]*0.98);
});

test('ban simulation never mutates the observed state or suggests unavailable champions', () => {
  const p = new Policy(catalog), initial = structuredClone(row);
  const next = p.advance(row, 5);
  assert.equal(next.step_index, 1);
  assert.ok(next.unavailable_champs.includes(5));
  const result = p.whatIf(row,5);
  assert.equal(result.branches.length, 3);
  assert.ok(result.branches.reduce((sum,b) => sum + b.p,0) <= 1);
  for (const branch of result.branches) {
    assert.ok(branch.actions.length <= 7);
    assert.equal(branch.actions.at(-1).type, 'pick');
    let board = next;
    for (const action of branch.actions) {
      assert.equal(action.team, board.acting_team_id);
      assert.equal(action.type, board.action_type);
      board = p.advance(board, action.champion);
    }
  }
  assert.deepEqual(result, p.whatIf(row,5));
  assert.throws(() => p.whatIf(row,2));
  assert.deepEqual(row, initial);
});