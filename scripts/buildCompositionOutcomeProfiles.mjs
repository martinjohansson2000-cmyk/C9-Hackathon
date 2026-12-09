import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDraftApproachStyles } from '../src/services/DraftApproaches.ts';
import { registerPipelineManifest } from './pipelineManifest.mjs';
import { aggregateNumericRows } from './duckdbAnalytics.mjs';
import { parseGridRosterRow } from '../src/core/ingestionSchemas.ts';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outputRoot = join(projectRoot, '.draft-lab');
const snapshotsRoot = join(outputRoot, 'snapshots');
const dataRoot = resolve(process.env.STL_DATA_DIR || join(projectRoot, 'src', 'stl-hackathon-2026-grid-starter-main', 'stl-hackathon-2026-grid-starter-main'));
const metricParquetPath = join(outputRoot, 'analytics-cache', 'composition-profile-metrics.parquet');
const APPROACHES = {
  'engage-dive': { title: 'Catch → engage', jobs: [['pick'], ['engage', 'dive'], ['peel']] },
  'protect-carry': { title: 'Frontline + peel', jobs: [['engage'], ['peel'], ['scaling']] },
  'poke-pick': { title: 'Poke → engage', jobs: [['poke'], ['engage'], ['dive', 'pick']] },
};
const METRICS = ['goldDiff10', 'goldDiff15', 'goldDiff20', 'goldDiff25', 'goldDiff30', 'towerDiff15', 'dragonControl20', 'baronRate', 'winRate', 'avgGameLength'];
const ROLE_ORDER = ['Top', 'Jungle', 'Mid', 'Bot', 'Support'];

registerPipelineManifest({
  pipeline: 'data-composition-profiles',
  inputs: [
    { name: 'GRID archive file inventory', path: dataRoot, recursive: true },
    { name: 'GRID roster metadata', path: join(dataRoot, 'meta', 'rosters.csv') },
    { name: 'Champion catalog', path: join(projectRoot, 'public', 'data', 'champions.json') },
    { name: 'Snapshot index', path: join(snapshotsRoot, 'index.json') },
    { name: 'Snapshot set', path: snapshotsRoot, recursive: true },
    { name: 'Role resolution', path: join(outputRoot, 'role_resolution.json') },
  ],
  outputs: [
    { name: 'Composition profiles', path: join(outputRoot, 'composition_profiles.json') },
    { name: 'Composition validation', path: join(outputRoot, 'composition_profile_validation.json') },
    { name: 'Composition profile metric cache', path: metricParquetPath },
  ],
  sources: [resolve(projectRoot, 'src', 'services', 'DraftApproaches.ts')],
});

function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null; }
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
  return lines.map(line => Object.fromEntries(headers.map((header, index) => [header, parseCsvLine(line)[index] ?? ''])));
}
function normalizedName(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}
function canMatchJobs(players, jobs) {
  const candidates = jobs.map(styles => players.filter(player => styles.some(style => getDraftApproachStyles({ name: player.champion }).includes(style))));
  const visit = (index, usedRoles) => {
    if (index === candidates.length) return true;
    return candidates[index].some(player => !usedRoles.has(player.role) && visit(index + 1, new Set([...usedRoles, player.role])));
  };
  return visit(0, new Set());
}
function metricEstimate(summary, bounded = false) {
  if (!summary?.sampleCount) return null;
  const estimate = summary.meanValue;
  const standardError = Math.sqrt(summary.sampleVariance / summary.sampleCount);
  return {
    estimate,
    lower: bounded ? Math.max(0, estimate - 1.96 * standardError) : estimate - 1.96 * standardError,
    upper: bounded ? Math.min(1, estimate + 1.96 * standardError) : estimate + 1.96 * standardError,
    games: summary.sampleCount,
  };
}

const [championsText, rosterText, archiveText, roleText] = await Promise.all([
  readFile(join(projectRoot, 'public', 'data', 'champions.json'), 'utf8'),
  readFile(join(dataRoot, 'meta', 'rosters.csv'), 'utf8'),
  readFile(join(snapshotsRoot, 'index.json'), 'utf8'),
  readFile(join(outputRoot, 'role_resolution.json'), 'utf8'),
]);
const championNames = new Map(JSON.parse(championsText).map(champion => [normalizedName(champion.name), champion.name]));
const archive = JSON.parse(archiveText);
const resolver = JSON.parse(roleText);
const rosterByGame = new Map();
let invalidRosterRows = 0;
for (const row of parseCsv(rosterText)) {
  if (row.title !== 'lol' || row.participation_status !== 'active') continue;
  const parsedRow = parseGridRosterRow(row);
  if (!parsedRow.success) { invalidRosterRows += 1; continue; }
  const roster = parsedRow.data;
  const players = rosterByGame.get(roster.game_id) ?? [];
  players.push({ playerId: roster.player_id, teamId: roster.team_id, champion: championNames.get(normalizedName(roster.character_name)) });
  rosterByGame.set(roster.game_id, players);
}
const accumulators = Object.fromEntries(Object.entries(APPROACHES).map(([id, approach]) => [id, {
  title: approach.title,
  matchedTeamGames: new Set(),
  values: Object.fromEntries(METRICS.map(metric => [metric, []])),
  eligible: Object.fromEntries(METRICS.map(metric => [metric, 0])),
  roleConfidence: [],
} ]));
let gamesWithTenRoles = 0;
let eligibleTeamGames = 0;

for (const game of archive.snapshots) {
  if (game.excluded) continue;
  const gameRoster = rosterByGame.get(game.gameId) ?? [];
  const perTeam = new Map();
  for (const player of gameRoster) {
    if (!player.champion) continue;
    const resolved = resolver.games[game.gameId]?.teams?.[player.teamId]?.players?.[player.playerId];
    const list = perTeam.get(player.teamId) ?? [];
    list.push({ ...player, role: resolved?.role ?? null, roleProbability: resolved?.probability ?? 0 });
    perTeam.set(player.teamId, list);
  }
  const teams = [...perTeam.entries()].filter(([, players]) => players.length === 5);
  if (teams.length !== 2 || teams.some(([, players]) => players.some(player => !player.role) || new Set(players.map(player => player.role)).size !== 5)) continue;
  gamesWithTenRoles += 1;
  const file = JSON.parse(await readFile(join(snapshotsRoot, `${game.gameId}.json`), 'utf8'));
  const snapshotAt = minute => file.snapshots.find(snapshot => snapshot.minute === minute);
  const final = file.final;
  const teamsById = new Map((final?.teams ?? []).map(team => [team.teamId, team]));
  const winner = game.winnerTeamId ? String(game.winnerTeamId) : null;
  const approachMatches = new Map(teams.map(([teamId, players]) => [teamId, Object.fromEntries(Object.entries(APPROACHES).map(([id, approach]) => [id, canMatchJobs(players, approach.jobs)]))]));
  for (const [teamId, players] of teams) {
    const enemyId = teams.find(([otherId]) => otherId !== teamId)?.[0];
    const ownFinal = teamsById.get(teamId);
    const enemyFinal = teamsById.get(enemyId);
    const metricsForTeam = new Map();
    for (const minute of [10, 15, 20, 25, 30]) {
      const snapshot = snapshotAt(minute);
      if (snapshot?.observed?.gold && typeof snapshot.goldDiff === 'number') {
        const team = snapshot.teams.find(item => item.teamId === teamId);
        metricsForTeam.set(`goldDiff${minute}`, team?.side === 'blue' ? snapshot.goldDiff : -snapshot.goldDiff);
      }
    }
    const at15 = snapshotAt(15);
    if (at15?.observed?.towers) {
      const own = at15.teams.find(item => item.teamId === teamId);
      const enemy = at15.teams.find(item => item.teamId === enemyId);
      if (own && enemy) metricsForTeam.set('towerDiff15', own.towers - enemy.towers);
    }
    const at20 = snapshotAt(20);
    if (at20?.observed?.objectives) {
      const own = at20.teams.find(item => item.teamId === teamId);
      const enemy = at20.teams.find(item => item.teamId === enemyId);
      if (own && enemy) metricsForTeam.set('dragonControl20', own.objectives.dragons - enemy.objectives.dragons);
    }
    if (ownFinal?.objectivesObserved && typeof ownFinal.objectives?.barons === 'number') metricsForTeam.set('baronRate', ownFinal.objectives.barons > 0 ? 1 : 0);
    if (winner) metricsForTeam.set('winRate', winner === String(teamId) ? 1 : 0);
    if (typeof game.durationSeconds === 'number') metricsForTeam.set('avgGameLength', game.durationSeconds / 60);
    for (const [id, approach] of Object.entries(APPROACHES)) {
      if (!approachMatches.get(teamId)[id] || approachMatches.get(enemyId)[id]) continue;
      const accumulator = accumulators[id];
      accumulator.matchedTeamGames.add(`${game.gameId}:${teamId}`);
      eligibleTeamGames += 1;
      accumulator.roleConfidence.push(mean(players.map(player => player.roleProbability)));
      for (const minute of [10, 15, 20, 25, 30]) if (typeof game.durationSeconds === 'number' && game.durationSeconds >= minute * 60) accumulator.eligible[`goldDiff${minute}`] += 1;
      if (typeof game.durationSeconds === 'number' && game.durationSeconds >= 15 * 60) accumulator.eligible.towerDiff15 += 1;
      if (typeof game.durationSeconds === 'number' && game.durationSeconds >= 20 * 60) accumulator.eligible.dragonControl20 += 1;
      if (final) accumulator.eligible.baronRate += 1;
      if (winner) accumulator.eligible.winRate += 1;
      if (typeof game.durationSeconds === 'number') accumulator.eligible.avgGameLength += 1;
      for (const [metric, value] of metricsForTeam) {
        accumulator.values[metric].push(value);
      }
    }
  }
}

const metricRows = Object.entries(accumulators).flatMap(([approach, accumulator]) => METRICS.flatMap(metric =>
  accumulator.values[metric].map(value => ({ approach, metric, value }))));
const metricAggregates = await aggregateNumericRows(metricRows, ['approach', 'metric'], metricParquetPath);
const metricStats = new Map(metricAggregates.map(summary => [`${summary.approach}\u0000${summary.metric}`, summary]));

const profiles = Object.fromEntries(Object.entries(accumulators).map(([id, accumulator]) => {
  const games = accumulator.matchedTeamGames.size;
  const meanRoleConfidence = mean(accumulator.roleConfidence);
  const metricProfiles = Object.fromEntries(METRICS.map(metric => [metric, {
    ...metricEstimate(metricStats.get(`${id}\u0000${metric}`), ['baronRate', 'winRate'].includes(metric)),
    eligibleGames: accumulator.eligible[metric],
    coveragePct: accumulator.eligible[metric] ? Number((100 * (metricStats.get(`${id}\u0000${metric}`)?.sampleCount ?? 0) / accumulator.eligible[metric]).toFixed(2)) : null,
  }]));
  const qualityScore = Number(((games / (games + 20)) * (meanRoleConfidence ?? 0)).toFixed(3));
  return [id, {
    title: accumulator.title,
    games,
    quality: { score: qualityScore, formula: 'games / (games + 20) × mean role-assignment model probability; descriptive support indicator, not calibrated confidence', meanRoleConfidence },
    metrics: metricProfiles,
  }];
}));
const validation = {
  version: 1,
  source: 'private GRID replay snapshots; inferred from existing app champion-style catalog and historical role assignments',
  interpretation: 'Approach membership is an archetype proxy inferred from champion styles, not recorded coach intent. Teams can match more than one; outcome profiles include games where the opponent did not match the same archetype. Outcomes are observational team results, not causal approach effects.',
  eligibility: 'Team-game requires five mapped champions with five unique resolved roles; unassigned or duplicate-role lineups are excluded.',
  gamesWithTenResolvedRoles: gamesWithTenRoles,
  eligibleTeamGames,
  invalidRosterRows,
  roleResolutionSource: 'role_resolution.json; model probabilities are not calibrated ground truth',
  metrics: Object.fromEntries(METRICS.map(metric => {
    const eligible = Object.values(accumulators).reduce((sum, accumulator) => sum + accumulator.eligible[metric], 0);
    const observed = Object.keys(accumulators).reduce((sum, id) => sum + (metricStats.get(`${id}\u0000${metric}`)?.sampleCount ?? 0), 0);
    return [metric, { eligibleApproachTeamGames: eligible, observedApproachTeamGames: observed, coveragePct: eligible ? Number((100 * observed / eligible).toFixed(2)) : null }];
  })),
  intervalMethod: 'descriptive normal 95% interval based on sample standard error; bounded to [0,1] for rates',
};
await Promise.all([
  writeFile(join(outputRoot, 'composition_profiles.json'), `${JSON.stringify({ version: 1, profiles }, null, 2)}\n`),
  writeFile(join(outputRoot, 'composition_profile_validation.json'), `${JSON.stringify(validation, null, 2)}\n`),
]);
console.log(`Built ${Object.keys(profiles).length} inferred composition approach profiles from ${eligibleTeamGames} eligible team-games.`);
for (const [id, profile] of Object.entries(profiles)) console.log(`${id}: ${profile.games} team-games, quality ${profile.quality.score}.`);
