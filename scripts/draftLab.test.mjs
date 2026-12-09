import assert from 'node:assert/strict';
import test from 'node:test';
import { advanceRow, openingRow, replaySeries, roleState } from './draftLabState.mjs';
import { assertDraftLabPersistenceGates, bootstrapSeriesDelta, evaluate, getSignalValidationReport, prepare } from './draftLab.mjs';
import { getDraftSequence } from '../src/core/draftCore.ts';

const catalog = Object.fromEntries(Array.from({length:40}, (_,i) => [i+1,{name:`Champion ${i+1}`,roles:[i%2 ? 'Mid' : 'Top','Jungle']} ]));
function historical(day = 1, first = 'red', number = 1, shift = 0) {
  const date = `2025-01-${String(day).padStart(2,'0')}T12:00:00Z`;
  const game = {date,end:date,series_id:`s${day}`,event:'Test Event',game_number:number,stage:'Regular',patch:'25.1',blue:'blue',red:'red',winner:'blue',series_winner:'blue',players:{red:[],blue:[]},actions:[],early:null};
  let row = openingRow(game,catalog,[],first);
  for (let i=0;row;i++) {
    const champion = (i+shift)%40+1;
    game.actions.push({team:row.acting_team_id,kind:row.action_type,champion});
    if (row.action_type === 'pick') game.players[row.acting_team_id].push({champion,id:`${row.acting_team_id}-${game.players[row.acting_team_id].length}`});
    row = advanceRow(row,champion,catalog);
  }
  return game;
}

test('red first priority and side swaps do not change who owns a series lock', () => {
  const a = historical(), b = historical(1,'blue',2,20);
  const {entries:[first,second]} = replaySeries([b,a],catalog,{s1:'fearless'});
  assert.equal(first.rows[6].side,'red'); assert.equal(first.rows[6].first_pick,true);
  assert.equal(second.rows[0].side,'blue'); assert.equal(second.rows[0].unavailable_champs.length,10);
  assert.ok(!second.rows[0].unavailable_champs.includes(a.actions[0].champion));
  assert.throws(() => advanceRow(second.rows[0],a.actions[6].champion,catalog),/Illegal/);
  assert.equal(replaySeries([a,b],catalog).skipped.unknown_series_rules,1);
  assert.equal(replaySeries([b],catalog,{s1:'fearless'}).skipped.incomplete_series_prefix,1);
});

test('flex coverage describes possibilities rather than assigning a flex to two lanes', () => {
  const c = {1:{roles:['Top','Mid']},2:{roles:['Top']}};
  const flexible = roleState([1],c);
  assert.equal(flexible.flex,2);
  assert.deepEqual(flexible.definitelyOpen,['Jungle','Bot','Support']);
  assert.deepEqual(flexible.flexible,['Top','Mid']);
  assert.equal(flexible.openCount,4);
  assert.deepEqual(roleState([1,2],c).open,['Jungle','Bot','Support']);
  assert.deepEqual(roleState([1,2],c).definitelyOpen,['Jungle','Bot','Support']);
  assert.deepEqual(roleState([1,2],c).flexible,[]);
});

test('historical Turn 20 row excludes occupied roles while recording flex uncertainty', () => {
  const pickRoles = { 1: ['Top'], 2: ['Bot'], 3: ['Jungle'], 4: ['Jungle'], 5: ['Mid'], 6: ['Mid'], 7: ['Support'], 8: ['Bot'], 9: ['Support'], 10: ['Top'] };
  const roleCatalog = Object.fromEntries(Array.from({ length: 20 }, (_, index) => {
    const id = index + 1;
    return [id, { name: `Champion ${id}`, roles: pickRoles[id] || ['Top'] }];
  }));
  let nextPick = 1;
  let nextBan = 11;
  const game = {
    series_id: 'turn-20', game_number: 1, date: '2025-01-01', patch: '25.1', blue: 'A', red: 'B',
    players: { A: [], B: [] },
    actions: getDraftSequence('blue').map(({ side, type }) => ({
      team: side === 'blue' ? 'A' : 'B',
      kind: type,
      champion: type === 'pick' ? nextPick++ : nextBan++,
    })),
  };
  const { entries: [entry] } = replaySeries([game], roleCatalog);

  assert.equal(entry.rows.length, 20);
  assert.deepEqual(entry.rows[19].picks.B, [2, 3, 6, 7]);
  assert.deepEqual(entry.rows[19].open_role_slots.B, ['Top']);
  assert.deepEqual(entry.rows[19].definitely_open_role_slots.B, ['Top']);
  assert.deepEqual(entry.rows[19].flexible_role_slots.B, []);
  assert.ok(!entry.rows[19].open_role_slots.B.includes('Bot'));
});

test('held-out metrics are invariant to future truncation and arbitrary series IDs', () => {
  const games = Array.from({length:6},(_,i) => historical(i+1,i%2?'blue':'red',1,i));
  const run = list => evaluate(prepare(list,catalog,{}).days,catalog,{warmupDays:2});
  const all = run(games), prefix = run(games.slice(0,4));
  assert.deepEqual(all.folds.slice(0,2),prefix.folds);
  assert.deepEqual(run([...games].reverse().map(g=>({...g,series_id:`zz${7-Number(g.series_id.slice(1))}`}))).folds,all.folds);
  assert.equal(all.illegal,0); assert.equal(all.summary.actions,80);
  assert.equal(all.phases['second bans'].actions,16);
  assert.equal(all.signalValidation.byActionType.pick.fullModel.actions,40);
  assert.equal(all.signalValidation.byActionType.ban.fullModel.actions,40);
  assert.equal(all.signalValidation.byActionType.pick.ablations['player-champion-frequency'].actions,40);
  assert.equal(all.signalValidation.byActionType.ban.ablations['player-champion-frequency'].actions,40);
  assert.equal(all.signalValidation.byActionType.ban.ablations['patch-pick-frequency'].label,'Patch ban frequency');
  assert.equal(all.signalValidation.banIntentAnalysis.actions,40);
  assert.equal(all.compGate,all.summary.C < all.summary.B);
  assert.equal(all.metaGate,all.summary.D < all.summary.A && all.championMetaHeldout.bootstrap.interval95[1] < 0);
});

test('series bootstrap is deterministic and reports paired log-loss delta uncertainty', () => {
  const series = [{delta:-0.04,games:2},{delta:-0.02,games:1},{delta:-0.03,games:3}];
  const first = bootstrapSeriesDelta(series, 500);
  const second = bootstrapSeriesDelta(series, 500);
  assert.deepEqual(first, second);
  assert.ok(first.interval95[0] < 0 && first.interval95[1] < 0);
  assert.equal(first.series, 3);
  assert.equal(first.games, 6);
  assert.equal(bootstrapSeriesDelta([{delta:-0.01,games:1}]), undefined);
});

test('persistence requires composition support and legal recommendations, not the outcome meta gate', () => {
  assert.doesNotThrow(() => assertDraftLabPersistenceGates({compGate:true, illegal:0, metaGate:false}));
  assert.throws(() => assertDraftLabPersistenceGates({compGate:false, illegal:0, metaGate:false}), /compGate/);
  assert.throws(() => assertDraftLabPersistenceGates({compGate:true, illegal:1, metaGate:false}), /illegal recommendation/);
});

test('signal-validation sidecar exports only the saved report section and rejects missing results', () => {
  const validation = { target: 'held-out actions', fullModel: { actions: 12 } };
  assert.equal(getSignalValidationReport({ signalValidation: validation }), validation);
  assert.throws(() => getSignalValidationReport({}), /does not contain signal validation/);
});

test('series result uses only a completed, contiguous series and can override replay prefix', () => {
  const game1 = historical(1,'red',1), game2 = historical(1,'blue',2,20), game3 = historical(1,'red',3,10);
  game1.series_id = game2.series_id = game3.series_id = 'series';
  game1.winner = 'blue'; game2.blue = 'red'; game2.red = 'blue'; game2.winner = 'red'; game3.winner = 'blue';
  game1.series_winner = game2.series_winner = game3.series_winner = null;
  const {days,derivedSeriesWinners} = prepare([game1,game2,game3],catalog,{series:'standard'});
  const [{game:a},{game:b},{game:c}] = days.get('2025-01-01');
  assert.equal(derivedSeriesWinners.count,1);
  assert.equal(a.series_winner,'blue'); assert.equal(b.series_winner,'blue'); assert.equal(c.series_winner,'blue');
  const incomplete = prepare([{...game1,end:null}],catalog,{});
  assert.equal(incomplete.derivedSeriesWinners.count,0);
  assert.ok(incomplete.skipped.missing_series_end);
});

test('event rules admit later Fearless drafts and train only after the series end day', () => {
  const game1 = historical(1, 'red', 1);
  const game2 = historical(2, 'blue', 2, 20);
  game1.series_id = game2.series_id = 'fearless-series';
  game1.end = game2.end = '2025-01-02T03:00:00Z';
  const prepared = prepare([game1, game2], catalog, {'Test Event': 'fearless'});

  assert.deepEqual([...prepared.days.keys()], ['2025-01-01', '2025-01-02']);
  const first = prepared.days.get('2025-01-01')[0];
  const second = prepared.days.get('2025-01-02')[0];
  assert.equal(first.trainDay, '2025-01-02');
  assert.equal(second.trainDay, '2025-01-02');
  assert.equal(second.rows[0].unavailable_champs.length, 10);
  assert.equal(second.rows[0].fearless_locked_count, 10);
  assert.equal(second.rows[6].side, 'blue');
});

test('a repeated series pick contradicts an event Fearless rule and excludes the series', () => {
  const game1 = historical(1, 'red', 1);
  const game2 = historical(2, 'blue', 2, 20);
  game1.series_id = game2.series_id = 'conflict';
  game2.actions[6].champion = game1.actions[6].champion;
  const prepared = prepare([game1, game2], catalog, {'Test Event': 'fearless'});

  assert.deepEqual([...prepared.days.keys()], []);
  assert.equal(prepared.skipped.rules_conflict, 2);
});

test('a midnight-crossing series cannot train a next-day prediction before its end date', () => {
  const longSeries = historical(1, 'red', 1);
  longSeries.series_id = 'long-series';
  longSeries.end = '2025-01-03T02:00:00Z';
  const laterGame = historical(2, 'blue', 1, 5);
  laterGame.series_id = 'later-series';
  laterGame.end = '2025-01-02T21:00:00Z';
  const alternativeLongGame = historical(1, 'red', 1, 15);
  alternativeLongGame.series_id = 'long-series';
  alternativeLongGame.end = longSeries.end;
  const heldOutFold = (games) => evaluate(prepare(games, catalog, {}).days, catalog, {warmupDays: 1})
    .folds.find((fold) => fold.date === '2025-01-02');

  assert.deepEqual(heldOutFold([longSeries, laterGame]), heldOutFold([alternativeLongGame, laterGame]));
});