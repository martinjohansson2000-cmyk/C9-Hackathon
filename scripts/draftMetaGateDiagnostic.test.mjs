import assert from 'node:assert/strict';
import test from 'node:test';
import {metaChampionResultEdge} from './draftLabOutcomes.mjs';
import {metaTurnBucketSignals} from './draftMetaGateDiagnostic.mjs';

test('meta outcome feature decomposes into pick buckets, not ban buckets', () => {
  const game = {
    blue:'blue',red:'red',
    actions:[
      ...Array.from({length:6},(_,index) => ({team:index%2 ? 'red' : 'blue',kind:'ban',champion:100+index})),
      ...[1,2,3,4,5,6].map((champion,index) => ({team:index%2 ? 'red' : 'blue',kind:'pick',champion})),
      ...Array.from({length:4},(_,index) => ({team:index%2 ? 'red' : 'blue',kind:'ban',champion:200+index})),
      ...[7,8,9,10].map((champion,index) => ({team:index%2 ? 'red' : 'blue',kind:'pick',champion})),
    ],
  };
  const histories = new Map(Array.from({length:10},(_,index) => [index+1,{
    day:100,count:20,wins:index%2===0 ? 15 : 5,
  }]));
  const signals = metaTurnBucketSignals(game,histories,100);

  assert.equal(signals.phase1Bans,0);
  assert.equal(signals.phase2Bans,0);
  assert.notEqual(signals.phase1Picks,0);
  assert.notEqual(signals.phase2Picks,0);
  const blueEdge = [1,3,5,7,9].reduce((sum,id) => sum+metaChampionResultEdge(histories,id,100),0)/5;
  const redEdge = [2,4,6,8,10].reduce((sum,id) => sum+metaChampionResultEdge(histories,id,100),0)/5;
  assert.ok(Math.abs(Object.values(signals).reduce((sum,value) => sum+value,0)-(blueEdge-redEdge)) < 1e-12);
});

test('meta turn-bucket attribution honors configured feature scaling', () => {
  const actions = [
    ...Array.from({length:6},() => ({team:'blue',kind:'ban',champion:90})),
    ...[1,2,3,4,5,6].map((champion,index) => ({team:index%2 ? 'red' : 'blue',kind:'pick',champion})),
    ...Array.from({length:4},() => ({team:'red',kind:'ban',champion:91})),
    ...[7,8,9,10].map((champion,index) => ({team:index%2 ? 'red' : 'blue',kind:'pick',champion})),
  ];
  const game = {blue:'blue',red:'red',actions};
  const histories = new Map(Array.from({length:10},(_,index) => [index+1,{
    day:100,count:20,wins:index%2===0 ? 15 : 5,
  }]));
  const baseline = metaTurnBucketSignals(game,histories,100);
  const scaled = metaTurnBucketSignals(game,histories,100,{metaFeatureScale:5});

  assert.ok(Math.abs(scaled.phase1Picks-baseline.phase1Picks*5) < 1e-12);
  assert.ok(Math.abs(scaled.phase2Picks-baseline.phase2Picks*5) < 1e-12);
  assert.notEqual(baseline.phase2Picks,0);
});