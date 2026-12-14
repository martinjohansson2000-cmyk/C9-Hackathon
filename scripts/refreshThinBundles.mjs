import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildReplayBundles, shouldFailIngestionRun } from './buildReplayBundles.mjs';
import { createGridPacer } from './gridRetry.mjs';
import { isPermanentGridSeriesFailure } from './gridSeriesState.mjs';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function loadGridEnvironment(root = projectRoot) {
  if (process.env.GRID_API_KEY?.trim()) return;
  delete process.env.GRID_API_KEY;
  if (typeof process.loadEnvFile !== 'function') return;
  for (const envPath of [join(root, '.env.local'), join(root, '.env')]) {
    try {
      process.loadEnvFile(envPath);
      if (process.env.GRID_API_KEY?.trim()) return;
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') continue;
      throw error;
    }
  }
}

/**
 * Targeted `--refresh-cache` cleanup for thin bundles identified by
 * scripts/auditPlayerRoles.mjs (games whose snapshots carry no champion
 * identity, so lanes could only come from slot fallback). Reads
 * .draft-lab/audit/player-role-audit.json and force-refreshes each affected
 * series in order with one shared rate pacer. Loaded bundles are never
 * mutated in place; valid existing bundles are only replaced by a usable
 * refreshed bundle (buildReplayBundles' own guard).
 */
export async function refreshThinBundles({
  auditPath = join(projectRoot, '.draft-lab', 'audit', 'player-role-audit.json'),
  rateTier = 'open',
  maxRetries = 4,
  retryBaseDelayMs = 500,
  apiTier = 'open',
  pacer,
  build = buildReplayBundles,
  log = (line) => console.log(line),
} = {}) {
  loadGridEnvironment();
  if (!process.env.GRID_API_KEY?.trim()) {
    throw new Error('GRID_API_KEY must be set in .env.local or the environment to refresh thin bundles');
  }
  const audit = JSON.parse(await readFile(auditPath, 'utf8'));
  const seriesIds = [...new Set(audit.thinSeriesIds ?? [])];
  const sharedPacer = pacer ?? createGridPacer({ tier: rateTier });
  let processed = 0;
  let failed = 0;
  let quarantined = 0;
  let bundlesWritten = 0;
  for (const seriesId of seriesIds) {
    try {
      const result = await build({
        seriesId,
        apiTier,
        forceRefresh: true,
        rateTier,
        maxRetries,
        retryBaseDelayMs,
        pacer: sharedPacer,
      });
      bundlesWritten += result.bundlesWritten ?? 0;
      quarantined += result.seriesQuarantined ?? result.errors?.filter((entry) => entry.permanent).length ?? 0;
    } catch (error) {
      if (isPermanentGridSeriesFailure(error)) {
        quarantined += 1;
        log(JSON.stringify({ kind: 'thin-refresh-series-quarantined', seriesId, message: error instanceof Error ? error.message : 'Unknown error', permanent: true }));
      } else {
        failed += 1;
        log(JSON.stringify({ kind: 'thin-refresh-series-error', seriesId, message: error instanceof Error ? error.message : 'Unknown error' }));
      }
    }
    processed += 1;
    if (processed % 25 === 0 || processed === seriesIds.length) {
      log(JSON.stringify({ kind: 'thin-refresh-progress', processed, total: seriesIds.length, failed, quarantined, bundlesWritten }));
    }
  }
  const summary = { kind: 'thin-refresh-summary', seriesTotal: seriesIds.length, seriesProcessed: processed, seriesFailed: failed, seriesQuarantined: quarantined, bundlesWritten };
  log(JSON.stringify(summary));
  return summary;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const values = {};
  for (let index = 2; index < process.argv.length; index += 1) {
    const arg = process.argv[index];
    if (arg.startsWith('--')) values[arg.slice(2)] = process.argv[index + 1] && !process.argv[index + 1].startsWith('--') ? process.argv[++index] : true;
  }
  const rateTier = typeof values['rate-tier'] === 'string' ? values['rate-tier'] : 'open';
  if (rateTier !== 'open' && rateTier !== 'closed') throw new RangeError('--rate-tier must be "open" or "closed"');
  const maxRetries = typeof values['max-retries'] === 'string' ? Number(values['max-retries']) : undefined;
  const retryBaseDelayMs = typeof values['retry-base-delay-ms'] === 'string' ? Number(values['retry-base-delay-ms']) : undefined;
  if (maxRetries !== undefined && (!Number.isSafeInteger(maxRetries) || maxRetries < 0)) throw new RangeError('--max-retries must be a non-negative integer');
  if (retryBaseDelayMs !== undefined && (!Number.isFinite(retryBaseDelayMs) || retryBaseDelayMs < 0)) throw new RangeError('--retry-base-delay-ms must be a finite non-negative number');
  const summary = await refreshThinBundles({ rateTier, maxRetries, retryBaseDelayMs });
  // Permanent upstream quarantines are diagnostics, not failures; only a
  // run that accomplished nothing amid transient failures exits nonzero.
  if (shouldFailIngestionRun({ seriesFailed: summary.seriesFailed, seriesQuarantined: summary.seriesQuarantined, bundlesWritten: summary.bundlesWritten, bundlesSkipped: 0 })) process.exitCode = 1;
}
