import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPatchMatchupMatrix,
  buildPatchExposureEvidence,
  buildPatchMetaByChampion,
  buildPatchOverview,
  buildRolePoolSeriesEvidence,
  applyLogitPatchAdjustment,
  calculateCumulativeSystemExposure,
  calculateCumulativePatchAdjustment,
  comparePatchChronology,
  countPatchOverviewGamesByPatch,
  CURRENT_LIVE_PATCH,
  decayCumulativePatchAdjustment,
  fitPatchImpactCalibration,
  getPatchProjectionConfidenceTier,
  formatPatchOverviewCauseDescription,
  formatPatchOverviewCoachTag,
  formatPatchOverviewImpactNote,
  formatPatchOverviewRoleFitNote,
  formatPatchLabel,
  formatPatchOptionLabel,
  isCurrentLivePatch,
  listPatchOverviewLeagues,
  listPatchOverviewPatches,
  parsePatchKey,
  patchChangeTypeWeight,
  projectRolePoolPresence,
  projectPatchMatchupRipples,
  projectPatchSynergyRipples,
  runPatchImpactWalkForwardBacktest,
  sortPatchOverviewMovers,
  sortPatchOverviewProjections,
  togglePatchOverviewMoverSort,
  togglePatchOverviewProjectionSort,
  togglePatchOverviewSort,
} from './patchMeta.ts';
import { createPatchBalanceFeed } from './patchBalanceFeed.ts';

function game(gameId, patch, winnerTeamId, picks, bans = []) {
  let pickSlot = 0;
  const actions = [
    ...picks.map(([side, teamId, championId]) => ({ side, teamId, championId, type: 'pick', pickSlot: ++pickSlot })),
    ...bans.map(([side, teamId, championId]) => ({ side, teamId, championId, type: 'ban' })),
  ];
  return { gameId, seriesId: `series-${gameId}`, gameNumber: 1, patch, winnerTeamId, actions };
}

function overviewGame(gameId, patch, event, winnerTeamId, bluePicks, redPicks, bans = []) {
  let sequenceNumber = 0;
  const actions = [
    ...bluePicks.map((championId, index) => ({ sequenceNumber: ++sequenceNumber, teamId: 'blue-team', side: 'blue', championId, type: 'pick', pickSlot: index + 1 })),
    ...redPicks.map((championId, index) => ({ sequenceNumber: ++sequenceNumber, teamId: 'red-team', side: 'red', championId, type: 'pick', pickSlot: index + 1 })),
    ...bans.map(([side, championId]) => ({ sequenceNumber: ++sequenceNumber, teamId: `${side}-team`, side, championId, type: 'ban' })),
  ];
  return { gameId, seriesId: `series-${gameId}`, gameNumber: 1, patch, event, winnerTeamId, actions };
}

function rolePicksForGames(games, championById) {
  return games.flatMap((game) => game.actions
    .filter((action) => action.type === 'pick')
    .flatMap((action) => (championById.get(action.championId)?.roles ?? []).map((role) => ({
      gameId: game.gameId, teamId: action.teamId, championId: action.championId, role,
    }))));
}

function makePairedCohortGames() {
  const rates = {
    LCK: { '26.20': 4, '26.21': 6, '26.22': 10 },
    LEC: { '26.20': 4, '26.21': 5, '26.22': 9 },
  };
  return Object.entries(rates).flatMap(([event, patchCounts]) => Object.entries(patchCounts).flatMap(([patch, targetGames]) =>
    Array.from({ length: 20 }, (_, index) => overviewGame(
      `${event}-${patch}-${index}`, patch, event, 'blue-team',
      [index < targetGames ? 1 : 8, 2, 3, 9, 10], [4, 5, 6, 7, 11],
    ))));
}

test('normalizes legacy season patches and year-format patches to one canonical label', () => {
  assert.deepEqual(parsePatchKey('15.17'), { year: 2025, patch: 17 });
  assert.deepEqual(parsePatchKey('16.17'), { year: 2026, patch: 17 });
  assert.deepEqual(parsePatchKey('26.24'), parsePatchKey('16.24'));
  assert.equal(formatPatchLabel('15.17'), '25.17');
  assert.equal(formatPatchLabel('15.1.1'), '25.S1.1', 'Data Dragon IDs use Riot’s actual 2025 season patch names');
  assert.equal(formatPatchLabel('15.5'), '25.5', 'the 2025 numbering returned to year.patch after S1.4');
  assert.equal(formatPatchLabel('16.17'), '26.17');
  assert.equal(formatPatchLabel('26.24'), '26.24');
  assert.equal(formatPatchLabel('14.24'), '14.24', 'pre-2025 patch numbering remains unchanged');
  assert.equal(formatPatchLabel('lolpatch_7.20'), '7.20', 'legacy Data Dragon patch names normalize to their real patch label');
  assert.equal(formatPatchLabel('1.0.0.151'), '1.0.0.151', 'early client patch identifiers retain their full version');
  assert.equal(formatPatchLabel('1.0.0.94b'), '1.0.0.94b', 'lettered official patches keep their release suffix');
  assert.equal(formatPatchLabel('3.1'), '3.01', 'early 2013 releases retain Riot’s zero-padded patch names');
  assert.equal(formatPatchLabel('3.10a'), '3.10a', 'lettered balance patches retain their published name');
  assert.deepEqual(parsePatchKey('25.S1.1'), { year: 2025, patch: 1 });
  assert.deepEqual(parsePatchKey('lolpatch_7.20'), { year: 2017, patch: 20 });
  assert.deepEqual(parsePatchKey('1.0.0.151'), { year: 2012, patch: 151 });
  assert.deepEqual(parsePatchKey('1.0.0.108'), { year: 2011, patch: 108 });
  assert.deepEqual(parsePatchKey('0.9.25.34'), { year: 2009, patch: 0 });
  assert.equal(formatPatchLabel('16.1'), '26.1');
  assert.equal(formatPatchLabel('not-a-patch'), 'not-a-patch');
  assert.ok(comparePatchChronology('16.3', '15.24') > 0);
  assert.ok(comparePatchChronology('15.5', '15.4') > 0);
  assert.ok(comparePatchChronology('26.2', '16.10') < 0);
  assert.equal(comparePatchChronology('16.24', '26.24'), 0);
  assert.equal(formatPatchLabel('26.01'), '26.1');
  assert.ok(comparePatchChronology('26.24', '26.01') > 0);
  assert.equal(CURRENT_LIVE_PATCH, '26.24');
  assert.equal(isCurrentLivePatch('26.24'), true);
  assert.equal(isCurrentLivePatch('16.24'), true, 'legacy season format of the live patch still identifies as current');
  assert.equal(isCurrentLivePatch('16.17'), false, 'historical patches are not mislabeled as the live patch');
  assert.equal(isCurrentLivePatch('15.17'), false);
});

test('cumulative patch adjustments walk every feed patch, exclude the reference, and clamp to fifteen points', () => {
  const feed = createPatchBalanceFeed({
    '26.20': { champions: [{ championId: 1, direction: 'nerf', impactScore: -1, coachTag: 'OLD NERF' }] },
    '26.21': { champions: [{ championId: 1, direction: 'buff', impactScore: 0.5, coachTag: 'Q BUFF' }] },
    '26.22': { champions: [{ championId: 1, direction: 'buff', impactScore: 0.5, coachTag: 'W BUFF' }] },
    '26.23': { champions: [{ championId: 1, direction: 'nerf', impactScore: -0.5, coachTag: 'E NERF' }] },
    '16.24.1': { champions: [{ championId: 1, direction: 'buff', impactScore: 0.5, coachTag: 'R BUFF' }] },
  });
  const calibration = {
    mode: 'EMPIRICAL', pairedPatchCount: 2,
    observationsByDirection: { buff: 3, nerf: 2, system_shift: 0 },
    alphaByDirection: { buff: 7, nerf: 7, system_shift: 7 },
  };
  const gap = calculateCumulativePatchAdjustment(feed, calibration, '26.20', '26.24', 1);
  assert.deepEqual(gap.traversedPatches, ['26.21', '26.22', '26.23', '26.24']);
  assert.equal(gap.deltaPp, 7);
  assert.equal(calculateCumulativePatchAdjustment(feed, calibration, '26.23', '16.24.1', 1).deltaPp, 3.5);

  const cappedFeed = createPatchBalanceFeed(Object.fromEntries(['26.21', '26.22', '26.23', '26.24'].map((patch) => [patch, {
    champions: [{ championId: 1, direction: 'buff', impactScore: 1, coachTag: 'STACKED BUFF' }],
  }])));
  assert.equal(calculateCumulativePatchAdjustment(cappedFeed, calibration, '26.20', '26.24', 1).deltaPp, 15);
  assert.deepEqual([0, 4, 8].map((games) => decayCumulativePatchAdjustment(15, games)), [15, 7.5, 0]);
});

test('patch change type weights preserve material changes and damp minor adjustments', () => {
  const feed = createPatchBalanceFeed({
    '26.24': { champions: [
      { championId: 1, direction: 'buff', impactScore: 0.5, coachTag: 'BASE BUFF', changeType: 'base' },
      { championId: 2, direction: 'buff', impactScore: 0.5, coachTag: 'MINOR BUFF', changeType: 'minor' },
    ] },
  });
  const calibration = { mode: 'EMPIRICAL', pairedPatchCount: 2, observationsByDirection: { buff: 2, nerf: 0, system_shift: 0 }, alphaByDirection: { buff: 7, nerf: 7, system_shift: 7 } };

  assert.equal(patchChangeTypeWeight('base'), 1);
  assert.equal(patchChangeTypeWeight('cooldown'), 0.9);
  assert.equal(patchChangeTypeWeight('minor'), 0.35);
  assert.equal(calculateCumulativePatchAdjustment(feed, calibration, '26.23', '26.24', 1).deltaPp, 3.5);
  assert.ok(Math.abs(calculateCumulativePatchAdjustment(feed, calibration, '26.23', '26.24', 2).deltaPp - 1.225) < 1e-10);
  assert.ok(patchChangeTypeWeight('mechanic', 'Q COOLDOWN BUFF') > patchChangeTypeWeight('mechanic', 'AP RATIO TWEAK'));
});

test('logit patch scaling respects headroom and directional baseline sensitivity', () => {
  const lowPresenceBuff = applyLogitPatchAdjustment(10, 7);
  const contestedStapleNerf = applyLogitPatchAdjustment(70, -7);
  assert.ok(lowPresenceBuff > 10 && lowPresenceBuff - 10 < 70 - contestedStapleNerf,
    'a low-presence buff is damped while a contested-staple nerf can move farther');
  assert.ok(99 < applyLogitPatchAdjustment(99, 15) && applyLogitPatchAdjustment(99, 15) <= 100);
  assert.ok(0 <= applyLogitPatchAdjustment(0.1, -15));
  assert.ok(applyLogitPatchAdjustment(50, 15) - 50 <= 15);
  assert.ok(applyLogitPatchAdjustment(50, -15) - 50 >= -15);
  assert.ok([lowPresenceBuff, contestedStapleNerf].every(Number.isFinite));
});

test('role pool projections redistribute bounded nerf vacancies and preserve the zero-baseline deadzone', () => {
  const projections = projectRolePoolPresence([
    { championId: 1, baselinePresenceRate: 60, roleShares: { TOP: 1 }, patchAdjustmentPp: -7 },
    { championId: 2, baselinePresenceRate: 25, roleShares: { TOP: 1 }, patchAdjustmentPp: 0 },
    { championId: 3, baselinePresenceRate: 10, roleShares: { TOP: 1 }, patchAdjustmentPp: 0 },
    { championId: 4, baselinePresenceRate: 0, roleShares: { TOP: 1 }, patchAdjustmentPp: 1 },
    { championId: 5, baselinePresenceRate: 0, roleShares: { TOP: 1 }, patchAdjustmentPp: 1, directBuff: true },
    { championId: 6, baselinePresenceRate: 0, roleShares: { TOP: 1 }, patchAdjustmentPp: 2 },
  ]);
  const donor = projections.get(1);
  const contender = projections.get(2);
  assert.ok(donor.roleProjectedPresenceRates.TOP < 60);
  assert.ok(contender.roleProjectedPresenceRates.TOP > 25, 'a strong remaining role contender receives some vacated presence');
  assert.ok(projections.get(4).projectedPresenceRate === 0, 'unshifted zero-baseline champions stay pinned at zero');
  assert.ok(projections.get(5).projectedPresenceRate > 0, 'a direct buff can lift a zero-baseline champion');
  assert.ok(projections.get(6).projectedPresenceRate > 0, 'a strong positive net signal can lift a zero-baseline champion');
  assert.ok(contender.redistributedPresencePp > 0 && contender.redistributedPresencePp <= 4);
  const adcNormalized = projectRolePoolPresence([{
    championId: 7, baselinePresenceRate: 40, roleShares: { ADC: 1 }, patchAdjustmentPp: 0,
  }]).get(7);
  assert.equal(adcNormalized.roleProjectedPresenceRates.BOT, 40, 'ADC role-share input normalizes to BOT');
  for (const entry of projections.values()) {
    assert.ok(entry.projectedPresenceRate >= 0 && entry.projectedPresenceRate <= 100);
    assert.ok(entry.projectedPresenceRate - entry.baselinePresenceRate >= -15);
    assert.ok(entry.projectedPresenceRate - entry.baselinePresenceRate <= 15);
  }
  assert.doesNotMatch(JSON.stringify([...projections.values()]), /NaN|Infinity|undefined/);

  const deepPool = projectRolePoolPresence([
    { championId: 11, baselinePresenceRate: 65, roleShares: { TOP: 1 }, patchAdjustmentPp: -15 },
    { championId: 12, baselinePresenceRate: 20, roleShares: { TOP: 1 }, patchAdjustmentPp: -7 },
    { championId: 13, baselinePresenceRate: 9, roleShares: { TOP: 1 }, patchAdjustmentPp: 0, rolePickGames: { TOP: 20 }, roleBanGames: { TOP: 3 }, roleSeriesDepth: { TOP: 4 } },
    { championId: 14, baselinePresenceRate: 6, roleShares: { TOP: 1 }, patchAdjustmentPp: 0, rolePickGames: { TOP: 20 }, roleBanGames: { TOP: 3 }, roleSeriesDepth: { TOP: 4 } },
    { championId: 15, baselinePresenceRate: 4, roleShares: { TOP: 1 }, patchAdjustmentPp: 0 },
  ]);
  assert.ok(deepPool.get(13).roleProjectedPresenceRates.TOP > 9, 'the reliable third role option gains a secondary lift under series demand');
  assert.ok(deepPool.get(14).roleProjectedPresenceRates.TOP > 6, 'the reliable fourth role option remains eligible for pool redistribution');
  assert.equal(deepPool.get(15).roleProjectedPresenceRates.TOP, 4, 'an unproven deeper option does not receive equal redistribution weight');
});

test('item/system changes project a bounded, role-scoped pick-exposure estimate, not item ownership', () => {
  const games = Array.from({ length: 4 }, (_, index) => overviewGame(
    `exposure-${index}`, '26.23', 'LCK Spring', 'blue-team', index < 2 ? [1, 2] : [2, 5], [3, 4],
  ));
  const rolePicks = games.flatMap((entry) => entry.actions.filter((action) => action.type === 'pick').map((action) => ({
    gameId: entry.gameId, teamId: action.teamId, championId: action.championId,
    role: action.championId === 1 ? 'TOP' : action.championId === 2 ? 'MID' : 'SUPPORT',
  })));
  const feed = createPatchBalanceFeed({
    '26.24': { champions: [], systemShifts: [{
      direction: 'system_buff', impactScore: 1, coachTag: 'ITEM SYSTEM BUFF', itemName: 'Test Item',
      changeType: 'system', affectedRoles: ['Top'],
    }] },
  });
  const calibration = { mode: 'EMPIRICAL', pairedPatchCount: 2, observationsByDirection: { buff: 0, nerf: 0, system_shift: 0 }, alphaByDirection: { buff: 7, nerf: 7, system_shift: 7 } };
  const exposure = buildPatchExposureEvidence(games, rolePicks);
  const projections = calculateCumulativeSystemExposure(feed, calibration, '26.23', '26.24', exposure);

  assert.equal(exposure.get(1).rolePickGames.Top, 2);
  assert.ok(projections.get(1).deltaPp > 0 && projections.get(1).deltaPp <= 3);
  assert.equal(projections.has(2), false, 'mid-lane pick history is outside the item change role scope');

  const overview = buildPatchOverview(games, ['26.23'], {
    patch: '26.24', championById: new Map([[1, { name: 'Top Pick', roles: ['Top'] }]]),
    patchBalanceFeed: feed, rolePicks,
  });
  const projected = overview.champions.find((entry) => entry.championId === 1);
  assert.ok(projected.systemExposurePp > 0);
  assert.match(projected.proImpactNote, /indirect \+[\d.]+ pp system effect from Test Item; this is a role-history proxy, not item purchase data/i);
  assert.ok(projected.projectionCauses.some((cause) => cause.kind === 'system' && cause.itemName === 'Test Item' && cause.estimatedShiftPp > 0));
  assert.match(formatPatchOverviewCauseDescription(projected.projectionCauses.find((cause) => cause.kind === 'system'), 'Top Pick'), /Test Item received a buff \(Item system buff\)\./);
  assert.equal(projected.patchTrendPp, null);
  assert.equal(projected.patchWinRate, 0);
  assert.doesNotMatch(JSON.stringify(overview), /NaN|Infinity|undefined/);
});

test('projection explanations use coach-friendly sentences for role fit and modeled drivers', () => {
  assert.equal(
    formatPatchOverviewRoleFitNote({ TOP: 199, BOT: 1 }, { TOP: 0.995, BOT: 0.005 }),
    'Historically played Top in 99.5% of recorded pro role assignments.',
  );
  assert.equal(
    formatPatchOverviewRoleFitNote({ TOP: 199, BOT: 1 }, { TOP: 0.995, BOT: 0.005 }, 'ADC'),
    'Historically played Bot in 0.5% of recorded pro role assignments.',
    'ADC uses the canonical Bot label in the role explanation',
  );
  assert.equal(formatPatchOverviewCoachTag('Q CD BUFF'), 'Q CD buff');

  const impactNote = formatPatchOverviewImpactNote({
    estimatedPresenceShiftPp: 0.2,
    directChangeCount: 1,
    matchupRipplePp: -0.3,
    matchupSourceName: 'Rumble',
    matchupRole: 'TOP',
    systemExposurePp: 0.2,
    systemItemNames: ['Iceborn Gauntlet'],
  });
  assert.match(impactNote, /presence to rise by 0\.2 pp/i);
  assert.match(impactNote, /Tougher Top-lane pressure from Rumble is estimated at -0\.3 pp/);
  assert.match(impactNote, /indirect \+0\.2 pp system effect from Iceborn Gauntlet; this is a role-history proxy, not item purchase data/);
  assert.match(impactNote, /Direct champion balance changes are included in the estimate/);
  assert.doesNotMatch(impactNote, /[A-Z]{3,}\s·|NaN|undefined/);
  assert.equal(formatPatchOverviewImpactNote({
    estimatedPresenceShiftPp: 0,
    directChangeCount: 0,
    matchupRipplePp: 0,
    systemExposurePp: 0,
  }), 'The estimate remains at the last pro baseline. No direct patch changes or major matchup/system drivers are linked to this estimate.');
  assert.match(formatPatchOverviewImpactNote({
    estimatedPresenceShiftPp: 0.4,
    directChangeCount: 0,
    matchupRipplePp: 0,
    systemExposurePp: 0,
    roleRedistributionPp: 1.2,
  }), /Role-pool competition is projected to return 1\.2 pp to this champion/);
});

test('empirical patch elasticity uses paired recorded patches and falls back below two pairs', () => {
  const makeCalibrationPatch = (patch, championOnePresence) => Array.from({ length: 10 }, (_, index) => overviewGame(
    `${patch}-${index}`, patch, 'LCK', 'blue-team', [2, 3, 4, 5, 6], [7, 8, 9, 10, 11],
    index < championOnePresence ? [['blue', 1]] : [],
  ));
  const games = [
    ...makeCalibrationPatch('26.20', 2),
    ...makeCalibrationPatch('26.21', 3),
    ...makeCalibrationPatch('26.22', 4),
  ];
  const feed = createPatchBalanceFeed({
    '26.20': { champions: [] },
    '26.21': { champions: [{ championId: 1, direction: 'buff', impactScore: 1, coachTag: 'Q BUFF' }] },
    '26.22': { champions: [{ championId: 1, direction: 'buff', impactScore: 1, coachTag: 'Q BUFF' }] },
  });
  const empirical = fitPatchImpactCalibration(games, feed);
  assert.equal(empirical.mode, 'EMPIRICAL');
  assert.equal(empirical.pairedPatchCount, 2);
  assert.equal(empirical.alphaByDirection.buff, 10);
  assert.equal(empirical.observationsByDirection.buff, 2);

  const fallback = fitPatchImpactCalibration(games.slice(0, 20), feed);
  assert.equal(fallback.mode, 'DEFAULT ±7pp PRIOR');
  assert.equal(fallback.pairedPatchCount, 1);
  assert.equal(fallback.alphaByDirection.buff, 7);
});

test('empirical buff and nerf elasticities are fitted independently', () => {
  const makePatch = (patch, buffGames, nerfGames) => Array.from({ length: 10 }, (_, index) => {
    const bluePicks = [3, 4];
    if (index < buffGames) bluePicks.push(1);
    if (index < nerfGames) bluePicks.push(2);
    return overviewGame(`${patch}-${index}`, patch, 'LCK', 'blue-team', bluePicks, [5, 6]);
  });
  const games = [
    ...makePatch('26.20', 1, 8),
    ...makePatch('26.21', 2, 8),
    ...makePatch('26.22', 2, 6),
  ];
  const feed = createPatchBalanceFeed({
    '26.20': { champions: [] },
    '26.21': { champions: [{ championId: 1, direction: 'buff', impactScore: 1, coachTag: 'Q DAMAGE BUFF' }] },
    '26.22': { champions: [{ championId: 2, direction: 'nerf', impactScore: -1, coachTag: 'BASE STAT NERF' }] },
  });
  const calibration = fitPatchImpactCalibration(games, feed);
  assert.equal(calibration.mode, 'EMPIRICAL');
  assert.equal(calibration.pairedPatchCount, 2);
  assert.equal(calibration.observationsByDirection.buff, 1);
  assert.equal(calibration.observationsByDirection.nerf, 1);
  assert.ok(calibration.alphaByDirection.nerf > calibration.alphaByDirection.buff,
    'the observed contested-staple nerf receives a stronger fitted elasticity than the buff');
});

test('cohort sensitivity shrinks toward the global calibration and walk-forward scoring is deterministic', () => {
  const games = makePairedCohortGames();
  const feed = createPatchBalanceFeed({
    '26.20': { champions: [] },
    '26.21': { champions: [{ championId: 1, direction: 'buff', impactScore: 1, coachTag: 'Q BUFF' }] },
    '26.22': { champions: [{ championId: 1, direction: 'buff', impactScore: 1, coachTag: 'Q BUFF' }] },
  });
  const global = fitPatchImpactCalibration(games, feed);
  const lck = fitPatchImpactCalibration(games, feed, { cohortLeague: 'LCK' });
  assert.equal(lck.cohortLeague, 'LCK');
  assert.equal(lck.cohortPairedPatchCount, 2);
  assert.equal(lck.cohortObservationsByDirection.buff, 2);
  assert.ok(lck.cohortBlendWeight > 0 && lck.cohortBlendWeight < 1);
  assert.ok(Math.abs(lck.alphaByDirection.buff - 15) < Math.abs(global.alphaByDirection.buff - 15),
    'LCK-specific sensitivity is partially blended toward its cohort estimate rather than replacing the global prior');
  assert.ok(lck.alphaByDirection.buff >= -15 && lck.alphaByDirection.buff <= 15);

  const backtest = runPatchImpactWalkForwardBacktest(games, feed, { maxErrorPp: 25 });
  assert.deepEqual(backtest, runPatchImpactWalkForwardBacktest(games, feed, { maxErrorPp: 25 }), 'the walk-forward result is deterministic');
  assert.equal(backtest.pairedPatchCount, 2);
  assert.equal(backtest.forecastCount, 2);
  assert.ok(Number.isFinite(backtest.meanAbsoluteErrorPp) && Number.isFinite(backtest.maxAbsoluteErrorPp));
  assert.ok(backtest.maxAbsoluteErrorPp <= 25 && backtest.withinErrorBound, 'the scored forecasts stay within the configured error bound');
  assert.ok(['High', 'Medium', 'Low'].includes(backtest.confidenceTier));
  assert.equal(getPatchProjectionConfidenceTier({ ...backtest, confidenceTier: 'High', forecastCount: 12 }, 12, true), 'High');
  assert.equal(getPatchProjectionConfidenceTier(backtest, 1, true), 'Low', 'a thin prior sample remains low confidence');
  assert.doesNotMatch(JSON.stringify({ global, lck, backtest }), /NaN|Infinity|undefined/);
});

test('aggregates patch-wide picks, bans, pick slots, outcomes, and strength labels', () => {
  const games = [
    ...Array.from({ length: 7 }, (_, index) => game(`power-${index}`, '16.2', index < 4 ? 'blue' : 'red', [['blue', 'blue', 1], ['red', 'red', 2]])),
    ...Array.from({ length: 7 }, (_, index) => game(`staple-${index}`, '16.2', index < 3 ? 'blue' : 'red', [['blue', 'blue', 4], ['red', 'red', 5]])),
    game('ban-1', '16.2', 'blue', [['blue', 'blue', 8], ['red', 'red', 9]], [['blue', 'blue', 10]]),
  ];
  const result = buildPatchMetaByChampion(games, ['16.2'], { minimumPatchGames: 2, leagues: ['LPL', 'LCK', 'LEC'] });
  assert.equal(result.patchGamesTotal, 15);
  assert.equal(result.patchWindow, 'Patch 26.2');
  assert.deepEqual(result.leagues, ['LCK', 'LEC', 'LPL']);
  assert.equal(result.cohortLabel, '15 indexed Patch 26.2 games across LCK/LEC/LPL');
  assert.equal(result.champions[1].patchPickCount, 7);
  assert.equal(result.champions[1].patchWins, 4);
  assert.equal(result.champions[1].patchWinRate, 4 / 7);
  assert.equal(result.champions[1].patchPresenceRate, 7 / 15);
  assert.equal(result.champions[1].patchAvgPickOrder, 1);
  assert.equal(result.champions[1].patchTierLabel, 'Patch Power Pick');
  assert.equal(result.champions[4].patchTierLabel, 'Contested Staple');
  assert.equal(result.champions[5].patchTierLabel, 'Patch Power Pick');
  assert.equal(result.champions[10].patchTierLabel, 'Pocket / Comfort Pick');
  assert.equal(result.champions[10].patchBanCount, 1);
});

test('falls back across recent patches until the minimum sample is met and tolerates missing patch tags', () => {
  const games = [game('new-1', '16.2', 'blue', [['blue', 'blue', 1], ['red', 'red', 2]])]
    .concat(Array.from({ length: 3 }, (_, index) => game(`old-${index}`, '16.1', 'red', [['blue', 'blue', 4], ['red', 'red', 2]])));
  const fallback = buildPatchMetaByChampion(games, ['16.2', '16.1'], { minimumPatchGames: 4 });
  assert.equal(fallback.activePatch, '26.2');
  assert.deepEqual(fallback.patches, ['26.2', '26.1']);
  assert.equal(fallback.patchGamesTotal, 4);
  assert.equal(fallback.usedFallback, true);
  assert.match(fallback.patchWindow, /recent-patch sample/);
  assert.equal(fallback.cohortLabel, '4 indexed Patches 26.2 + 26.1 games');

  const untagged = buildPatchMetaByChampion([game('untagged', undefined, 'blue', [['blue', 'blue', 1], ['red', 'red', 2]])], [], { minimumPatchGames: 10 });
  assert.equal(untagged.patchGamesTotal, 1);
  assert.equal(untagged.patchWindow, 'All indexed games · patch tags unavailable');
  assert.equal(untagged.champions[1].patchWinRate, 1);
});

test('honors explicit current, last-two-patches, and all-indexed cohort scopes', () => {
  const scopedGame = (gameId, patch) => game(gameId, patch, 'blue', [['blue', 'blue', 1], ['red', 'red', 2]]);
  const games = [
    ...Array.from({ length: 3 }, (_, index) => scopedGame(`cur-${index}`, '16.3')),
    ...Array.from({ length: 2 }, (_, index) => scopedGame(`prev-${index}`, '16.2')),
    scopedGame('old-0', '16.1'),
  ];
  const current = buildPatchMetaByChampion(games, ['16.3', '16.2', '16.1'], { scope: 'current' });
  assert.deepEqual(current.patches, ['26.3']);
  assert.equal(current.patchGamesTotal, 3);
  assert.equal(current.cohortLabel, '3 indexed Patch 26.3 games');

  const lastTwo = buildPatchMetaByChampion(games, ['16.3', '16.2', '16.1'], { scope: 'last-two' });
  assert.deepEqual(lastTwo.patches, ['26.3', '26.2']);
  assert.equal(lastTwo.patchGamesTotal, 5);

  const all = buildPatchMetaByChampion(games, ['16.3', '16.2', '16.1'], { scope: 'all' });
  assert.deepEqual(all.patches, ['26.3', '26.2', '26.1']);
  assert.equal(all.patchGamesTotal, 6);
  assert.match(all.patchWindow, /All indexed patches \(3\)/);
});

test('does not turn missing winner metadata into losses or fabricate finite win rates', () => {
  const result = buildPatchMetaByChampion([game('missing', '16.2', undefined, [['blue', 'blue', 1], ['red', 'red', 2]])], ['16.2']);
  assert.equal(result.champions[1].patchPickCount, 1);
  assert.equal(result.champions[1].patchOutcomePicks, 0);
  assert.equal(result.champions[1].patchWinRate, null);
  assert.ok(Number.isFinite(result.champions[1].patchPresenceRate));
  assert.equal(result.champions[1].patchTierLabel, 'High Presence · WR unavailable');
});

test('Patch Overview filters by league, role, and side and computes picks-only trend with bounded rates', () => {
  const games = [
    overviewGame('current-a', '26.24', 'LCK Spring', 'blue-team', [1, 3], [2, 4], [['blue', 7]]),
    overviewGame('current-b', '26.24', 'LCK Summer', 'red-team', [3, 5], [4, 6], [['blue', 1]]),
    overviewGame('current-lec', '26.24', 'LEC Spring', 'blue-team', [8, 9], [10, 11]),
    overviewGame('prior-a', '26.23', 'LCK Spring', 'blue-team', [1, 3], [2, 4]),
    overviewGame('prior-b', '26.23', 'LCK Summer', 'red-team', [1, 5], [2, 6]),
  ];
  const championById = new Map([
    [1, { name: 'Carry', roles: ['ADC'] }], [2, { name: 'Mage', roles: ['Mid'] }],
    [3, { name: 'Topper', roles: ['Top'] }], [4, { name: 'Support', roles: ['Support'] }],
    [5, { name: 'Bruiser', roles: ['Top'] }], [6, { name: 'Jungler', roles: ['Jungle'] }],
    [7, { name: 'Banned', roles: ['ADC'] }],
  ]);
  const rolePicks = rolePicksForGames(games, championById);
  const overview = buildPatchOverview(games, ['26.24', '26.23'], {
    patch: '16.24', league: 'LCK', role: 'BOT', side: 'blue', sort: 'presence', championById, rolePicks,
  });

  assert.equal(overview.patch, '26.24');
  assert.equal(overview.previousPatch, '26.23');
  assert.equal(overview.patchGamesTotal, 2);
  assert.equal(overview.blueWinRate, 50);
  assert.equal(overview.redWinRate, 50);
  const carry = overview.champions.find((entry) => entry.championId === 1);
  assert.deepEqual(carry.roles, ['Bot'], 'ADC catalog roles normalize to BOT');
  assert.equal(carry.patchPickCount, 1);
  assert.equal(carry.patchBanCount, 1);
  assert.equal(carry.patchPickRate, 50);
  assert.equal(carry.patchBanRate, 50);
  assert.equal(carry.patchPresenceRate, 100);
  assert.equal(carry.patchGamesCount, 2);
  assert.equal(carry.patchTrendPp, -50, 'patch trend uses picks per game and excludes the additional ban');
  assert.equal(carry.patchPresenceTrendPp, -50, 'Meta Movers keep picks-only percentage-point deltas');
  assert.equal(carry.patchWinRate, 100);
  assert.equal(carry.hasTrend, true);
  assert.equal(overview.risers.some((entry) => entry.championId === 7), false, 'ban-only appearances do not create picks-only Meta Movers');
  assert.deepEqual(listPatchOverviewLeagues(games), ['LCK', 'LEC']);
  assert.deepEqual(listPatchOverviewPatches(games, ['26.24', '26.23'], '26.22'), ['26.24', '26.23', '26.22']);

  const roleSlice = buildPatchOverview(games, ['26.24', '26.23'], {
    patch: '26.24', league: 'LCK', role: 'BOT', side: 'all', championById, rolePicks,
  });
  assert.deepEqual(roleSlice.champions.map((entry) => entry.championId), [1, 7]);
  assert.equal(roleSlice.champions.find((entry) => entry.championId === 1).patchPickCount, 1);
  assert.equal(roleSlice.champions.find((entry) => entry.championId === 1).patchBanCount, 1);
  const gamesSorted = buildPatchOverview(games, ['26.24', '26.23'], {
    patch: '26.24', league: 'LCK', sort: 'games', championById,
  });
  assert.equal(gamesSorted.champions[0].championId, 1, 'Games sorting orders champions by unique pick-or-ban appearances');
  const roleSorted = buildPatchOverview(games, ['26.24', '26.23'], {
    patch: '26.24', league: 'LCK', sort: 'role-asc', championById, rolePicks,
  });
  assert.deepEqual(roleSorted.champions.map((entry) => entry.roles[0]), ['Top', 'Top', 'Jungle', 'Mid', 'Bot', 'Bot', 'Support']);
  const flexibleChampionById = new Map([...championById].map(([championId, champion]) => [
    championId,
    championId === 2 ? { ...champion, roles: ['Mid', 'Top'] } : champion,
  ]));
  const flexibleRoleSorted = buildPatchOverview(games, ['26.24', '26.23'], {
    patch: '26.24', league: 'LCK', sort: 'role-asc', championById: flexibleChampionById, rolePicks,
  });
  assert.deepEqual(flexibleRoleSorted.champions.slice(0, 3).map((entry) => entry.championId), [3, 5, 6], 'role sorting uses played roles only, so the unplayed catalog Top lane cannot move champion 2 ahead of Jungle picks');
  const reverseRoleSorted = buildPatchOverview(games, ['26.24', '26.23'], {
    patch: '26.24', league: 'LCK', sort: 'role-desc', championById, rolePicks,
  });
  assert.deepEqual(reverseRoleSorted.champions.map((entry) => entry.roles[0]), ['Support', 'Bot', 'Bot', 'Mid', 'Jungle', 'Top', 'Top']);
});

test('Patch Overview uses played roles in the active slice and prior roles only for champions without active picks', () => {
  const games = [
    overviewGame('prior', '26.23', 'LCK Spring', 'blue-team', [1, 5], [2, 3]),
    overviewGame('current', '26.24', 'LCK Spring', 'blue-team', [1, 2], [3, 4], [['blue', 5]]),
  ];
  const rolePicks = [
    { gameId: 'prior', teamId: 'blue-team', championId: 1, role: 'MID' },
    { gameId: 'prior', teamId: 'blue-team', championId: 5, role: 'SUPPORT' },
    { gameId: 'prior', teamId: 'red-team', championId: 2, role: 'SUPPORT' },
    { gameId: 'prior', teamId: 'red-team', championId: 3, role: 'MID' },
    { gameId: 'current', teamId: 'blue-team', championId: 1, role: 'ADC' },
    { gameId: 'current', teamId: 'blue-team', championId: 2, role: 'TOP' },
    { gameId: 'current', teamId: 'red-team', championId: 3, role: 'JUNGLE' },
    { gameId: 'current', teamId: 'red-team', championId: 4, role: 'BOT' },
  ];
  const championById = new Map([
    [1, { name: 'Lucian', roles: ['Bot', 'Mid'] }],
    [2, { name: 'Pantheon', roles: ['Top', 'Support'] }],
    [3, { name: 'Flex Jungler', roles: ['Mid', 'Jungle'] }],
    [4, { name: 'Support Carry', roles: ['Bot', 'Support'] }],
    [5, { name: 'Ban Only', roles: ['Mid'] }],
  ]);
  const options = { patch: '26.24', league: 'LCK', championById, rolePicks };
  const overview = buildPatchOverview(games, ['26.24', '26.23'], options);
  assert.deepEqual(overview.champions.find((entry) => entry.championId === 1).roles, ['Bot'], 'Lucian only shows BOT, where he was played in the active slice');
  assert.deepEqual(overview.champions.find((entry) => entry.championId === 2).roles, ['Top'], 'Pantheon only shows TOP, where he was played in the active slice');
  assert.deepEqual(overview.champions.find((entry) => entry.championId === 5).roles, ['Support'], 'ban-only rows fall back to prior observed roles before catalog roles');

  const midSlice = buildPatchOverview(games, ['26.24', '26.23'], { ...options, role: 'MID' });
  assert.equal(midSlice.champions.some((entry) => entry.championId === 1), false, 'catalog MID does not qualify Lucian when the active pick was BOT');
  assert.equal(midSlice.champions.some((entry) => entry.championId === 3), false, 'catalog MID does not qualify a champion played only JUNGLE');
  const supportSlice = buildPatchOverview(games, ['26.24', '26.23'], { ...options, role: 'SUPPORT' });
  assert.equal(supportSlice.champions.some((entry) => entry.championId === 5), true, 'ban-only champions can match their prior observed role');

  const zeroGame = buildPatchOverview(games, ['26.24', '26.23'], { ...options, patch: '26.25', sort: 'role-asc' });
  assert.deepEqual(zeroGame.champions.find((entry) => entry.championId === 1).roles, ['Bot'], '0G rows use the last observed pro role rather than every catalog role');
  assert.deepEqual(zeroGame.champions.find((entry) => entry.championId === 2).roles, ['Top']);
  assert.doesNotMatch(JSON.stringify(overview), /NaN|Infinity|undefined/);
});

test('zero-game patches suppress trend deltas and count all known normalized patch games for selector labels', () => {
  const prior = overviewGame('prior', '26.23', 'LCK Spring', 'blue-team', [1, 3], [2, 4]);
  const emptyPatch = buildPatchOverview([prior], ['26.23'], {
    patch: '26.24', championById: new Map([[1, { name: 'Carry', roles: ['ADC'] }]]),
    patchBalanceFeed: { '26.24': { champions: [{ championId: 1, direction: 'buff', impactScore: 0.5, coachTag: 'Q BUFF' }] } },
  });
  assert.equal(emptyPatch.patchGamesTotal, 0);
  assert.equal(emptyPatch.champions[0].patchTrendPp, null);
  assert.equal(emptyPatch.champions[0].patchPresenceTrendPp, null);
  assert.equal(emptyPatch.champions[0].hasTrend, false);
  assert.deepEqual(emptyPatch.risers, []);
  assert.deepEqual(emptyPatch.fallers, []);

  const gameCounts = countPatchOverviewGamesByPatch([prior, { ...prior, gameId: 'data-dragon-equivalent', patch: '16.23.1' }]);
  assert.deepEqual(gameCounts, { '26.23': 2 });
  assert.equal(formatPatchOptionLabel('16.24.1', gameCounts), '26.24 · 0G · NO PRO GAMES');
  assert.equal(formatPatchOptionLabel('26.23', gameCounts), '26.23 · 2G');
});

test('zero-game champion projections combine the prior pro baseline, patch gap, alpha fallback, and role sorting', () => {
  const games = [
    overviewGame('prior-a', '26.20', 'LCK Spring', 'blue-team', [1, 2], [3, 4]),
    overviewGame('prior-b', '26.20', 'LCK Spring', 'red-team', [5, 6], [4, 7]),
  ];
  const championById = new Map([
    [1, { name: 'Aster', roles: ['ADC'] }],
    [2, { name: 'Topaz', roles: ['Top'] }],
    [3, { name: 'Morrow', roles: ['Support'] }],
    [4, { name: 'Beryl', roles: ['Mid'] }],
  ]);
  const feed = createPatchBalanceFeed({
    '26.21': { champions: [{ championId: 1, direction: 'buff', impactScore: 1, coachTag: 'Q CD BUFF' }] },
    '26.22': { champions: [{ championId: 1, direction: 'buff', impactScore: 1, coachTag: 'W DMG BUFF' }] },
    '26.23': { champions: [{ championId: 1, direction: 'buff', impactScore: 1, coachTag: 'E RANGE BUFF' }] },
    '26.24': { champions: [{ championId: 3, direction: 'nerf', impactScore: -1, coachTag: 'BASE STAT NERF' }] },
  });
  const overview = buildPatchOverview(games, ['26.20'], {
    patch: '16.24.1', championById, patchBalanceFeed: feed, sort: 'expected-impact',
  });
  const aster = overview.champions.find((entry) => entry.championId === 1);
  const morrow = overview.champions.find((entry) => entry.championId === 3);
  assert.equal(overview.patchGamesTotal, 0);
  assert.equal(aster.lastProPresenceRate, 50);
  assert.ok(aster.expectedProImpactScore > 95 && aster.expectedProImpactScore <= 100);
  assert.ok(aster.estimatedPresenceShiftPp > 14 && aster.estimatedPresenceShiftPp <= 15, 'three accumulated buffs stay within the +15pp cap');
  assert.ok(aster.projectedPresenceRate > 64 && aster.projectedPresenceRate <= 65);
  assert.match(aster.proImpactNote, /presence to rise by 14\.\d pp/i);
  assert.equal(morrow.lastProPresenceRate, 50);
  assert.ok(morrow.estimatedPresenceShiftPp >= -7 && morrow.estimatedPresenceShiftPp < -6.5, 'the fallback nerf is applied with logit headroom');
  assert.ok(morrow.projectedPresenceRate > 43 && morrow.projectedPresenceRate < 44);
  assert.ok(morrow.expectedProImpactScore > 40 && morrow.expectedProImpactScore < 50);
  assert.match(morrow.proImpactNote, /presence to fall by 7\.0 pp/i);
  assert.deepEqual(overview.champions.slice(0, 3).map((entry) => entry.championName), ['Aster', 'Morrow', 'Champion 5']);
  const lastProSorted = buildPatchOverview(games, ['26.20'], {
    patch: '26.24', championById, patchBalanceFeed: feed, sort: 'last-pro-presence',
  });
  assert.equal(lastProSorted.champions[0].championName, 'Beryl');
  const nameSorted = buildPatchOverview(games, ['26.20'], {
    patch: '26.24', championById, patchBalanceFeed: feed, sort: 'name-asc',
  });
  assert.deepEqual(nameSorted.champions.map((entry) => entry.championName), ['Aster', 'Beryl', 'Champion 5', 'Champion 6', 'Champion 7', 'Morrow', 'Topaz']);
  const byRole = buildPatchOverview(games, ['26.20'], {
    patch: '26.24', championById, patchBalanceFeed: feed, sort: 'role-asc',
  });
  assert.deepEqual(byRole.champions.slice(0, 4).map((entry) => entry.roles[0]), ['Top', 'Mid', 'Bot', 'Support']);
  assert.equal(byRole.champions.find((entry) => entry.championId === 1).roles[0], 'Bot', 'ADC normalizes to BOT');
  assert.ok(byRole.champions.every((entry) => entry.patchGamesCount === 0 && entry.patchTrendPp === null && entry.patchWinRate === 0));
  assert.doesNotMatch(JSON.stringify(byRole), /NaN|Infinity|undefined/);
  for (const entry of byRole.champions) {
    assert.ok(entry.lastProPresenceRate >= 0 && entry.lastProPresenceRate <= 100);
    assert.ok(entry.projectedPresenceRate >= 0 && entry.projectedPresenceRate <= 100);
    assert.ok(entry.expectedProImpactScore >= 0 && entry.expectedProImpactScore <= 100);
    assert.ok(entry.estimatedPresenceShiftPp >= -15 && entry.estimatedPresenceShiftPp <= 15);
  }
});

test('zero-game role projections use smoothed per-role likelihoods and keep observed flex roles selectable', () => {
  const games = Array.from({ length: 5 }, (_, index) => overviewGame(
    `role-share-${index}`, '26.23', 'LCK Spring', 'blue-team', index < 4 ? [1, 10] : [10, 12], index < 4 ? [2, 11] : [11, 13],
  ));
  const rolePicks = games.flatMap((entry, index) => index < 4 ? [
    { gameId: entry.gameId, teamId: 'blue-team', championId: 1, role: index < 2 ? 'MID' : index === 2 ? 'TOP' : 'BOT' },
    { gameId: entry.gameId, teamId: 'red-team', championId: 2, role: 'ADC' },
  ] : []);
  const championById = new Map([
    [1, { name: 'Aster Flex', roles: ['MID', 'TOP', 'BOT'] }],
    [2, { name: 'Beryl Bot', roles: ['BOT'] }],
  ]);
  const patchBalanceFeed = createPatchBalanceFeed({
    '26.24': { champions: [1, 2].map((championId) => ({ championId, direction: 'buff', impactScore: 1, coachTag: 'PATCH BUFF' })) },
  });
  const overview = buildPatchOverview(games, ['26.23'], {
    patch: '26.24', role: 'BOT', championById, rolePicks, patchBalanceFeed,
  });
  const flex = overview.champions.find((entry) => entry.championId === 1);
  const botStaple = overview.champions.find((entry) => entry.championId === 2);

  assert.ok(flex, 'a historically played low-share BOT role remains eligible');
  assert.ok(botStaple);
  assert.ok(flex.roleShares.BOT > 0 && flex.roleShares.BOT < flex.roleShares.MID);
  assert.ok(flex.roleShares.BOT < botStaple.roleShares.BOT, 'the BOT staple has higher posterior lane likelihood');
  assert.ok(flex.projectedPresenceRate < botStaple.projectedPresenceRate, 'role-filtered projected presence is weighted by lane likelihood');
  assert.ok(flex.estimatedPresenceShiftPp < botStaple.estimatedPresenceShiftPp, 'the same patch buff is weighted by each champion’s BOT share');
  assert.ok(flex.projectionCauses[0].estimatedShiftPp < botStaple.projectionCauses[0].estimatedShiftPp);
  const impactRanked = sortPatchOverviewProjections(overview.champions, 'expected-impact');
  assert.ok(impactRanked.indexOf(botStaple) < impactRanked.indexOf(flex), 'the role-specific projection ranking puts the BOT staple first when impact ties');
  for (const entry of [flex, botStaple]) {
    assert.ok(Object.values(entry.roleShares).every((share) => Number.isFinite(share) && share >= 0 && share <= 1));
    assert.ok(Math.abs(Object.values(entry.roleShares).reduce((sum, share) => sum + share, 0) - 1) < 1e-9);
    assert.ok(entry.projectedPresenceRate >= 0 && entry.projectedPresenceRate <= 100);
  }
  assert.doesNotMatch(JSON.stringify(overview), /NaN|Infinity|undefined/);
});

test('zero-game projections clamp cumulative changes and retain patch-level balance causes', () => {
  const games = [
    overviewGame('prior-a', '26.20', 'LCK Spring', 'blue-team', [1, 2], [3, 4]),
    overviewGame('prior-b', '26.20', 'LCK Spring', 'blue-team', [5, 6], [3, 4]),
  ];
  const championById = new Map([
    [1, { name: 'Stacked', roles: ['Jungle'] }],
    [2, { name: 'Quiet', roles: ['MID'] }],
  ]);
  const feed = createPatchBalanceFeed(Object.fromEntries(['26.21', '26.22', '26.23', '26.24'].map((patch) => [patch, {
    champions: [{ championId: 1, direction: 'buff', impactScore: 1, coachTag: 'STACKED BUFF' }],
  }])));
  const overview = buildPatchOverview(games, ['26.20'], {
    patch: '26.24', championById, patchBalanceFeed: feed, sort: 'last-pro-presence',
  });
  const stacked = overview.champions.find((entry) => entry.championId === 1);
  assert.ok(stacked.estimatedPresenceShiftPp > 14 && stacked.estimatedPresenceShiftPp <= 15);
  const quiet = overview.champions.find((entry) => entry.championId === 2);
  assert.equal(quiet.lastProPresenceRate, 50);
  assert.equal(quiet.estimatedPresenceShiftPp, 0);
  assert.match(quiet.proImpactNote, /No direct patch changes or major matchup\/system drivers are linked to this estimate/i);
  assert.deepEqual(overview.champions.find((entry) => entry.championId === 1).projectionCauses.map(({ patch, coachTag }) => ({ patch, coachTag })), [
    { patch: '26.21', coachTag: 'STACKED BUFF' },
    { patch: '26.22', coachTag: 'STACKED BUFF' },
    { patch: '26.23', coachTag: 'STACKED BUFF' },
    { patch: '26.24', coachTag: 'STACKED BUFF' },
  ]);
});

test('Patch Overview returns at most ten movers with descending-first role and projected-presence sorting', () => {
  const championById = new Map(Array.from({ length: 60 }, (_, index) => {
    const championId = index + 1;
    const role = ['Top', 'Jungle', 'Mid', 'Bot', 'Support'][index % 5];
    return [championId, { name: `Champion ${championId}`, roles: [role] }];
  }));
  const previous = Array.from({ length: 3 }, (_, index) => overviewGame(
    `mover-prior-${index}`, '26.23', 'LCK Spring', undefined,
    Array.from({ length: 5 }, (_, slot) => 31 + index * 5 + slot),
    Array.from({ length: 5 }, (_, slot) => 46 + index * 5 + slot),
  ));
  const current = Array.from({ length: 3 }, (_, index) => overviewGame(
    `mover-current-${index}`, '26.24', 'LCK Spring', undefined,
    Array.from({ length: 5 }, (_, slot) => 1 + index * 5 + slot),
    Array.from({ length: 5 }, (_, slot) => 16 + index * 5 + slot),
  ));
  const games = [...previous, ...current];
  const feed = createPatchBalanceFeed({ '26.24': { champions: [{ championId: 1, direction: 'buff', impactScore: 0.5, coachTag: 'Q DAMAGE BUFF' }] } });
  const overview = buildPatchOverview(games, ['26.24', '26.23'], {
    patch: '26.24', championById, patchBalanceFeed: feed, rolePicks: rolePicksForGames(games, championById),
  });

  assert.equal(overview.risers.length, 10, 'rising movers are capped at ten entries');
  assert.equal(overview.fallers.length, 10, 'falling movers are capped at ten entries');
  assert.ok(overview.risers.every((entry) => entry.projectedPresenceRate >= 0 && entry.projectedPresenceRate <= 100));
  const roleDescending = sortPatchOverviewMovers(overview.risers, 'role-desc');
  const roleAscending = sortPatchOverviewMovers(overview.risers, 'role-asc');
  assert.equal(roleDescending[0].roles[0], 'Support', 'descending role order starts at SUPPORT');
  assert.equal(roleAscending[0].roles[0], 'Top', 'ascending role order starts at TOP');
  assert.deepEqual(sortPatchOverviewMovers(overview.risers, 'magnitude'), overview.risers, 'default order retains delta magnitude order');
  const presenceRows = overview.risers.map((entry, index) => ({ ...entry, projectedPresenceRate: index }));
  assert.equal(sortPatchOverviewMovers(presenceRows, 'projected-presence-desc')[0].projectedPresenceRate, 9);
  assert.equal(sortPatchOverviewMovers(presenceRows, 'projected-presence-asc')[0].projectedPresenceRate, 0);
  assert.equal(togglePatchOverviewMoverSort('magnitude', 'role'), 'role-desc', 'first Champion / Role header click starts descending');
  assert.equal(togglePatchOverviewMoverSort('role-desc', 'role'), 'role-asc', 'repeating the active Role header toggles ascending');
  assert.equal(togglePatchOverviewMoverSort('role-asc', 'role'), 'role-desc');
  assert.equal(togglePatchOverviewMoverSort('projected-presence-desc', 'role'), 'role-desc', 'selecting Role after another column starts descending');
  assert.equal(togglePatchOverviewMoverSort('magnitude', 'projected-presence'), 'projected-presence-desc', 'first projected-presence header click starts descending');
  assert.equal(togglePatchOverviewMoverSort('projected-presence-desc', 'projected-presence'), 'projected-presence-asc', 'repeating projected presence toggles ascending');
  assert.equal(togglePatchOverviewMoverSort('projected-presence-asc', 'projected-presence'), 'projected-presence-desc');

  assert.equal(togglePatchOverviewSort('presence', 'presence', false), 'presence', 'the first click on the default column remains descending');
  assert.equal(togglePatchOverviewSort('ban', 'presence', false), 'presence', 'a newly selected column starts descending');
  assert.equal(togglePatchOverviewSort('presence', 'presence'), 'presence-asc', 'repeating the active column toggles ascending');
  assert.equal(togglePatchOverviewSort('games-asc', 'role', false), 'role-desc', 'Role starts descending on its first selection');
  assert.equal(togglePatchOverviewSort('role-desc', 'role'), 'role-asc');
  assert.equal(togglePatchOverviewSort('role-asc', 'role'), 'role-desc');
  assert.equal(togglePatchOverviewSort('actions', 'actions'), 'actions-asc', 'Picks / Bans supports the same direction toggle');
});

test('zero-game projection table sorts by clickable columns descending first and toggles direction', () => {
  const entries = [
    { championId: 1, championName: 'Alpha', lastProPresenceRate: 42, estimatedPresenceShiftPp: -2, projectedPresenceRate: 40 },
    { championId: 2, championName: 'Zulu', lastProPresenceRate: 15, estimatedPresenceShiftPp: 4, projectedPresenceRate: 19 },
    { championId: 3, championName: 'Morrow', lastProPresenceRate: 75, estimatedPresenceShiftPp: 1, projectedPresenceRate: 76 },
  ];

  assert.equal(togglePatchOverviewProjectionSort('expected-impact', 'expected-impact', false), 'expected-impact', 'the initial estimated-impact column is descending');
  assert.equal(togglePatchOverviewProjectionSort('expected-impact', 'expected-impact'), 'expected-impact-asc', 'clicking the active column again toggles ascending');
  assert.equal(togglePatchOverviewProjectionSort('expected-impact-asc', 'expected-impact'), 'expected-impact', 'a third click returns to descending');
  assert.equal(togglePatchOverviewProjectionSort('expected-impact', 'champion'), 'champion', 'selecting another column starts descending');
  assert.equal(togglePatchOverviewProjectionSort('champion', 'champion'), 'champion-asc');
  assert.deepEqual(sortPatchOverviewProjections(entries, 'expected-impact').map(({ championName }) => championName), ['Zulu', 'Morrow', 'Alpha']);
  assert.deepEqual(sortPatchOverviewProjections(entries, 'expected-impact-asc').map(({ championName }) => championName), ['Alpha', 'Morrow', 'Zulu']);
  assert.deepEqual(sortPatchOverviewProjections(entries, 'champion').map(({ championName }) => championName), ['Zulu', 'Morrow', 'Alpha']);
  assert.deepEqual(sortPatchOverviewProjections(entries, 'champion-asc').map(({ championName }) => championName), ['Alpha', 'Morrow', 'Zulu']);
  assert.deepEqual(sortPatchOverviewProjections(entries, 'last-pro-presence').map(({ championName }) => championName), ['Morrow', 'Alpha', 'Zulu']);
  assert.deepEqual(sortPatchOverviewProjections(entries, 'projected-presence').map(({ championName }) => championName), ['Morrow', 'Alpha', 'Zulu']);
});

test('Patch Overview respects five team-pick slots and handles zero-game balance slices without invalid values', () => {
  const tooManyPicks = overviewGame('slots', '26.24', 'LCK Spring', 'blue-team', [1, 2, 3, 4, 5, 6], [7, 8, 9, 10, 11, 12]);
  const onePickEach = overviewGame('partial', '26.24', 'LCK Spring', 'blue-team', [13], [14]);
  const feed = {
    '26.24': {
      champions: [{ championId: 1, direction: 'buff', impactScore: 0.6, coachTag: 'Q CD BUFF' }],
      systemShifts: [{ direction: 'system_buff', impactScore: 0.4, coachTag: 'ITEM SYSTEM BUFF' }],
    },
  };
  const overview = buildPatchOverview([tooManyPicks, onePickEach], ['26.24'], {
    patch: '26.24', championById: new Map([[1, { name: 'Carry', roles: ['Bot'] }]]), patchBalanceFeed: feed,
  });
  assert.equal(overview.patchGamesTotal, 1, 'drafts without at least two picks per team do not enter the meta denominator');
  assert.ok(!overview.champions.some((entry) => entry.championId === 6 || entry.championId === 12), 'only five picks per team are included');
  assert.equal(overview.balanceChanges[0].coachTag, 'Q CD BUFF');
  assert.equal(overview.systemShifts[0].coachTag, 'ITEM SYSTEM BUFF');

  const empty = buildPatchOverview([], [], {
    patch: '26.24', championById: new Map([[1, { name: 'Carry', roles: ['ADC'] }]]), patchBalanceFeed: feed,
  });
  assert.equal(empty.patchGamesTotal, 0);
  assert.equal(empty.champions[0].patchPickRate, 0);
  assert.equal(empty.champions[0].patchWinRate, 0);
  assert.equal(empty.champions[0].hasTrend, false);
  for (const value of JSON.stringify(empty).matchAll(/"(?:patchPickRate|patchBanRate|patchPresenceRate|patchWinRate|blueWinRate|redWinRate)":([\d.]+)/g)) {
    assert.ok(Number(value[1]) >= 0 && Number(value[1]) <= 100);
  }
  assert.doesNotMatch(JSON.stringify(empty), /NaN|Infinity|undefined/);
});

test('builds directional overall and explicitly-role-matched matchup evidence from indexed games', () => {
  const games = [
    game('g1', '16.2', 'blue-team', [['blue', 'blue-team', 1], ['blue', 'blue-team', 3], ['red', 'red-team', 2], ['red', 'red-team', 4]]),
    game('g2', '16.1', 'red-team', [['blue', 'blue-team', 1], ['blue', 'blue-team', 3], ['red', 'red-team', 2], ['red', 'red-team', 4]]),
  ];
  const rolePicks = games.flatMap((entry) => [
    { gameId: entry.gameId, teamId: 'blue-team', championId: 1, role: 'Top' },
    { gameId: entry.gameId, teamId: 'red-team', championId: 2, role: 'TOP' },
  ]);
  const matrix = buildPatchMatchupMatrix(games, rolePicks);
  assert.deepEqual(matrix.overall['1:2'], {
    championId: 1, opponentChampionId: 2, gamesAgainst: 2, outcomeGames: 2,
    championWins: 1, opponentWins: 1, championWinRate: 0.5, opponentWinRate: 0.5,
  });
  assert.equal(matrix.sameRole['Top:1:2'].gamesAgainst, 2);
  assert.equal(matrix.sameRole['Top:1:2'].championWins, 1);
  assert.equal(matrix.sameRole['Top:2:1'].championWins, 1);
  const noRoleEvidence = buildPatchMatchupMatrix(games);
  assert.equal(Object.keys(noRoleEvidence.sameRole).length, 0);

  const collidedRoles = buildPatchMatchupMatrix(games, [
    ...rolePicks,
    { gameId: 'g1', teamId: 'blue-team', championId: 3, role: 'Top' },
  ]);
  assert.equal(collidedRoles.sameRole['Top:1:2'].gamesAgainst, 1, 'the ambiguous game is excluded while the unique game remains');
});

test('a nerfed frequent counter creates a bounded positive projected matchup ripple', () => {
  const roleByChampion = new Map([
    [1, 'Top'], [2, 'Top'], [3, 'Jungle'], [4, 'Mid'], [5, 'Bot'], [6, 'Support'],
    [7, 'Jungle'], [8, 'Mid'], [9, 'Bot'], [10, 'Support'], [12, 'Top'],
  ]);
  const games = Array.from({ length: 40 }, (_, index) => overviewGame(
    `counter-${index}`, '26.23', 'LCK Spring', 'red-team',
    [index < 10 ? 2 : 12, 3, 4, 5, 6], [1, 7, 8, 9, 10],
  ));
  const rolePicks = games.flatMap((entry) => entry.actions
    .filter((action) => action.type === 'pick')
    .map((action) => ({ gameId: entry.gameId, teamId: action.teamId, championId: action.championId, role: roleByChampion.get(action.championId) }))
    .filter((pick) => pick.role));
  const directImpact = new Map([[1, -7]]);
  const ripple = projectPatchMatchupRipples(games, rolePicks, directImpact).get(2);

  assert.ok(ripple, 'same-role loss history links the countered champion to the directly nerfed champion');
  assert.equal(ripple.sourceChampionId, 1);
  assert.equal(ripple.gamesAgainst, 10);
  assert.ok(ripple.matchupEdgePp < 0, 'the countered champion has a negative normalized matchup edge');
  assert.ok(ripple.deltaPp > 0 && ripple.deltaPp <= 3, 'indirect positive shift is secondary and within the ±3pp ripple cap');
  assert.equal(ripple.sourceProUsageRate, 1);

  const feed = createPatchBalanceFeed({
    '26.24': { champions: [{ championId: 1, direction: 'nerf', impactScore: -1, coachTag: 'COUNTER NERF' }] },
  });
  const championById = new Map([...roleByChampion].map(([championId, role]) => [championId, { name: championId === 1 ? 'Counter' : championId === 2 ? 'Countered' : `Champion ${championId}`, roles: [role] }]));
  const overview = buildPatchOverview(games, ['26.23'], {
    patch: '26.24', championById, patchBalanceFeed: feed, rolePicks,
  });
  const projected = overview.champions.find((entry) => entry.championId === 2);
  assert.ok(projected.matchupRipplePp > 0 && projected.estimatedPresenceShiftPp > 0);
  assert.ok(projected.estimatedPresenceShiftPp <= 3 && projected.projectedPresenceRate <= 100);
  assert.equal(projected.patchTrendPp, null, 'the 0G observed trend remains unavailable');
  assert.equal(projected.patchWinRate, 0, 'the 0G observed win rate remains distinct from the projection');
  assert.match(projected.proImpactNote, /Reduced Top-lane pressure from Counter is estimated at \+[\d.]+ pp/);
  assert.doesNotMatch(JSON.stringify(overview), /NaN|Infinity|undefined/);
});

test('a buff to a primary historical duo partner adds a damped positive synergy projection', () => {
  const roleByChampion = new Map([[1, 'BOT'], [2, 'SUPPORT'], [3, 'TOP'], [4, 'MID'], [5, 'JUNGLE'], [6, 'BOT'], [7, 'SUPPORT'], [8, 'BOT']]);
  const games = Array.from({ length: 20 }, (_, index) => ({
    ...overviewGame(
      `duo-${index}`, '26.23', 'LCK Spring', index % 2 ? 'blue-team' : 'red-team',
      [index < 12 ? 1 : 8, 2, 3], [4, 5, 6, 7],
    ),
    seriesId: `duo-series-${Math.floor(index / 5)}`,
    gameNumber: (index % 5) + 1,
  }));
  const rolePicks = games.flatMap((entry) => entry.actions
    .filter((action) => action.type === 'pick')
    .map((action) => ({ gameId: entry.gameId, teamId: action.teamId, championId: action.championId, role: roleByChampion.get(action.championId) }))
    .filter((pick) => pick.role));
  const seriesEvidence = buildRolePoolSeriesEvidence(games, rolePicks).get(1);
  assert.equal(seriesEvidence.rolePickGames.Bot, 12);
  assert.equal(seriesEvidence.roleSeriesDepth.Bot, 2.75, 'series depth reflects repeated games, not just distinct series count');

  const directBuffs = new Set([2]);
  const directImpact = new Map([[2, 7]]);
  const ripple = projectPatchSynergyRipples(games, rolePicks, directImpact, directBuffs).get(1);
  assert.ok(ripple && ripple.deltaPp > 0 && ripple.deltaPp <= 2);
  assert.equal(ripple.sourceChampionId, 2);
  assert.equal(ripple.role, 'Bot');
  assert.ok(ripple.pairedGames >= 10 && ripple.pairWinRate >= 0 && ripple.pairWinRate <= 1);

  const feed = createPatchBalanceFeed({
    '26.24': { champions: [{ championId: 2, direction: 'buff', impactScore: 1, coachTag: 'SUPPORT BUFF' }] },
  });
  const championById = new Map([...roleByChampion].map(([championId, role]) => [championId, {
    name: championId === 1 ? 'Bot Pick' : championId === 2 ? 'Support Partner' : `Champion ${championId}`,
    roles: [role],
  }]));
  const overview = buildPatchOverview(games, ['26.23'], { patch: '26.24', championById, patchBalanceFeed: feed, rolePicks });
  const projected = overview.champions.find((entry) => entry.championId === 1);
  assert.ok(projected.synergyRipplePp > 0);
  assert.ok(projected.estimatedPresenceShiftPp > 0 && projected.estimatedPresenceShiftPp <= 15);
  assert.match(projected.proImpactNote, /buff to frequent Bot-lane duo partner Support Partner adds an estimated \+[\d.]+ pp synergy lift/);
  assert.ok(['High', 'Medium', 'Low'].includes(projected.projectionConfidence));
  assert.equal(overview.projectionBacktest.confidenceTier, 'Low', 'insufficient paired-patch history is explicitly low confidence');
  assert.doesNotMatch(JSON.stringify(overview), /NaN|Infinity|undefined/);
});