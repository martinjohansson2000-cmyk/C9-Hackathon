import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parseCsvRows } from '../src/core/csv.ts';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const metaRoot = join(projectRoot, 'public', 'grid-data', 'meta');
const leaguepediaItemsRoot = join(projectRoot, 'public', 'data');
const itemCsvHeader = 'game_id,champion_id,champion_name,item_names,source,leaguepedia_game_id';
const CARGO_ENDPOINT = 'https://lol.fandom.com/api.php';
const CARGO_PAGE_SIZE = 500;
const MATCH_WINDOW_MS = 36 * 60 * 60 * 1000;

function normalizeName(value) {
  return String(value ?? '').normalize('NFKD').replace(/\p{Diacritic}/gu, '')
    .toLowerCase().replace(/[^a-z0-9]/g, '');
}

function csvField(value) {
  const text = String(value ?? '');
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function csvLine(fields) {
  return fields.map(csvField).join(',');
}

function rowValue(row, ...names) {
  for (const name of names) {
    if (row?.[name] !== undefined && row[name] !== null) return row[name];
  }
  return '';
}

export function parseLeaguepediaItemNames(value) {
  if (typeof value !== 'string') return [];
  return [...new Set(value.split(/[;|]/).map((name) => name.trim()).filter(Boolean))];
}

export function parseLeaguepediaGameNumber(gameId) {
  const match = String(gameId ?? '').match(/(?:_|\s)(\d+)$/);
  const gameNumber = Number(match?.[1]);
  return Number.isSafeInteger(gameNumber) && gameNumber > 0 ? gameNumber : undefined;
}

function parseUtcTimestamp(value) {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const normalized = value.trim().replace(' ', 'T');
  const timestamp = Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized) ? normalized : `${normalized}Z`);
  return Number.isFinite(timestamp) ? timestamp : undefined;
}

function localHubGame(row) {
  const gameId = String(rowValue(row, 'game_id', 'gameId')).trim();
  const startedAt = String(rowValue(row, 'started_at', 'startedAt')).trim();
  const team1Name = String(rowValue(row, 'team1_name', 'team1Name')).trim();
  const team2Name = String(rowValue(row, 'team2_name', 'team2Name')).trim();
  const gameNumber = Number(rowValue(row, 'game_number', 'gameNumber'));
  const timestamp = parseUtcTimestamp(startedAt);
  if (!gameId || !team1Name || !team2Name || !timestamp || !Number.isSafeInteger(gameNumber) || gameNumber < 1) return null;
  return {
    gameId,
    startedAt,
    timestamp,
    gameNumber,
    team1Name,
    team2Name,
    hubRowSource: String(row.hubRowSource ?? ''),
  };
}

function cargoMatchIdentity(row) {
  const gameId = String(rowValue(row, 'GameId')).trim();
  const gameNumber = parseLeaguepediaGameNumber(gameId);
  const timestamp = parseUtcTimestamp(String(rowValue(row, 'DateTime UTC', 'DateTime_UTC')));
  const team1Name = String(rowValue(row, 'Team1')).trim();
  const team2Name = String(rowValue(row, 'Team2')).trim();
  if (!gameId || !gameNumber || !timestamp || !team1Name || !team2Name) return null;
  return { gameId, gameNumber, timestamp, team1Name, team2Name };
}

function teamPairKey(team1, team2) {
  const names = [normalizeName(team1), normalizeName(team2)].sort();
  return names[0] && names[1] ? `${names[0]}|${names[1]}` : '';
}

export function getLeaguepediaEventSearchTerms(hubGames, year) {
  const excluded = new Set([
    'SPRING', 'SUMMER', 'SPLIT', 'SEASON', 'CUP', 'FINAL', 'FINALS', 'PLAYOFF', 'PLAYOFFS',
    'CHAMP', 'CHAMPS', 'CHAMPIONSHIP', 'LEAGUE', 'DIVISION', 'GROUP', 'GROUPS', 'STAGE', 'STAGES',
    'ROUND', 'ROUNDS', 'REGULAR', 'WINTER', 'RUMBLE', 'ASCEND', 'DAY',
  ]);
  const namedEvents = new Set(['WORLDS', 'MSI']);
  const counts = new Map();
  for (const row of hubGames) {
    const game = localHubGame(row);
    if (!game || new Date(game.timestamp).getUTCFullYear() !== year) continue;
    const eventWords = String(row.event ?? '').match(/[A-Za-z][A-Za-z0-9]{1,}/g) ?? [];
    for (const word of eventWords) {
      const term = word.toUpperCase();
      const isNamedEvent = namedEvents.has(term);
      if (excluded.has(term) || /^\d+$/.test(term) || term.length < 3
        || (!isNamedEvent && word !== term)) continue;
      counts.set(term, (counts.get(term) ?? 0) + 1);
    }
  }
  return [...counts].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, 20).map(([term]) => term);
}

/** Match Cargo player rows only when date, team pair, and game number identify one Hub game. */
export function matchLeaguepediaCargoRows(cargoRows, hubGames, championIdByName) {
  const hubByPairAndGame = new Map();
  for (const rawGame of hubGames) {
    const game = localHubGame(rawGame);
    if (!game) continue;
    const key = `${teamPairKey(game.team1Name, game.team2Name)}|${game.gameNumber}`;
    const matches = hubByPairAndGame.get(key) ?? [];
    matches.push(game);
    hubByPairAndGame.set(key, matches);
  }

  const cargoGames = new Map();
  for (const rawRow of cargoRows) {
    const row = rawRow?.title && typeof rawRow.title === 'object' ? rawRow.title : rawRow;
    const gameId = String(rowValue(row, 'GameId')).trim();
    if (!gameId || parseLeaguepediaItemNames(String(rowValue(row, 'Items'))).length === 0) continue;
    const rows = cargoGames.get(gameId) ?? [];
    rows.push(row);
    cargoGames.set(gameId, rows);
  }

  const itemBuildsByGame = new Map();
  let unmatchedCargoGames = 0;
  let malformedCargoGames = 0;
  let ambiguousCargoGames = 0;
  let unmappedChampions = 0;
  const unmatchedSamples = [];
  for (const [cargoGameId, rows] of cargoGames) {
    const identity = cargoMatchIdentity(rows[0]);
    if (!identity) {
      unmatchedCargoGames += 1;
      malformedCargoGames += 1;
      continue;
    }
    const key = `${teamPairKey(identity.team1Name, identity.team2Name)}|${identity.gameNumber}`;
    const candidates = (hubByPairAndGame.get(key) ?? []).filter((game) =>
      Math.abs(game.timestamp - identity.timestamp) <= MATCH_WINDOW_MS);
    if (candidates.length === 0) {
      unmatchedCargoGames += 1;
      if (unmatchedSamples.length < 5) unmatchedSamples.push({
        gameId: identity.gameId,
        gameNumber: identity.gameNumber,
        team1Name: identity.team1Name,
        team2Name: identity.team2Name,
        timestamp: new Date(identity.timestamp).toISOString(),
        reason: 'no-local-game-candidate',
      });
      continue;
    }
    let target = candidates[0];
    if (candidates.length > 1) {
      const firstTimestamp = candidates[0].timestamp;
      const exactMirrorRows = candidates.every((game) => Math.abs(game.timestamp - firstTimestamp) <= 5 * 60 * 1000);
      const archiveProvenanceKnown = candidates.every((game) => game.hubRowSource === 'base' || game.hubRowSource === 'discovered');
      const baseArchiveRow = candidates.find((game) => game.hubRowSource === 'base');
      if (exactMirrorRows && archiveProvenanceKnown) target = baseArchiveRow ?? candidates[0];
      else {
        ambiguousCargoGames += 1;
        continue;
      }
    }
    const participants = itemBuildsByGame.get(target.gameId) ?? new Map();
    for (const row of rows) {
      const itemNames = parseLeaguepediaItemNames(String(rowValue(row, 'Items')));
      if (itemNames.length === 0) continue;
      const championName = String(rowValue(row, 'Champion')).trim();
      const championId = championIdByName.get(normalizeName(championName));
      if (!Number.isSafeInteger(championId) || championId <= 0) {
        unmappedChampions += 1;
        continue;
      }
      if (!participants.has(championId)) participants.set(championId, {
        championId,
        championName,
        itemNames,
        leaguepediaGameId: cargoGameId,
      });
    }
    if (participants.size > 0) itemBuildsByGame.set(target.gameId, participants);
  }

  return { itemBuildsByGame, unmatchedCargoGames, malformedCargoGames, ambiguousCargoGames, unmappedChampions, unmatchedSamples };
}

async function fetchCargoPages({ tables, fields, where, orderBy }, year, { pageDelayMs = 1000, fetchImpl = fetch, maxPages } = {}) {
  const rows = [];
  let offset = 0;
  let pages = 0;
  while (true) {
    const params = new URLSearchParams({
      action: 'cargoquery',
      format: 'json',
      maxlag: '5',
      tables,
      fields,
      where,
      limit: String(CARGO_PAGE_SIZE),
      offset: String(offset),
      ...(orderBy ? { order_by: orderBy } : {}),
    });
    let payload;
    for (let attempt = 0; ; attempt += 1) {
      const response = await fetchImpl(`${CARGO_ENDPOINT}?${params}`, {
        headers: { 'User-Agent': 'RiftDraftResearch/1.0 (Leaguepedia Cargo item attribution)' },
        signal: AbortSignal.timeout(60000),
      });
      payload = response.ok ? await response.json() : null;
      const apiError = payload?.error?.info ?? '';
      const rateLimited = response.status === 429 || /rate limit|too many requests/i.test(apiError);
      if ((!response.ok && !rateLimited) || (payload?.error && !rateLimited)) {
        throw new Error(`Leaguepedia Cargo error for ${year} offset ${offset}: ${apiError || `HTTP ${response.status}`}`);
      }
      if (!rateLimited) break;
      if (attempt >= 2) throw new Error(`Leaguepedia Cargo rate limit persisted for ${year} offset ${offset} after three attempts.`);
      const retryAfterSeconds = Number(response.headers.get('retry-after'));
      const delayMs = Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
        ? retryAfterSeconds * 1000
        : (attempt + 1) * 30000;
      console.warn(`Leaguepedia Cargo rate-limited ${year} offset ${offset}; retrying after ${delayMs / 1000}s.`);
      await new Promise((resolveDelay) => setTimeout(resolveDelay, delayMs));
    }
    const pageRows = Array.isArray(payload?.cargoquery) ? payload.cargoquery : [];
    rows.push(...pageRows);
    pages += 1;
    if (pageRows.length < CARGO_PAGE_SIZE || (maxPages && pages >= maxPages)) break;
    offset += pageRows.length;
    if (pageDelayMs > 0) await new Promise((resolveDelay) => setTimeout(resolveDelay, pageDelayMs));
  }
  return { rows, pages };
}

export async function fetchLeaguepediaCargoYear(year, { pageDelayMs = 1000, fetchImpl = fetch, maxPages, eventNames = [] } = {}) {
  const eventFilter = eventNames.length
    ? ` AND (${eventNames.map((name) => `OverviewPage LIKE '${name.replace(/[^A-Z0-9]/gi, '')}/%'`).join(' OR ')})`
    : '';
  const gameMetadata = await fetchCargoPages({
    tables: 'ScoreboardGames',
    fields: 'GameId,DateTime_UTC,Team1,Team2',
    where: `DateTime_UTC >= '${year}-01-01' AND DateTime_UTC < '${year + 1}-01-01' AND OverviewPage LIKE '%${year}%'${eventFilter}`,
    orderBy: 'GameId ASC',
  }, year, { pageDelayMs, fetchImpl, maxPages });
  const playerItems = await fetchCargoPages({
    tables: 'ScoreboardPlayers',
    fields: 'GameId,Champion,Items,OverviewPage',
    where: `OverviewPage LIKE '%${year}%'${eventFilter}`,
    orderBy: 'GameId ASC',
  }, year, { pageDelayMs, fetchImpl, maxPages });
  const metadataByGameId = new Map(gameMetadata.rows.map((rawRow) => {
    const row = rawRow?.title && typeof rawRow.title === 'object' ? rawRow.title : rawRow;
    return [String(rowValue(row, 'GameId')).trim(), row];
  }).filter(([gameId]) => gameId));
  const rows = playerItems.rows.map((rawRow) => {
    const player = rawRow?.title && typeof rawRow.title === 'object' ? rawRow.title : rawRow;
    const cargoGameId = String(rowValue(player, 'GameId')).trim();
    const metadata = metadataByGameId.get(cargoGameId);
    if (!metadata) return rawRow;
    return { title: {
      ...player,
      'DateTime UTC': rowValue(metadata, 'DateTime UTC', 'DateTime_UTC'),
      Team1: rowValue(metadata, 'Team1'),
      Team2: rowValue(metadata, 'Team2'),
    } };
  });
  return {
    rows,
    pages: gameMetadata.pages + playerItems.pages,
    metadataRows: gameMetadata.rows.length,
    playerItemRows: playerItems.rows.length,
  };
}

async function loadLocalHubGames() {
  const [baseText, discoveredText, seriesText, discoveredSeriesText] = await Promise.all([
    readFile(join(metaRoot, 'games.csv'), 'utf8'),
    readFile(join(metaRoot, 'discovered-games.csv'), 'utf8').catch(() => ''),
    readFile(join(projectRoot, 'public', 'grid-data', 'lol', 'series.csv'), 'utf8').catch(() => ''),
    readFile(join(metaRoot, 'discovered-series.csv'), 'utf8').catch(() => ''),
  ]);
  const eventBySeriesId = new Map([
    ...parseCsvRows(seriesText, { trimCells: true }),
    ...parseCsvRows(discoveredSeriesText, { trimCells: true }),
  ].map((row) => [String(row.series_id ?? ''), String(row.event ?? '')]));
  const byId = new Map();
  const rowGroups = [
    { source: 'base', rows: parseCsvRows(baseText, { trimCells: true }) },
    { source: 'discovered', rows: parseCsvRows(discoveredText, { trimCells: true }) },
  ];
  for (const { source, rows } of rowGroups) {
    for (const row of rows) {
      const game = localHubGame(row);
      if (game && !byId.has(game.gameId)) byId.set(game.gameId, {
        ...row,
        event: row.event || eventBySeriesId.get(String(row.series_id ?? '')) || '',
        hubRowSource: source,
      });
    }
  }
  return [...byId.values()];
}

async function loadChampionIdByName() {
  const text = await readFile(join(projectRoot, 'public', 'data', 'champions.json'), 'utf8');
  const parsed = JSON.parse(text);
  const entries = Array.isArray(parsed) ? parsed : Object.values(parsed?.data ?? parsed ?? {});
  const map = new Map();
  for (const champion of entries) {
    const championId = Number(champion?.key ?? champion?.championId ?? champion?.id);
    const name = String(champion?.name ?? '').trim();
    if (name && Number.isSafeInteger(championId) && championId > 0) map.set(normalizeName(name), championId);
  }
  return map;
}

function itemBuildsFromCsv(text) {
  const itemBuildsByGame = new Map();
  for (const row of parseCsvRows(text, { trimCells: true })) {
    const gameId = String(row.game_id ?? '').trim();
    const championId = Number(row.champion_id);
    const itemNames = parseLeaguepediaItemNames(String(row.item_names ?? '').replaceAll(';', '|'));
    if (!gameId || !Number.isSafeInteger(championId) || championId <= 0 || itemNames.length === 0) continue;
    const participants = itemBuildsByGame.get(gameId) ?? new Map();
    participants.set(championId, {
      championId,
      championName: String(row.champion_name ?? ''),
      itemNames,
      leaguepediaGameId: String(row.leaguepedia_game_id ?? ''),
    });
    itemBuildsByGame.set(gameId, participants);
  }
  return itemBuildsByGame;
}

async function updateScoutingIndex(itemBuildsByGame, dryRun) {
  const indexPath = join(projectRoot, 'public', 'grid-data', 'derived', 'draft-turn-index.json');
  const index = JSON.parse(await readFile(indexPath, 'utf8'));
  if (!Array.isArray(index.scoutingGames)) return { scoutingGamesUpdated: 0 };
  let scoutingGamesUpdated = 0;
  index.scoutingGames = index.scoutingGames.map((game) => {
    const imported = itemBuildsByGame.get(game.gameId);
    if (!imported?.size) return game;
    const participants = new Map((game.itemParticipants ?? []).map((participant) => [participant.championId, participant]));
    for (const [championId, itemBuild] of imported) {
      const existing = participants.get(championId);
      if (existing?.hasItemData && existing.itemNames?.length) continue;
      participants.set(championId, {
        championId,
        hasItemData: true,
        itemIds: [],
        itemNames: itemBuild.itemNames,
        source: 'leaguepedia',
      });
    }
    const itemParticipants = [...participants.values()];
    const updated = { ...game, hasItemData: itemParticipants.some(({ hasItemData }) => hasItemData), itemParticipants };
    if (JSON.stringify(updated) !== JSON.stringify(game)) scoutingGamesUpdated += 1;
    return updated;
  });
  if (!dryRun && scoutingGamesUpdated > 0) {
    const temporaryPath = `${indexPath}.tmp`;
    await writeFile(temporaryPath, `${JSON.stringify(index)}\n`, 'utf8');
    await rename(temporaryPath, indexPath);
  }
  return { scoutingGamesUpdated };
}

export async function importLeaguepediaItems({ years, dryRun = false, fetchImpl = fetch, maxPages, resume = false } = {}) {
  if (maxPages && !dryRun) throw new Error('maxPages is only allowed with --dry-run.');
  const requestedYears = years?.length ? years : Array.from({ length: 13 }, (_, index) => 2014 + index);
  const [hubGames, championIdByName] = await Promise.all([loadLocalHubGames(), loadChampionIdByName()]);
  const allItemBuilds = new Map();
  const yearlyCounts = {};
  let cargoRowsFetched = 0;
  let cargoPagesFetched = 0;
  let unmatchedCargoGames = 0;
  let malformedCargoGames = 0;
  let ambiguousCargoGames = 0;
  let unmappedChampions = 0;
  const unmatchedSamples = [];
  let scoutingGamesUpdated = 0;

  for (const year of requestedYears) {
    const outputPath = join(leaguepediaItemsRoot, `leaguepedia-items-${year}.csv`);
    if (resume && !dryRun) {
      const existingText = await readFile(outputPath, 'utf8').catch(() => undefined);
      if (existingText !== undefined) {
        const existingBuilds = itemBuildsFromCsv(existingText);
        const indexSummary = existingBuilds.size ? await updateScoutingIndex(existingBuilds, false) : { scoutingGamesUpdated: 0 };
        scoutingGamesUpdated += indexSummary.scoutingGamesUpdated;
        for (const [gameId, participants] of existingBuilds) allItemBuilds.set(gameId, participants);
        yearlyCounts[year] = { resumedFromFile: true, matchedGames: existingBuilds.size };
        continue;
      }
    }
    const eventNames = getLeaguepediaEventSearchTerms(hubGames, year);
    const { rows, pages, metadataRows, playerItemRows } = await fetchLeaguepediaCargoYear(year, {
      fetchImpl, maxPages, eventNames,
    });
    const matches = matchLeaguepediaCargoRows(rows, hubGames, championIdByName);
    cargoRowsFetched += rows.length;
    cargoPagesFetched += pages;
    unmatchedCargoGames += matches.unmatchedCargoGames;
    malformedCargoGames += matches.malformedCargoGames;
    ambiguousCargoGames += matches.ambiguousCargoGames;
    unmappedChampions += matches.unmappedChampions;
    unmatchedSamples.push(...matches.unmatchedSamples.slice(0, Math.max(0, 5 - unmatchedSamples.length)));
    for (const [gameId, participants] of matches.itemBuildsByGame) {
      allItemBuilds.set(gameId, participants);
    }
    yearlyCounts[year] = {
      cargoRows: rows.length,
      metadataRows,
      playerItemRows,
      eventNamesQueried: eventNames,
      cargoPages: pages,
      matchedGames: matches.itemBuildsByGame.size,
      participantBuilds: [...matches.itemBuildsByGame.values()].reduce((total, participants) => total + participants.size, 0),
    };
    const indexSummary = matches.itemBuildsByGame.size
      ? await updateScoutingIndex(matches.itemBuildsByGame, dryRun)
      : { scoutingGamesUpdated: 0 };
    scoutingGamesUpdated += indexSummary.scoutingGamesUpdated;
    yearlyCounts[year].scoutingGamesUpdated = indexSummary.scoutingGamesUpdated;

    const csvRows = [itemCsvHeader];
    for (const [gameId, participants] of matches.itemBuildsByGame) {
      for (const participant of participants.values()) {
        csvRows.push(csvLine([
          gameId,
          participant.championId,
          participant.championName,
          participant.itemNames.join(';'),
          'leaguepedia-cargo',
          participant.leaguepediaGameId,
        ]));
      }
    }
    if (!dryRun) {
      await mkdir(leaguepediaItemsRoot, { recursive: true });
      await writeFile(outputPath, `${csvRows.join('\n')}\n`, 'utf8');
    }
    console.log(`Leaguepedia ${year}: ${matches.itemBuildsByGame.size} matched games, ${yearlyCounts[year].participantBuilds} participants.`);
  }

  const matchedGames = new Set(allItemBuilds.keys());
  const matchedDates = hubGames.flatMap((row) => {
    const game = localHubGame(row);
    return game && matchedGames.has(game.gameId) ? [game.startedAt] : [];
  }).sort();
  return {
    years: requestedYears,
    hubGamesAudited: hubGames.length,
    matchedGames: matchedGames.size,
    matchedParticipants: [...allItemBuilds.values()].reduce((total, participants) => total + participants.size, 0),
    cargoRowsFetched,
    cargoPagesFetched,
    unmatchedCargoGames,
    malformedCargoGames,
    ambiguousCargoGames,
    unmappedChampions,
    unmatchedSamples,
    earliestMatchedGame: matchedDates[0] ?? null,
    latestMatchedGame: matchedDates.at(-1) ?? null,
    yearlyCounts,
    scoutingGamesUpdated,
    dryRun,
  };
}

export async function auditImportedLeaguepediaItems() {
  const hubGames = loadLocalHubGames();
  const gameById = new Map((await hubGames).map((row) => {
    const game = localHubGame(row);
    return [game?.gameId, game];
  }).filter(([gameId]) => gameId));
  const years = Array.from({ length: 13 }, (_, index) => 2014 + index);
  const yearsWithFiles = [];
  const itemsByHubGame = new Map();
  const cargoGameIds = new Set();
  const cargoParticipantKeys = new Set();
  let unmappedHubGameIds = 0;
  for (const year of years) {
    const text = await readFile(join(leaguepediaItemsRoot, `leaguepedia-items-${year}.csv`), 'utf8').catch(() => undefined);
    if (text === undefined) continue;
    const rows = parseCsvRows(text, { trimCells: true });
    yearsWithFiles.push(year);
    for (const row of rows) {
      const gameId = String(row.game_id ?? '').trim();
      const championId = Number(row.champion_id);
      const itemNames = parseLeaguepediaItemNames(String(row.item_names ?? '').replaceAll(';', '|'));
      if (!gameId || !Number.isSafeInteger(championId) || championId <= 0 || itemNames.length === 0) continue;
      const game = gameById.get(gameId);
      if (!game) {
        unmappedHubGameIds += 1;
        continue;
      }
      cargoGameIds.add(gameId);
      cargoParticipantKeys.add(`${gameId}:${championId}`);
      const participants = itemsByHubGame.get(gameId) ?? new Map();
      participants.set(championId, itemNames);
      itemsByHubGame.set(gameId, participants);
    }
  }
  const scoutingIndex = JSON.parse(await readFile(join(projectRoot, 'public', 'grid-data', 'derived', 'draft-turn-index.json'), 'utf8'));
  const gridInventoryGameIds = new Set();
  const leaguepediaIndexGameIds = new Set();
  const gridInventoryParticipants = new Set();
  const leaguepediaIndexParticipants = new Set();
  const indexUnmappedHubGameIds = new Set();
  for (const game of Array.isArray(scoutingIndex.scoutingGames) ? scoutingIndex.scoutingGames : []) {
    const gameId = String(game.gameId ?? '');
    if (!gameById.has(gameId)) {
      if (game.hasItemData) indexUnmappedHubGameIds.add(gameId);
      continue;
    }
    for (const participant of game.itemParticipants ?? []) {
      const championId = Number(participant.championId);
      const itemNames = Array.isArray(participant.itemNames) ? participant.itemNames.filter((name) => typeof name === 'string' && name.trim()) : [];
      if (!participant.hasItemData || !Number.isSafeInteger(championId) || championId <= 0 || itemNames.length === 0) continue;
      const participantKey = `${gameId}:${championId}`;
      const source = game.source === 'grid' || participant.source === 'grid'
        ? 'grid'
        : participant.source === 'leaguepedia' ? 'leaguepedia' : undefined;
      if (!source) continue;
      if (source === 'grid') {
        gridInventoryGameIds.add(gameId);
        gridInventoryParticipants.add(participantKey);
      } else {
        leaguepediaIndexGameIds.add(gameId);
        leaguepediaIndexParticipants.add(participantKey);
      }
      const participants = itemsByHubGame.get(gameId) ?? new Map();
      if (!participants.has(championId)) participants.set(championId, itemNames);
      itemsByHubGame.set(gameId, participants);
    }
  }
  const matchedGames = [...itemsByHubGame.keys()].map((gameId) => gameById.get(gameId)).filter(Boolean);
  const byGameYear = {};
  for (const game of matchedGames) {
    const year = new Date(game.timestamp).getUTCFullYear();
    byGameYear[year] ??= { games: 0, participants: 0 };
    byGameYear[year].games += 1;
    byGameYear[year].participants += itemsByHubGame.get(game.gameId)?.size ?? 0;
  }
  const matchedDates = matchedGames.map(({ timestamp }) => timestamp).sort((left, right) => left - right);
  return {
    yearsWithFiles,
    matchedGames: cargoGameIds.size,
    matchedParticipants: cargoParticipantKeys.size,
    leaguepediaMatchedGames: cargoGameIds.size,
    leaguepediaMatchedParticipants: cargoParticipantKeys.size,
    gridInventoryGames: gridInventoryGameIds.size,
    gridInventoryParticipants: gridInventoryParticipants.size,
    leaguepediaIndexGames: leaguepediaIndexGameIds.size,
    leaguepediaIndexParticipants: leaguepediaIndexParticipants.size,
    combinedMatchedGames: itemsByHubGame.size,
    combinedMatchedParticipants: [...itemsByHubGame.values()].reduce((total, participants) => total + participants.size, 0),
    participantBuildRows: cargoParticipantKeys.size,
    indexUnmappedHubGameIds: indexUnmappedHubGameIds.size,
    unmappedHubGameIds,
    earliestMatchedGame: matchedDates.length ? new Date(matchedDates[0]).toISOString() : null,
    latestMatchedGame: matchedDates.length ? new Date(matchedDates.at(-1)).toISOString() : null,
    byGameYear,
  };
}

export async function migrateLegacyLeaguepediaItemFiles() {
  const yearsCopied = [];
  let scoutingGamesUpdated = 0;
  for (let year = 2014; year <= 2026; year += 1) {
    const sourcePath = join(metaRoot, `leaguepedia-items-${year}.csv`);
    const destinationPath = join(leaguepediaItemsRoot, `leaguepedia-items-${year}.csv`);
    const sourceText = await readFile(sourcePath, 'utf8').catch(() => undefined);
    if (sourceText === undefined) continue;
    const existingText = await readFile(destinationPath, 'utf8').catch(() => undefined);
    const itemText = existingText ?? sourceText;
    if (existingText === undefined) {
      await mkdir(leaguepediaItemsRoot, { recursive: true });
      await writeFile(destinationPath, itemText, 'utf8');
      yearsCopied.push(year);
    }
    const itemBuilds = itemBuildsFromCsv(itemText);
    if (itemBuilds.size) {
      scoutingGamesUpdated += (await updateScoutingIndex(itemBuilds, false)).scoutingGamesUpdated;
    }
  }
  return { yearsCopied, scoutingGamesUpdated };
}

const invokedAsMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedAsMain) {
  const { values } = parseArgs({
    options: {
      year: { type: 'string', multiple: true },
      'dry-run': { type: 'boolean', default: false },
      'max-pages': { type: 'string' },
      'audit-files': { type: 'boolean', default: false },
      'migrate-legacy-files': { type: 'boolean', default: false },
      resume: { type: 'boolean', default: false },
    },
    strict: true,
  });
  const years = values.year?.map(Number);
  const maxPages = values['max-pages'] === undefined ? undefined : Number(values['max-pages']);
  if (years?.some((year) => !Number.isSafeInteger(year) || year < 2014 || year > 2026)) {
    throw new Error('Cargo import years must be between 2014 and 2026.');
  }
  if (maxPages !== undefined && (!Number.isSafeInteger(maxPages) || maxPages < 1)) {
    throw new Error('max-pages must be a positive whole number.');
  }
  if (values['audit-files']) {
    console.log(JSON.stringify(await auditImportedLeaguepediaItems()));
  } else if (values['migrate-legacy-files']) {
    console.log(JSON.stringify(await migrateLegacyLeaguepediaItemFiles()));
  } else {
    console.log(JSON.stringify(await importLeaguepediaItems({
      years,
      dryRun: values['dry-run'],
      maxPages,
      resume: values.resume,
    })));
  }
}