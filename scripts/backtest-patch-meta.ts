import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { parseCsvLine, parseCsvRows } from '../src/core/csv.ts';
import { normalizeDraftRole } from '../src/core/draftCore.ts';
import { dedupeGamesByCanonicalKey } from '../src/core/gameIdentity.ts';
import { classifyLeagueTier } from '../src/core/leagueTier.ts';
import {
  comparePatchChronology,
  normalizePatchKey,
  parsePatchKey,
  runPatchImpactWalkForwardBacktest,
  tierOnePatchOverviewGames,
} from '../src/core/patchMeta.ts';
import { createPatchBalanceFeed, loadPatchBalanceFeed, type PatchBalanceEntry } from '../src/core/patchBalanceFeed.ts';
import {
  buildPatchRolePickIndex,
  resolveUnambiguousPlayerRole,
  type PatchRolePickRosterRow,
} from '../src/core/patchRolePickIndex.ts';
import { CURRENT_LIVE_PATCH, PATCH_SCHEMA_CONFIG } from '../src/core/patchMetaConfig.ts';
import type { PatchRolePick } from '../src/core/patchMeta.ts';
import type { DraftScoutingGame } from '../src/services/DraftTurnHistory.ts';

interface BacktestInput {
  scoutingGames?: DraftScoutingGame[];
  patchBalanceFeed?: Record<string, PatchBalanceEntry>;
  rolePicks?: PatchRolePick[];
}

async function loadChampionCatalog(): Promise<{ ids: Set<number>; roles: Map<number, string[]> } | undefined> {
  try {
    const raw: unknown = JSON.parse(await readFile(join(projectRoot, 'public', 'data', 'champions.json'), 'utf8'));
    if (!Array.isArray(raw)) throw new Error('champion catalog is not an array');
    const ids = new Set<number>();
    const roles = new Map<number, string[]>();
    for (const entry of raw) {
      if (!entry || typeof entry !== 'object' || !('id' in entry)) continue;
      const id = Number(entry.id);
      if (!Number.isSafeInteger(id) || id <= 0) continue;
      ids.add(id);
      const championRoles = 'roles' in entry && Array.isArray(entry.roles)
        ? entry.roles.filter((role): role is string => typeof role === 'string') : [];
      roles.set(id, championRoles);
    }
    return { ids, roles };
  } catch (error) {
    console.warn(`Patch-meta backtest: champion catalog validation unavailable (${String(error)}).`);
    return undefined;
  }
}

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const defaultIndexPath = join(projectRoot, 'public', 'grid-data', 'derived', 'draft-turn-index.json');

function optionValue(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function loadIndex(): Promise<BacktestInput> {
  if (process.argv.includes('--stdin')) {
    let input = '';
    for await (const chunk of process.stdin) input += chunk;
    return JSON.parse(input) as BacktestInput;
  }
  const indexPath = resolve(projectRoot, optionValue('--index') ?? defaultIndexPath);
  try {
    return JSON.parse(await readFile(indexPath, 'utf8')) as BacktestInput;
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      throw new Error(`Draft-turn index not found at ${indexPath}; pass --index <path> or pipe an index with --stdin.`);
    }
    throw error;
  }
}

async function loadRolePickRows(index: BacktestInput, games: readonly DraftScoutingGame[]) {
  if (Array.isArray(index.rolePicks)) {
    return {
      rows: index.rolePicks,
      championIdByGridId: new Map<string, number>(),
      roleAttributionSources: { draftTurnIndex: index.rolePicks.length },
      source: 'draft-turn index',
    };
  }
  if (process.argv.includes('--stdin')) {
    return { rows: [], championIdByGridId: new Map<string, number>(), roleAttributionSources: {}, source: 'not supplied' };
  }

  const eligibleGameIds = new Set(games.filter((game) => game.hasExactPickOrder !== false
    && (parsePatchKey(normalizePatchKey(game.patch))?.year ?? 0) >= PATCH_SCHEMA_CONFIG.modernYearBasedStart
    && comparePatchChronology(normalizePatchKey(game.patch), CURRENT_LIVE_PATCH) <= 0)
    .map((game) => game.gameId));
  const rows: PatchRolePickRosterRow[] = [];
  const rosterPaths = [
    join(projectRoot, 'public', 'grid-data', 'meta', 'rosters.csv'),
    join(projectRoot, 'public', 'grid-data', 'meta', 'discovered-rosters.csv'),
  ];
  const championsPath = join(projectRoot, 'public', 'data', 'champions.json');
  let championIdByGridId: Map<string, number>;
  const availableRosterFiles: string[] = [];
  try {
    const champions = JSON.parse(await readFile(championsPath, 'utf8')) as Array<{ gridId: string; id: number }>;
    championIdByGridId = new Map(champions.map((champion) => [String(champion.gridId), champion.id]));
    for (const rosterPath of rosterPaths) {
      try {
        let headers: string[] | undefined;
        for await (const line of createInterface({
          input: createReadStream(rosterPath, { encoding: 'utf8' }),
          crlfDelay: Infinity,
        })) {
          if (!headers) {
            headers = parseCsvLine(line.replace(/^\uFEFF/, ''), { trimCells: true });
            continue;
          }
          if (!line.trim()) continue;
          const values = parseCsvLine(line);
          const row = Object.fromEntries(headers.map((header, index) => [header, values[index] ?? '']));
          if (eligibleGameIds.has(String(row.game_id ?? '').trim())) rows.push(row);
        }
        availableRosterFiles.push(rosterPath.slice(rosterPath.lastIndexOf('\\') + 1));
      } catch (error) {
        if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) throw error;
      }
    }
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      return {
        rows: [],
        championIdByGridId: new Map<string, number>(),
        roleAttributionSources: {},
        source: 'roster files or champion catalog unavailable',
      };
    }
    throw error;
  }
  if (availableRosterFiles.length === 0) {
    return { rows: [], championIdByGridId, roleAttributionSources: {}, source: 'roster files unavailable' };
  }
  const readRoleRows = async (path: string) => {
    try {
      return parseCsvRows(await readFile(path, 'utf8'), { trimCells: true });
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return [];
      throw error;
    }
  };
  const [profileRoleRows, manualRoleRows] = await Promise.all([
    readRoleRows(join(projectRoot, 'public', 'grid-data', 'meta', 'player-roles.csv')),
    readRoleRows(join(projectRoot, 'public', 'grid-data', 'meta', 'player-roles-manual.csv')),
  ]);
  const profileRolesByPlayerId = new Map(profileRoleRows.flatMap((row) => {
    const playerId = String(row.player_id ?? '').trim();
    const roles = String(row.roles ?? '').split(';').map((role) => role.trim()).filter(Boolean);
    return playerId && roles.length ? [[playerId, roles] as const] : [];
  }));
  const manualRolesByPlayerId = new Map<string, string[]>();
  for (const row of manualRoleRows) {
    const playerId = String(row.playerId ?? '').trim();
    const role = String(row.role ?? '').trim();
    if (playerId && role) manualRolesByPlayerId.set(playerId, [role]);
  }
  const roleAttributionSources = { rosterRole: 0, playerProfile: 0, manualOverride: 0 };
  const rowsWithResolvedRoles = rows.map((row) => {
    const rosterRole = normalizeDraftRole(row.role ?? '');
    if (rosterRole) {
      roleAttributionSources.rosterRole += 1;
      return { ...row, role: rosterRole };
    }
    const playerId = String(row.player_id ?? '').trim();
    const profileRoles = profileRolesByPlayerId.get(playerId) ?? [];
    const profileRole = resolveUnambiguousPlayerRole(profileRoles);
    if (profileRole) {
      roleAttributionSources.playerProfile += 1;
      return { ...row, role: profileRole };
    }
    const manualRole = resolveUnambiguousPlayerRole([], manualRolesByPlayerId.get(playerId) ?? []);
    if (manualRole) {
      roleAttributionSources.manualOverride += 1;
      return { ...row, role: manualRole };
    }
    return row;
  });
  return {
    rows: rowsWithResolvedRoles,
    championIdByGridId,
    roleAttributionSources,
    source: availableRosterFiles.join(' + '),
  };
}

const index = await loadIndex();
const scoutingGames = Array.isArray(index.scoutingGames) ? index.scoutingGames : [];
const rawTierOneGames = scoutingGames.filter((game) => classifyLeagueTier(game.event) === 'tier1');
const canonicalTierOneGames = dedupeGamesByCanonicalKey(rawTierOneGames);
const tierOneGames = tierOnePatchOverviewGames(scoutingGames);
const tierOneFuturePatchRowsExcluded = canonicalTierOneGames.filter((game) => {
  const patch = normalizePatchKey(game.patch);
  return patch && comparePatchChronology(patch, CURRENT_LIVE_PATCH) > 0;
}).length;
const tierOnePatchlessRows = canonicalTierOneGames.filter((game) => !String(game.patch ?? '').trim()).length;
const tierOneMalformedPatchRows = canonicalTierOneGames.filter((game) => String(game.patch ?? '').trim()
  && !parsePatchKey(normalizePatchKey(game.patch))).length;
const tierOneAtOrBeforeLive = canonicalTierOneGames.filter((game) => {
  const patch = normalizePatchKey(game.patch);
  return !patch || comparePatchChronology(patch, CURRENT_LIVE_PATCH) <= 0;
});
const tierOneInsufficientPickRows = tierOneAtOrBeforeLive.filter((game) => ['blue', 'red'].some((side) =>
  new Set(game.actions.filter((action) => action.type === 'pick' && action.side === side
    && Number.isSafeInteger(action.championId) && action.championId > 0).map((action) => action.championId)).size < 2)).length;
const tierOneRowsAfterPickEligibility = tierOneAtOrBeforeLive.length - tierOneInsufficientPickRows;
const rolePickData = await loadRolePickRows(index, tierOneGames);
const rolePickIndex = buildPatchRolePickIndex(rolePickData.rows, tierOneGames, rolePickData.championIdByGridId);
const rolePicks = rolePickIndex.rolePicks;
const indexedFeedEntries = index.patchBalanceFeed && typeof index.patchBalanceFeed === 'object'
  ? index.patchBalanceFeed
  : null;
const championCatalog = await loadChampionCatalog();
const feed = createPatchBalanceFeed({ ...loadPatchBalanceFeed(), ...(indexedFeedEntries ?? {}) }, {
  knownChampionIds: championCatalog?.ids,
});
const backtest = runPatchImpactWalkForwardBacktest(tierOneGames, feed, {
  cohortLeague: optionValue('--league'),
  rolePicks,
  championIds: championCatalog ? [...championCatalog.ids] : undefined,
  championRoles: championCatalog?.roles,
});
const hasScoredForecasts = backtest.forecastCount > 0;
const metricOrUnavailable = (value: number | null) => hasScoredForecasts ? value : null;
const rolePickGameIds = new Set(rolePicks.map(({ gameId }) => gameId));
const rolePickMatchedPatches = [...new Set(tierOneGames
  .filter((game) => rolePickGameIds.has(game.gameId))
  .map((game) => normalizePatchKey(game.patch))
  .filter(Boolean))]
  .sort(comparePatchChronology);
const rolePickMatchedPatchSet = new Set(rolePickMatchedPatches);
const rolePickMatchedEvaluationPatches = backtest.evaluationPatchLabels
  .filter((patch) => rolePickMatchedPatchSet.has(patch));
const playedPatchLabels = [...new Set(tierOneGames.map((game) => normalizePatchKey(game.patch)).filter(Boolean))]
  .sort(comparePatchChronology);
const feedPatchLabels = Object.keys(feed).sort(comparePatchChronology);
const playedPatchesWithoutFeed = playedPatchLabels.filter((patch) => !feedPatchLabels.includes(patch));
const feedPatchesWithoutGames = feedPatchLabels.filter((patch) => !playedPatchLabels.includes(patch));
const completeGameRejectionReasonCounts = backtest.completeGameEvaluation.diagnostics.flatMap(({ rejectionReasons }) => rejectionReasons)
  .reduce<Record<string, number>>((counts, reason) => {
    counts[reason] = (counts[reason] ?? 0) + 1;
    return counts;
  }, {});
const outsideProductionWindow = backtest.completeGameEvaluation.diagnostics
  .filter(({ targetWithinProductionTenGameWindow }) => !targetWithinProductionTenGameWindow);

console.log(JSON.stringify({
  dataset: process.argv.includes('--stdin') ? 'stdin' : resolve(projectRoot, optionValue('--index') ?? defaultIndexPath),
  scoutingGamesInputCount: scoutingGames.length,
  tierOneRawRowsBeforeDeduplication: rawTierOneGames.length,
  tierOneCanonicalRowsAfterDeduplication: canonicalTierOneGames.length,
  tierOneDuplicateRowsRemoved: rawTierOneGames.length - canonicalTierOneGames.length,
  tierOneGames: tierOneGames.length,
  tierOneFuturePatchRowsExcluded: tierOneFuturePatchRowsExcluded,
  tierOnePatchlessRows: tierOnePatchlessRows,
  tierOneMalformedPatchRows: tierOneMalformedPatchRows,
  tierOneInsufficientPickRows,
  tierOneRowsAfterPickEligibility,
  championCatalogSize: championCatalog?.ids.size ?? null,
  rolePickRecords: rolePicks.length,
  rolePickSource: rolePickData.source,
  rolePickAttributionSources: rolePickData.roleAttributionSources,
  rolePickCandidateRows: rolePickData.rows.length,
  rolePickJoinDiagnostics: rolePickIndex.diagnostics,
  rolePickMatchedGames: rolePickGameIds.size,
  rolePickMatchedPatches,
  rolePickMatchedEvaluationPatchCount: rolePickMatchedEvaluationPatches.length,
  rolePickMatchedEvaluationPatches,
  balanceFeedSource: indexedFeedEntries && Object.keys(indexedFeedEntries).length > 0
    ? 'built-in fallback + indexed overrides'
    : 'built-in fallback',
  availableBalanceFeedPatches: Object.keys(feed).sort(comparePatchChronology),
  normalizedPlayedPatches: playedPatchLabels,
  playedPatchesWithoutFeed,
  feedPatchesWithoutGames,
  indexedLeagueLabels: [...new Set(tierOneGames.map((game) => String(game.event ?? '').trim()).filter(Boolean))].sort(),
  feedLeagueScope: 'global; balance-feed entries are not league-keyed',
  evaluationBaselineStartYear: PATCH_SCHEMA_CONFIG.modernYearBasedStart,
  tier2PlusExcluded: true,
  pairedTransitions: backtest.pairedPatchCount,
  evaluationPatchCount: backtest.evaluationPatchCount,
  evaluationPatchLabels: backtest.evaluationPatchLabels,
  transitionDiagnostics: backtest.transitionDiagnostics,
  transitionRejectionReasonCounts: backtest.transitionDiagnostics.flatMap(({ rejectionReasons }) => rejectionReasons)
    .reduce<Record<string, number>>((counts, reason) => {
      counts[reason] = (counts[reason] ?? 0) + 1;
      return counts;
    }, {}),
  completeGameEvaluation: backtest.completeGameEvaluation,
  completeGameTransitionRejectionReasonCounts: completeGameRejectionReasonCounts,
  completeGameTargetsOutsideProductionTenGameWindow: outsideProductionWindow.map(({ baselinePatch, targetPatch, targetGames }) => ({
    baselinePatch, targetPatch, targetGames,
  })),
  productionTargetEligibilityAppliedToBacktest: backtest.completeGameEvaluation.productionTargetEligibilityApplied,
  baselineComparison: backtest.baselineComparison,
  balanceFeedMatchedPatches: backtest.balanceFeedMatchedPatches,
  balanceFeedMatchedPatchCount: backtest.balanceFeedMatchedPatches.length,
  scoredTransitions: backtest.scoredTransitions,
  forecastCount: backtest.forecastCount,
  forecastCountScope: 'Patch-signal-supported champion forecasts only; baseline forecasts are reported in baselineComparison.',
  modernBaselineForecastCount: backtest.baselineComparison.modern.lastPatch.forecastCount,
  spearmanRankCorrelation: backtest.spearmanRankCorrelation,
  top10RiserHitRate: backtest.top10RiserHitRate,
  top10FallerHitRate: backtest.top10FallerHitRate,
  ridgeMetrics: {
    meanAbsoluteErrorPp: metricOrUnavailable(backtest.meanAbsoluteErrorPp),
    maxAbsoluteErrorPp: metricOrUnavailable(backtest.maxAbsoluteErrorPp),
    spearmanRankCorrelation: backtest.spearmanRankCorrelation,
    top10RiserHitRate: backtest.top10RiserHitRate,
    top10FallerHitRate: backtest.top10FallerHitRate,
  },
  heuristicMetrics: {
    ...backtest.heuristicComparison,
    meanAbsoluteErrorPp: metricOrUnavailable(backtest.heuristicComparison.meanAbsoluteErrorPp),
    maxAbsoluteErrorPp: metricOrUnavailable(backtest.heuristicComparison.maxAbsoluteErrorPp),
  },
  ridgeMeanErrorImprovementPp: hasScoredForecasts
    ? backtest.heuristicComparison.meanAbsoluteErrorPp - backtest.meanAbsoluteErrorPp
    : null,
  meanAbsoluteErrorPp: metricOrUnavailable(backtest.meanAbsoluteErrorPp),
  maxAbsoluteErrorPp: metricOrUnavailable(backtest.maxAbsoluteErrorPp),
  confidenceTier: backtest.confidenceTier,
  confidenceTierMetrics: backtest.confidenceTierMetrics,
  confidenceTierOrderingValidated: backtest.confidenceTierOrderingValidated,
  confidenceTierInterpretation: 'Evidence tiers, not probabilities; validation is null until each tier meets the minimum sample count.',
  roleSoftmaxAvailable: backtest.roleSoftmaxAvailable,
  ablation: backtest.ablation,
  historicalDeltaTrainingPairs: backtest.historicalDeltaTrainingPairs,
}, null, 2));