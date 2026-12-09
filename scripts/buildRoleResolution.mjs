import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerPipelineManifest } from './pipelineManifest.mjs';
import { enumerateRoleAssignments, normalizeDraftRole } from '../src/core/draftCore.ts';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dataRoot = resolve(process.env.STL_DATA_DIR || join(projectRoot, 'src', 'stl-hackathon-2026-grid-starter-main', 'stl-hackathon-2026-grid-starter-main'));
const snapshotsRoot = join(projectRoot, '.draft-lab', 'snapshots');
const outputPath = join(projectRoot, '.draft-lab', 'role_resolution.json');
const ROLES = ['Top', 'Jungle', 'Mid', 'Bot', 'Support'];
const RESOLVE_THRESHOLD = 0.7;
const SMOOTHING = 1.5;

registerPipelineManifest({
  pipeline: 'data-role-resolution',
  inputs: [
    { name: 'GRID archive file inventory', path: dataRoot, recursive: true },
    { name: 'GRID roster metadata', path: join(dataRoot, 'meta', 'rosters.csv') },
    { name: 'GRID game metadata', path: join(dataRoot, 'meta', 'games.csv') },
    { name: 'Champion catalog', path: join(projectRoot, 'public', 'data', 'champions.json') },
    { name: 'Snapshot index', path: join(snapshotsRoot, 'index.json') },
    { name: 'Snapshot set', path: snapshotsRoot, recursive: true },
  ],
  outputs: [{ name: 'Role resolution', path: outputPath }],
});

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

function normalizedName(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function normalizeRole(value) {
  return normalizeDraftRole(String(value ?? ''));
}

function softmax(logScores) {
  const peak = Math.max(...logScores);
  const values = logScores.map(value => Math.exp(value - peak));
  const total = values.reduce((sum, value) => sum + value, 0);
  return values.map(value => value / total);
}

function uniqueName(item) { return item.name || item.id || ''; }

async function loadGameItemObservations(archive) {
  const result = new Map();
  for (const game of archive.snapshots) {
    const itemsByPlayer = new Map();
    try {
      const file = JSON.parse(await readFile(join(snapshotsRoot, `${game.gameId}.json`), 'utf8'));
      for (const snapshot of [...file.snapshots, file.final].filter(Boolean)) {
        for (const team of snapshot.teams) for (const player of team.players) {
          const items = itemsByPlayer.get(player.playerId) ?? new Set();
          for (const item of player.items ?? []) {
            const name = uniqueName(item);
            if (name) items.add(name);
          }
          itemsByPlayer.set(player.playerId, items);
        }
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    result.set(game.gameId, itemsByPlayer);
  }
  return result;
}

function getRolePrior(counts, n, smoothing = SMOOTHING) {
  const denominator = n + smoothing * ROLES.length;
  return Object.fromEntries(ROLES.map(role => [role, ((counts.get(role) ?? 0) + smoothing) / denominator]));
}

function resolveTeam(players, playerHistory, championHistory, itemModel) {
  const individual = players.map(player => {
    const pCounts = playerHistory.get(player.playerId);
    const cCounts = championHistory.get(normalizedName(player.champion));
    const pN = pCounts ? [...pCounts.values()].reduce((sum, count) => sum + count, 0) : 0;
    const cN = cCounts ? [...cCounts.values()].reduce((sum, count) => sum + count, 0) : 0;
    const pPrior = getRolePrior(pCounts ?? new Map(), pN);
    const cPrior = getRolePrior(cCounts ?? new Map(), cN);
    const playerWeight = pN / (pN + 4);
    const base = Object.fromEntries(ROLES.map(role => [role, playerWeight * pPrior[role] + (1 - playerWeight) * cPrior[role]]));
    const itemLogEvidence = Object.fromEntries(ROLES.map(role => [role, 0]));
    const selectedItems = [...(player.items ?? [])];
    for (const itemName of selectedItems) {
      const item = itemModel.get(itemName);
      if (!item || item.total < 12) continue;
      for (const role of ROLES) {
        const roleRate = (item.byRole.get(role) + 1) / (item.totalByRole.get(role) + 2);
        const overallRate = (item.total + 1) / (item.totalPlayers + 2);
        const logRatio = Math.max(-1.5, Math.min(1.5, Math.log(roleRate / overallRate)));
        itemLogEvidence[role] += 0.65 * logRatio;
      }
    }
    const rawScores = ROLES.map(role => Math.log(base[role]) + itemLogEvidence[role]);
    const local = softmax(rawScores);
    return {
      ...player,
      playerHistoryGames: pN,
      championHistoryGames: cN,
      itemSignals: selectedItems.filter(name => itemModel.has(name)),
      localProbabilities: Object.fromEntries(ROLES.map((role, index) => [role, local[index]])),
      logScores: Object.fromEntries(ROLES.map((role, index) => [role, rawScores[index]])),
    };
  });

  if (individual.length !== ROLES.length) return individual.map(player => ({
    playerId: player.playerId, playerName: player.playerName, champion: player.champion,
    role: null, assignmentRole: null, topRole: null, probability: 0, confidence: 'low',
    probabilities: player.localProbabilities,
    evidence: { playerHistoryGames: player.playerHistoryGames, championHistoryGames: player.championHistoryGames, itemSignals: player.itemSignals },
  }));
  const assignments = enumerateRoleAssignments(
    individual.map(player => ROLES.map(role => ({ role, score: player.logScores[role] }))),
    ROLES,
    false,
  );
  const logScores = assignments.map(assignment => assignment.score);
  const posterior = softmax(logScores);
  const probabilities = individual.map(() => Object.fromEntries(ROLES.map(role => [role, 0])));
  assignments.forEach((assignment, assignmentIndex) => assignment.roles.forEach((role, playerIndex) => {
    probabilities[playerIndex][role] += posterior[assignmentIndex];
  }));
  const bestAssignment = assignments[logScores.indexOf(Math.max(...logScores))].roles;
  return individual.map((player, index) => {
    const entries = Object.entries(probabilities[index]).sort((a, b) => b[1] - a[1]);
    const [topRole, probability] = entries[0];
    return {
      playerId: player.playerId,
      playerName: player.playerName,
      champion: player.champion,
      role: probability >= RESOLVE_THRESHOLD ? topRole : null,
      assignmentRole: bestAssignment[index],
      topRole,
      probability,
      confidence: probability >= 0.9 ? 'high' : probability >= RESOLVE_THRESHOLD ? 'moderate' : 'low',
      probabilities: probabilities[index],
      evidence: { playerHistoryGames: player.playerHistoryGames, championHistoryGames: player.championHistoryGames, itemSignals: player.itemSignals },
    };
  });
}

async function buildRoleResolution() {
  const [rosterText, gameText, championText, archiveText] = await Promise.all([
    readFile(join(dataRoot, 'meta', 'rosters.csv'), 'utf8'),
    readFile(join(dataRoot, 'meta', 'games.csv'), 'utf8'),
    readFile(join(projectRoot, 'public', 'data', 'champions.json'), 'utf8'),
    readFile(join(snapshotsRoot, 'index.json'), 'utf8'),
  ]);
  const rosters = parseCsv(rosterText).filter(row => row.title === 'lol' && row.participation_status === 'active');
  const gamesById = new Map(parseCsv(gameText).filter(row => row.title === 'lol').map(row => [row.game_id, row]));
  const championsByName = new Map(JSON.parse(championText).map(champion => [normalizedName(champion.name), champion.name]));
  const championRoleTags = new Map(JSON.parse(championText).map(champion => [normalizedName(champion.name), champion.roles ?? []]));
  const archive = JSON.parse(archiveText);
  const archiveGameIds = new Set(archive.snapshots.map(game => game.gameId));
  const itemsByGame = await loadGameItemObservations(archive);
  const groups = new Map();
  for (const row of rosters) {
    const list = groups.get(row.game_id) ?? [];
    list.push({ playerId: row.player_id, playerName: row.player_name, teamId: row.team_id, champion: championsByName.get(normalizedName(row.character_name)) ?? row.character_name });
    groups.set(row.game_id, list);
  }
  const gameRows = [...groups].map(([gameId, players]) => ({
    gameId,
    players,
    startedAt: gamesById.get(gameId)?.started_at ?? '',
    valid: !archive.snapshots.find(item => item.gameId === gameId)?.excluded,
  })).filter(game => archiveGameIds.has(game.gameId)).sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.gameId.localeCompare(b.gameId));

  const itemRoleCounts = new Map();
  const rolePlayerCounts = new Map(ROLES.map(role => [role, 0]));
  for (const game of gameRows) {
    if (!game.valid) continue;
    const teams = new Map();
    for (const player of game.players) {
      const team = teams.get(player.teamId) ?? [];
      team.push(player);
      teams.set(player.teamId, team);
    }
    for (const players of teams.values()) {
      if (players.length !== 5) continue;
      for (let index = 0; index < players.length; index += 1) {
        const role = ROLES[index];
        rolePlayerCounts.set(role, rolePlayerCounts.get(role) + 1);
        const names = itemsByGame.get(game.gameId)?.get(players[index].playerId) ?? new Set();
        for (const name of names) {
          const entry = itemRoleCounts.get(name) ?? { byRole: new Map(ROLES.map(item => [item, 0])), total: 0, totalByRole: new Map(ROLES.map(item => [item, 0])), totalPlayers: 0 };
          entry.byRole.set(role, entry.byRole.get(role) + 1);
          entry.total += 1;
          itemRoleCounts.set(name, entry);
        }
      }
    }
  }
  const itemModel = itemRoleCounts;
  for (const entry of itemModel.values()) {
    entry.totalByRole = new Map(rolePlayerCounts);
    entry.totalPlayers = [...rolePlayerCounts.values()].reduce((sum, count) => sum + count, 0);
  }

  const playerHistory = new Map();
  const championHistory = new Map();
  const resultGames = {};
  const summary = {
    games: gameRows.length,
    gamesWithFullRoster: 0,
    gamesWithAllRolesResolved: 0,
    playerRows: 0,
    resolvedPlayerRows: 0,
    unresolvedPlayerRows: 0,
    confidence: { high: 0, moderate: 0, low: 0 },
    resolvedByRole: Object.fromEntries(ROLES.map(role => [role, 0])),
    itemObservations: 0,
    playerHistoryObservations: 0,
    currentChampionTagAgreement: { resolved: 0, agreesWithCurrentTags: 0 },
    rosterSlotTagCheck: { checked: 0, agrees: 0 },
    historicalPlayerSlotStability: { playersWithHistory: 0, meanDominantSlotPct: null, atLeast90Pct: 0 },
  };

  for (const game of gameRows) {
    const teamGroups = new Map();
    for (const player of game.players) {
      const teamPlayers = teamGroups.get(player.teamId) ?? [];
      teamPlayers.push({ ...player, items: [...(itemsByGame.get(game.gameId)?.get(player.playerId) ?? [])] });
      teamGroups.set(player.teamId, teamPlayers);
    }
    const resolvedTeams = {};
    let everyPlayerResolved = true;
    if (teamGroups.size === 2 && [...teamGroups.values()].every(players => players.length === 5)) summary.gamesWithFullRoster += 1;
    for (const [teamId, players] of teamGroups) {
      const resolved = resolveTeam(players, playerHistory, championHistory, itemModel);
      resolvedTeams[teamId] = { players: Object.fromEntries(resolved.map(player => [player.playerId, player])) };
      for (const player of resolved) {
        summary.playerRows += 1;
        if (player.role) {
          summary.resolvedPlayerRows += 1;
          summary.resolvedByRole[player.role] += 1;
        } else {
          summary.unresolvedPlayerRows += 1;
          everyPlayerResolved = false;
        }
        summary.confidence[player.confidence] += 1;
        summary.itemObservations += player.evidence.itemSignals.length;
        summary.playerHistoryObservations += player.evidence.playerHistoryGames;
        const candidateRoles = championRoleTags.get(normalizedName(player.champion)) ?? [];
        if (player.role) {
          summary.currentChampionTagAgreement.resolved += 1;
          if (candidateRoles.map(normalizeRole).includes(player.role)) summary.currentChampionTagAgreement.agreesWithCurrentTags += 1;
        }
      }
    }
    if (game.valid && everyPlayerResolved && [...teamGroups.values()].every(players => players.length === 5)) summary.gamesWithAllRolesResolved += 1;
    resultGames[game.gameId] = { teams: resolvedTeams, valid: game.valid, startedAt: game.startedAt || null };

    if (game.valid) for (const player of game.players) {
      const teamPlayers = teamGroups.get(player.teamId) ?? [];
      if (teamPlayers.length !== 5) continue;
      const slot = teamPlayers.findIndex(entry => entry.playerId === player.playerId);
      if (slot < 0) continue;
      const role = ROLES[slot];
      const tags = championRoleTags.get(normalizedName(player.champion)) ?? [];
      summary.rosterSlotTagCheck.checked += 1;
      if (tags.map(normalizeRole).includes(role)) summary.rosterSlotTagCheck.agrees += 1;
      const pCounts = playerHistory.get(player.playerId) ?? new Map(ROLES.map(item => [item, 0]));
      pCounts.set(role, pCounts.get(role) + 1);
      playerHistory.set(player.playerId, pCounts);
      const championKey = normalizedName(player.champion);
      const cCounts = championHistory.get(championKey) ?? new Map(ROLES.map(item => [item, 0]));
      cCounts.set(role, cCounts.get(role) + 1);
      championHistory.set(championKey, cCounts);
    }
  }

  const stability = [...playerHistory.values()].map(counts => {
    const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
    return total ? Math.max(...counts.values()) / total : 0;
  });
  summary.historicalPlayerSlotStability.playersWithHistory = stability.length;
  summary.historicalPlayerSlotStability.meanDominantSlotPct = stability.length
    ? Number((100 * stability.reduce((sum, value) => sum + value, 0) / stability.length).toFixed(2)) : null;
  summary.historicalPlayerSlotStability.atLeast90Pct = stability.filter(value => value >= 0.9).length;

  const resolution = {
    version: 1,
    source: 'historical ordered roster slots, champion-role usage priors, partial item observations, and one-role-per-team matching',
    assumptions: ['Active GRID roster rows retain team player order; historical row positions map to Top/Jungle/Mid/Bot/Support.', 'Champion usage priors are learned from earlier roster rows; current patch champion tags are validation-only.', 'Inventory observations are partial; absence of an item is not negative evidence.'],
    threshold: RESOLVE_THRESHOLD,
    summary,
    games: resultGames,
  };
  await writeFile(outputPath, `${JSON.stringify(resolution, null, 2)}\n`);
  return resolution;
}

const result = await buildRoleResolution();
console.log(`Resolved ${result.summary.resolvedPlayerRows}/${result.summary.playerRows} player-game roles; ${result.summary.gamesWithAllRolesResolved} games have ten resolved roles.`);
console.log(`Current champion-tag agreement: ${result.summary.currentChampionTagAgreement.agreesWithCurrentTags}/${result.summary.currentChampionTagAgreement.resolved} resolved roles (weak, non-patch-specific check). Private output: ${outputPath}`);
