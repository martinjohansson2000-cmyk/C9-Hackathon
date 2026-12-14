import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { createLaunchIngestionRunner, parseAuditSummary, parseIngestionSummary, parsePlayerRolesSummary } from './launchIngestion.mjs';

function fakeChild(output, code = 0) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  setTimeout(() => {
    child.stdout.emit('data', output);
    child.emit('close', code);
  }, 10);
  return child;
}

test('parses ingestion summary lines and audit JSON from mixed output', () => {
  const ingestionOutput = [
    'Built 3 bundles',
    JSON.stringify({ kind: 'other', value: 1 }),
    JSON.stringify({ kind: 'ingestion-summary', bundlesWritten: 3 }),
    'trailing',
  ].join('\n');
  assert.equal(parseIngestionSummary(ingestionOutput).bundlesWritten, 3);
  assert.equal(parseIngestionSummary('no json here'), null);
  assert.equal(parseAuditSummary('prefix\n{"totals":{"bundlesScanned":10}}\nsuffix').totals.bundlesScanned, 10);
  assert.equal(parseAuditSummary('no json'), null);
  assert.equal(parsePlayerRolesSummary(`noise\n${JSON.stringify({ kind: 'player-roles-summary', playersWritten: 5 })}\n`).playersWritten, 5);
  assert.equal(parsePlayerRolesSummary('no json'), null);
});

test('runner executes ingestion then audit exactly once and reports both summaries', async () => {
  const calls = [];
  const runner = createLaunchIngestionRunner({
    projectRoot: process.cwd(),
    nowImpl: () => Date.parse('2026-12-13T00:00:00Z'),
    spawnImpl: (_execPath, args) => {
      calls.push(args);
      if (args[0].endsWith('buildReplayBundles.mjs')) {
        return fakeChild(`${JSON.stringify({ kind: 'ingestion-summary', bundlesWritten: 7 })}\n`, 0);
      }
      if (args[0].endsWith('buildPlayerRoles.mjs')) {
        return fakeChild(`${JSON.stringify({ kind: 'player-roles-summary', skipped: true, playersWritten: 500 })}\n`, 0);
      }
      return fakeChild(JSON.stringify({ totals: { bundlesScanned: 3992 }, flaggedGames: [] }), 0);
    },
  });

  const first = await runner.start();
  assert.equal(first.started, true);
  assert.equal(first.status, 'running');
  const second = await runner.start();
  assert.equal(second.started, false);
  assert.equal(second.reason, 'already-running');

  const done = await runner.whenDone();
  const recent = await runner.start();
  assert.equal(recent.started, false);
  assert.equal(recent.reason, 'recently-completed', 'a just-finished run is reused instead of re-ingesting on every page load');
  assert.equal(done.status, 'done');
  assert.equal(done.exitCode, 0);
  assert.equal(done.ingestionSummary.bundlesWritten, 7);
  assert.equal(done.playerRolesSummary.playersWritten, 500, 'verified profile-role build runs before the audit so the audit measures profile resolution');
  assert.equal(done.audit.totals.bundlesScanned, 3992);
  assert.equal(calls.length, 3, 'ingestion, player-roles, then audit — no duplicates');
  assert.ok(calls[1][0].endsWith('buildPlayerRoles.mjs'));
  assert.ok(calls[0].includes('--tournament-ids'));
  assert.ok(calls[0].includes('--include-international'), 'launch ingestion fetches INTL series for the Match Data Hub without manual flagging');
  assert.ok(calls[0].includes('--target-cohort-size'));
});

test('runner completes cleanly when ingestion only quarantines permanent upstream series', async () => {
  const calls = [];
  const runner = createLaunchIngestionRunner({
    projectRoot: process.cwd(),
    spawnImpl: (_execPath, args) => {
      calls.push(args);
      if (args[0].endsWith('buildReplayBundles.mjs')) {
        // Even a nonzero child exit stays non-fatal when the summary shows
        // quarantined permanent failures and no transient series failures.
        return fakeChild(`${JSON.stringify({ kind: 'ingestion-summary', bundlesWritten: 0, bundlesSkipped: 3992, seriesFailed: 0, seriesQuarantined: 5, quarantinedSeries: [{ seriesId: '2788248', permanent: true }] })}\n`, 1);
      }
      if (args[0].endsWith('buildPlayerRoles.mjs')) {
        return fakeChild(`${JSON.stringify({ kind: 'player-roles-summary', skipped: true })}\n`, 0);
      }
      return fakeChild(JSON.stringify({ totals: { bundlesScanned: 4327 } }), 0);
    },
  });
  await runner.start();
  const done = await runner.whenDone();
  assert.equal(done.status, 'done', 'permanent quarantines surface as diagnostics, not a failed launch');
  assert.equal(done.ingestionSummary.seriesQuarantined, 5);
  assert.equal(done.ingestionSummary.seriesFailed, 0);
  assert.equal(done.audit.totals.bundlesScanned, 4327, 'the audit still runs after a quarantined sweep');
  assert.equal(calls.length, 3);
});

test('runner still fails when ingestion reports transient series failures with no progress', async () => {
  const runner = createLaunchIngestionRunner({
    projectRoot: process.cwd(),
    spawnImpl: (_execPath, args) => {
      if (args[0].endsWith('buildReplayBundles.mjs')) {
        return fakeChild(`${JSON.stringify({ kind: 'ingestion-summary', bundlesWritten: 0, seriesFailed: 3, seriesQuarantined: 5 })}\n`, 1);
      }
      if (args[0].endsWith('buildPlayerRoles.mjs')) return fakeChild(`${JSON.stringify({ kind: 'player-roles-summary', skipped: true })}\n`, 0);
      return fakeChild(JSON.stringify({ totals: { bundlesScanned: 0 } }), 0);
    },
  });
  await runner.start();
  const done = await runner.whenDone();
  assert.equal(done.status, 'failed');
  assert.equal(done.exitCode, 1);
});

test('runner marks failure without running the audit when ingestion produces no summary', async () => {
  let calls = 0;
  const runner = createLaunchIngestionRunner({
    projectRoot: process.cwd(),
    spawnImpl: () => { calls += 1; return fakeChild('boom\n', 1); },
  });
  await runner.start();
  const done = await runner.whenDone();
  assert.equal(done.status, 'failed');
  assert.equal(done.exitCode, 1);
  assert.equal(calls, 1);
});
