import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { refreshThinBundles } from './refreshThinBundles.mjs';
import { shouldFailIngestionRun } from './buildReplayBundles.mjs';

test('thin refresh quarantines permanent upstream failures instead of counting them as failures', async () => {
  const root = await mkdtemp(join(tmpdir(), 'rift-thin-refresh-'));
  const previousKey = process.env.GRID_API_KEY;
  process.env.GRID_API_KEY = 'test-key';
  try {
    const auditPath = join(root, 'audit.json');
    await writeFile(auditPath, JSON.stringify({ thinSeriesIds: ['series-dead', 'series-good'] }));
    const logs = [];
    const summary = await refreshThinBundles({
      auditPath,
      log: (line) => logs.push(line),
      pacer: { waitForSlot: async () => {} },
      build: async ({ seriesId }) => {
        if (seriesId === 'series-dead') {
          return {
            gamesSeen: 0,
            bundlesWritten: 0,
            seriesFailed: 0,
            seriesQuarantined: 1,
            errors: [{ seriesId, message: 'GRID returned no Series State for series series-dead', permanent: true }],
          };
        }
        return { gamesSeen: 1, bundlesWritten: 1 };
      },
    });
    assert.equal(summary.seriesTotal, 2);
    assert.equal(summary.seriesFailed, 0, 'a quarantined permanent series is not a refresh failure');
    assert.equal(summary.seriesQuarantined, 1);
    assert.equal(summary.bundlesWritten, 1);
    assert.equal(
      shouldFailIngestionRun({ seriesFailed: summary.seriesFailed, seriesQuarantined: summary.seriesQuarantined, bundlesWritten: summary.bundlesWritten, bundlesSkipped: 0 }),
      false,
      'the CLI exit-code composition stays clean for quarantine-only failures',
    );
  } finally {
    if (previousKey === undefined) delete process.env.GRID_API_KEY;
    else process.env.GRID_API_KEY = previousKey;
    await rm(root, { recursive: true, force: true });
  }
});

test('thin refresh exits nonzero only for transient failures with no bundles written', async () => {
  const root = await mkdtemp(join(tmpdir(), 'rift-thin-refresh-fail-'));
  const previousKey = process.env.GRID_API_KEY;
  process.env.GRID_API_KEY = 'test-key';
  try {
    const auditPath = join(root, 'audit.json');
    await writeFile(auditPath, JSON.stringify({ thinSeriesIds: ['series-flaky', 'series-dead'] }));
    const summary = await refreshThinBundles({
      auditPath,
      log: () => {},
      pacer: { waitForSlot: async () => {} },
      build: async ({ seriesId }) => {
        if (seriesId === 'series-dead') throw Object.assign(new Error('GRID Series State series-dead contains no games with IDs'), { permanent: true });
        throw new Error('GRID Series State request failed with HTTP 503');
      },
    });
    assert.equal(summary.seriesFailed, 1);
    assert.equal(summary.seriesQuarantined, 1);
    assert.equal(summary.bundlesWritten, 0);
    assert.equal(
      shouldFailIngestionRun({ seriesFailed: summary.seriesFailed, seriesQuarantined: summary.seriesQuarantined, bundlesWritten: summary.bundlesWritten, bundlesSkipped: 0 }),
      true,
    );
  } finally {
    if (previousKey === undefined) delete process.env.GRID_API_KEY;
    else process.env.GRID_API_KEY = previousKey;
    await rm(root, { recursive: true, force: true });
  }
});
