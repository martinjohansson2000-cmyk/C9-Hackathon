import { spawnSync } from 'node:child_process';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parseCsvLine } from '../src/core/csv.ts';
import { DRAFT_ROLES, getDraftSequence, normalizeDraftRole } from '../src/core/draftCore.ts';
import { isTestOrPlaceholderPlayerName, normalizeEntityName, normalizePlayerName } from '../src/core/entityNormalization.ts';
import { formatPatchLabel, parsePatchKey } from '../src/core/patchMeta.ts';
import { classifyLeagueTier } from '../src/core/leagueTier.ts';
import { hubCsvLine, HUB_SERIES_INDEX_HEADER, HUB_GAMES_INDEX_HEADER, HUB_ROSTERS_INDEX_HEADER } from './buildReplayBundles.mjs';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const metaRoot = join(projectRoot, 'public', 'grid-data', 'meta');
const turnIndexPath = join(projectRoot, 'public', 'grid-data', 'derived', 'draft-turn-index.json');
export const ORACLES_STATS_HEADER = 'game_id,player_id,side,role,kills,deaths,assists,gold,cs,damage,vision,duration_sec,dragons,barons,heralds,grubs,atakhans,towers,inhibitors,firstblood,firstdragon,firsttower,firstbaron,firstherald,gold_diff_10,gold_diff_15,team_kills,team_deaths,opponent_dragons,elemental_drakes,elders,turret_plates,wards_placed,wards_killed,control_wards_bought,opponent_grubs,opponent_heralds,opponent_barons,opponent_towers,opponent_inhibitors';

function normTeamKey(name) {
  return String(name ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Confirmed Oracle drafts may support historical year scouting from 2014–2026. */
export const SCOUTING_IMPORT_MIN_DATE = '2014-01-01';
export const SCOUTING_IMPORT_MAX_DATE = '2026-12-31';

export function isOraclesScoutingEligibleDate(date) {
  const day = String(date ?? '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day)
    && day >= SCOUTING_IMPORT_MIN_DATE
    && day <= SCOUTING_IMPORT_MAX_DATE;
}

export function isOraclesArchiveScoutingEligibleDate(date) {
  return isOraclesScoutingEligibleDate(date);
}

export function mergeOraclesScoutingGames(existingGames, importedGames) {
  const incomingById = new Map(importedGames.map((game) => [String(game.gameId ?? ''), game]));
  const existingIds = new Set(existingGames.map((game) => String(game.gameId ?? '')));
  let metadataUpdated = 0;
  const games = existingGames.map((existing) => {
    const gameId = String(existing.gameId ?? '');
    const imported = incomingById.get(gameId);
    if (!gameId.startsWith('oe:') && existing.source !== 'oracles_elixir') return existing;
    const observedItemData = (existing.itemParticipants ?? []).some((participant) => participant.hasItemData === true);
    const hasItemData = existing.hasItemData === true || observedItemData;
    const itemAvailabilityChanged = existing.hasItemData !== hasItemData;
    const hasTeamMetadata = existing.source === 'oracles_elixir'
      && existing.team1Id && existing.team2Id && existing.team1Name && existing.team2Name;
    if (!imported && !itemAvailabilityChanged) return existing;
    if (hasTeamMetadata && !itemAvailabilityChanged) return existing;
    metadataUpdated += 1;
    return {
      ...existing,
      source: 'oracles_elixir',
      hasItemData,
      ...(imported?.team1Id ? { team1Id: imported.team1Id } : {}),
      ...(imported?.team2Id ? { team2Id: imported.team2Id } : {}),
      ...(imported?.team1Name ? { team1Name: imported.team1Name } : {}),
      ...(imported?.team2Name ? { team2Name: imported.team2Name } : {}),
    };
  });
  const appended = importedGames.filter((game) => !existingIds.has(String(game.gameId ?? ''))).map((game) => {
    const isOracle = String(game.gameId ?? '').startsWith('oe:') || game.source === 'oracles_elixir';
    if (!isOracle) return game;
    const hasItemData = game.hasItemData === true || (game.itemParticipants ?? []).some((participant) => participant.hasItemData === true);
    return { ...game, hasItemData };
  });
  games.push(...appended);
  return { games, appendedCount: appended.length, metadataUpdated };
}

export function normalizeChampionKey(name) {
  return String(name ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function buildChampionNameMap(champions) {
  const map = new Map();
  for (const champion of champions ?? []) {
    const key = normalizeChampionKey(champion?.name);
    if (key && !map.has(key)) map.set(key, champion.id);
  }
  return map;
}

import { crossSourceGameKey } from '../src/core/gameIdentity.ts';
export { crossSourceGameKey };

/** Oracle's Elixir patch label normalized without mistaking pre-2024 season aliases for calendar years. */
export function canonicalPatchForOraclesRow({ date, patch }) {
  const rawPatch = String(patch ?? '').trim();
  if (!rawPatch) return '';
  if (/\.S\d\./i.test(rawPatch)) return parsePatchKey(rawPatch) ? formatPatchLabel(rawPatch) : '';
  const parts = rawPatch.split('.');
  const minor = [...parts.slice(1)].reverse().find((part) => /^\d+$/.test(part)) ?? parts[parts.length - 1] ?? '';
  const year = Number(String(date ?? '').slice(0, 4));
  if (!Number.isFinite(year) || !minor) return formatPatchLabel(rawPatch);
  if (year < 2024) return formatPatchLabel(rawPatch);
  return formatPatchLabel(`${String(year % 100).padStart(2, '0')}.${Number(minor)}`);
}

function slugify(value) {
  return String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'unknown';
}

const sideOf = (row) => (String(row.side ?? '').toLowerCase() === 'red' ? 'red' : 'blue');

export function dedupeOracleParticipants(rows, championNameByKey = new Map()) {
  const participants = [];
  for (const rawRow of rows) {
    const candidate = { ...rawRow, playername: normalizePlayerName(rawRow.playername) };
    const side = sideOf(candidate);
    const playerId = String(candidate.playerid ?? '').trim().toLocaleLowerCase();
    const playerName = normalizeEntityName(candidate.playername);
    const role = normalizeDraftRole(String(candidate.position ?? '')) ?? '';
    const duplicateIndex = participants.findIndex((existing) => {
      if (sideOf(existing) !== side) return false;
      const existingId = String(existing.playerid ?? '').trim().toLocaleLowerCase();
      const existingName = normalizeEntityName(existing.playername);
      const samePlayer = (playerId && existingId === playerId) || (playerName && existingName === playerName);
      return samePlayer || (!playerId && !playerName && role && (normalizeDraftRole(String(existing.position ?? '')) ?? '') === role);
    });
    if (duplicateIndex < 0) {
      participants.push(candidate);
      continue;
    }

    const existing = participants[duplicateIndex];
    const existingHasMappedChampion = championNameByKey.has(normalizeChampionKey(existing.champion));
    const candidateHasMappedChampion = championNameByKey.has(normalizeChampionKey(candidate.champion));
    const existingCompleteness = Object.values(existing).filter((value) => String(value ?? '').trim() !== '').length;
    const candidateCompleteness = Object.values(candidate).filter((value) => String(value ?? '').trim() !== '').length;
    const preferCandidate = (candidateHasMappedChampion && !existingHasMappedChampion)
      || (candidateHasMappedChampion === existingHasMappedChampion && candidateCompleteness > existingCompleteness);
    const preferred = preferCandidate ? candidate : existing;
    const fallback = preferCandidate ? existing : candidate;
    const merged = { ...fallback, ...preferred };
    for (const [key, value] of Object.entries(fallback)) {
      if (String(merged[key] ?? '').trim() === '' && String(value ?? '').trim() !== '') merged[key] = value;
    }
    participants[duplicateIndex] = merged;
  }
  return participants.sort((left, right) => Number(left.participantid) - Number(right.participantid));
}

export function normalizeOraclesGame(rows, championNameByKey) {
  const participants = dedupeOracleParticipants(rows, championNameByKey);
  const first = participants[0] ?? {};
  const inputBlueRows = participants.filter((row) => sideOf(row) === 'blue');
  const inputRedRows = participants.filter((row) => sideOf(row) === 'red');
  const blueTeamName = inputBlueRows.map((row) => String(row.teamname ?? '').trim()).find(Boolean) ?? '';
  const redTeamName = inputRedRows.map((row) => String(row.teamname ?? '').trim()).find(Boolean) ?? '';
  const blueTeamId = inputBlueRows.map((row) => String(row.teamid ?? '').trim()).find(Boolean) ?? '';
  const redTeamId = inputRedRows.map((row) => String(row.teamid ?? '').trim()).find(Boolean) ?? '';
  const teamNameBySide = { blue: blueTeamName, red: redTeamName };
  const teamIdBySide = { blue: blueTeamId, red: redTeamId };
  const normalizedParticipants = participants.map((row) => {
    const side = sideOf(row);
    return {
      ...row,
      teamname: String(row.teamname ?? '').trim() || teamNameBySide[side],
      teamid: String(row.teamid ?? '').trim() || teamIdBySide[side],
    };
  });
  participants.splice(0, participants.length, ...normalizedParticipants);
  const blueRows = participants.filter((row) => sideOf(row) === 'blue');
  const redRows = participants.filter((row) => sideOf(row) === 'red');
  const invalidSessionReasons = [];
  if (!String(first.gameid ?? '').trim()) invalidSessionReasons.push('missing_game_id');
  if (!blueRows.length || !redRows.length || !blueTeamName || !redTeamName) {
    invalidSessionReasons.push('missing_team_identity');
  }
  if (participants.some((row) => isTestOrPlaceholderPlayerName(row.playername))) {
    invalidSessionReasons.push('placeholder_account');
  }
  const winnerRow = participants.find((row) => String(row.result) === '1');
  const winnerTeamId = winnerRow?.teamid ?? '';
  const gameNumber = Number(first.game) || 1;
  const dateText = String(first.date ?? '');
  const startedAt = dateText.includes('T') ? dateText : `${dateText.replace(' ', 'T')}Z`;
  const patch = canonicalPatchForOraclesRow({ date: dateText, patch: first.patch });
  const league = String(first.league ?? '').trim();
  const year = String(first.year ?? dateText.slice(0, 4));
  const split = String(first.split ?? '').trim();
  // Oracle's Elixir has no series id: use a side-independent league/split
  // match-up key; the hub separates individual sets by game order and date.
  const [firstTeamName, secondTeamName] = [blueTeamName, redTeamName]
    .sort((left, right) => normalizeChampionKey(left).localeCompare(normalizeChampionKey(right)));
  const seriesId = `oe:${slugify(`${league}-${year}-${split}-${firstTeamName}-${secondTeamName}`)}`;
  const crossKey = crossSourceGameKey({ startedAt, teamNames: [blueTeamName, redTeamName], gameNumber });

  const mapChampion = (name) => championNameByKey.get(normalizeChampionKey(name));
  const bansBySide = {
    blue: [1, 2, 3, 4, 5].map((n) => blueRows[0]?.[`ban${n}`]).filter(Boolean),
    red: [1, 2, 3, 4, 5].map((n) => redRows[0]?.[`ban${n}`]).filter(Boolean),
  };
  const picksBySide = {
    blue: blueRows.map((row) => row.champion).filter(Boolean),
    red: redRows.map((row) => row.champion).filter(Boolean),
  };

  const unmapped = [];
  for (const name of [...bansBySide.blue, ...bansBySide.red, ...picksBySide.blue, ...picksBySide.red]) {
    if (!mapChampion(name)) unmapped.push(name);
  }

  // Scouting actions in canonical draft order. The app's turn-index
  // validator requires exactly 20 actions in canonical sequence with
  // global pick slots, so only complete, fully mapped drafts qualify.
  let scoutingGame = null;
  const allPicksMapped = [...picksBySide.blue, ...picksBySide.red].every((name) => mapChampion(name) !== undefined);
  const allBansMapped = bansBySide.blue.length === 5 && bansBySide.red.length === 5
    && [...bansBySide.blue, ...bansBySide.red].every((name) => mapChampion(name) !== undefined);
  if (allPicksMapped && allBansMapped && picksBySide.blue.length === 5 && picksBySide.red.length === 5) {
    const firstPickRow = participants.find((row) => String(row.firstPick) === '1');
    const firstSide = firstPickRow ? sideOf(firstPickRow) : 'blue';
    const queues = {
      blue: { pick: [...picksBySide.blue], ban: [...bansBySide.blue] },
      red: { pick: [...picksBySide.red], ban: [...bansBySide.red] },
    };
    const actions = [];
    let pickSlot = 0;
    for (const [index, turn] of getDraftSequence(firstSide).entries()) {
      const queue = queues[turn.side];
      if (turn.type === 'pick') {
        pickSlot += 1;
        actions.push({
          sequenceNumber: index + 1,
          teamId: turn.side === 'blue' ? String(blueRows[0]?.teamid ?? '') : String(redRows[0]?.teamid ?? ''),
          side: turn.side,
          type: 'pick',
          championId: mapChampion(queue.pick.shift()),
          pickSlot,
        });
      } else {
        actions.push({
          sequenceNumber: index + 1,
          teamId: turn.side === 'blue' ? String(blueRows[0]?.teamid ?? '') : String(redRows[0]?.teamid ?? ''),
          side: turn.side,
          type: 'ban',
          championId: mapChampion(queue.ban.shift()),
        });
      }
    }
    // Mirror the app turn-index validator: 20 unique champions, two distinct teams.
    const blueTeamId = String(blueRows[0]?.teamid ?? '');
    const redTeamId = String(redRows[0]?.teamid ?? '');
    const distinctChampions = new Set(actions.map((action) => action.championId));
    if (actions.length === 20 && distinctChampions.size === 20 && blueTeamId && redTeamId && blueTeamId !== redTeamId) {
      const seasonYear = Number(String(first.date ?? '').slice(0, 4)) || undefined;
      scoutingGame = {
        seriesId,
        gameId: `oe:${first.gameid}`,
        gameNumber,
        source: 'oracles_elixir',
        team1Id: String(blueTeamId),
        team2Id: String(redTeamId),
        team1Name: String(blueTeamName),
        team2Name: String(redTeamName),
        ...(seasonYear ? { seasonYear, isFearlessEra: seasonYear >= 2025 } : {}),
        hasExactPickOrder: false,
        hasItemData: false,
        ...(league ? { event: league } : {}),
        ...(patch ? { patch } : {}),
        ...(startedAt ? { startedAt } : {}),
        ...(winnerTeamId ? { winnerTeamId: String(winnerTeamId) } : {}),
        actions,
      };
    }
  }

  return {
    invalidSession: invalidSessionReasons.length > 0,
    invalidSessionReasons,
    crossKey,
    unmappedChampions: [...new Set(unmapped)],
    seriesRow: [
      seriesId,
      [league, year, split].filter(Boolean).join(' '),
      String(first.playoffs) === '1' ? 'Playoffs' : 'Regular season',
      startedAt,
      `${blueTeamName} vs ${redTeamName}`,
      '',
    ],
    gameRow: [
      'lol', seriesId, `oe:${first.gameid}`, String(first.gameid ?? ''), String(gameNumber), "Summoner's Rift",
      patch, startedAt, 'True',
      String(winnerTeamId),
      String(blueRows[0]?.teamid ?? ''), blueTeamName, 'blue', '',
      String(redRows[0]?.teamid ?? ''), redTeamName, 'red', '',
    ],
    rosterRows: participants.map((row) => {
      // OE participant order within a side is positional (top..support);
      // use it only when the recorded position itself is blank.
      const sideRows = sideOf(row) === 'blue' ? blueRows : redRows;
      const sideIndex = sideRows.indexOf(row);
      return [
        'lol', seriesId, `oe:${first.gameid}`, String(gameNumber),
        String(row.teamid ?? ''), String(row.teamname ?? ''), sideOf(row),
        String(row.playerid ?? ''), String(row.playername ?? ''), '',
        String(row.champion ?? ''), 'active',
        normalizeDraftRole(String(row.position ?? '')) ?? DRAFT_ROLES[sideIndex] ?? '',
      ];
    }),
    bansBySide,
    // Per-player/team stats for hub scoreboard parity (blank cells stay blank -> null downstream).
    statsRows: participants.map((row) => {
      const numCell = (...cols) => {
        for (const col of cols) {
          const raw = row[col];
          if (raw !== undefined && String(raw).trim() !== '' && Number.isFinite(Number(raw))) return String(Number(raw));
        }
        return '';
      };
      const minionKills = numCell('minionkills');
      const monsterKills = numCell('monsterkills');
      const csFallback = minionKills !== '' && monsterKills !== ''
        ? String(Number(minionKills) + Number(monsterKills))
        : '';
      const sideRows = sideOf(row) === 'blue' ? blueRows : redRows;
      const sideIndex = sideRows.indexOf(row);
      return [
        `oe:${first.gameid}`,
        String(row.playerid ?? ''),
        sideOf(row),
        normalizeDraftRole(String(row.position ?? '')) ?? DRAFT_ROLES[sideIndex] ?? '',
        numCell('kills'), numCell('deaths'), numCell('assists'),
        numCell('totalgold', 'earnedgold'),
        numCell('total cs') || csFallback,
        numCell('damagetochampions'),
        numCell('visionscore'),
        numCell('gamelength'),
        numCell('dragons'), numCell('barons'), numCell('heralds'), numCell('void_grubs'),
        numCell('atakhans'), numCell('towers'), numCell('inhibitors'),
        numCell('firstblood'), numCell('firstdragon'), numCell('firsttower'), numCell('firstbaron'), numCell('firstherald'),
        numCell('golddiffat10'), numCell('golddiffat15'),
        numCell('teamkills'), numCell('teamdeaths'), numCell('opp_dragons'), numCell('elementaldrakes'),
        numCell('elders'), numCell('turretplates'), numCell('wardsplaced'), numCell('wardskilled'),
        numCell('controlwardsbought'), numCell('opp_void_grubs'), numCell('opp_heralds'),
        numCell('opp_barons'), numCell('opp_towers'), numCell('opp_inhibitors'),
      ];
    }),
    // Roles for consumers that read normalized positions (ADC -> BOT).
    rolesByPlayer: Object.fromEntries(participants.map((row) => [
      String(row.playerid ?? row.playername ?? ''),
      normalizeDraftRole(String(row.position ?? '')) ?? undefined,
    ])),
    scoutingGame,
  };
}

function csvRowsByHeader(text) {
  const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length < 2) return [];
  const headers = parseCsvLine(lines[0].replace(/^\uFEFF/, ''), { trimCells: true });
  return lines.slice(1).map((line) => {
    const values = parseCsvLine(line);
    return Object.fromEntries(headers.map((header, index) => [header, values[index] ?? '']));
  });
}

async function readExistingCrossKeys() {
  const keys = new Set();
  const gameIds = new Set();
  const gridTimesByTeamsNumber = new Map();
  for (const file of ['games.csv', 'discovered-games.csv']) {
    try {
      const text = await readFile(join(metaRoot, file), 'utf8');
      for (const row of csvRowsByHeader(text)) {
        if (row.game_id) gameIds.add(String(row.game_id));
        keys.add(crossSourceGameKey({
          startedAt: row.started_at,
          teamNames: [row.team1_name, row.team2_name],
          gameNumber: row.game_number,
        }));
        if (!String(row.game_id ?? '').startsWith('oe:')) {
          const tnKey = `${[normTeamKey(row.team1_name), normTeamKey(row.team2_name)].sort().join('|')}|${Number(row.game_number) || ''}`;
          const entry = gridTimesByTeamsNumber.get(tnKey) ?? [];
          entry.push(Date.parse(row.started_at));
          gridTimesByTeamsNumber.set(tnKey, entry);
        }
      }
    } catch { /* optional index */ }
  }
  return { keys, gameIds, gridTimesByTeamsNumber };
}

const GRID_TWIN_WINDOW_MS = 36 * 3600 * 1000;
function hasGridTwinNear(gridTimesByTeamsNumber, teamNames, gameNumber, startedAt) {
  const tnKey = `${teamNames.map(normTeamKey).sort().join('|')}|${Number(gameNumber) || ''}`;
  const time = Date.parse(startedAt);
  if (!Number.isFinite(time)) return false;
  return (gridTimesByTeamsNumber.get(tnKey) ?? []).some((other) => Math.abs(other - time) <= GRID_TWIN_WINDOW_MS);
}

async function appendHubRows(file, header, keyOfRow, newRows) {
  const path = join(metaRoot, file);
  let existingText = '';
  try { existingText = await readFile(path, 'utf8'); } catch { /* first write */ }
  const existingKeys = new Set();
  if (existingText.trim()) {
    // Stream key extraction only: roster indexes can exceed a million rows
    // after archive imports, so never materialize row objects for the file.
    const lines = existingText.split(/\r?\n/);
    const headers = parseCsvLine(lines[0].replace(/^\uFEFF/, ''), { trimCells: true });
    for (const line of lines.slice(1)) {
      if (!line.trim()) continue;
      const values = parseCsvLine(line);
      const row = Object.fromEntries(headers.map((headerName, index) => [headerName, values[index] ?? '']));
      const key = keyOfRow(row, true);
      if (key) existingKeys.add(key);
    }
  }
  const appended = [];
  for (const fields of newRows) {
    const key = keyOfRow(fields, false);
    if (!key || existingKeys.has(key)) continue;
    existingKeys.add(key);
    appended.push(hubCsvLine(fields));
  }
  if (appended.length) {
    const prefix = existingText.trim() ? `${existingText.trim()}\n` : `${header}\n`;
    await writeFile(path, `${prefix}${appended.join('\n')}\n`);
  }
  return appended.length;
}

async function extractZip(zipPath, extractDir) {
  await mkdir(extractDir, { recursive: true });
  const tar = spawnSync('tar', ['-xf', zipPath, '-C', extractDir], { encoding: 'utf8' });
  if (tar.status === 0) return;
  const ps = spawnSync('powershell', [
    '-NoProfile', '-Command',
    `Expand-Archive -LiteralPath '${zipPath.replaceAll("'", "''")}' -DestinationPath '${extractDir.replaceAll("'", "''")}' -Force`,
  ], { encoding: 'utf8' });
  if (ps.status !== 0) throw new Error(`failed to extract ${zipPath}: ${tar.stderr || ps.stderr || 'unknown extractor error'}`);
}

/**
 * One-time roster-index migration: upgrade the header with the role column
 * and drop previously imported OE rows so they are rewritten with roles.
 */
async function prepareRosterIndexForImport() {
  const path = join(metaRoot, 'discovered-rosters.csv');
  let existingText;
  try {
    existingText = await readFile(path, 'utf8');
  } catch {
    return;
  }
  const lines = existingText.split(/\r?\n/);
  const header = lines[0]?.replace(/^\uFEFF/, '') ?? '';
  const nextHeader = header.endsWith(',role') ? header : `${header},role`;
  const kept = [];
  for (const line of lines.slice(1)) {
    if (!line.trim()) continue;
    const values = parseCsvLine(line);
    if (String(values[2] ?? '').startsWith('oe:')) continue;
    kept.push(line);
  }
  await writeFile(`${path}.tmp`, `${nextHeader}\n${kept.join('\n')}${kept.length ? '\n' : ''}`);
  const { rename } = await import('node:fs/promises');
  await rename(`${path}.tmp`, path);
}

async function appendBansRows(newRows) {
  const path = join(metaRoot, 'oracles-elixir-bans.csv');
  const header = 'game_id,side,ban1,ban2,ban3,ban4,ban5';
  await appendHubRows('oracles-elixir-bans.csv', header, (row, isObject) => (isObject ? (row.game_id && row.side ? `${row.game_id}|${row.side}` : '') : `${row[0]}|${row[1]}`), newRows);
}

export async function importOraclesElixir({ zipPath, extractDir, dryRun = false } = {}) {
  const resolvedZip = resolve(zipPath ?? join(projectRoot, 'src', 'drive-download-20261216T185930Z-1-001.zip'));
  const resolvedExtractDir = resolve(extractDir ?? join(tmpdir(), 'opencode', 'oe-import'));
  const champions = JSON.parse(await readFile(join(projectRoot, 'public', 'data', 'champions.json'), 'utf8'));
  const championNameByKey = buildChampionNameMap(champions);
  await extractZip(resolvedZip, resolvedExtractDir);

  const { keys: existingCrossKeys, gameIds: existingGameIds, gridTimesByTeamsNumber } = await readExistingCrossKeys();
  const importedKeys = new Set(existingCrossKeys);
  const importedGameIds = new Set(existingGameIds);
  const seriesRows = new Map();
  const gameRows = [];
  const rosterRows = [];
  const bansRows = [];
  const statsRowsByYear = new Map();
  const statsGameIds = new Set();
  const scoutingGames = [];
  const scoutingKeys = new Set();
  let duplicatesSkipped = 0;
  let invalidSessionsSkipped = 0;
  let placeholderSessionsSkipped = 0;
  let unmappedGames = 0;
  const files = [];

  const { readdir } = await import('node:fs/promises');
  const entries = (await readdir(resolvedExtractDir)).filter((name) => name.endsWith('.csv')).sort();
  for (const entry of entries) {
    files.push(entry);
    const rl = createInterface({ input: createReadStream(join(resolvedExtractDir, entry), 'utf8'), crlfDelay: Infinity });
    let headers = null;
    let currentGameId = null;
    let currentRows = [];
    const flush = () => {
      if (!currentRows.length) return;
      const gameDate = String(currentRows[0]?.date ?? '');
      const normalized = normalizeOraclesGame(currentRows, championNameByKey);
      currentRows = [];
      if (normalized.invalidSession) {
        invalidSessionsSkipped += 1;
        placeholderSessionsSkipped += Number(normalized.invalidSessionReasons.includes('placeholder_account'));
        return;
      }
      const nearGridTwin = hasGridTwinNear(
        gridTimesByTeamsNumber,
        [normalized.gameRow[11], normalized.gameRow[15]],
        normalized.gameRow[4],
        normalized.gameRow[7],
      );
      const gameId = String(normalized.gameRow[2] ?? '');
      const isHubDuplicate = importedKeys.has(normalized.crossKey) || importedGameIds.has(gameId) || nearGridTwin;
      if (isHubDuplicate) duplicatesSkipped += 1;
      else {
        importedKeys.add(normalized.crossKey);
        importedGameIds.add(gameId);
      }
      if (!isHubDuplicate) {
        const [seriesId] = normalized.seriesRow;
        const existingSeriesRow = seriesRows.get(seriesId);
        if (!existingSeriesRow || normalized.seriesRow[3] < existingSeriesRow[3]) {
          seriesRows.set(seriesId, normalized.seriesRow);
        }
        gameRows.push(normalized.gameRow);
      }
      // Roster/ban rows are (re)collected independent of hub-game dedup so a
      // migration+rerun rewrites OE rosters with roles instead of dropping them.
      if (!nearGridTwin && !statsGameIds.has(gameId)) {
        statsGameIds.add(gameId);
        rosterRows.push(...normalized.rosterRows);
        const statsYear = gameDate.slice(0, 4);
        if (/^\d{4}$/.test(statsYear)) {
          const yearRows = statsRowsByYear.get(statsYear) ?? [];
          yearRows.push(...normalized.statsRows);
          statsRowsByYear.set(statsYear, yearRows);
        }
        for (const side of ['blue', 'red']) {
          const banNames = normalized.bansBySide?.[side] ?? [];
          if (banNames.length) bansRows.push([normalized.gameRow[2], side, ...banNames]);
        }
      }
      // Scouting collection is independent of hub dedup so re-running the
      // importer after an index rebuild can re-append missing scouting games.
      const inScoutingWindow = isOraclesScoutingEligibleDate(gameDate)
        && normalized.scoutingGame?.event
        && classifyLeagueTier(normalized.scoutingGame.event) === 'tier1';
      if (normalized.scoutingGame && inScoutingWindow && !nearGridTwin && !scoutingKeys.has(normalized.crossKey)) {
        scoutingKeys.add(normalized.crossKey);
        scoutingGames.push(normalized.scoutingGame);
      } else if (inScoutingWindow && !normalized.scoutingGame) unmappedGames += 1;
    };
    for await (const line of rl) {
      if (!line.trim()) continue;
      if (!headers) {
        headers = parseCsvLine(line.replace(/^\uFEFF/, ''), { trimCells: true });
        continue;
      }
      const values = parseCsvLine(line);
      const row = Object.fromEntries(headers.map((header, index) => [header, values[index] ?? '']));
      if (row.gameid !== currentGameId) {
        flush();
        currentGameId = row.gameid;
      }
      currentRows.push(row);
    }
    flush();
  }

  let turnIndex = null;
  try {
    turnIndex = JSON.parse(await readFile(turnIndexPath, 'utf8'));
  } catch { /* build a minimal index below */ }
  const existingScouting = Array.isArray(turnIndex?.scoutingGames) ? turnIndex.scoutingGames : [];
  const scoutingMerge = mergeOraclesScoutingGames(existingScouting, scoutingGames);
  const summary = {
    kind: 'oracles-import-summary',
    files,
    gamesImported: gameRows.length,
    duplicatesSkipped,
    invalidSessionsSkipped,
    placeholderSessionsSkipped,
    scoutingImported: scoutingGames.length,
    scoutingAppended: scoutingMerge.appendedCount,
    scoutingMetadataUpdated: scoutingMerge.metadataUpdated,
    unmappedScoutingSkipped: unmappedGames,
    seriesImported: seriesRows.size,
    statsRowsAvailable: [...statsRowsByYear.values()].reduce((total, rows) => total + rows.length, 0),
    statsYears: [...statsRowsByYear.keys()].sort(),
  };
  if (dryRun) return { ...summary, dryRun: true };

  await prepareRosterIndexForImport();
  await appendBansRows(bansRows);
  {
    const { createWriteStream } = await import('node:fs');
    let rowsWritten = 0;
    for (const [year, rows] of [...statsRowsByYear.entries()].sort(([left], [right]) => left.localeCompare(right))) {
      const stream = createWriteStream(join(metaRoot, `oracles-elixir-stats-${year}.csv`), 'utf8');
      stream.write(`${ORACLES_STATS_HEADER}\n`);
      for (let i = 0; i < rows.length; i += 50000) {
        stream.write(`${rows.slice(i, i + 50000).map((row) => hubCsvLine(row)).join('\n')}\n`);
      }
      await new Promise((resolvePromise, rejectPromise) => {
        stream.end((error) => (error ? rejectPromise(error) : resolvePromise()));
      });
      rowsWritten += rows.length;
    }
    try {
      await unlink(join(metaRoot, 'oracles-elixir-stats.csv'));
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    summary.statsRowsWritten = rowsWritten;
    summary.statsFilesWritten = statsRowsByYear.size;
  }
  await appendHubRows('discovered-series.csv', HUB_SERIES_INDEX_HEADER, (row, isObject) => (isObject ? row.series_id : row[0]), [...seriesRows.values()]);
  await appendHubRows('discovered-games.csv', HUB_GAMES_INDEX_HEADER, (row, isObject) => (isObject ? row.game_id : row[2]), gameRows);
  await appendHubRows('discovered-rosters.csv', HUB_ROSTERS_INDEX_HEADER, (row, isObject) => (isObject ? (row.game_id && row.player_id ? `${row.game_id}|${row.player_id}` : '') : `${row[2]}|${row[7]}`), rosterRows);

  const combinedScouting = scoutingMerge.games;
  const latestByPatch = new Map();
  for (const game of combinedScouting) {
    const time = Date.parse(game.startedAt ?? '');
    if (game.patch && Number.isFinite(time)) latestByPatch.set(game.patch, Math.max(latestByPatch.get(game.patch) ?? 0, time));
  }
  const patchesByRecency = [...latestByPatch.entries()].sort((a, b) => b[1] - a[1]).map(([patch]) => patch);
  const nextIndex = {
    ...(turnIndex ?? {}),
    version: turnIndex?.version ?? 5,
    generatedAt: new Date().toISOString(),
    latestPatch: patchesByRecency[0],
    completedGames: Math.max((Number(turnIndex?.completedGames) || 0) + gameRows.length, combinedScouting.length),
    indexedGames: combinedScouting.length,
    patchesByRecency,
    turns: turnIndex?.turns ?? {},
    objectiveGames: turnIndex?.objectiveGames ?? [],
    scoutingGames: combinedScouting,
  };
  await writeFile(turnIndexPath, JSON.stringify(nextIndex));
  summary.generatedAt = nextIndex.generatedAt;
  summary.distinctPatches = patchesByRecency.length;
  return summary;
}

const invokedAsMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedAsMain) {
  const { values } = parseArgs({ options: {
    zip: { type: 'string' },
    'extract-dir': { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
  } });
  const summary = await importOraclesElixir({
    zipPath: values.zip,
    extractDir: values['extract-dir'],
    dryRun: Boolean(values['dry-run']),
  });
  console.log(JSON.stringify(summary));
}
