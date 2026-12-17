import { createReadStream, existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { parseCsvLine, parseCsvRows } from '../src/core/csv.ts';
import {
  buildPatchCatalogIndex,
  buildPatchItemBuildRates,
  buildPatchItemDataCoverage,
  comparePatchChronology,
  CURRENT_LIVE_PATCH,
  getPatchItemBuildReferencePatches,
  normalizePatchItemName,
  normalizePatchKey,
  parsePatchKey,
} from '../src/core/patchMeta.ts';
import { loadPatchBalanceFeed } from '../src/core/patchBalanceFeed.ts';
import { classifyLeagueTier } from '../src/core/leagueTier.ts';
import { PATCH_AUDIT_CONFIG, PATCH_META_MODEL_CONFIG, PATCH_SCHEMA_CONFIG } from '../src/core/patchMetaConfig.ts';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const metaRoot = join(projectRoot, 'public', 'grid-data', 'meta');

function isGameRow(row) {
  return !row.title || String(row.title).toLowerCase() === 'lol';
}

export function buildPatchDatabaseAudit({ gamesRows, discoveredGameRows = [], seriesRows = [], oracleStatsGameIds = [] }, feed) {
  const eventBySeriesId = new Map(seriesRows.map((row) => [String(row.series_id ?? ''), String(row.event ?? '')]));
  const gameRows = [...gamesRows, ...discoveredGameRows].filter(isGameRow);
  const gameIds = new Set(gameRows.map((row) => String(row.game_id ?? '')).filter(Boolean));
  const rowCountsById = new Map();
  const duplicateGameIds = new Set();
  const games = gameRows.map((row) => {
    const gameId = String(row.game_id ?? '');
    if (gameId) {
      const count = (rowCountsById.get(gameId) ?? 0) + 1;
      rowCountsById.set(gameId, count);
      if (count > 1) duplicateGameIds.add(gameId);
    }
    return {
      gameId,
      patch: row.patch,
      event: row.event || eventBySeriesId.get(String(row.series_id ?? '')) || '',
      source: gameId.startsWith('oe:') ? 'oracles_elixir' : 'grid',
      startedAt: String(row.started_at ?? row.startedAt ?? ''),
    };
  });
  const missingOracleStatsGameIds = [...new Set(oracleStatsGameIds.map(String))]
    .filter((gameId) => !gameIds.has(gameId))
    .sort();
  const patchCatalogIndex = buildPatchCatalogIndex(games, feed);
  const patchesOutsideRequestedYears = patchCatalogIndex.patches
    .filter(({ patch }) => {
      const year = parsePatchKey(patch)?.year;
      return year !== undefined && (year < PATCH_AUDIT_CONFIG.earliestSeasonYear
        || year > PATCH_AUDIT_CONFIG.latestSeasonYear);
    })
    .map(({ patch }) => patch);
  const futurePatchEntries = patchCatalogIndex.patches
    .filter(({ patch }) => comparePatchChronology(patch, CURRENT_LIVE_PATCH) > 0)
    .sort((left, right) => comparePatchChronology(left.patch, right.patch));
  const futurePatchRowsQuarantined = futurePatchEntries
    .reduce((total, entry) => total + entry.games, 0);
  const futurePatchRowsByYear = futurePatchEntries.reduce((years, entry) => {
    const year = parsePatchKey(entry.patch)?.year;
    if (year === undefined) return years;
    years.set(year, (years.get(year) ?? 0) + entry.games);
    return years;
  }, new Map());
  const futurePatchRowsByTier = { tier1: 0, tier2_plus: 0 };
  const futurePatchRowsBySource = { grid: 0, oracles_elixir: 0 };
  const futurePatchRowsByYearTier = {};
  for (const entry of futurePatchEntries) {
    const year = parsePatchKey(entry.patch)?.year;
    for (const tier of ['tier1', 'tier2_plus']) {
      futurePatchRowsByTier[tier] += entry.tierGames[tier];
      if (year !== undefined) {
        futurePatchRowsByYearTier[year] ??= { tier1: 0, tier2_plus: 0 };
        futurePatchRowsByYearTier[year][tier] += entry.tierGames[tier];
      }
    }
    for (const source of ['grid', 'oracles_elixir']) futurePatchRowsBySource[source] += entry.sourceGames[source];
  }
  const isMissingPatch = (patch) => patch === undefined || patch === null || String(patch).trim() === '';
  const patchlessGameRows = games.filter((game) => isMissingPatch(game.patch));
  const malformedGameRows = games.filter((game) => !isMissingPatch(game.patch) && !parsePatchKey(normalizePatchKey(game.patch)));
  const patchlessRowsByTier = { tier1: 0, tier2_plus: 0 };
  const patchlessRowsBySource = { grid: 0, oracles_elixir: 0 };
  const patchlessRowsByStartedYearTier = {};
  let modernTierOnePatchlessRows = 0;
  const malformedRowsByTier = { tier1: 0, tier2_plus: 0 };
  const malformedRowsBySource = { grid: 0, oracles_elixir: 0 };
  const malformedRowsByStartedYearTier = {};
  const malformedPatchValueCounts = new Map();
  let modernTierOneMalformedRows = 0;
  const summarizeUnpatchedRows = (rows, byTier, bySource, byYearTier, onModernTierOne) => {
    for (const game of rows) {
      const tier = classifyLeagueTier(game.event);
      byTier[tier] += 1;
      bySource[game.source] += 1;
      const timestamp = Date.parse(game.startedAt);
      const year = Number.isFinite(timestamp) ? new Date(timestamp).getUTCFullYear() : undefined;
      if (year !== undefined) {
        byYearTier[year] ??= { tier1: 0, tier2_plus: 0 };
        byYearTier[year][tier] += 1;
        if (tier === 'tier1' && year >= PATCH_SCHEMA_CONFIG.modernYearBasedStart
          && year <= PATCH_AUDIT_CONFIG.latestSeasonYear) onModernTierOne();
      }
    }
  };
  summarizeUnpatchedRows(patchlessGameRows, patchlessRowsByTier, patchlessRowsBySource,
    patchlessRowsByStartedYearTier, () => { modernTierOnePatchlessRows += 1; });
  summarizeUnpatchedRows(malformedGameRows, malformedRowsByTier, malformedRowsBySource,
    malformedRowsByStartedYearTier, () => { modernTierOneMalformedRows += 1; });
  for (const game of malformedGameRows) {
    const value = String(game.patch);
    malformedPatchValueCounts.set(value, (malformedPatchValueCounts.get(value) ?? 0) + 1);
  }
  const modernTierOneGameIds = new Set(games.filter((game) =>
    game.gameId
    && classifyLeagueTier(game.event) === 'tier1'
    && (parsePatchKey(game.patch)?.year ?? 0) >= PATCH_SCHEMA_CONFIG.modernYearBasedStart
    && comparePatchChronology(game.patch, CURRENT_LIVE_PATCH) <= 0).map(({ gameId }) => gameId));
  const modernTierOneDuplicateIds = [...duplicateGameIds]
    .filter((gameId) => modernTierOneGameIds.has(gameId)).sort();
  const gameRowsById = new Map();
  for (const game of games) {
    if (!game.gameId) continue;
    const records = gameRowsById.get(game.gameId) ?? [];
    records.push(game);
    gameRowsById.set(game.gameId, records);
  }
  const hasDuplicateConflict = (gameId, key) => {
    const records = gameRowsById.get(gameId) ?? [];
    return new Set(records.map(key).filter((value) => value !== null && value !== undefined && value !== '')).size > 1;
  };
  const modernTierOneDuplicateIdsWithConflictingPatches = modernTierOneDuplicateIds
    .filter((gameId) => hasDuplicateConflict(gameId, (game) => {
      const patch = normalizePatchKey(game.patch);
      return patch && parsePatchKey(patch) ? patch : undefined;
    }));
  const modernTierOneDuplicateIdsWithMixedTiers = modernTierOneDuplicateIds
    .filter((gameId) => hasDuplicateConflict(gameId, (game) => classifyLeagueTier(game.event)));
  const modernTierOneDuplicateIdsWithPatchlessCopies = modernTierOneDuplicateIds.filter((gameId) => {
    const records = gameRowsById.get(gameId) ?? [];
    return records.some((game) => isMissingPatch(game.patch))
      && records.some((game) => classifyLeagueTier(game.event) === 'tier1'
        && (parsePatchKey(game.patch)?.year ?? 0) >= PATCH_SCHEMA_CONFIG.modernYearBasedStart
        && comparePatchChronology(game.patch, CURRENT_LIVE_PATCH) <= 0);
  });
  const modernTierOneFirstCopyPatchlessIds = modernTierOneDuplicateIds.filter((gameId) => {
    const records = gameRowsById.get(gameId) ?? [];
    return records.length > 1
      && isMissingPatch(records[0].patch)
      && records.slice(1).some((game) => classifyLeagueTier(game.event) === 'tier1'
        && (parsePatchKey(game.patch)?.year ?? 0) >= PATCH_SCHEMA_CONFIG.modernYearBasedStart
        && comparePatchChronology(game.patch, CURRENT_LIVE_PATCH) <= 0);
  });
  const currentLivePatchEntry = patchCatalogIndex.patches.find(({ patch }) =>
    comparePatchChronology(patch, CURRENT_LIVE_PATCH) === 0);

  return {
    databaseGameRowsAudited: gameRows.length,
    distinctGameIdsAudited: gameIds.size,
    duplicateGameRows: [...rowCountsById.values()].reduce((total, count) => total + count - 1, 0),
    duplicateGameIdSample: [...duplicateGameIds].sort().slice(0, PATCH_AUDIT_CONFIG.duplicateGameIdSampleSize),
    duplicateGameIdsWithModernTierOne: modernTierOneDuplicateIds.length,
    duplicateGameIdModernTierOneSample: modernTierOneDuplicateIds.slice(0, PATCH_AUDIT_CONFIG.duplicateGameIdSampleSize),
    modernTierOneDuplicateIdsWithConflictingPatches: modernTierOneDuplicateIdsWithConflictingPatches.length,
    modernTierOneDuplicatePatchConflictSample: modernTierOneDuplicateIdsWithConflictingPatches
      .slice(0, PATCH_AUDIT_CONFIG.duplicateGameIdSampleSize),
    modernTierOneDuplicateIdsWithMixedTiers: modernTierOneDuplicateIdsWithMixedTiers.length,
    modernTierOneDuplicateIdsWithPatchlessCopies: modernTierOneDuplicateIdsWithPatchlessCopies.length,
    modernTierOneFirstCopyPatchlessIds: modernTierOneFirstCopyPatchlessIds.length,
    oracleStatsGamesAudited: new Set(oracleStatsGameIds.map(String)).size,
    oracleStatsGamesMissingCatalogRow: missingOracleStatsGameIds.length,
    missingOracleStatsGameIds,
    gamesMissingSeriesMetadata: games.filter((game) => !game.event).length,
    patchesOutsideRequestedYears,
    patchlessRowsExcludedFromForecastInputs: patchCatalogIndex.missingPatchGames,
    currentLivePatchRows: currentLivePatchEntry?.games ?? 0,
    currentLivePatchTierOneRows: currentLivePatchEntry?.tierGames.tier1 ?? 0,
    futurePatchLabelsQuarantined: futurePatchEntries.map(({ patch }) => patch),
    futurePatchRowsQuarantined,
    futurePatchRowsByYear: Object.fromEntries([...futurePatchRowsByYear].sort(([left], [right]) => left - right)),
    futurePatchRowsByYearTier,
    futurePatchRowsByTier,
    futurePatchRowsBySource,
    futureModernTierOneRows: futurePatchRowsByTier.tier1,
    patchlessRowsByTier,
    patchlessRowsBySource,
    patchlessRowsByStartedYearTier,
    modernTierOnePatchlessRows,
    malformedPatchRows: malformedGameRows.length,
    malformedPatchValueCounts: Object.fromEntries([...malformedPatchValueCounts].sort((left, right) => right[1] - left[1])),
    malformedRowsByTier,
    malformedRowsBySource,
    malformedRowsByStartedYearTier,
    modernTierOneMalformedRows,
    patchCatalogIndex,
  };
}

function itemDataIndexSummary(index, feed) {
  if (!Array.isArray(index?.scoutingGames)) return null;
  const games = index.scoutingGames;
  const gameYear = (game) => {
    const dateYear = Date.parse(game.startedAt ?? '');
    return Number.isFinite(dateYear)
      ? new Date(dateYear).getUTCFullYear()
      : Number(game.seasonYear) || parsePatchKey(normalizePatchKey(game.patch))?.year || 0;
  };
  const modernTierOneGames = games.filter((game) => {
    const patch = normalizePatchKey(game.patch);
    return gameYear(game) >= PATCH_SCHEMA_CONFIG.modernYearBasedStart
      && classifyLeagueTier(game.event ?? '') === 'tier1'
      && patch !== undefined
      && comparePatchChronology(patch, CURRENT_LIVE_PATCH) <= 0;
  });
  const modernPatches = [...new Set(modernTierOneGames.map((game) => normalizePatchKey(game.patch)).filter(Boolean))]
    .sort(comparePatchChronology);
  const projectionReferencePatches = modernPatches.slice(-PATCH_META_MODEL_CONFIG.baseline.referencePatchCount);
  const projectionReferencePatchSet = new Set(projectionReferencePatches);
  const projectionReferenceGames = modernTierOneGames.filter((game) => projectionReferencePatchSet.has(normalizePatchKey(game.patch)));
  const itemBuildReferencePatches = getPatchItemBuildReferencePatches(games, CURRENT_LIVE_PATCH);
  const itemBuildReferencePatchSet = new Set(itemBuildReferencePatches);
  const itemBuildReferenceGames = modernTierOneGames.filter((game) => itemBuildReferencePatchSet.has(normalizePatchKey(game.patch))
    && (game.itemParticipants ?? []).some((participant) => participant.hasItemData));
  const itemRates = buildPatchItemBuildRates(itemBuildReferenceGames, itemBuildReferencePatches);
  const itemBearingGameIds = new Set(itemBuildReferenceGames.map((game) => game.gameId));
  const rates = [...itemRates.values()].flatMap((champion) => Object.values(champion.itemBuildRates));
  const observedItemNames = new Set([...itemRates.values()].flatMap((champion) => Object.keys(champion.itemBuildRates)));
  const trackedItems = [...new Set(Object.values(feed).flatMap((entry) => (entry.systemShifts ?? [])
    .map((shift) => shift.itemName).filter(Boolean)))].map((itemName) => {
    const key = normalizePatchItemName(itemName);
    const championRates = [...itemRates.values()].flatMap((champion) => champion.itemBuildRates[key] ? [champion.itemBuildRates[key]] : []);
    return {
      itemName,
      championsWithInventoryData: itemRates.size,
      championsObservedBuilding: championRates.filter((rate) => rate.buildCount > 0).length,
      buildGames: championRates.reduce((total, rate) => total + rate.buildCount, 0),
    };
  });
  return {
    indexedScoutingGames: games.length,
    projectionReferencePatches,
    projectionReferenceGames: projectionReferenceGames.length,
    projectionReferenceItemDataCoverage: buildPatchItemDataCoverage(projectionReferenceGames),
    modernTierOneItemDataCoverage: buildPatchItemDataCoverage(modernTierOneGames),
    itemBuildReferencePatches,
    itemBuildReferenceGames: itemBuildReferenceGames.length,
    itemBuildReferenceGamesFromGrid: itemBuildReferenceGames.filter((game) => game.source === 'grid').length,
    itemBuildReferenceGamesFromLeaguepedia: itemBuildReferenceGames.filter((game) =>
      (game.itemParticipants ?? []).some((participant) => participant.source === 'leaguepedia')).length,
    duplicateItemBearingGameIds: [...itemBearingGameIds].filter((gameId) => itemBuildReferenceGames.filter((game) => game.gameId === gameId).length > 1).length,
    futurePatchGamesExcluded: games.filter((game) => {
      const patch = normalizePatchKey(game.patch);
      return patch && comparePatchChronology(patch, CURRENT_LIVE_PATCH) > 0;
    }).length,
    patchlessGamesExcluded: games.filter((game) => !normalizePatchKey(game.patch)).length,
    itemBuildReferenceCoverage: buildPatchItemDataCoverage(itemBuildReferenceGames),
    championsWithInventoryData: itemRates.size,
    championItemRatesIndexed: rates.length,
    distinctObservedItems: observedItemNames.size,
    trackedItems,
  };
}

async function readOptionalRows(path) {
  if (!existsSync(path)) return [];
  return parseCsvRows(await readFile(path, 'utf8'), { trimCells: true });
}

async function readOracleStatsGameIds() {
  const gameIds = new Set();
  const startYear = Number(PATCH_SCHEMA_CONFIG.auditDateStart.slice(0, 4));
  const endYear = Number(PATCH_SCHEMA_CONFIG.auditDateEndExclusive.slice(0, 4));
  for (let year = startYear; year < endYear; year += 1) {
    const path = join(metaRoot, `oracles-elixir-stats-${year}.csv`);
    if (!existsSync(path)) continue;
    const lines = createInterface({ input: createReadStream(path, { encoding: 'utf8' }), crlfDelay: Infinity });
    let gameIdIndex = -1;
    let isHeader = true;
    for await (const line of lines) {
      if (isHeader) {
        gameIdIndex = parseCsvLine(line.replace(/^\uFEFF/, ''), { trimCells: true }).indexOf('game_id');
        isHeader = false;
        continue;
      }
      if (gameIdIndex < 0 || !line.trim()) continue;
      const gameId = parseCsvLine(line, { trimCells: true })[gameIdIndex];
      if (gameId) gameIds.add(gameId);
    }
  }
  return [...gameIds];
}

export async function auditPatchDatabase() {
  const [gamesText, discoveredGames, seriesRows, discoveredSeries, oracleStatsGameIds, draftTurnIndex] = await Promise.all([
    readFile(join(metaRoot, 'games.csv'), 'utf8'),
    readOptionalRows(join(metaRoot, 'discovered-games.csv')),
    readOptionalRows(join(projectRoot, 'public', 'grid-data', 'lol', 'series.csv')),
    readOptionalRows(join(metaRoot, 'discovered-series.csv')),
    readOracleStatsGameIds(),
    readFile(join(projectRoot, 'public', 'grid-data', 'derived', 'draft-turn-index.json'), 'utf8')
      .then((text) => JSON.parse(text))
      .catch(() => null),
  ]);
  const gamesRows = parseCsvRows(gamesText, { trimCells: true });
  const report = buildPatchDatabaseAudit({
    gamesRows,
    discoveredGameRows: discoveredGames,
    seriesRows: [...seriesRows, ...discoveredSeries],
    oracleStatsGameIds,
  }, loadPatchBalanceFeed());
  const feed = loadPatchBalanceFeed();
  return { ...report, itemDataIndex: itemDataIndexSummary(draftTurnIndex, feed) };
}

export function summarizePatchDatabaseAudit(report) {
  const patches = report.patchCatalogIndex.patches;
  return {
    databaseGameRowsAudited: report.databaseGameRowsAudited,
    distinctGameIdsAudited: report.distinctGameIdsAudited,
    duplicateGameRows: report.duplicateGameRows,
    duplicateGameIdsWithModernTierOne: report.duplicateGameIdsWithModernTierOne,
    duplicateGameIdModernTierOneSample: report.duplicateGameIdModernTierOneSample,
    modernTierOneDuplicateIdsWithConflictingPatches: report.modernTierOneDuplicateIdsWithConflictingPatches,
    modernTierOneDuplicatePatchConflictSample: report.modernTierOneDuplicatePatchConflictSample,
    modernTierOneDuplicateIdsWithMixedTiers: report.modernTierOneDuplicateIdsWithMixedTiers,
    modernTierOneDuplicateIdsWithPatchlessCopies: report.modernTierOneDuplicateIdsWithPatchlessCopies,
    modernTierOneFirstCopyPatchlessIds: report.modernTierOneFirstCopyPatchlessIds,
    oracleStatsGamesAudited: report.oracleStatsGamesAudited,
    oracleStatsGamesMissingCatalogRow: report.oracleStatsGamesMissingCatalogRow,
    gamesMissingSeriesMetadata: report.gamesMissingSeriesMetadata,
    missingPatchGames: report.patchCatalogIndex.missingPatchGames,
    patchlessRowsExcludedFromForecastInputs: report.patchlessRowsExcludedFromForecastInputs,
    currentLivePatchRows: report.currentLivePatchRows,
    currentLivePatchTierOneRows: report.currentLivePatchTierOneRows,
    malformedPatchRows: report.malformedPatchRows,
    malformedPatchValueCounts: report.malformedPatchValueCounts,
    malformedPatchSamples: report.patchCatalogIndex.malformedPatchGames.slice(0, 20),
    patchesOutsideRequestedYearsCount: report.patchesOutsideRequestedYears.length,
    patchesOutsideRequestedYears: report.patchesOutsideRequestedYears,
    futurePatchRowsQuarantined: report.futurePatchRowsQuarantined,
    futurePatchLabelsQuarantined: report.futurePatchLabelsQuarantined,
    futurePatchRowsByYear: report.futurePatchRowsByYear,
    futurePatchRowsByYearTier: report.futurePatchRowsByYearTier,
    futurePatchRowsByTier: report.futurePatchRowsByTier,
    futurePatchRowsBySource: report.futurePatchRowsBySource,
    futureModernTierOneRows: report.futureModernTierOneRows,
    patchlessRowsByTier: report.patchlessRowsByTier,
    patchlessRowsBySource: report.patchlessRowsBySource,
    patchlessRowsByStartedYearTier: report.patchlessRowsByStartedYearTier,
    modernTierOnePatchlessRows: report.modernTierOnePatchlessRows,
    malformedRowsByTier: report.malformedRowsByTier,
    malformedRowsBySource: report.malformedRowsBySource,
    malformedRowsByStartedYearTier: report.malformedRowsByStartedYearTier,
    modernTierOneMalformedRows: report.modernTierOneMalformedRows,
    patchCount: patches.length,
    patchLabels: patches.map(({ patch }) => patch),
    patchesMissingBalanceFeedCount: report.patchCatalogIndex.patchesMissingBalanceFeed.length,
    patchesMissingBalanceFeed: report.patchCatalogIndex.patchesMissingBalanceFeed,
    itemDataIndex: report.itemDataIndex,
  };
}

const invokedAsMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedAsMain) {
  const report = await auditPatchDatabase();
  console.log(JSON.stringify(process.argv.includes('--summary') ? summarizePatchDatabaseAudit(report) : report));
}