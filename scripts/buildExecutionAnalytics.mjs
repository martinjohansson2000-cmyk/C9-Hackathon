import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDraftApproachStyles } from '../src/services/DraftApproaches.ts';
import { registerPipelineManifest } from './pipelineManifest.mjs';
import { aggregateNumericRows } from './duckdbAnalytics.mjs';
import { parseGridRosterRow } from '../src/core/ingestionSchemas.ts';
import { buildCompositionInteractionRows, groupCompositionInteractions } from './compositionInteractions.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const lab = join(root, '.draft-lab');
const snapshotsRoot = join(lab, 'snapshots');
const interactionParquetPath = join(lab, 'analytics-cache', 'composition-interactions.parquet');
const OUTCOMES = ['goldDiff10', 'goldDiff15', 'goldDiff20', 'earlyTempo', 'midTempo', 'towerDiff15', 'towerDiff20', 'dragonDiff20', 'baronRate', 'baronDiff', 'gameLength'];
const APPROACHES = {
  'engage-dive': { title: 'Catch → engage', jobs: [['pick'], ['engage', 'dive'], ['peel']] },
  'protect-carry': { title: 'Frontline + peel', jobs: [['engage'], ['peel'], ['scaling']] },
  'poke-pick': { title: 'Poke → engage', jobs: [['poke'], ['engage'], ['dive', 'pick']] },
};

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
function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null; }
function sampleVariance(values) {
  if (values.length < 2) return 0;
  const center = mean(values);
  return values.reduce((sum, value) => sum + (value - center) ** 2, 0) / (values.length - 1);
}
function canMatchJobs(players, jobs) {
  const options = jobs.map(styles => players.filter(player => styles.some(style => getDraftApproachStyles({ name: player.champion }).includes(style))));
  const visit = (index, usedRoles) => index === options.length || options[index].some(player => !usedRoles.has(player.role) && visit(index + 1, new Set([...usedRoles, player.role])));
  return visit(0, new Set());
}
function teamDiff(snapshot, teamId, getter) {
  const own = snapshot.teams.find(team => team.teamId === teamId);
  const enemy = snapshot.teams.find(team => team.teamId !== teamId);
  return own && enemy ? getter(own) - getter(enemy) : null;
}
function orientedGold(snapshot, teamId) {
  const own = snapshot.teams.find(team => team.teamId === teamId);
  if (!own || typeof snapshot.goldDiff !== 'number') return null;
  return own.side === 'blue' ? snapshot.goldDiff : -snapshot.goldDiff;
}
function baselineExcluding(rows, row, metric) {
  const values = rows.filter(candidate => candidate.gameId !== row.gameId && Number.isFinite(candidate.outcomes[metric])).map(candidate => candidate.outcomes[metric]);
  if (!values.length || !Number.isFinite(row.outcomes[metric])) return null;
  const expected = mean(values);
  const sd = Math.sqrt(sampleVariance(values));
  const se = sd / Math.sqrt(values.length);
  const delta = row.outcomes[metric] - expected;
  return {
    observed: row.outcomes[metric],
    expected: { mean: expected, lower: expected - 1.96 * se, upper: expected + 1.96 * se },
    delta,
    standardizedResidual: sd ? delta / sd : null,
    gamesInBaseline: values.length,
  };
}

const dataRoot = process.env.STL_DATA_DIR || join(root, 'src', 'stl-hackathon-2026-grid-starter-main', 'stl-hackathon-2026-grid-starter-main');
registerPipelineManifest({
  pipeline: 'data-execution-analytics',
  inputs: [
    { name: 'GRID archive file inventory', path: dataRoot, recursive: true },
    { name: 'GRID roster metadata', path: join(dataRoot, 'meta', 'rosters.csv') },
    { name: 'Champion catalog', path: join(root, 'public', 'data', 'champions.json') },
    { name: 'Snapshot index', path: join(snapshotsRoot, 'index.json') },
    { name: 'Snapshot set', path: snapshotsRoot, recursive: true },
    { name: 'Role resolution', path: join(lab, 'role_resolution.json') },
  ],
  outputs: [
    { name: 'Win-condition feature rows', path: join(lab, 'win_condition_features.json') },
    { name: 'Execution analytics', path: join(lab, 'execution_analytics.json') },
    { name: 'Composition interaction evidence', path: join(lab, 'composition_interaction_evidence.json') },
    { name: 'Composition interaction Parquet', path: interactionParquetPath },
  ],
  sources: [resolve(root, 'src', 'services', 'DraftApproaches.ts')],
});
const [championsText, rosterText, archiveText, roleText] = await Promise.all([
  readFile(join(root, 'public', 'data', 'champions.json'), 'utf8'),
  readFile(join(dataRoot, 'meta', 'rosters.csv'), 'utf8'),
  readFile(join(snapshotsRoot, 'index.json'), 'utf8'),
  readFile(join(lab, 'role_resolution.json'), 'utf8'),
]);
const champions = new Map(JSON.parse(championsText).map(champion => [norm(champion.name), champion.name]));
const archive = JSON.parse(archiveText);
const roleResolution = JSON.parse(roleText);
const rosters = new Map();
let invalidRosterRows = 0;
for (const row of parseCsv(rosterText)) {
  if (row.title !== 'lol' || row.participation_status !== 'active') continue;
  const parsedRow = parseGridRosterRow(row);
  if (!parsedRow.success) { invalidRosterRows += 1; continue; }
  const roster = parsedRow.data;
  const players = rosters.get(roster.game_id) ?? [];
  players.push({ playerId: roster.player_id, teamId: roster.team_id, champion: champions.get(norm(roster.character_name)) });
  rosters.set(roster.game_id, players);
}

const teamGames = [];
const exclusions = { invalidated: 0, incompleteRoster: 0, unresolvedRoles: 0, missingSnapshotData: 0 };
for (const game of archive.snapshots) {
  if (game.excluded) { exclusions.invalidated += 1; continue; }
  const grouped = new Map();
  for (const rosterPlayer of rosters.get(game.gameId) ?? []) {
    if (!rosterPlayer.champion) continue;
    const resolved = roleResolution.games[game.gameId]?.teams?.[rosterPlayer.teamId]?.players?.[rosterPlayer.playerId];
    const players = grouped.get(rosterPlayer.teamId) ?? [];
    players.push({ ...rosterPlayer, role: resolved?.role ?? null, roleProbability: resolved?.probability ?? 0 });
    grouped.set(rosterPlayer.teamId, players);
  }
  const teams = [...grouped.entries()].filter(([, players]) => players.length === 5);
  if (teams.length !== 2) { exclusions.incompleteRoster += 1; continue; }
  if (teams.some(([, players]) => players.some(player => !player.role) || new Set(players.map(player => player.role)).size !== 5)) { exclusions.unresolvedRoles += 1; continue; }
  const file = JSON.parse(await readFile(join(snapshotsRoot, `${game.gameId}.json`), 'utf8'));
  const at10 = file.snapshots.find(snapshot => snapshot.minute === 10);
  const at15 = file.snapshots.find(snapshot => snapshot.minute === 15);
  const at20 = file.snapshots.find(snapshot => snapshot.minute === 20);
  if (!at15 || !at20 || !at15.observed?.gold || !at20.observed?.gold || !at15.observed?.towers || !at20.observed?.towers || !at20.observed?.objectives) { exclusions.missingSnapshotData += 1; continue; }
  const finalTeams = file.final?.teams ?? [];
  const hasFinalObjectives = finalTeams.length === 2 && finalTeams.every(team => team.objectivesObserved);
  const rows = [];
  for (const [teamId, players] of teams) {
    const enemyId = teams.find(([candidate]) => candidate !== teamId)[0];
    const enemyRoster = teams.find(([candidate]) => candidate === enemyId)[1];
    const at15Players = new Map(at15.teams.flatMap(team => team.players.map(player => [player.playerId, player])));
    const roleOpponent = new Map(enemyRoster.map(player => [player.role, player]));
    const gold10 = at10?.observed?.gold ? orientedGold(at10, teamId) : null;
    const gold15 = orientedGold(at15, teamId);
    const gold20 = orientedGold(at20, teamId);
    const tower15 = at15.observed?.towers ? teamDiff(at15, teamId, team => team.towers) : null;
    const tower20 = at20.observed?.towers ? teamDiff(at20, teamId, team => team.towers) : null;
    const dragon20 = at20.observed?.objectives ? teamDiff(at20, teamId, team => team.objectives.dragons) : null;
    const ownFinal = finalTeams.find(team => team.teamId === teamId);
    const enemyFinal = finalTeams.find(team => team.teamId === enemyId);
    const baronDiff = hasFinalObjectives ? Number(ownFinal.objectives.barons > 0) - Number(enemyFinal.objectives.barons > 0) : null;
    const outcomes = {
      goldDiff10: gold10,
      goldDiff15: gold15,
      goldDiff20: gold20,
      earlyTempo: Number.isFinite(gold10) ? gold15 - gold10 : null,
      midTempo: gold20 - gold15,
      towerDiff15: tower15,
      towerDiff20: tower20,
      dragonDiff20: dragon20,
      baronRate: hasFinalObjectives ? Number(ownFinal.objectives.barons > 0) : null,
      baronDiff,
      gameLength: typeof game.durationSeconds === 'number' ? game.durationSeconds / 60 : null,
    };
    const winner = String(game.winnerTeamId ?? file.final?.winnerTeamId ?? '');
    rows.push({
      gameId: game.gameId,
      seriesId: game.seriesId,
      startedAt: file.final?.startedAt ?? file.snapshots[0]?.startedAt ?? null,
      patch: game.patch ?? null,
      teamId,
      opponentTeamId: enemyId,
      won: winner ? winner === String(teamId) : null,
      players: players.map(({ playerId, champion, role, roleProbability }) => {
        const ownState = at15Players.get(playerId);
        const enemyRosterPlayer = roleOpponent.get(role);
        const enemyState = enemyRosterPlayer ? at15Players.get(enemyRosterPlayer.playerId) : undefined;
        return { playerId, champion, role, roleProbability, playerGoldDiff15: typeof ownState?.goldEarned === 'number' && typeof enemyState?.goldEarned === 'number' ? ownState.goldEarned - enemyState.goldEarned : null };
      }),
      roleConfidence: mean(players.map(player => player.roleProbability)),
      outcomes,
      approachMatches: Object.fromEntries(Object.entries(APPROACHES).map(([id, definition]) => [id, canMatchJobs(players, definition.jobs)])),
    });
  }
  for (const row of rows) {
    const opponent = rows.find(candidate => candidate.teamId === row.opponentTeamId);
    row.baselineApproaches = Object.keys(APPROACHES).filter(id => row.approachMatches[id] && !opponent.approachMatches[id]);
    teamGames.push(row);
  }
}

const expectedByApproach = Object.fromEntries(Object.entries(APPROACHES).map(([id, definition]) => {
  const cohort = teamGames.filter(row => row.baselineApproaches.includes(id));
  const metrics = Object.fromEntries(OUTCOMES.map(metric => {
    const values = cohort.map(row => row.outcomes[metric]).filter(Number.isFinite);
    return [metric, { games: values.length, mean: mean(values), standardDeviation: values.length ? Math.sqrt(sampleVariance(values)) : null }];
  }));
  return [id, { title: definition.title, teamGames: cohort.length, metrics }];
}));
const interactionRows = buildCompositionInteractionRows(teamGames);
const interactionAggregates = interactionRows.length
  ? await aggregateNumericRows(interactionRows, ['signalType', 'approach', 'role', 'championA', 'championB', 'metric'], interactionParquetPath)
  : [];
const interactionArtifact = {
  version: 1,
  scope: 'descriptive, point-in-time team outcomes for observed ally champion pairs and inferred same-role champion matchups',
  interpretation: 'Pair associations are observational, mix teams/patches/opponents, and are not causal synergy or counter-strength. Same-role assignments are inferred. Sparse groups are retained with sample counts and standard deviations; no coach intent or matchup advice is inferred.',
  approachDefinitions: Object.fromEntries(Object.entries(APPROACHES).map(([id, definition]) => [id, definition.title])),
  signals: groupCompositionInteractions(interactionAggregates),
  rowCount: interactionRows.length,
  invalidRosterRows,
  exclusions,
};
const executionRows = [];
for (const row of teamGames) {
  const expectedByLine = {};
  for (const id of row.baselineApproaches) {
    const cohort = teamGames.filter(candidate => candidate.baselineApproaches.includes(id));
    const metrics = Object.fromEntries(OUTCOMES.map(metric => [metric, baselineExcluding(cohort, row, metric)]));
    expectedByLine[id] = {
      title: APPROACHES[id].title,
      baselineGames: cohort.filter(candidate => candidate.gameId !== row.gameId).length,
      metrics,
    };
  }
  if (Object.keys(expectedByLine).length) executionRows.push({
    gameId: row.gameId,
    seriesId: row.seriesId,
    startedAt: row.startedAt,
    patch: row.patch,
    teamId: row.teamId,
    opponentTeamId: row.opponentTeamId,
    won: row.won,
    players: row.players,
    roleConfidence: row.roleConfidence,
    observed: row.outcomes,
    approachBaselines: expectedByLine,
  });
}

const approachQuality = Object.fromEntries(Object.entries(expectedByApproach).map(([id, profile]) => [id, {
  title: profile.title,
  games: profile.teamGames,
  meanRoleModelProbability: mean(teamGames.filter(row => row.baselineApproaches.includes(id)).map(row => row.roleConfidence)),
  profile: profile.metrics,
}]));
const featureArtifact = {
  version: 1,
  scope: 'team-game outcome-shape features; no win outcome is used to define these features',
  featureDefinitions: {
    goldDiffN: 'team gold minus opposing team gold at N minutes',
    earlyTempo: 'goldDiff15 minus goldDiff10',
    midTempo: 'goldDiff20 minus goldDiff15',
    towerDiffN: 'team towers destroyed minus opponent towers destroyed at N minutes',
    dragonDiff20: 'team dragons minus opponent dragons at 20 minutes',
    baronDiff: '1 if only this team took a Baron, -1 if only the opponent did, 0 if both or neither did',
    baronRate: '1 if this team took at least one Baron in the game, otherwise 0',
    gameLength: 'replayed game duration in minutes',
  },
  rows: teamGames.map(({ won, ...row }) => row),
  rowCount: teamGames.length,
  exclusions,
};
const executionArtifact = {
  version: 1,
  scope: 'descriptive leave-one-game-out deviations from inferred app approach cohorts; not a coach-intent or causal execution score',
  expectedProfileMethod: 'For each inferred app approach, estimate the mean outcome shape among other team-games matching its role-distinct champion-style jobs when the opponent does not match that same approach. The current game is excluded.',
  qualityLimits: ['The archive does not record coach intent; approach membership is inferred from draft champions.', 'The existing approach profiles showed little separation from baseline, so a small gap does not mean poor execution.', 'Expected values include outcomes shaped by opponent, team strength, patch and side.', 'Role probabilities are not calibrated accuracy.', 'Herald is not tracked by the current replay objective model.'],
  approachExpectedProfiles: approachQuality,
  teamGames: executionRows,
  rowCount: executionRows.length,
  exclusions,
};
await Promise.all([
  writeFile(join(lab, 'win_condition_features.json'), `${JSON.stringify(featureArtifact, null, 2)}\n`),
  writeFile(join(lab, 'execution_analytics.json'), `${JSON.stringify(executionArtifact, null, 2)}\n`),
  writeFile(join(lab, 'composition_interaction_evidence.json'), `${JSON.stringify(interactionArtifact, null, 2)}\n`),
]);
console.log(`Built ${teamGames.length} outcome-shape rows; ${executionRows.length} rows have at least one inferred approach baseline.`);
for (const [id, profile] of Object.entries(approachQuality)) {
  const gold = profile.profile.goldDiff15;
  const towers = profile.profile.towerDiff15;
  console.log(`${id}: cohort n=${profile.games}, expected gold15=${gold.mean?.toFixed(0) ?? 'n/a'}, towers15=${towers.mean?.toFixed(2) ?? 'n/a'}.`);
}
