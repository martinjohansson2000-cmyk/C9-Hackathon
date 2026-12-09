import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {bootstrapSeriesDelta, prepare} from './draftLab.mjs';
import {loadArchive} from './draftLabArchive.mjs';
import {metaChampionResultEdge, Outcomes} from './draftLabOutcomes.mjs';

const DAY = 86400000;
const loss = probability => -Math.log(Math.max(1e-15, probability));
const PHASE_BUCKETS = [
  {id:'phase1Bans',label:'Phase 1 bans',start:0,end:6},
  {id:'phase1Picks',label:'Phase 1 picks',start:6,end:12},
  {id:'phase2Bans',label:'Phase 2 bans',start:12,end:16},
  {id:'phase2Picks',label:'Phase 2 picks',start:16,end:20},
];
const FEATURE_NAMES = ['intercept','eloDifference / 400','blueFirstPickPriority','regularStage','groupsOrSwissStage','playoffsOrKnockoutStage','gameNumber / 4'];
const EPSILON = 1e-12;

const mean = values => values.length ? values.reduce((sum,value) => sum + value,0) / values.length : null;
const dayNumber = day => Date.parse(`${day}T00:00:00Z`) / DAY;

export function metaTurnBucketSignals(game, histories, day, settings = {}) {
  const picksPerTeam = new Map([[game.blue,0],[game.red,0]]);
  for (const action of game.actions) if (action.kind === 'pick' && picksPerTeam.has(action.team)) {
    picksPerTeam.set(action.team,picksPerTeam.get(action.team)+1);
  }
  const components = Object.fromEntries(PHASE_BUCKETS.map(({id}) => [id,0]));
  const edgeSettings = {
    halfLifeDays:settings.metaHalfLifeDays ?? 60,
    priorGames:settings.metaPriorGames ?? 30,
    priorWins:settings.metaPriorWins ?? 15,
    featureScale:settings.metaFeatureScale ?? 1,
  };
  game.actions.forEach((action,index) => {
    if (action.kind !== 'pick' || !picksPerTeam.get(action.team)) return;
    const bucket = PHASE_BUCKETS.find(({start,end}) => index >= start && index < end);
    const sign = action.team === game.blue ? 1 : action.team === game.red ? -1 : 0;
    if (!bucket || !sign) return;
    components[bucket.id] += sign * metaChampionResultEdge(histories,action.champion,day,edgeSettings) / picksPerTeam.get(action.team);
  });
  return components;
}

function summarizeGames(games) {
  if (!games.length) return {games:0,series:0,meanLogLossA:null,meanLogLossD:null,meanDMinusA:null};
  return {
    games:games.length,
    series:new Set(games.map(game => game.seriesId)).size,
    meanLogLossA:mean(games.map(game => game.lossA)),
    meanLogLossD:mean(games.map(game => game.lossD)),
    meanDMinusA:mean(games.map(game => game.delta)),
  };
}

function summarizeBuckets(games) {
  return Object.fromEntries(PHASE_BUCKETS.map(({id,label}) => {
    const supported = games.filter(game => Math.abs(game.bucketSignals[id]) > EPSILON);
    return [id,{
      label,
      hasDirectMetaFeatureInput:label.includes('picks'),
      gamesWithNonZeroMetaInput:supported.length,
      meanScaledFeatureComponent:supported.length ? mean(supported.map(game => game.bucketSignals[id])) : null,
      meanWholeGameDMinusAWhenSupported:supported.length ? mean(supported.map(game => game.delta)) : null,
      note:label.includes('bans')
        ? 'The outcome-history model uses picked champions only; this ban bucket has no direct feature contribution.'
        : 'The loss delta is the full game-level D−A difference for games with this non-zero pick-bucket input; buckets overlap and are not additive.'
    }];
  }));
}

function summarizeByPatch(games) {
  const groups = Map.groupBy(games,game => game.patch || 'unknown');
  return Object.fromEntries([...groups].map(([patch,items]) => [patch,summarizeGames(items)])
    .sort((left,right) => {
      const leftDate = Math.min(...groups.get(left[0]).map(game => Date.parse(game.date)));
      const rightDate = Math.min(...groups.get(right[0]).map(game => Date.parse(game.date)));
      return leftDate-rightDate;
    }));
}

function summarizeTimeWindows(games) {
  const dates = [...new Set(games.map(game => game.date))].sort();
  const split = Math.ceil(dates.length/2);
  const olderDays = new Set(dates.slice(0,split));
  const older = games.filter(game => olderDays.has(game.date));
  const recent = games.filter(game => !olderDays.has(game.date));
  return {
    cutoffDate:dates[split] ?? null,
    olderArchiveHalf:summarizeGames(older),
    recentArchiveHalf:summarizeGames(recent),
  };
}

function summarizeSeriesOutliers(games) {
  const bySeries = Map.groupBy(games,game => game.seriesId);
  const rows = [...bySeries].map(([seriesId,items]) => ({
    seriesId,
    games:items.length,
    startDate:items.map(game => game.date).sort()[0],
    patches:[...new Set(items.map(game => game.patch || 'unknown'))],
    summedDMinusA:items.reduce((sum,game) => sum+game.delta,0),
    meanDMinusA:mean(items.map(game => game.delta)),
  }));
  return {
    largestPositiveContributors:rows.toSorted((a,b) => b.summedDMinusA-a.summedDMinusA).slice(0,5),
    largestNegativeContributors:rows.toSorted((a,b) => a.summedDMinusA-b.summedDMinusA).slice(0,5),
  };
}

function summarizeWeights(outcomes) {
  const a = [...outcomes.weights.A], d = [...outcomes.weights.D];
  return {
    featureOrder:FEATURE_NAMES,
    weightsA:a,
    weightsD:d,
    commonCoefficientDeltas:FEATURE_NAMES.map((_,index) => d[index]-a[index]),
    finalLearnedWeightsAreDescriptiveOnly:true,
  };
}

export async function runMetaGateVariant(days,catalog,{warmupDays=14,settings={}}={}) {
  const outcomes = new Outcomes(settings);
  // B and C are independent outcome models. This stub avoids fitting unrelated
  // draft-policy history while retaining the exact A/D features and updates.
  const policy = {comfort:() => 0.5,earlyProfile:() => [0,0,0]};
  const ordered = [...days.keys()].sort();
  const trainingDays = new Map();
  for (const day of ordered) for (const entry of days.get(day)) {
    if (!trainingDays.has(entry.trainDay)) trainingDays.set(entry.trainDay,[]);
    trainingDays.get(entry.trainDay).push(entry);
  }
  const timeline = [...new Set([...ordered,...trainingDays.keys()])].sort();
  const predictions = new Map(), heldOutGames = [];
  let dateIndex = 0;
  for (const day of timeline) {
    if (ordered[dateIndex] === day) {
      const heldOut = dateIndex >= warmupDays;
      for (const {game,rows} of days.get(day)) {
        const prediction = outcomes.predict(game,rows,policy,catalog);
        predictions.set(game,{prediction,heldOut});
        if (!heldOut || (game.winner !== game.blue && game.winner !== game.red)) continue;
        const y = game.winner === game.blue;
        const lossA = loss(y ? prediction.A : 1-prediction.A);
        const lossD = loss(y ? prediction.D : 1-prediction.D);
        heldOutGames.push({
          date:day,seriesId:game.series_id,patch:game.patch || 'unknown',
          lossA,lossD,delta:lossD-lossA,
          probabilityDelta:prediction.D-prediction.A,
          predictionsDiffer:Math.abs(prediction.D-prediction.A)>EPSILON,
          draftActionCount:game.actions.length,
          bucketSignals:metaTurnBucketSignals(game,outcomes.metaResults,dayNumber(day),settings),
        });
      }
      dateIndex++;
    }
    const training = (trainingDays.get(day) || []).map(entry => {
      const saved = predictions.get(entry.game);
      if (!saved) throw Error(`Missing prequential prediction for ${entry.game.series_id}/${entry.game.game_number}`);
      const completedDate = `${entry.trainDay}T00:00:00.000Z`;
      return {
        ...entry,
        game:{...entry.game,date:completedDate},
        rows:entry.rows.map(row => ({...row,date:completedDate})),
        prediction:saved.prediction,
        heldOut:saved.heldOut,
      };
    });
    if (training.length) outcomes.observeDay(training);
  }

  const seriesDeltas = Map.groupBy(heldOutGames,game => game.seriesId);
  const pairedSeries = [...seriesDeltas].map(([seriesId,games]) => ({
    seriesId,delta:games.reduce((sum,game) => sum+game.delta,0),games:games.length,
  }));
  const bootstrap = bootstrapSeriesDelta(pairedSeries,2000);
  const lossA = heldOutGames.reduce((sum,game) => sum+game.lossA,0);
  const lossD = heldOutGames.reduce((sum,game) => sum+game.lossD,0);
  const totalGames = heldOutGames.length;
  const delta = totalGames ? (lossD-lossA)/totalGames : null;
  const gamesDifferent = heldOutGames.filter(game => game.predictionsDiffer);
  const differingSeries = new Set(gamesDifferent.map(game => game.seriesId));
  const conditioned = gamesDifferent.length ? {
    games:gamesDifferent.length,
    pctOfGames:100*gamesDifferent.length/Math.max(1,totalGames),
    meanDMinusA:mean(gamesDifferent.map(game => game.delta)),
  } : {games:0,pctOfGames:0,meanDMinusA:null};
  const equalPredictions = heldOutGames.filter(game => !game.predictionsDiffer);
  const weights = summarizeWeights(outcomes);

  return {
    settings:{metaHalfLifeDays:60,metaPriorGames:30,metaPriorWins:15,metaFeatureScale:1,...settings},
    modelDefinition:{
      A:{features:FEATURE_NAMES,initialWeights:[0,Math.LN10,0,0,0,0,0]},
      D:{features:[...FEATURE_NAMES,'mean shrunk prior champion win-rate edge: blue picks minus red picks'],initialWeights:[0,Math.LN10,0,0,0,0,0,0]},
      target:'Blue-team match win; mean held-out natural-log loss per game. Lower is better.',
    },
    heldOut:{games:totalGames,series:pairedSeries.length,draftActions:heldOutGames.reduce((sum,game) => sum+game.draftActionCount,0)},
    metrics:{
      A:lossA/Math.max(1,totalGames),D:lossD/Math.max(1,totalGames),deltaDMinusA:delta,
      interval95:bootstrap?.interval95 ?? null,
      bootstrapSeries:bootstrap?.series ?? pairedSeries.length,
      bootstrapRepeats:bootstrap?.repeats ?? 2000,
      metaGate:delta !== null && delta < 0 && (bootstrap?.interval95?.[1] ?? Infinity) < 0,
    },
    divergence:{
      predictionUnit:'held-out game, because A and D predict one match outcome; the 31,820 action denominator belongs to the separate draft-action policy evaluation.',
      probabilityEpsilon:EPSILON,
      gamesWithDifferentPredictions:gamesDifferent.length,
      pctOfGamesWithDifferentPredictions:100*gamesDifferent.length/Math.max(1,totalGames),
      seriesWithAnyDifferentPrediction:differingSeries.size,
      pctOfSeriesWithAnyDifferentPrediction:100*differingSeries.size/Math.max(1,pairedSeries.length),
      gamesWithEqualPredictions:equalPredictions.length,
      conditionalLossDeltaAmongDifferentPredictions:conditioned,
      finalLearnedWeights:weights,
    },
    patchBreakdown:summarizeByPatch(heldOutGames),
    chronologicalWindows:summarizeTimeWindows(heldOutGames),
    draftTurnBuckets:summarizeBuckets(heldOutGames),
    seriesOutliers:summarizeSeriesOutliers(heldOutGames),
  };
}

const variants = [
  {id:'baseline-60d',settings:{}},
  {id:'sharper-decay-30d',settings:{metaHalfLifeDays:30}},
  {id:'sharper-decay-14d',settings:{metaHalfLifeDays:14}},
  {id:'meta-feature-scale-5x',settings:{metaFeatureScale:5}},
  {id:'weaker-prior-15-games',settings:{metaPriorGames:15,metaPriorWins:7.5}},
  {id:'combined-30d-5x',settings:{metaHalfLifeDays:30,metaFeatureScale:5}},
];

async function main() {
  const {values} = parseArgs({options:{
    'limit-series':{type:'string'},
    'warmup-days':{type:'string'},
    rules:{type:'string'},
  }});
  const positive = (value,fallback) => {
    if (value === undefined) return fallback;
    if (!/^\d+$/.test(value) || Number(value)<1) throw Error(`Expected positive integer: ${value}`);
    return Number(value);
  };
  const rules = {
    ...JSON.parse(await readFile(resolve(import.meta.dirname,'draftLabRules.json'),'utf8')),
    ...(values.rules ? JSON.parse(await readFile(resolve(values.rules),'utf8')) : {}),
  };
  const {games,catalog,diagnostics} = await loadArchive({limitSeries:positive(values['limit-series'],undefined)});
  const {days,skipped} = prepare(games,catalog,rules);
  const warmupDays = positive(values['warmup-days'],14);
  const results = [];
  for (const variant of variants) {
    results.push({id:variant.id,...await runMetaGateVariant(days,catalog,{warmupDays,settings:variant.settings})});
  }
  const baseline = results[0];
  const compactVariant = ({id,settings,heldOut,metrics,divergence}) => ({
    id,settings,heldOut,
    metrics:{
      A:metrics.A,D:metrics.D,deltaDMinusA:metrics.deltaDMinusA,
      interval95:metrics.interval95,bootstrapSeries:metrics.bootstrapSeries,
      bootstrapRepeats:metrics.bootstrapRepeats,metaGate:metrics.metaGate,
    },
    divergence:{
      gamesWithDifferentPredictions:divergence.gamesWithDifferentPredictions,
      pctOfGamesWithDifferentPredictions:divergence.pctOfGamesWithDifferentPredictions,
      seriesWithAnyDifferentPrediction:divergence.seriesWithAnyDifferentPrediction,
      pctOfSeriesWithAnyDifferentPrediction:divergence.pctOfSeriesWithAnyDifferentPrediction,
      gamesWithEqualPredictions:divergence.gamesWithEqualPredictions,
      conditionalLossDeltaAmongDifferentPredictions:divergence.conditionalLossDeltaAmongDifferentPredictions,
      finalLearnedWeights:divergence.finalLearnedWeights,
    },
  });
  const compactOutliers = items => items.map(({seriesId,games,startDate,patches,summedDMinusA,meanDMinusA}) =>
    ({seriesId,games,startDate,patches,summedDMinusA,meanDMinusA}));
  console.log(JSON.stringify({
    method:'Read-only, in-memory walk-forward diagnostic. No report, manifest, or artifact is written.',
    archive:{seriesRead:diagnostics.seriesRead,loadedGames:games.length,eligibleStartDates:days.size,heldOutWarmupDays:warmupDays,skipped},
    historyDefinition:'Only earlier completed games update the champion-result history. Each observed pick contributes one game and a binary win; history is exponentially decayed by half-life, shrunk toward the configured neutral prior, averaged across each team’s picks, then differenced blue minus red. Patch is not an explicit feature or history key.',
    gateDefinition:'D−A is the held-out game-level mean log-loss difference. The 95% interval resamples whole series 2,000 times and divides each sampled total loss difference by its sampled game count. metaGate is unchanged: D<A and interval95 upper bound<0.',
    recommendationMetricsInvariant:'These variants only change the outcome-history D feature. Live draft-action scoring, legality, compGate (B vs C), and planner latency are not modified; verify these once with the regular full no-write evaluation and warmed planner benchmark.',
    modelDefinition:baseline.modelDefinition,
    variants:results.map(compactVariant),
    baselineBreakdown:{
      patchBreakdown:Object.entries(baseline.patchBreakdown).map(([patch,summary]) => ({
        patch,games:summary.games,series:summary.series,meanDMinusA:summary.meanDMinusA,
      })),
      chronologicalWindows:baseline.chronologicalWindows,
      draftTurnBuckets:baseline.draftTurnBuckets,
      seriesOutliers:{
        largestPositiveContributors:compactOutliers(baseline.seriesOutliers.largestPositiveContributors),
        largestNegativeContributors:compactOutliers(baseline.seriesOutliers.largestNegativeContributors),
      },
    },
  },null,2));
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await main();