import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerPipelineManifest } from './pipelineManifest.mjs';
import { aggregateNumericRows } from './duckdbAnalytics.mjs';
import { normalizeEntityName } from '../src/core/entityNormalization.ts';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dataRoot = resolve(process.env.STL_DATA_DIR || join(projectRoot, 'src', 'stl-hackathon-2026-grid-starter-main', 'stl-hackathon-2026-grid-starter-main'));
const snapshotsRoot = join(projectRoot, '.draft-lab', 'snapshots');
const outputRoot = join(projectRoot, '.draft-lab');
const metricParquetPath = join(outputRoot, 'analytics-cache', 'champion-profile-metrics.parquet');
const TARGETS = [10, 15, 20, 25, 30];

registerPipelineManifest({
  pipeline: 'data-champion-profiles',
  inputs: [
    { name: 'Champion catalog', path: join(projectRoot, 'public', 'data', 'champions.json') },
    { name: 'Snapshot index', path: join(snapshotsRoot, 'index.json') },
    { name: 'Snapshot set', path: snapshotsRoot, recursive: true },
  ],
  outputs: [
    { name: 'Champion outcome profiles', path: join(outputRoot, 'champion_profiles.json') },
    { name: 'Profile validation', path: join(outputRoot, 'profile_validation.json') },
    { name: 'Champion profile metric cache', path: metricParquetPath },
  ],
});

const normalizeName = normalizeEntityName;

function makeAccumulator() {
  return { games: new Set(), values: new Map() };
}

function addMetric(accumulator, metric, value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return;
  const values = accumulator.values.get(metric) ?? [];
  values.push(value);
  accumulator.values.set(metric, values);
}

async function buildChampionOutcomeProfiles() {
  const [championsText, gamesText] = await Promise.all([
    readFile(join(projectRoot, 'public', 'data', 'champions.json'), 'utf8'),
    readFile(join(snapshotsRoot, 'index.json'), 'utf8'),
  ]);
  const champions = JSON.parse(championsText);
  const archive = JSON.parse(gamesText);
  const championByKey = new Map();
  for (const champion of champions) {
    championByKey.set(normalizeName(champion.name), champion.name);
    if (champion.alias) championByKey.set(normalizeName(champion.alias), champion.name);
  }
  const accumulators = new Map(champions.map(champion => [champion.name, makeAccumulator()]));
  const metricCoverage = new Map();
  for (const minute of TARGETS) metricCoverage.set(`goldDiff${minute}`, { eligible: 0, observed: 0 });
  for (const minute of [15]) metricCoverage.set(`towers${minute}`, { eligible: 0, observed: 0 });
  for (const minute of [20]) metricCoverage.set(`dragons${minute}`, { eligible: 0, observed: 0 });
  metricCoverage.set('baronRate', { eligible: 0, observed: 0 });
  metricCoverage.get('baronRate').eligible = archive.gamesSeen;
  metricCoverage.set('avgGameLength', { eligible: archive.gamesSeen, observed: 0 });
  metricCoverage.set('winRate', { eligible: archive.gamesSeen, observed: 0 });

  const quality = { gamesWithFinal: 0, gamesWithTenChampionAssignments: 0, championAssignments: 0, unmappedChampionAssignments: 0 };
  for (const game of archive.snapshots) {
    const file = JSON.parse(await readFile(join(snapshotsRoot, `${game.gameId}.json`), 'utf8'));
    const final = file.final;
    const duration = game.durationSeconds;
    if (final) quality.gamesWithFinal += 1;
    const assignments = [];
    for (const team of final?.teams ?? []) {
      for (const player of team.players) {
        if (!player.champion) continue;
        quality.championAssignments += 1;
        const championName = championByKey.get(normalizeName(player.champion));
        if (!championName) { quality.unmappedChampionAssignments += 1; continue; }
        assignments.push({ championName, team, player });
      }
    }
    if (assignments.length === 10) quality.gamesWithTenChampionAssignments += 1;

    for (const { championName, team } of assignments) {
      const accumulator = accumulators.get(championName);
      if (!accumulator) continue;
      accumulator.games.add(game.gameId);
      if (typeof duration === 'number') addMetric(accumulator, 'avgGameLength', duration / 60);
      if (game.winnerTeamId) addMetric(accumulator, 'winRate', String(game.winnerTeamId) === team.teamId ? 1 : 0);
      if (final && team.objectivesObserved) addMetric(accumulator, 'baronRate', team.objectives.barons > 0 ? 1 : 0);
    }

    for (const minute of TARGETS) {
      const metric = `goldDiff${minute}`;
      if (typeof duration === 'number' && duration >= minute * 60) metricCoverage.get(metric).eligible += 1;
    }
    if (typeof duration === 'number' && duration >= 15 * 60) metricCoverage.get('towers15').eligible += 1;
    if (typeof duration === 'number' && duration >= 20 * 60) metricCoverage.get('dragons20').eligible += 1;
    if (final) {
      metricCoverage.get('avgGameLength').observed += 1;
      if (game.winnerTeamId) metricCoverage.get('winRate').observed += 1;
      if (final.teams.length === 2 && final.teams.every(team => team.objectivesObserved)) metricCoverage.get('baronRate').observed += 1;
    }

    for (const minute of TARGETS) {
      const snapshot = file.snapshots.find(value => value.minute === minute);
      if (!snapshot) continue;
      const teamFieldsObserved = snapshot.teams.length === 2 && snapshot.teams.every(team => team.players.length > 0);
      const goldObserved = snapshot.observed?.gold === true && teamFieldsObserved;
      const metric = `goldDiff${minute}`;
      if (goldObserved) metricCoverage.get(metric).observed += 1;
      for (const team of snapshot.teams) {
        for (const player of team.players) {
          const championName = championByKey.get(normalizeName(player.champion));
          const accumulator = championName ? accumulators.get(championName) : undefined;
          if (!championName || !accumulator) continue;
        if (goldObserved && typeof snapshot.goldDiff === 'number') {
          addMetric(accumulator, metric, team.side === 'blue' ? snapshot.goldDiff : -snapshot.goldDiff);
        }
        }
      }
      if (minute === 15) {
        const observed = snapshot.observed?.towers === true;
        if (observed) metricCoverage.get('towers15').observed += 1;
        if (observed) for (const team of snapshot.teams) {
          for (const player of team.players) {
            const championName = championByKey.get(normalizeName(player.champion));
            if (championName) addMetric(accumulators.get(championName), 'towers15', team.towers);
          }
        }
      }
      if (minute === 20) {
        const observed = snapshot.observed?.objectives === true;
        if (observed) metricCoverage.get('dragons20').observed += 1;
        if (observed) for (const team of snapshot.teams) {
          for (const player of team.players) {
            const championName = championByKey.get(normalizeName(player.champion));
            if (championName) addMetric(accumulators.get(championName), 'dragons20', team.objectives.dragons);
          }
        }
      }
    }
  }
  const metrics = ['goldDiff10', 'goldDiff15', 'goldDiff20', 'goldDiff25', 'goldDiff30', 'towers15', 'dragons20', 'baronRate', 'avgGameLength', 'winRate'];
  const metricRows = [...accumulators].flatMap(([champion, accumulator]) => metrics.flatMap(metric =>
    (accumulator.values.get(metric) ?? []).map(value => ({ champion, metric, value }))));
  const aggregates = await aggregateNumericRows(metricRows, ['champion', 'metric'], metricParquetPath);
  const aggregateByKey = new Map(aggregates.map(result => [`${result.champion}\u0000${result.metric}`, result]));
  const profiles = Object.fromEntries(champions.map(champion => {
    const accumulator = accumulators.get(champion.name);
    const values = Object.fromEntries(metrics.map(metric => [metric, aggregateByKey.get(`${champion.name}\u0000${metric}`)?.meanValue ?? null]));
    const metricCounts = Object.fromEntries(metrics.map(metric => [metric, aggregateByKey.get(`${champion.name}\u0000${metric}`)?.sampleCount ?? 0]));
    return [champion.name, { games: accumulator.games.size, ...values, metricCounts }];
  }));
  const validation = {
    version: 1,
    source: 'private GRID archive replay snapshots',
    archiveGames: archive.gamesSeen,
    replayGamesWithAnyTargetSnapshot: archive.gamesWithSnapshots,
    invalidatedSeries: archive.invalidatedSeries,
    clockAnomalyUpdates: archive.clockAnomalyUpdates,
    clockAnomalyGames: archive.clockAnomalyGames,
    gamesWithFinalState: quality.gamesWithFinal,
    gamesWithTenChampionAssignments: quality.gamesWithTenChampionAssignments,
    championAssignments: quality.championAssignments,
    unmappedChampionAssignments: quality.unmappedChampionAssignments,
    metrics: Object.fromEntries([...metricCoverage].map(([metric, counts]) => [metric, {
      eligibleGames: counts.eligible,
      observedGames: counts.observed,
      missingGames: Math.max(0, counts.eligible - counts.observed),
      coveragePct: counts.eligible ? Number((100 * counts.observed / counts.eligible).toFixed(2)) : null,
      archiveCoveragePct: archive.gamesSeen ? Number((100 * counts.observed / archive.gamesSeen).toFixed(2)) : null,
    }])),
  };
  await writeFile(join(outputRoot, 'champion_profiles.json'), `${JSON.stringify({
    version: 1,
    scope: 'observational team and game outcomes conditional on champion appearance; not champion causal effects',
    coverage: {
      archiveGames: archive.gamesSeen,
      replayGamesWithAnyTargetSnapshot: archive.gamesWithSnapshots,
      gamesWithFinalState: quality.gamesWithFinal,
      gamesWithTenChampionAssignments: quality.gamesWithTenChampionAssignments,
      unmappedChampionAssignments: quality.unmappedChampionAssignments,
      replayClockAnomalyGames: archive.clockAnomalyGames,
      inventoryCompleteness: 'partial',
      omittedReplayObjectiveMetrics: ['Rift Herald', 'Void Grubs', 'Atakhan'],
    },
    profiles,
  }, null, 2)}\n`);
  await writeFile(join(outputRoot, 'profile_validation.json'), `${JSON.stringify(validation, null, 2)}\n`);
  return validation;
}

const validation = await buildChampionOutcomeProfiles();
console.log(`Built profiles for ${Object.keys(JSON.parse(await readFile(join(outputRoot, 'champion_profiles.json'), 'utf8')).profiles).length} champions.`);
console.log(`Champion mapping: ${validation.gamesWithTenChampionAssignments}/${validation.archiveGames} games with ten assignments; validation: ${join(outputRoot, 'profile_validation.json')}`);
