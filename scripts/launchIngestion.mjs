import { spawn } from 'node:child_process';
import { join, resolve } from 'node:path';

export function parseIngestionSummary(output) {
  const lines = String(output ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try {
      const parsed = JSON.parse(lines[index]);
      if (parsed?.kind === 'ingestion-summary') return parsed;
    } catch { /* keep scanning */ }
  }
  return null;
}

export function parsePlayerRolesSummary(output) {
  const lines = String(output ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try {
      const parsed = JSON.parse(lines[index]);
      if (parsed?.kind === 'player-roles-summary') return parsed;
    } catch { /* keep scanning */ }
  }
  return null;
}

export function parseAuditSummary(output) {
  const text = String(output ?? '');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

/**
 * Runs the GRID bundle ingestion sweep, the verified player-profile
 * roles build (cache-skip when fresh), then the read-only player-role
 * audit as child Node processes. Credentials never enter this
 * module: the child scripts read GRID_API_KEY themselves (process env or
 * .env.local via the CLI guard). One run at a time; concurrent starts are
 * reported as already-running.
 */
export function createLaunchIngestionRunner({
  projectRoot,
  spawnImpl = spawn,
  execPath = process.execPath,
  nowImpl = Date.now,
} = {}) {
  if (!projectRoot) throw new TypeError('projectRoot is required');
  const ingestionScript = join(resolve(projectRoot), 'scripts', 'buildReplayBundles.mjs');
  const playerRolesScript = join(resolve(projectRoot), 'scripts', 'buildPlayerRoles.mjs');
  const auditScript = join(resolve(projectRoot), 'scripts', 'auditPlayerRoles.mjs');
  let state = {
    status: 'idle',
    startedAt: null,
    finishedAt: null,
    exitCode: null,
    ingestionSummary: null,
    playerRolesSummary: null,
    audit: null,
    error: null,
  };
  let runningPromise = null;

  const runToCompletion = (script, args) => new Promise((resolvePromise, rejectPromise) => {
    const child = spawnImpl(execPath, [script, ...args], { cwd: resolve(projectRoot), stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout?.on('data', (chunk) => { output += String(chunk); });
    child.stderr?.on('data', (chunk) => { output += String(chunk); });
    child.once('error', rejectPromise);
    child.once('close', (code) => resolvePromise({ code: code ?? 1, output }));
  });

  const snapshot = () => ({ ...state, running: Boolean(runningPromise) });

  async function start() {
    if (runningPromise) return { started: false, reason: 'already-running', ...snapshot() };
    if ((state.status === 'done' || state.status === 'failed') && state.finishedAt
      && nowImpl() - Date.parse(state.finishedAt) < 10 * 60 * 1000) {
      return { started: false, reason: 'recently-completed', ...snapshot() };
    }
    state = { status: 'running', startedAt: new Date(nowImpl()).toISOString(), finishedAt: null, exitCode: null, ingestionSummary: null, playerRolesSummary: null, audit: null, error: null };
    runningPromise = (async () => {
      try {
        const ingestion = await runToCompletion(ingestionScript, [
          '--tournament-ids', 'LCK,LEC,LPL,LCS,LTA',
          '--include-international',
          '--target-cohort-size', '9999',
          '--rate-tier', 'open',
          '--max-retries', '8',
          '--retry-base-delay-ms', '3000',
        ]);
        state.exitCode = ingestion.code;
        state.ingestionSummary = parseIngestionSummary(ingestion.output);
        if (ingestion.code === 0 || state.ingestionSummary) {
          // Verified Central Data profile roles feed resolution + audit;
          // the builder is a fast cache-skip when its CSV is fresh. A
          // failure here never blocks the audit (roles stay unassigned).
          try {
            const rolesRun = await runToCompletion(playerRolesScript, ['--rate-tier', 'open']);
            state.playerRolesSummary = parsePlayerRolesSummary(rolesRun.output);
          } catch { /* profile roles optional */ }
          const auditRun = await runToCompletion(auditScript, []);
          state.audit = parseAuditSummary(auditRun.output);
          if (state.audit === null && auditRun.code !== 0) {
            state.error = `role audit exited with code ${auditRun.code}`;
          }
        }
        // A summary with no transient series failures completes cleanly
        // even when permanent upstream quarantines were surfaced in its
        // diagnostic counts; a summary-less nonzero exit is a real failure.
        const summaryClean = Boolean(state.ingestionSummary) && (state.ingestionSummary.seriesFailed ?? 0) === 0;
        state.status = ingestion.code === 0 || summaryClean ? 'done' : 'failed';
      } catch (error) {
        state.status = 'failed';
        state.error = error instanceof Error ? error.message : 'Launch ingestion failed';
      } finally {
        state.finishedAt = new Date(nowImpl()).toISOString();
        runningPromise = null;
      }
      return snapshot();
    })();
    return { started: true, ...snapshot() };
  }

  return {
    start,
    getStatus: snapshot,
    whenDone: () => runningPromise ?? Promise.resolve(snapshot()),
  };
}
