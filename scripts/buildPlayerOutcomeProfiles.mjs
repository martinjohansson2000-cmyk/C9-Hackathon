import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerPipelineManifest } from './pipelineManifest.mjs';
import { aggregateNumericRows } from './duckdbAnalytics.mjs';
import { parseGridRosterRow } from '../src/core/ingestionSchemas.ts';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dataRoot = resolve(process.env.STL_DATA_DIR || join(projectRoot, 'src', 'stl-hackathon-2026-grid-starter-main', 'stl-hackathon-2026-grid-starter-main'));
const outputRoot = join(projectRoot, '.draft-lab');
const snapshotsRoot = join(outputRoot, 'snapshots');
const metricParquetPath = join(outputRoot, 'analytics-cache', 'player-profile-metrics.parquet');
const baselineParquetPath = join(outputRoot, 'analytics-cache', 'player-baseline-metrics.parquet');
const TARGETS = [10, 15, 20, 25, 30];

registerPipelineManifest({
  pipeline: 'data-player-profiles',
  inputs: [
    { name: 'GRID archive file inventory', path: dataRoot, recursive: true },
    { name: 'GRID roster metadata', path: join(dataRoot, 'meta', 'rosters.csv') },
    { name: 'Champion catalog', path: join(projectRoot, 'public', 'data', 'champions.json') },
    { name: 'Snapshot index', path: join(snapshotsRoot, 'index.json') },
    { name: 'Snapshot set', path: snapshotsRoot, recursive: true },
    { name: 'Prior profile validation', path: join(outputRoot, 'profile_validation.json') },
    { name: 'Role resolution', path: join(outputRoot, 'role_resolution.json') },
  ],
  outputs: [
    { name: 'Champion-role baselines', path: join(outputRoot, 'champion_baselines.json') },
    { name: 'Player outcome profiles', path: join(outputRoot, 'player_profiles.json') },
    { name: 'Profile validation', path: join(outputRoot, 'profile_validation.json') },
    { name: 'Player profile metric cache', path: metricParquetPath },
    { name: 'Champion-role baseline metric cache', path: baselineParquetPath },
  ],
});
const CONTINUOUS_METRICS = [
  ...TARGETS.flatMap(minute => [`playerGoldDiff${minute}`, `teamGoldDiff${minute}`]),
  'towers15', 'dragons20', 'avgGameLength',
];
const RATE_METRICS = ['baronRate', 'winRate'];
const ALL_METRICS = [...CONTINUOUS_METRICS, ...RATE_METRICS];
const NORMAL_PRIOR_STRENGTH = 5;
const BETA_PRIOR_STRENGTH = 10;

function parseCsvLine(line) {
  const cells = [];
  let cell = '', quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const character = line[i];
    if (character === '"' && quoted && line[i + 1] === '"') { cell += '"'; i += 1; }
    else if (character === '"') quoted = !quoted;
    else if (character === ',' && !quoted) { cells.push(cell); cell = ''; }
    else cell += character;
  }
  cells.push(cell);
  return cells;
}

function parseCsv(text) {
  const [headerLine, ...lines] = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
  if (!headerLine) return [];
  const headers = parseCsvLine(headerLine);
  return lines.map(line => Object.fromEntries(headers.map((header, i) => [header, parseCsvLine(line)[i] ?? ''])));
}

function normalizeName(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function createSeries() { return { values: [] }; }
function add(series, value) { if (typeof value === 'number' && Number.isFinite(value)) series.values.push(value); }
function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null; }
function normalPosterior(summary, baselineSummary) {
  const n = summary.sampleCount;
  const baselineMean = baselineSummary?.meanValue ?? null;
  const variance = baselineSummary?.sampleVariance ?? 0;
  if (!n || baselineMean === null) return null;
  const strength = NORMAL_PRIOR_STRENGTH;
  const rawMean = summary.meanValue;
  const posteriorMean = (n * rawMean + strength * baselineMean) / (n + strength);
  const standardError = Math.sqrt(variance / (n + strength));
  return {
    n,
    baselineN: baselineSummary.sampleCount,
    rawMean,
    baselineMean,
    posteriorMean,
    delta: posteriorMean - baselineMean,
    lower: posteriorMean - 1.96 * standardError,
    upper: posteriorMean + 1.96 * standardError,
    shrinkage: { model: 'normal-normal', priorStrength: strength },
  };
}

function betaPosterior(summary, baselineSummary) {
  const n = summary.sampleCount;
  const baselineMean = baselineSummary?.meanValue ?? null;
  if (!n || baselineMean === null) return null;
  const strength = BETA_PRIOR_STRENGTH;
  const alpha = baselineMean * strength + summary.totalValue;
  const beta = (1 - baselineMean) * strength + n - summary.totalValue;
  const total = alpha + beta;
  const posteriorMean = alpha / total;
  const standardError = Math.sqrt((alpha * beta) / (total * total * (total + 1)));
  return {
    n,
    baselineN: baselineSummary.sampleCount,
    rawMean: summary.meanValue,
    baselineMean,
    posteriorMean,
    delta: posteriorMean - baselineMean,
    lower: Math.max(0, posteriorMean - 1.96 * standardError),
    upper: Math.min(1, posteriorMean + 1.96 * standardError),
    shrinkage: { model: 'beta-binomial-normal-interval', priorStrength: strength },
  };
}

function addToGroup(groups, key, player, champion, role, gameId, metric, value) {
  const group = groups.get(key) ?? { playerId: player.playerId, playerName: player.playerName, champion, role, gameIds: new Set(), roleProbabilityByGame: new Map(), values: new Map() };
  group.gameIds.add(gameId);
  if (typeof player.roleProbability === 'number') group.roleProbabilityByGame.set(gameId, player.roleProbability);
  const series = group.values.get(metric) ?? createSeries();
  add(series, value);
  group.values.set(metric, series);
  groups.set(key, group);
}

function addToBaseline(groups, key, champion, role, gameId) {
  const baseline = groups.get(key) ?? { champion, role, gameIds: new Set() };
  baseline.gameIds.add(gameId);
  groups.set(key, baseline);
}

async function buildPlayerOutcomeProfiles() {
  const [championsText, rosterText, archiveText, priorValidationText, roleResolutionText] = await Promise.all([
    readFile(join(projectRoot, 'public', 'data', 'champions.json'), 'utf8'),
    readFile(join(dataRoot, 'meta', 'rosters.csv'), 'utf8'),
    readFile(join(snapshotsRoot, 'index.json'), 'utf8'),
    readFile(join(outputRoot, 'profile_validation.json'), 'utf8'),
    readFile(join(outputRoot, 'role_resolution.json'), 'utf8'),
  ]);
  const championList = JSON.parse(championsText);
  const championCanonical = new Map(championList.map(champion => [normalizeName(champion.name), champion.name]));
  const roleResolution = JSON.parse(roleResolutionText);
  const rosterByGame = new Map();
  let invalidRosterRows = 0;
  for (const row of parseCsv(rosterText)) {
    if (row.title !== 'lol' || row.participation_status !== 'active') continue;
    const parsedRow = parseGridRosterRow(row);
    if (!parsedRow.success) { invalidRosterRows += 1; continue; }
    const roster = parsedRow.data;
    const assignments = rosterByGame.get(roster.game_id) ?? [];
    assignments.push({ playerId: roster.player_id, playerName: roster.player_name || roster.player_id, teamId: roster.team_id, champion: roster.character_name });
    rosterByGame.set(roster.game_id, assignments);
  }

  const playerGroups = new Map();
  const baselineGroups = new Map();
  const quality = { gamesWithFinal: 0, gamesWithRoster: 0, gamesWithTenRoleAssignments: 0, rosterPlayerRows: 0, invalidRosterRows, matchedRosterRows: 0, uniquelyAssignedRoles: 0, unassignedRoles: 0, playerGoldRolePairs: Object.fromEntries(TARGETS.map(minute => [minute, 0])) };
  const coverage = Object.fromEntries(ALL_METRICS.map(metric => [metric, { eligible: 0, observed: 0 }]));

  for (const game of JSON.parse(archiveText).snapshots) {
    const file = JSON.parse(await readFile(join(snapshotsRoot, `${game.gameId}.json`), 'utf8'));
    const final = file.final;
    if (!final) continue;
    quality.gamesWithFinal += 1;
    const roster = rosterByGame.get(game.gameId) ?? [];
    quality.rosterPlayerRows += roster.length;
    const rosterByTeam = new Map();
    for (const player of roster) {
      const canonical = championCanonical.get(normalizeName(player.champion));
      if (!canonical) continue;
      const list = rosterByTeam.get(player.teamId) ?? [];
      list.push({ ...player, champion: canonical });
      rosterByTeam.set(player.teamId, list);
    }
    if (roster.length > 0) quality.gamesWithRoster += 1;
    const rolesByPlayer = new Map();
    const resolvedGame = roleResolution.games[game.gameId];
    for (const player of roster) {
      const champion = championCanonical.get(normalizeName(player.champion));
      if (!champion) continue;
      const resolver = resolvedGame?.teams?.[player.teamId]?.players?.[player.playerId];
      const role = resolver?.role ?? 'Unassigned';
      rolesByPlayer.set(player.playerId, { ...player, champion, role, roleProbability: resolver?.probability ?? 0 });
      quality.matchedRosterRows += 1;
      if (role === 'Unassigned') quality.unassignedRoles += 1;
      else quality.uniquelyAssignedRoles += 1;
    }
    if (rolesByPlayer.size === 10 && [...rolesByPlayer.values()].every(player => player.role !== 'Unassigned')) quality.gamesWithTenRoleAssignments += 1;

    const finalTeams = final.teams.map(team => ({
      ...team,
      players: team.players.map(player => ({ ...player, roster: rolesByPlayer.get(player.playerId) })).filter(player => player.roster),
    }));
    const opposingPlayerForRole = (teamId, role) => finalTeams
      .filter(team => team.teamId !== teamId)
      .flatMap(team => team.players.map(player => ({ teamId: team.teamId, player })))
      .find(entry => entry.player.roster.role === role);

    coverage.avgGameLength.eligible += roster.length;
    coverage.baronRate.eligible += roster.length;
    coverage.winRate.eligible += roster.length;

    for (const team of finalTeams) {
      for (const player of team.players) {
        const { playerId, playerName, champion, role } = player.roster;
        const key = `${playerId}\u0000${champion}\u0000${role}`;
        const values = new Map();
        if (typeof game.durationSeconds === 'number') values.set('avgGameLength', game.durationSeconds / 60);
        if (team.objectivesObserved) values.set('baronRate', team.objectives.barons > 0 ? 1 : 0);
        if (game.winnerTeamId) values.set('winRate', String(game.winnerTeamId) === team.teamId ? 1 : 0);
        for (const [metric, value] of values) {
          coverage[metric].observed += 1;
          addToGroup(playerGroups, key, { playerId, playerName, roleProbability: rolesByPlayer.get(playerId)?.roleProbability }, champion, role, game.gameId, metric, value);
          const baselineKey = `${champion}\u0000${role}`;
          addToBaseline(baselineGroups, baselineKey, champion, role, game.gameId);
        }
      }
    }

    for (const minute of TARGETS) {
      const metric = `playerGoldDiff${minute}`;
      const teamMetric = `teamGoldDiff${minute}`;
      if (typeof game.durationSeconds === 'number' && game.durationSeconds >= minute * 60) {
        coverage[metric].eligible += roster.length;
        coverage[teamMetric].eligible += roster.length;
      }
      if (minute === 15 && typeof game.durationSeconds === 'number' && game.durationSeconds >= 15 * 60) coverage.towers15.eligible += roster.length;
      if (minute === 20 && typeof game.durationSeconds === 'number' && game.durationSeconds >= 20 * 60) coverage.dragons20.eligible += roster.length;
      const snapshot = file.snapshots.find(value => value.minute === minute);
      if (!snapshot) continue;
      const playersByTeam = new Map(snapshot.teams.map(team => [team.teamId, new Map(team.players.map(player => [player.playerId, player]))]));
      for (const team of snapshot.teams) {
        for (const [playerId, playerData] of playersByTeam.get(team.teamId) ?? []) {
          const rosterPlayer = rolesByPlayer.get(playerId);
          if (!rosterPlayer) continue;
          const enemy = rosterPlayer.role === 'Unassigned' ? undefined : opposingPlayerForRole(team.teamId, rosterPlayer.role);
          const enemyData = enemy ? playersByTeam.get(enemy.teamId)?.get(enemy.player.playerId) : undefined;
          const groupKey = `${playerId}\u0000${rosterPlayer.champion}\u0000${rosterPlayer.role}`;
          if (typeof playerData.goldEarned === 'number' && typeof enemyData?.goldEarned === 'number') {
            const value = playerData.goldEarned - enemyData.goldEarned;
            addToGroup(playerGroups, groupKey, rosterPlayer, rosterPlayer.champion, rosterPlayer.role, game.gameId, `playerGoldDiff${minute}`, value);
            const baselineKey = `${rosterPlayer.champion}\u0000${rosterPlayer.role}`;
            addToBaseline(baselineGroups, baselineKey, rosterPlayer.champion, rosterPlayer.role, game.gameId);
            quality.playerGoldRolePairs[minute] += 1;
            coverage[`playerGoldDiff${minute}`].observed += 1;
          }
          if (snapshot.observed?.gold && typeof snapshot.goldDiff === 'number') {
            const value = team.side === 'blue' ? snapshot.goldDiff : -snapshot.goldDiff;
            addToGroup(playerGroups, groupKey, rosterPlayer, rosterPlayer.champion, rosterPlayer.role, game.gameId, teamMetric, value);
            const baselineKey = `${rosterPlayer.champion}\u0000${rosterPlayer.role}`;
            addToBaseline(baselineGroups, baselineKey, rosterPlayer.champion, rosterPlayer.role, game.gameId);
            coverage[teamMetric].observed += 1;
          }
        }
      }
      if (minute === 15 && snapshot.observed?.towers) {
        coverage.towers15.observed += roster.length;
        for (const team of snapshot.teams) for (const player of team.players) {
          const rosterPlayer = rolesByPlayer.get(player.playerId);
          if (!rosterPlayer) continue;
          const key = `${player.playerId}\u0000${rosterPlayer.champion}\u0000${rosterPlayer.role}`;
          addToGroup(playerGroups, key, rosterPlayer, rosterPlayer.champion, rosterPlayer.role, game.gameId, 'towers15', team.towers);
          const baselineKey = `${rosterPlayer.champion}\u0000${rosterPlayer.role}`;
          addToBaseline(baselineGroups, baselineKey, rosterPlayer.champion, rosterPlayer.role, game.gameId);
        }
      }
      if (minute === 20 && snapshot.observed?.objectives) {
        coverage.dragons20.observed += roster.length;
        for (const team of snapshot.teams) for (const player of team.players) {
          const rosterPlayer = rolesByPlayer.get(player.playerId);
          if (!rosterPlayer) continue;
          const key = `${player.playerId}\u0000${rosterPlayer.champion}\u0000${rosterPlayer.role}`;
          addToGroup(playerGroups, key, rosterPlayer, rosterPlayer.champion, rosterPlayer.role, game.gameId, 'dragons20', team.objectives.dragons);
          const baselineKey = `${rosterPlayer.champion}\u0000${rosterPlayer.role}`;
          addToBaseline(baselineGroups, baselineKey, rosterPlayer.champion, rosterPlayer.role, game.gameId);
        }
      }
    }
  }

  const playerMetricRows = [...playerGroups.values()].flatMap(group => [...group.values].flatMap(([metric, series]) =>
    series.values.map(value => ({ playerId: group.playerId, champion: group.champion, role: group.role, metric, value }))));
  const playerMetricAggregates = await aggregateNumericRows(
    playerMetricRows,
    ['playerId', 'champion', 'role', 'metric'],
    metricParquetPath,
  );
  const baselineMetricAggregates = await aggregateNumericRows(
    playerMetricRows,
    ['champion', 'role', 'metric'],
    baselineParquetPath,
  );
  const playerMetricStats = new Map(playerMetricAggregates.map(summary => [
    `${summary.playerId}\u0000${summary.champion}\u0000${summary.role}\u0000${summary.metric}`,
    summary,
  ]));
  const baselineMetricStats = new Map(baselineMetricAggregates.map(summary => [
    `${summary.champion}\u0000${summary.role}\u0000${summary.metric}`,
    summary,
  ]));

  for (const [key, baseline] of baselineGroups) {
    const metrics = {};
    for (const metric of ALL_METRICS) {
      const summary = baselineMetricStats.get(`${baseline.champion}\u0000${baseline.role}\u0000${metric}`);
      metrics[metric] = { n: summary?.sampleCount ?? 0, mean: summary?.meanValue ?? null, variance: summary?.sampleVariance ?? 0 };
    }
    baseline.metrics = metrics;
  }
  const championBaselines = Object.fromEntries([...baselineGroups.values()].map(group => [`${group.champion}|${group.role}`, {
    champion: group.champion, role: group.role,
    games: group.gameIds?.size ?? group.metrics.winRate.n,
    metrics: group.metrics,
  }]));

  const players = {};
  for (const group of playerGroups.values()) {
    const player = players[group.playerId] ?? { playerId: group.playerId, name: group.playerName, champions: {} };
    const champion = player.champions[group.champion] ?? { roles: {} };
    const roleProbabilities = [...group.roleProbabilityByGame.values()];
    const roleProfile = {
      games: group.gameIds.size,
      roleConfidence: {
        games: roleProbabilities.length,
        mean: roleProbabilities.length ? mean(roleProbabilities) : null,
        min: roleProbabilities.length ? Math.min(...roleProbabilities) : null,
        highConfidenceGames: roleProbabilities.filter(value => value >= 0.9).length,
      },
      metrics: {},
    };
    const baselineKey = `${group.champion}\u0000${group.role}`;
    const baseline = baselineGroups.get(baselineKey);
    for (const metric of ALL_METRICS) {
      const summary = playerMetricStats.get(`${group.playerId}\u0000${group.champion}\u0000${group.role}\u0000${metric}`);
      if (!summary) continue;
      const total = baselineMetricStats.get(`${group.champion}\u0000${group.role}\u0000${metric}`);
      const peerCount = Math.max(0, (total?.sampleCount ?? 0) - summary.sampleCount);
      const peerTotal = (total?.totalValue ?? 0) - summary.totalValue;
      const peerSquares = (total?.squaredTotal ?? 0) - summary.squaredTotal;
      const baselineSummary = peerCount > 0 && total
        ? {
            sampleCount: peerCount,
            meanValue: peerTotal / peerCount,
            sampleVariance: peerCount > 1 ? Math.max(0, (peerSquares - peerTotal * peerTotal / peerCount) / (peerCount - 1)) : 0,
          }
        : total;
      const estimate = RATE_METRICS.includes(metric) ? betaPosterior(summary, baselineSummary) : normalPosterior(summary, baselineSummary);
      if (estimate) roleProfile.metrics[metric] = { ...estimate, baselineIncludesPlayer: peerCount === 0 };
    }
    champion.roles[group.role] = roleProfile;
    player.champions[group.champion] = champion;
    players[group.playerId] = player;
  }

  const validation = JSON.parse(priorValidationText);
  validation.playerProfile = {
    roleSource: 'historical ordered roster slots, player history, champion usage, partial item evidence, and one-role-per-team matching; unresolved below the configured posterior threshold',
    roleResolution: {
      threshold: roleResolution.threshold,
      gamesWithFullRoster: roleResolution.summary.gamesWithFullRoster,
      gamesWithAllRolesResolved: roleResolution.summary.gamesWithAllRolesResolved,
      rosterSlotTagCheck: roleResolution.summary.rosterSlotTagCheck,
      historicalPlayerSlotStability: roleResolution.summary.historicalPlayerSlotStability,
      currentChampionTagAgreement: roleResolution.summary.currentChampionTagAgreement,
    },
    playerGoldMetric: 'player totalMoneyEarned minus the opposing player in the same inferred role',
    teamMetricCaveat: 'team gold, towers, objectives, Baron and wins remain team-level outcomes and are not causal player effects',
    priorStrength: { continuous: NORMAL_PRIOR_STRENGTH, rates: BETA_PRIOR_STRENGTH },
    gamesWithFinal: quality.gamesWithFinal,
    gamesWithRoster: quality.gamesWithRoster,
    gamesWithTenRoleAssignments: quality.gamesWithTenRoleAssignments,
    rosterPlayerRows: quality.rosterPlayerRows,
    matchedRosterRows: quality.matchedRosterRows,
    uniquelyAssignedRoles: quality.uniquelyAssignedRoles,
    unassignedRoles: quality.unassignedRoles,
    playerGoldRolePairs: quality.playerGoldRolePairs,
    playerProfileGroups: playerGroups.size,
    championRoleBaselines: baselineGroups.size,
    metricObservations: Object.fromEntries(Object.entries(coverage).map(([metric, counts]) => [metric, { ...counts, coveragePct: counts.eligible ? Number((100 * counts.observed / counts.eligible).toFixed(2)) : null }])),
  };

  await Promise.all([
    writeFile(join(outputRoot, 'champion_baselines.json'), `${JSON.stringify({ version: 1, grouping: 'champion and inferred role', baselines: championBaselines }, null, 2)}\n`),
    writeFile(join(outputRoot, 'player_profiles.json'), `${JSON.stringify({ version: 1, scope: 'player results relative to leave-one-player-out champion-role baselines; observational, not causal', players }, null, 2)}\n`),
    writeFile(join(outputRoot, 'profile_validation.json'), `${JSON.stringify(validation, null, 2)}\n`),
  ]);
  return validation.playerProfile;
}

const validation = await buildPlayerOutcomeProfiles();
console.log(`Built ${validation.playerProfileGroups} player/champion/role profiles against ${validation.championRoleBaselines} baselines.`);
console.log(`Unique roles: ${validation.uniquelyAssignedRoles}; ambiguous roles: ${validation.unassignedRoles}. Validation updated in .draft-lab/profile_validation.json.`);
