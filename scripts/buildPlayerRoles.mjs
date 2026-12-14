import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parseCsvRows } from '../src/core/csv.ts';
import { fetchCentralPlayerRoles } from './gridPlayerRoles.mjs';
import { createGridPacer } from './gridRetry.mjs';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const PLAYER_ROLES_SOURCE = 'grid-central-player-profile';
const DEFAULT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function loadLocalEnvironment() {
  if (process.env.GRID_API_KEY || typeof process.loadEnvFile !== 'function') return;
  for (const envPath of [join(projectRoot, '.env.local'), join(projectRoot, '.env')]) {
    try {
      process.loadEnvFile(envPath);
      if (process.env.GRID_API_KEY) return;
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') continue;
      throw error;
    }
  }
}

async function collectBundleUniverse(bundleDir, playerIds, teamIds) {
  let files;
  try {
    files = (await readdir(bundleDir)).filter((name) => name.endsWith('.json'));
  } catch {
    return;
  }
  let cursor = 0;
  async function worker() {
    while (cursor < files.length) {
      const file = files[cursor++];
      let bundle;
      try {
        bundle = JSON.parse(await readFile(join(bundleDir, file), 'utf8'));
      } catch {
        continue;
      }
      const seenGames = new Set();
      const addTeam = (team) => {
        if (team?.id !== undefined) teamIds.add(String(team.id));
        for (const player of team?.players ?? []) {
          if (player?.id !== undefined) playerIds.add(String(player.id));
        }
      };
      for (const envelope of bundle.envelopes ?? []) {
        for (const event of envelope.events ?? []) {
          for (const game of event.seriesState?.games ?? []) {
            if (seenGames.has(String(game?.id))) continue;
            seenGames.add(String(game?.id));
            for (const team of game?.teams ?? []) addTeam(team);
          }
        }
      }
      for (const team of bundle.gameMetadata?.teams ?? []) addTeam(team);
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, files.length) }, () => worker()));
}

/**
 * The player/team universe whose verified profile roles can matter: every
 * player in the served roster metadata plus every player appearing in the
 * local replay-bundle corpus (the audit's scope).
 */
export async function collectPlayerRoleUniverse({
  rostersText,
  playersText,
  bundleDir,
  servedRostersPath = join(projectRoot, 'public', 'grid-data', 'meta', 'rosters.csv'),
  servedPlayersPath = join(projectRoot, 'public', 'grid-data', 'meta', 'players.csv'),
  defaultBundleDir = join(projectRoot, '.draft-lab', 'replay-bundles'),
} = {}) {
  const playerIds = new Set();
  const teamIds = new Set();
  const rosters = parseCsvRows(rostersText ?? await readFile(servedRostersPath, 'utf8').catch(() => ''));
  for (const row of rosters) {
    if (row.title !== 'lol') continue;
    if (row.player_id) playerIds.add(String(row.player_id));
    if (row.team_id) teamIds.add(String(row.team_id));
  }
  const players = parseCsvRows(playersText ?? await readFile(servedPlayersPath, 'utf8').catch(() => ''));
  for (const row of players) {
    if (row.title !== 'lol') continue;
    if (row.player_id) playerIds.add(String(row.player_id));
    for (const teamId of [row.latest_team_id, ...(row.team_ids || '').split(';')]) {
      const trimmed = String(teamId || '').trim();
      if (trimmed) teamIds.add(trimmed);
    }
  }
  await collectBundleUniverse(bundleDir ?? defaultBundleDir, playerIds, teamIds);
  return { playerIds, teamIds };
}

function csvField(value) {
  const text = String(value ?? '');
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/**
 * Serializes verified profile roles to the served CSV. Only usable roles
 * are published: private roles and the `none` placeholder are dropped, so
 * an empty roles field means "no verified profile role" — never a guess.
 */
export function serializePlayerRolesCsv(records) {
  const rows = [...(records instanceof Map ? records.values() : records)]
    .map((record) => ({
      playerId: String(record.playerId),
      nickname: record.nickname || '',
      teamId: record.teamId ? String(record.teamId) : '',
      roles: (record.roles ?? [])
        .filter((role) => !role.private && role.name && role.name !== 'none')
        .map((role) => role.name),
    }))
    .sort((a, b) => Number(a.playerId) - Number(b.playerId) || a.playerId.localeCompare(b.playerId));
  const lines = ['player_id,nickname,roles,team_id,source'];
  for (const row of rows) {
    lines.push([row.playerId, csvField(row.nickname), csvField(row.roles.join(';')), row.teamId, PLAYER_ROLES_SOURCE].join(','));
  }
  return `${lines.join('\n')}\n`;
}

async function existingCsvPlayerCount(outputPath) {
  try {
    const text = await readFile(outputPath, 'utf8');
    return text.split(/\r?\n/).filter(Boolean).length - 1;
  } catch {
    return null;
  }
}

/**
 * Builds the served player-roles CSV from verified Central Data profile
 * records. Fresh outputs are reused (mtime within `maxAgeMs`) unless
 * `forceRefresh` is set, so launch ingestion stays a fast no-op normally.
 */
export async function buildPlayerRoles({
  outputPath = join(projectRoot, 'public', 'grid-data', 'meta', 'player-roles.csv'),
  forceRefresh = false,
  maxAgeMs = DEFAULT_MAX_AGE_MS,
  nowImpl = Date.now,
  universe,
  fetchRolesImpl = fetchCentralPlayerRoles,
  fetchOptions = {},
} = {}) {
  if (!forceRefresh) {
    try {
      const info = await stat(outputPath);
      if (nowImpl() - info.mtimeMs < maxAgeMs) {
        return { skipped: true, outputPath, playersWritten: (await existingCsvPlayerCount(outputPath)) ?? 0 };
      }
    } catch { /* no cache yet: fetch below */ }
  }
  const resolvedUniverse = universe ?? await collectPlayerRoleUniverse();
  const records = await fetchRolesImpl({
    ...fetchOptions,
    teamIds: [...resolvedUniverse.teamIds],
    neededPlayerIds: resolvedUniverse.playerIds,
  });
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, serializePlayerRolesCsv(records));
  const values = records instanceof Map ? [...records.values()] : [...records];
  const singleUsableRole = (record) => (record.roles ?? []).filter((role) => !role.private && role.name !== 'none').length === 1;
  return {
    skipped: false,
    outputPath,
    playersWritten: values.length,
    playersWithSingleUsableRole: values.filter(singleUsableRole).length,
    neededPlayerIds: resolvedUniverse.playerIds.size,
    teamsQueried: resolvedUniverse.teamIds.size,
  };
}

async function main() {
  loadLocalEnvironment();
  const { values } = parseArgs({ options: {
    output: { type: 'string' },
    'force-refresh': { type: 'boolean', default: false },
    'refresh-cache': { type: 'boolean', default: false },
    'max-age-days': { type: 'string' },
    'rate-tier': { type: 'string', default: 'open' },
    'max-retries': { type: 'string' },
  } });
  if (!process.env.GRID_API_KEY?.trim()) {
    throw new Error('GRID_API_KEY must be set in .env.local or the environment to build verified player roles');
  }
  const rateTier = values['rate-tier'] ?? 'open';
  if (rateTier !== 'open' && rateTier !== 'closed') throw new RangeError('--rate-tier must be "open" or "closed"');
  const maxAgeDays = values['max-age-days'] === undefined ? 7 : Number(values['max-age-days']);
  if (!Number.isFinite(maxAgeDays) || maxAgeDays < 0) throw new RangeError('--max-age-days must be a non-negative number');
  const result = await buildPlayerRoles({
    ...(values.output ? { outputPath: resolve(projectRoot, values.output) } : {}),
    forceRefresh: Boolean(values['force-refresh'] || values['refresh-cache']),
    maxAgeMs: maxAgeDays * 24 * 60 * 60 * 1000,
    fetchOptions: {
      apiKey: process.env.GRID_API_KEY,
      pacer: createGridPacer({ tier: rateTier }),
      ...(values['max-retries'] === undefined ? {} : { maxRetries: Number(values['max-retries']) }),
    },
  });
  console.log(JSON.stringify({ kind: 'player-roles-summary', ...result }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error?.message ?? String(error));
    process.exitCode = 1;
  });
}
