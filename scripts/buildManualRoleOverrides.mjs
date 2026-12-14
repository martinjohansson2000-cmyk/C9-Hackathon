import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parseCsvRows } from '../src/core/csv.ts';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const MANUAL_ROLES_HEADER = 'playerId,playerName,role,source,verifiedAt';
export const DEFAULT_MANUAL_ROLES_PATH = join(projectRoot, 'public', 'grid-data', 'meta', 'player-roles-manual.csv');
export const DEFAULT_AUDIT_PATH = join(projectRoot, '.draft-lab', 'audit', 'player-role-audit.json');

function csvField(value) {
  const text = String(value ?? '');
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/**
 * Seeds blank manual-override rows for every `profile-none-or-empty`
 * player in the audit (already sorted by games affected, most first).
 * Existing rows — including curated role/source/verifiedAt cells — are
 * preserved verbatim; blank roles stay blank and are ignored downstream.
 */
export function seedManualRoleOverrides({ audit, existingText = '' }) {
  const rows = [];
  const seen = new Set();
  for (const row of parseCsvRows(existingText)) {
    const playerId = String(row.playerId || '').trim();
    if (!playerId || seen.has(playerId)) continue;
    seen.add(playerId);
    rows.push({
      playerId,
      playerName: String(row.playerName || '').trim(),
      role: String(row.role || '').trim(),
      source: String(row.source || '').trim(),
      verifiedAt: String(row.verifiedAt || '').trim(),
    });
  }
  let added = 0;
  for (const player of audit?.profileNoneOrEmptyPlayers ?? []) {
    const playerId = String(player.playerId);
    if (seen.has(playerId)) continue;
    seen.add(playerId);
    rows.push({ playerId, playerName: player.playerName ?? '', role: '', source: '', verifiedAt: '' });
    added += 1;
  }
  const lines = rows.map((row) => [row.playerId, row.playerName, row.role, row.source, row.verifiedAt].map(csvField).join(','));
  return { csv: `${MANUAL_ROLES_HEADER}\n${lines.join('\n')}${lines.length ? '\n' : ''}`, added, totalRows: rows.length };
}

export async function buildManualRoleOverrides({
  auditPath = DEFAULT_AUDIT_PATH,
  outputPath = DEFAULT_MANUAL_ROLES_PATH,
} = {}) {
  const audit = JSON.parse(await readFile(auditPath, 'utf8'));
  const existingText = await readFile(outputPath, 'utf8').catch(() => '');
  const { csv, added, totalRows } = seedManualRoleOverrides({ audit, existingText });
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, csv);
  return { added, totalRows, outputPath };
}

async function main() {
  const { values } = parseArgs({ options: {
    audit: { type: 'string' },
    output: { type: 'string' },
  } });
  const result = await buildManualRoleOverrides({
    ...(values.audit ? { auditPath: resolve(projectRoot, values.audit) } : {}),
    ...(values.output ? { outputPath: resolve(projectRoot, values.output) } : {}),
  });
  console.log(JSON.stringify({ kind: 'manual-role-overrides-summary', ...result }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error?.message ?? String(error));
    process.exitCode = 1;
  });
}
