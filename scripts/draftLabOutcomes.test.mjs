import assert from 'node:assert/strict';
import test from 'node:test';
import {metaChampionResultEdge, Outcomes} from './draftLabOutcomes.mjs';

const game = {series_id: 's', game_number: 1, date: '2025-01-05', patch: 'p', blue: 'x', red: 'y', winner: 'x',
  actions: [{team: 'x', kind: 'pick', champion: 1}], players: {x: [{id: 'i', champion: 1}], y: []}};
const rows = [{side: 'red', first_pick: false, acting_team_id: 'y', open_role_slots: {x: [], y: ['Mid']}, flex_count: {x: 1, y: 0}}];
const policy = {comfort: () => 0.5, earlyProfile: t => t === 'x' ? [2, -1, 0] : []};
const catalog = {1: {roles: ['Mid']}, 2: {roles: ['Top']}, 3: {roles: ['Mid']}};
const entry = (model, g, heldOut = true) => ({game: g, heldOut, prediction: model.predict(g, rows, policy, catalog)});

test('nested features and blue probabilities do not depend on the outcomes', () => {
  const model = new Outcomes(), p = entry(model, game).prediction;
  assert.deepEqual(entry(model, {...game, winner: 'y', series_winner: 'y'}).prediction, p);
  assert.deepEqual([p.A, p.B, p.C], [0.5, 0.5, 0.5]);
  assert.deepEqual(p.features.A, [1, 0, 1, 0, 0, 0, 0]);
  assert.deepEqual(p.features.B, [...p.features.A, 0.5]);
  assert.deepEqual(p.features.C, [...p.features.B, -0.2, -0.2, 0.2, 0, 0, 0]);
  assert.deepEqual(p.features.D, [...p.features.A, 0]);
  assert.equal(p.D, 0.5);
  assert.equal(p.week, '2024-12-30');
  assert.equal(p.patch, 'p');
});

test('stage buckets and bounded game number are fixed before observing results', () => {
  const model = new Outcomes();
  const context = (stage, game_number) => entry(model, {...game, stage, game_number}).prediction.features.A.slice(3);
  assert.deepEqual(context('Regular Season', 1), [1, 0, 0, 0]);
  assert.deepEqual(context('Group Stage', 2), [0, 1, 0, 0.25]);
  assert.deepEqual(context('Playoffs', 5), [0, 0, 1, 1]);
  assert.deepEqual(context('Other', 6), [0, 0, 0, 1]);
});

test('champion alignment uses earlier complete observations, with shrinkage and decay', () => {
  const model = new Outcomes(), actions = [...game.actions, {team: 'y', kind: 'pick', champion: 2}];
  const observed = {...game, actions, early: {x: [4, 0, 2], y: [0, 2, 1]}};
  const skew = (g) => entry(model, g).prediction.features.C.slice(-3);
  assert.deepEqual(skew(observed), [0, 0, 0]);
  model.observeDay([entry(model, observed, false), entry(model, {...observed, early: {x: [40, 1], y: [0, 0, 0]}})]);
  const later = {...game, date: '2025-03-06'}; // exactly one half-life later
  const scores = skew(later);
  assert.ok(Math.abs(scores[0] - Math.tanh(2) * Math.tanh(2 / 4.5)) < 1e-12);
  assert.ok(Math.abs(scores[1] - Math.tanh(-1) * Math.tanh(-1 / 4.5)) < 1e-12);
  assert.equal(scores[2], 0);
  assert.ok(skew({...later, date: '2025-01-06'})[0] > scores[0]);
  assert.equal(skew({...later, actions: [{...actions[0], champion: 2}]})[0], -scores[0]);
  assert.deepEqual(skew({...later, actions: [{...actions[0], champion: 3}]}), [0, 0, 0]);
});

test('champion result history is shrunk, dated, and updated only after same-day predictions', () => {
  const model = new Outcomes();
  const sameDayFirst = entry(model, game);
  const sameDayOtherResult = entry(model, {...game, winner: 'y', series_id: 'same-day-other'});
  assert.deepEqual(sameDayFirst.prediction.features.D, sameDayOtherResult.prediction.features.D);
  model.observeDay([sameDayFirst]);

  const laterGame = {...game, date: '2025-01-06', series_id: 'later'};
  const prediction = entry(model, laterGame).prediction;
  assert.ok(prediction.features.D.at(-1) > 0);
  assert.equal(prediction.metaSupported, false);
  const oneDayDecay = 2 ** (-1 / 60);
  assert.ok(Math.abs(prediction.features.D.at(-1) - ((15 + oneDayDecay) / (30 + oneDayDecay) - 0.5)) < 1e-12);
});

test('meta result defaults preserve the 60-day, 15/30 prior and exposes dry-run tuning controls', () => {
  const day = Date.parse('2025-01-05') / 86400000;
  const history = new Map([[1, {day, count: 10, wins: 8}]]);
  const expected = (8 + 15) / (10 + 30) - 0.5;
  assert.equal(metaChampionResultEdge(history, 1, day), expected);
  assert.equal(metaChampionResultEdge(history, 1, day, {featureScale: 5}), expected * 5);
  assert.ok(Math.abs(metaChampionResultEdge(history, 1, day, {priorGames: 10, priorWins: 5}) - 0.15) < 1e-12);
  assert.throws(() => new Outcomes({metaHalfLifeDays: 0}), /half-life/);
  assert.throws(() => new Outcomes({metaPriorWins: 31}), /prior wins/);
});

test('meta history decay is independently configurable and defaults remain unchanged', () => {
  const actions = [
    {team: 'x', kind: 'pick', champion: 1},
    {team: 'y', kind: 'pick', champion: 2},
  ];
  const observed = {...game, actions};
  const day = Date.parse('2025-01-05') / 86400000;
  const defaultModel = new Outcomes();
  const sharpModel = new Outcomes({metaHalfLifeDays: 30});
  defaultModel.observeDay([entry(defaultModel, observed, false)]);
  sharpModel.observeDay([entry(sharpModel, observed, false)]);
  const later = {...game, actions, date: '2025-03-06'};
  const defaultFeature = entry(defaultModel, later).prediction.features.D.at(-1);
  const sharpFeature = entry(sharpModel, later).prediction.features.D.at(-1);
  const oneDefaultHalfLife = 2 ** (-60 / 60);
  const oneSharpHalfLife = 2 ** (-60 / 30);
  assert.ok(Math.abs(defaultFeature - 2*((15 + oneDefaultHalfLife) / (30 + oneDefaultHalfLife) - 0.5)) < 1e-12);
  assert.ok(Math.abs(sharpFeature - 2*((15 + oneSharpHalfLife) / (30 + oneSharpHalfLife) - 0.5)) < 1e-12);
  assert.ok(Math.abs(sharpFeature) < Math.abs(defaultFeature));
  assert.equal(day, defaultModel.metaResults.get(1).day);
});

test('official result overrides a replay prefix; null skips only Elo', () => {
  for (const [series_winner, elo] of [['y', 1484], [null, undefined], [undefined, 1516]]) {
    const model = new Outcomes();
    model.observeDay([entry(model, {...game, series_winner})]);
    assert.equal(model.elo.get('x'), elo);
    assert.equal(model.heldout.games, 1);
    assert.ok(model.weights.A[0] > 0);
  }
});

test('one Elo update per series, even with side swaps', () => {
  const model = new Outcomes(), g2 = {...game, blue: 'y', red: 'x', game_number: 2};
  model.observeDay([entry(model, game), entry(model, g2)]);
  assert.deepEqual([...model.elo], [['x', 1516], ['y', 1484]]);
  assert.equal(model.heldout.games, 2);
  assert.throws(() => entry(model, game), /observed days/);
});

test('support requires strictly lower C loss on prior walk-forward predictions', () => {
  for (const winner of ['x', 'y']) {
    const model = new Outcomes(), first = entry(model, game);
    assert.equal(first.prediction.compSupported, false);
    model.observeDay([first]);
    const second = entry(model, {...game, date: '2025-01-06', series_id: 'next', winner});
    assert.equal(second.prediction.compSupported, false);
    assert.ok(second.prediction.C > second.prediction.B);
    model.observeDay([second]);
    assert.equal(model.compSupported, winner === 'x');
  }
});

test('warmup trains the models but never counts toward support', () => {
  const model = new Outcomes();
  const first = entry(model, game);
  delete first.heldOut;
  model.observeDay([first]);
  const second = entry(model, {...game, date: '2025-01-06'}, false);
  assert.ok(second.prediction.C > second.prediction.B);
  model.observeDay([second]);
  assert.deepEqual(model.heldout, {games: 0, lossA: 0, lossB: 0, lossC: 0, lossD: 0});
  assert.equal(model.compSupported, false);
});