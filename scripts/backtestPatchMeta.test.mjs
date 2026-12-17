import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const scriptPath = fileURLToPath(new URL('./backtest-patch-meta.ts', import.meta.url));

function makeGame(patch, index, isCurrentPatch) {
  const actions = [];
  const bluePicks = [
    isCurrentPatch ? index < 6 ? 41 : 6 : index < 2 ? 41 : 6,
    isCurrentPatch ? index < 3 ? 23 : 7 : index < 8 ? 23 : 7,
    8,
  ];
  const redPicks = [2, 3];
  let sequenceNumber = 1;
  for (const [side, teamId, picks] of [['blue', 'blue-team', bluePicks], ['red', 'red-team', redPicks]]) {
    picks.forEach((championId, pickSlot) => actions.push({
      sequenceNumber: sequenceNumber++, teamId, side, type: 'pick', championId, pickSlot: pickSlot + 1,
    }));
  }
  return {
    seriesId: `backtest-${patch}-${index}`,
    gameId: `backtest-${patch}-${index}`,
    gameNumber: 1,
    team1Id: 'blue-team',
    team2Id: 'red-team',
    patch,
    event: 'LCK Spring 2026',
    startedAt: `2026-${String(Number(patch.split('.')[1]) - 18).padStart(2, '0')}-${String(index + 1).padStart(2, '0')}T10:00:00Z`,
    winnerTeamId: 'blue-team',
    actions,
  };
}

function makeCompleteGame(patch, index, firstChampionAppears) {
  const bluePicks = [firstChampionAppears ? 41 : 42, 23, 8, 9, 10];
  const redPicks = [2, 3, 4, 5, 11];
  const bans = [
    ...[12, 13, 14, 15, 16].map((championId) => ['blue', 'blue-team', championId]),
    ...[17, 18, 19, 20, 22].map((championId) => ['red', 'red-team', championId]),
  ];
  const actions = [];
  for (const [side, teamId, picks] of [['blue', 'blue-team', bluePicks], ['red', 'red-team', redPicks]]) {
    picks.forEach((championId, pickSlot) => actions.push({
      sequenceNumber: actions.length + 1, teamId, side, type: 'pick', championId, pickSlot: pickSlot + 1,
    }));
  }
  for (const [side, teamId, championId] of bans) actions.push({
    sequenceNumber: actions.length + 1, teamId, side, type: 'ban', championId,
  });
  return {
    gameId: `complete-${patch}-${index}`,
    seriesId: `complete-series-${patch}-${index}`,
    gameNumber: 1,
    team1Id: 'blue-team',
    team2Id: 'red-team',
    patch,
    event: 'LCK Spring 2026',
    startedAt: `2026-${String(Number(patch.split('.')[1]) - 18).padStart(2, '0')}-${String(index + 1).padStart(2, '0')}T10:00:00Z`,
    winnerTeamId: 'blue-team',
    source: 'grid',
    actions,
  };
}

test('offline patch-meta backtest prints valid rank and top-10 metrics from stdin data', () => {
  const scoutingGames = [
    ...Array.from({ length: 10 }, (_, index) => makeGame('26.23', index, false)),
    ...Array.from({ length: 10 }, (_, index) => makeGame('26.24', index, true)),
  ];
  const patchBalanceFeed = {
    '26.23': { champions: [] },
    '26.24': { champions: [
      { championId: 41, direction: 'buff', impactScore: 0.6, coachTag: 'Q DAMAGE BUFF' },
      { championId: 23, direction: 'nerf', impactScore: -0.5, coachTag: 'BASE STAT NERF' },
    ] },
  };
  const rolePicks = scoutingGames.flatMap((game) => game.actions
    .filter((action) => action.type === 'pick')
    .map((action) => ({
      gameId: game.gameId,
      teamId: action.teamId,
      championId: action.championId,
      role: action.championId === 41 ? 'Mid' : action.championId === 23 ? 'Jungle' : 'Top',
    })));
  const result = spawnSync(process.execPath, [scriptPath, '--stdin', '--league', 'LCK'], {
    input: JSON.stringify({ scoutingGames, patchBalanceFeed, rolePicks }),
    encoding: 'utf8',
  });

  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.dataset, 'stdin');
  assert.equal(report.tierOneGames, 20);
  assert.equal(report.pairedTransitions, 1);
  assert.equal(report.scoredTransitions, 1);
  assert.match(report.forecastCountScope, /Patch-signal-supported/);
  assert.ok(report.modernBaselineForecastCount > 0);
  assert.equal(report.balanceFeedMatchedPatchCount, 2);
  assert.deepEqual(report.balanceFeedMatchedPatches, ['26.23', '26.24']);
  assert.equal(report.rolePickSource, 'draft-turn index');
  assert.equal(report.rolePickRecords, rolePicks.length);
  assert.equal(report.roleSoftmaxAvailable, true);
  assert.equal(report.ablation.find(({ stage }) => stage === 'roleSoftmax')?.status, 'measured');
  assert.ok(report.forecastCount >= 2);
  assert.equal(report.baselineComparison.modernTransitionCount, 1);
  assert.ok(report.baselineComparison.lastPatch.brierScoreAtFivePercent >= 0);
  assert.ok(report.baselineComparison.rollingRecentPatches.logLossAtFivePercent >= 0);
  assert.ok(report.baselineComparison.currentSignalModel.signalSupportedForecastCount > 0);
  assert.equal(report.transitionDiagnostics.find(({ targetPatch }) => targetPatch === '26.24')?.signalModelStatus, 'signal-scored');
  assert.ok(report.baselineComparison.modern.currentSignalModel.reliabilityCurve.length > 0);
  assert.equal(report.baselineComparison.modern.currentSignalModel.reliabilityCurve
    .reduce((sum, bin) => sum + bin.forecastCount, 0), report.baselineComparison.modern.currentSignalModel.forecastCount);
  assert.ok(report.spearmanRankCorrelation === null
    || (Number.isFinite(report.spearmanRankCorrelation)
      && report.spearmanRankCorrelation >= -1 && report.spearmanRankCorrelation <= 1));
  for (const hitRate of [report.top10RiserHitRate, report.top10FallerHitRate]) {
    assert.ok(hitRate === null || (Number.isFinite(hitRate) && hitRate >= 0 && hitRate <= 1));
  }
  assert.ok(Number.isFinite(report.ridgeMetrics.meanAbsoluteErrorPp));
  assert.ok(Number.isFinite(report.heuristicMetrics.meanAbsoluteErrorPp));
  assert.ok(Number.isFinite(report.ridgeMeanErrorImprovementPp));
  assert.ok(report.heuristicMetrics.spearmanRankCorrelation === null
    || (report.heuristicMetrics.spearmanRankCorrelation >= -1 && report.heuristicMetrics.spearmanRankCorrelation <= 1));
});

test('patch-meta backtest marks accuracy metrics unavailable when no transition can be scored', () => {
  const result = spawnSync(process.execPath, [scriptPath, '--stdin'], {
    input: JSON.stringify({ scoutingGames: [], patchBalanceFeed: {} }),
    encoding: 'utf8',
  });

  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.forecastCount, 0);
  assert.equal(report.modernBaselineForecastCount, 0);
  assert.equal(report.pairedTransitions, 0);
  assert.equal(report.spearmanRankCorrelation, null);
  assert.equal(report.top10RiserHitRate, null);
  assert.equal(report.top10FallerHitRate, null);
  assert.equal(report.meanAbsoluteErrorPp, null);
  assert.equal(report.maxAbsoluteErrorPp, null);
  assert.equal(report.ridgeMeanErrorImprovementPp, null);
  assert.equal(report.heuristicMetrics.meanAbsoluteErrorPp, null);
  assert.equal(report.completeGameEvaluation.status, 'insufficient-transitions');
  assert.equal(report.completeGameEvaluation.transitionCount, 0);
  assert.equal(report.completeGameEvaluation.predictors.dirichletMultinomial.meanAbsoluteErrorPp, null);
  assert.equal(report.productionTargetEligibilityAppliedToBacktest, false);
});

test('CLI reports complete-draft baseline, rolling, signal, and Dirichlet metrics plus eligibility diagnostics', () => {
  const scoutingGames = [
    ...Array.from({ length: 11 }, (_, index) => makeCompleteGame('26.20', index, true)),
    ...Array.from({ length: 11 }, (_, index) => makeCompleteGame('26.21', index, index < 5)),
  ];
  const rolePicks = scoutingGames.flatMap((game) => game.actions.filter((action) => action.type === 'pick').map((action) => ({
    gameId: game.gameId, teamId: action.teamId, championId: action.championId,
    role: action.championId === 41 ? 'MID' : 'TOP',
  })));
  const result = spawnSync(process.execPath, [scriptPath, '--stdin'], {
    input: JSON.stringify({ scoutingGames, patchBalanceFeed: {}, rolePicks }),
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  const evaluation = report.completeGameEvaluation;
  assert.equal(report.scoutingGamesInputCount, 22);
  assert.equal(report.tierOneRawRowsBeforeDeduplication, 22);
  assert.equal(report.tierOneDuplicateRowsRemoved, 0);
  assert.equal(evaluation.transitionCount, 1);
  assert.equal(evaluation.productionTargetEligibilityApplied, false);
  assert.deepEqual(evaluation.diagnostics[0].targetPatch, '26.21');
  assert.equal(evaluation.diagnostics[0].targetGames, 11);
  assert.equal(evaluation.diagnostics[0].targetWithinProductionTenGameWindow, false);
  assert.equal(evaluation.diagnostics[0].rejected, false);
  assert.deepEqual(Object.keys(evaluation.predictors).sort(), [
    'currentSignalModel', 'dirichletMultinomial', 'lastPatch', 'rollingRecentPatches',
  ]);
  const forecastCounts = Object.values(evaluation.predictors).map(({ forecastCount }) => forecastCount);
  assert.equal(new Set(forecastCounts).size, 1);
  assert.ok(evaluation.predictors.dirichletMultinomial.brierScoreAtFivePercent >= 0);
  assert.ok(evaluation.predictors.rollingRecentPatches.reliabilityCurve.length > 0);
  assert.ok(report.playedPatchesWithoutFeed.includes('26.20'));
  assert.equal(report.productionTargetEligibilityAppliedToBacktest, false);
  assert.doesNotMatch(JSON.stringify(report), /NaN|Infinity|undefined/);
});