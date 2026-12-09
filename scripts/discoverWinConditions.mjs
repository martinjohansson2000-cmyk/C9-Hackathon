import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDraftApproachStyles } from '../src/services/DraftApproaches.ts';
import { registerPipelineManifest } from './pipelineManifest.mjs';
import { parseGridRosterRow } from '../src/core/ingestionSchemas.ts';
import { aggregateNumericRows } from './duckdbAnalytics.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const lab = join(root, '.draft-lab');
const snapshotsRoot = join(lab, 'snapshots');
const interactionParquetPath = join(lab, 'analytics-cache', 'win-condition-interactions.parquet');
const features = ['goldDiff15', 'goldDiff20', 'towerDiff15', 'towerDiff20', 'dragonDiff20', 'baronDiff', 'gameLength'];
const approaches = {
  'engage-dive': { title: 'Catch → engage', jobs: [['pick'], ['engage', 'dive'], ['peel']] },
  'protect-carry': { title: 'Frontline + peel', jobs: [['engage'], ['peel'], ['scaling']] },
  'poke-pick': { title: 'Poke → engage', jobs: [['poke'], ['engage'], ['dive', 'pick']] },
};
const seedCount = 8;

function parseLine(line) {
  const cells = [];
  let cell = '', quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (c === '"' && quoted && line[i + 1] === '"') { cell += '"'; i += 1; }
    else if (c === '"') quoted = !quoted;
    else if (c === ',' && !quoted) { cells.push(cell); cell = ''; }
    else cell += c;
  }
  cells.push(cell);
  return cells;
}
function parseCsv(text) {
  const [header, ...lines] = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
  if (!header) return [];
  const keys = parseLine(header);
  return lines.map(line => Object.fromEntries(keys.map((key, index) => [key, parseLine(line)[index] ?? ''])));
}
function norm(value) { return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, ''); }
function mean(values) { return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null; }
function variance(values) {
  if (values.length < 2) return 0;
  const m = mean(values);
  return values.reduce((sum, value) => sum + (value - m) ** 2, 0) / (values.length - 1);
}
function canMatchJobs(players, jobs) {
  const candidates = jobs.map(styles => players.filter(player => styles.some(style => getDraftApproachStyles({ name: player.champion }).includes(style))));
  const visit = (index, usedRoles) => index === candidates.length || candidates[index].some(player => !usedRoles.has(player.role) && visit(index + 1, new Set([...usedRoles, player.role])));
  return visit(0, new Set());
}
function euclidean(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += (a[i] - b[i]) ** 2;
  return Math.sqrt(sum);
}
function makeRandom(seed) {
  let state = seed >>> 0;
  return () => { state = (1664525 * state + 1013904223) >>> 0; return state / 4294967296; };
}
function kmeans(points, k, seed) {
  const random = makeRandom(seed);
  const centers = [points[Math.floor(random() * points.length)].slice()];
  while (centers.length < k) {
    const distances = points.map(point => Math.min(...centers.map(center => euclidean(point, center) ** 2)));
    const total = distances.reduce((sum, value) => sum + value, 0);
    let threshold = random() * total;
    let picked = points.length - 1;
    for (let i = 0; i < distances.length; i += 1) { threshold -= distances[i]; if (threshold <= 0) { picked = i; break; } }
    centers.push(points[picked].slice());
  }
  let labels = Array(points.length).fill(-1);
  for (let iteration = 0; iteration < 100; iteration += 1) {
    let changed = false;
    for (let i = 0; i < points.length; i += 1) {
      let best = 0, distance = Infinity;
      for (let cluster = 0; cluster < k; cluster += 1) {
        const candidate = euclidean(points[i], centers[cluster]);
        if (candidate < distance) { distance = candidate; best = cluster; }
      }
      if (labels[i] !== best) { labels[i] = best; changed = true; }
    }
    const sums = Array.from({ length: k }, () => Array(points[0].length).fill(0));
    const counts = Array(k).fill(0);
    points.forEach((point, index) => { counts[labels[index]] += 1; point.forEach((value, dimension) => { sums[labels[index]][dimension] += value; }); });
    for (let cluster = 0; cluster < k; cluster += 1) {
      if (counts[cluster]) centers[cluster] = sums[cluster].map(value => value / counts[cluster]);
      else centers[cluster] = points[Math.floor(random() * points.length)].slice();
    }
    if (!changed) break;
  }
  const inertia = points.reduce((sum, point, index) => sum + euclidean(point, centers[labels[index]]) ** 2, 0);
  return { labels, centers, inertia };
}
function adjustedRandIndex(a, b, k) {
  const table = Array.from({ length: k }, () => Array(k).fill(0));
  const rows = Array(k).fill(0), cols = Array(k).fill(0);
  for (let i = 0; i < a.length; i += 1) { table[a[i]][b[i]] += 1; rows[a[i]] += 1; cols[b[i]] += 1; }
  const choose2 = n => n * (n - 1) / 2;
  const sumCells = table.flat().reduce((sum, count) => sum + choose2(count), 0);
  const sumRows = rows.reduce((sum, count) => sum + choose2(count), 0);
  const sumCols = cols.reduce((sum, count) => sum + choose2(count), 0);
  const total = choose2(a.length);
  if (!total) return 1;
  const expected = sumRows * sumCols / total;
  const maximum = (sumRows + sumCols) / 2;
  return maximum === expected ? 1 : (sumCells - expected) / (maximum - expected);
}
function silhouette(points, labels, k) {
  const clusters = Array.from({ length: k }, () => []);
  labels.forEach((label, index) => clusters[label].push(index));
  const sampleIndexes = points.length > 2400 ? Array.from({ length: 2400 }, (_, i) => Math.floor(i * points.length / 2400)) : points.map((_, i) => i);
  const scores = [];
  for (const index of sampleIndexes) {
    const own = clusters[labels[index]];
    if (own.length < 2) { scores.push(0); continue; }
    let within = 0;
    for (const other of own) if (other !== index) within += euclidean(points[index], points[other]);
    const a = within / (own.length - 1);
    let b = Infinity;
    for (let cluster = 0; cluster < k; cluster += 1) {
      if (cluster === labels[index] || !clusters[cluster].length) continue;
      const average = clusters[cluster].reduce((sum, other) => sum + euclidean(points[index], points[other]), 0) / clusters[cluster].length;
      b = Math.min(b, average);
    }
    scores.push((b - a) / Math.max(a, b));
  }
  return mean(scores);
}

const dataRoot = resolve(process.env.STL_DATA_DIR || join(root, 'src', 'stl-hackathon-2026-grid-starter-main', 'stl-hackathon-2026-grid-starter-main'));
registerPipelineManifest({
  pipeline: 'data-win-condition-discovery',
  inputs: [
    { name: 'GRID archive file inventory', path: dataRoot, recursive: true },
    { name: 'GRID roster metadata', path: join(dataRoot, 'meta', 'rosters.csv') },
    { name: 'Champion catalog', path: join(root, 'public', 'data', 'champions.json') },
    { name: 'Snapshot index', path: join(snapshotsRoot, 'index.json') },
    { name: 'Snapshot set', path: snapshotsRoot, recursive: true },
    { name: 'Role resolution', path: join(lab, 'role_resolution.json') },
  ],
  outputs: [
    { name: 'Win-condition discovery report', path: join(lab, 'win_condition_discovery.json') },
    { name: 'Win-condition interaction Parquet', path: interactionParquetPath },
  ],
  sources: [resolve(root, 'src', 'services', 'DraftApproaches.ts')],
});
const [championsText, rostersText, indexText, rolesText] = await Promise.all([
  readFile(join(root, 'public', 'data', 'champions.json'), 'utf8'),
  readFile(join(dataRoot, 'meta', 'rosters.csv'), 'utf8'),
  readFile(join(snapshotsRoot, 'index.json'), 'utf8'),
  readFile(join(lab, 'role_resolution.json'), 'utf8'),
]);
const championNames = new Map(JSON.parse(championsText).map(champion => [norm(champion.name), champion.name]));
const archive = JSON.parse(indexText);
const roleResolution = JSON.parse(rolesText);
const rosterByGame = new Map();
let invalidRosterRows = 0;
for (const row of parseCsv(rostersText)) {
  if (row.title !== 'lol' || row.participation_status !== 'active') continue;
  const parsedRow = parseGridRosterRow(row);
  if (!parsedRow.success) { invalidRosterRows += 1; continue; }
  const roster = parsedRow.data;
  const players = rosterByGame.get(roster.game_id) ?? [];
  players.push({ playerId: roster.player_id, teamId: roster.team_id, champion: championNames.get(norm(roster.character_name)) });
  rosterByGame.set(roster.game_id, players);
}
const observations = [];
for (const game of archive.snapshots) {
  if (game.excluded) continue;
  const roster = rosterByGame.get(game.gameId) ?? [];
  const grouped = new Map();
  for (const player of roster) {
    if (!player.champion) continue;
    const resolved = roleResolution.games[game.gameId]?.teams?.[player.teamId]?.players?.[player.playerId];
    const players = grouped.get(player.teamId) ?? [];
    players.push({ ...player, role: resolved?.role ?? null, roleProbability: resolved?.probability ?? 0 });
    grouped.set(player.teamId, players);
  }
  const teams = [...grouped.entries()].filter(([, players]) => players.length === 5);
  if (teams.length !== 2 || teams.some(([, players]) => players.some(player => !player.role) || new Set(players.map(player => player.role)).size !== 5)) continue;
  const file = JSON.parse(await readFile(join(snapshotsRoot, `${game.gameId}.json`), 'utf8'));
  const at15 = file.snapshots.find(snapshot => snapshot.minute === 15);
  const at20 = file.snapshots.find(snapshot => snapshot.minute === 20);
  const final = file.final;
  if (!at15?.observed?.gold || !at15.observed?.towers || !at20?.observed?.gold || !at20.observed?.towers || !at20.observed?.objectives || !final || !game.durationSeconds) continue;
  const sides = new Map(teams.map(([teamId, players]) => [teamId, { teamId, players, playerIds: new Set(players.map(player => player.playerId)) }]));
  const teamValues = new Map();
  for (const [teamId] of teams) {
    const enemyId = teams.find(([other]) => other !== teamId)[0];
    const sideOf = snapshot => snapshot.teams.find(team => team.teamId === teamId)?.side;
    const own15 = at15.teams.find(team => team.teamId === teamId), enemy15 = at15.teams.find(team => team.teamId === enemyId);
    const own20 = at20.teams.find(team => team.teamId === teamId), enemy20 = at20.teams.find(team => team.teamId === enemyId);
    const ownFinal = final.teams.find(team => team.teamId === teamId), enemyFinal = final.teams.find(team => team.teamId === enemyId);
    if (!own15 || !enemy15 || !own20 || !enemy20 || !ownFinal?.objectivesObserved || !enemyFinal?.objectivesObserved) continue;
    const blueOriented = (snapshot, value) => sideOf(snapshot) === 'blue' ? value : -value;
    const vector = [
      blueOriented(at15, at15.goldDiff), blueOriented(at20, at20.goldDiff),
      own15.towers - enemy15.towers, own20.towers - enemy20.towers,
      own20.objectives.dragons - enemy20.objectives.dragons,
      Number(ownFinal.objectives.barons > 0) - Number(enemyFinal.objectives.barons > 0),
      game.durationSeconds / 60,
    ];
    if (vector.some(value => !Number.isFinite(value))) continue;
    const winnerTeamId = String(game.winnerTeamId ?? final.winnerTeamId ?? '');
    const win = winnerTeamId ? Number(winnerTeamId === String(teamId)) : null;
    teamValues.set(teamId, { vector, win, gameId: game.gameId, teamId, players: sides.get(teamId).players, roleConfidence: mean(sides.get(teamId).players.map(player => player.roleProbability)) });
  }
  if (teamValues.size !== 2) continue;
  for (const value of teamValues.values()) {
    value.opponentPlayers = [...teamValues.values()].find(other => other.teamId !== value.teamId)?.players || [];
    value.approaches = Object.fromEntries(Object.entries(approaches).map(([id, definition]) => [id, canMatchJobs(value.players, definition.jobs)]));
    observations.push(value);
  }
}
if (observations.length < 30) throw new Error(`Not enough complete team-game outcomes to discover clusters (${observations.length}).`);

const rawVectors = observations.map(row => row.vector);
const centers = features.map((_, dimension) => mean(rawVectors.map(vector => vector[dimension])));
const scales = features.map((_, dimension) => Math.sqrt(variance(rawVectors.map(vector => vector[dimension]))) || 1);
const standardized = rawVectors.map(vector => vector.map((value, dimension) => (value - centers[dimension]) / scales[dimension]));
const clusterCandidates = [];
for (let k = 2; k <= 6; k += 1) {
  const runs = Array.from({ length: seedCount }, (_, run) => kmeans(standardized, k, 7919 + k * 1009 + run * 3571));
  runs.sort((a, b) => a.inertia - b.inertia);
  const best = runs[0];
  const sizes = Array(k).fill(0);
  best.labels.forEach(label => { sizes[label] += 1; });
  if (sizes.some(size => size < 8)) continue;
  const stability = [];
  for (let i = 0; i < runs.length; i += 1) for (let j = i + 1; j < runs.length; j += 1) stability.push(adjustedRandIndex(runs[i].labels, runs[j].labels, k));
  clusterCandidates.push({ k, best, silhouette: silhouette(standardized, best.labels, k), stability: mean(stability), sizes, inertia: best.inertia });
}
if (!clusterCandidates.length) throw new Error('No viable cluster solutions remained after minimum cluster size review.');
clusterCandidates.sort((a, b) => b.silhouette - a.silhouette);
const selected = clusterCandidates[0];

const clusterRawMeans = Array.from({ length: selected.k }, (_, cluster) => Object.fromEntries(features.map((feature, dimension) => [feature, mean(observations.filter((_, index) => selected.best.labels[index] === cluster).map(row => row.vector[dimension]))])));
const orderedClusters = clusterRawMeans.map((metrics, index) => ({ index, metrics })).sort((a, b) => a.metrics.goldDiff20 - b.metrics.goldDiff20);
const labels = Array(selected.best.labels.length);
orderedClusters.forEach((cluster, canonical) => observations.forEach((_, index) => { if (selected.best.labels[index] === cluster.index) labels[index] = canonical; }));
const clusterRows = orderedClusters.map((cluster, id) => {
  const rows = observations.filter((_, index) => labels[index] === id);
  const meanRoleConfidence = mean(rows.map(row => row.roleConfidence));
  const metrics = Object.fromEntries(features.map((feature, dimension) => {
    const values = rows.map(row => row.vector[dimension]);
    const estimate = mean(values), se = Math.sqrt(variance(values) / values.length);
    return [feature, { estimate, lower: estimate - 1.96 * se, upper: estimate + 1.96 * se, teamGames: values.length }];
  }));
  return {
    id: `family-${id + 1}`,
    teamGames: rows.length,
    games: new Set(rows.map(row => row.gameId)).size,
    winRate: mean(rows.map(row => row.win).filter(Number.isFinite)),
    roleConfidence: { meanModelProbability: meanRoleConfidence, interpretation: 'Model probability summary; not calibrated role accuracy.' },
    supportScore: Number(((rows.length / (rows.length + 20)) * meanRoleConfidence).toFixed(3)),
    metrics,
  };
});

const globalShare = clusterRows.map(cluster => cluster.teamGames / observations.length);
const championCounts = new Map();
const approachCounts = new Map(Object.keys(approaches).map(id => [id, { n: 0, clusters: Array(selected.k).fill(0) }]));
for (let index = 0; index < observations.length; index += 1) {
  const row = observations[index], cluster = labels[index];
  for (const player of row.players) {
    const values = championCounts.get(player.champion) ?? Array.from({ length: selected.k }, () => 0);
    values[cluster] += 1;
    championCounts.set(player.champion, values);
  }
  for (const [id, matched] of Object.entries(row.approaches)) if (matched) {
    const counts = approachCounts.get(id);
    counts.n += 1;
    counts.clusters[cluster] += 1;
  }
}
const championAssociations = Object.fromEntries([...championCounts].map(([champion, counts]) => {
  const n = counts.reduce((sum, count) => sum + count, 0);
  const clusters = Object.fromEntries(counts.map((count, index) => {
    const base = globalShare[index];
    const priorStrength = 20;
    const posterior = (count + priorStrength * base) / (n + priorStrength);
    const se = Math.sqrt(posterior * (1 - posterior) / (n + priorStrength + 1));
    return [`family-${index + 1}`, { games: count, observedRate: count / n, posteriorRate: posterior, lower: Math.max(0, posterior - 1.96 * se), upper: Math.min(1, posterior + 1.96 * se), lift: posterior / base }];
  }));
  return [champion, { games: n, clusters }];
}));
const approachAssociations = Object.fromEntries([...approachCounts].map(([id, counts]) => [id, {
  title: approaches[id].title,
  teamGames: counts.n,
  clusters: Object.fromEntries(counts.clusters.map((count, index) => [
    `family-${index + 1}`,
    { games: count, observedRate: counts.n ? count / counts.n : null, baselineRate: globalShare[index], lift: counts.n ? (count / counts.n) / globalShare[index] : null },
  ])),
}]));
const interactionRows = [];
for (let index = 0; index < observations.length; index += 1) {
  const row = observations[index];
  if (!Number.isFinite(row.win)) continue;
  const cluster = `family-${labels[index] + 1}`;
  for (let firstIndex = 0; firstIndex < row.players.length; firstIndex += 1) {
    for (let secondIndex = firstIndex + 1; secondIndex < row.players.length; secondIndex += 1) {
      const pair = [row.players[firstIndex], row.players[secondIndex]].sort((left, right) => left.champion.localeCompare(right.champion));
      interactionRows.push({
        signalType: 'ally-pair', cluster, role: `${pair[0].role}+${pair[1].role}`,
        championA: pair[0].champion, championB: pair[1].champion, value: row.win,
      });
    }
  }
  for (const player of row.players) {
    const opponent = row.opponentPlayers.find(candidate => candidate.role === player.role);
    if (!opponent) continue;
    interactionRows.push({
      signalType: 'same-role-matchup', cluster, role: player.role,
      championA: player.champion, championB: opponent.champion, value: row.win,
    });
  }
}
const interactionAggregates = interactionRows.length
  ? await aggregateNumericRows(interactionRows, ['signalType', 'cluster', 'role', 'championA', 'championB'], interactionParquetPath)
  : [];
const globalFamilyRates = Object.fromEntries(clusterRows.map(cluster => [cluster.id, cluster.winRate]));
const pairwiseAssociations = interactionAggregates.map(aggregate => {
  const baseRate = globalFamilyRates[aggregate.cluster];
  const priorStrength = 20;
  const posteriorWinRate = Number.isFinite(baseRate)
    ? (aggregate.totalValue + priorStrength * baseRate) / (aggregate.sampleCount + priorStrength)
    : null;
  return {
    signalType: aggregate.signalType,
    cluster: aggregate.cluster,
    role: aggregate.role,
    championA: aggregate.championA,
    championB: aggregate.championB,
    games: aggregate.sampleCount,
    observedWinRate: aggregate.meanValue,
    familyBaseRate: baseRate,
    posteriorWinRate,
    shrinkagePriorGames: priorStrength,
  };
}).sort((left, right) => right.games - left.games || left.signalType.localeCompare(right.signalType)
  || left.championA.localeCompare(right.championA) || left.championB.localeCompare(right.championB));
const result = {
  version: 1,
  scope: 'unsupervised clusters of observed team-game outcome vectors; descriptive associations with champion picks and coach-defined app templates',
  features,
  selectedK: selected.k,
  selectionMethod: 'maximum mean silhouette across k=2..6 after eight deterministic k-means++ starts; clusters smaller than eight team-games excluded',
  modelSelection: clusterCandidates.map(({ k, silhouette: score, stability, sizes, inertia }) => ({ k, silhouette: score, seedStabilityAdjustedRand: stability, sizes, inertia })),
  stabilityDefinition: 'mean adjusted Rand index across the eight deterministic initialization runs for each k; not resampling or temporal stability',
  teamGames: observations.length,
  games: new Set(observations.map(row => row.gameId)).size,
  roleResolution: 'Requires five unique inferred roles per team; role model probabilities are not calibrated ground truth.',
  invalidRosterRows,
  interactionInterpretation: 'Ally pairs are associated with descriptive outcome families; same-role matchups are directional observed outcomes. Both are observational, use inferred roles, are shrunk toward family win rate, and are not causal synergy or counter-strength.',
  caveats: ['Both teams in a game contribute reciprocal outcome vectors, so observations are paired.', 'Game length and Baron conversion are final-game outcomes; early-ending games without a 20-minute state are excluded.', 'Champion and approach associations are observational and can reflect teammates, opponents, patch, side, and team strength.', 'An outcome cluster is a data-derived family, not a causal win condition.', 'Win-rate interactions omit team-games without a known winner rather than treating missing outcomes as losses.'],
  clusters: clusterRows,
  championAssociations,
  coachApproachAssociations: approachAssociations,
  pairwiseAssociations,
};
await writeFile(join(lab, 'win_condition_discovery.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(`Discovered ${selected.k} outcome families from ${observations.length} team-games across ${result.games} games; silhouette ${selected.silhouette.toFixed(3)}, seed stability ${selected.stability.toFixed(3)}.`);
for (const cluster of clusterRows) console.log(`${cluster.id}: n=${cluster.teamGames}, gold20=${cluster.metrics.goldDiff20.estimate.toFixed(0)}, tower20=${cluster.metrics.towerDiff20.estimate.toFixed(2)}, dragon20=${cluster.metrics.dragonDiff20.estimate.toFixed(2)}, win=${(cluster.winRate * 100).toFixed(1)}%.`);
