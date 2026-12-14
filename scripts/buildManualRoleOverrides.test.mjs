import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildManualRoleOverrides, seedManualRoleOverrides } from './buildManualRoleOverrides.mjs';

const auditFixture = {
  profileNoneOrEmptyPlayers: [
    { playerId: '21233', playerName: 'Canyon', teams: ['47558'], gamesAffected: 249 },
    { playerId: '26510', playerName: 'Karis', teams: ['52910'], gamesAffected: 255 },
    { playerId: '21335', playerName: 'Kiin', teams: ['47558'], gamesAffected: 249 },
  ],
};

test('seeds blank manual rows for profile-none-or-empty players in audit order', () => {
  const { csv, added, totalRows } = seedManualRoleOverrides({ audit: auditFixture, existingText: '' });
  assert.equal(added, 3);
  assert.equal(totalRows, 3);
  const lines = csv.trim().split('\n');
  assert.equal(lines[0], 'playerId,playerName,role,source,verifiedAt');
  assert.equal(lines[1], '21233,Canyon,,,');
  assert.equal(lines[2], '26510,Karis,,,');
});

test('seeding preserves curated fills and appends only missing players', () => {
  const existing = [
    'playerId,playerName,role,source,verifiedAt',
    '26510,Karis,mid,leaguepedia-position,2026-12-13',
    '99999,Legacy Player,top,manual-note,2026-01-01',
  ].join('\n') + '\n';
  const { csv, added, totalRows } = seedManualRoleOverrides({ audit: auditFixture, existingText: existing });
  assert.equal(added, 2, 'only Canyon and Kiin are newly seeded');
  assert.equal(totalRows, 4, 'curated rows for players outside the current audit are retained');
  const lines = csv.trim().split('\n');
  assert.equal(lines[1], '26510,Karis,mid,leaguepedia-position,2026-12-13', 'filled cells survive reseeding verbatim');
  assert.equal(lines[2], '99999,Legacy Player,top,manual-note,2026-01-01');
  assert.equal(lines[3], '21233,Canyon,,,');
  assert.equal(lines[4], '21335,Kiin,,,');
});

test('buildManualRoleOverrides writes the seeded file and is idempotent', async () => {
  const root = await mkdtemp(join(tmpdir(), 'rift-manual-roles-'));
  try {
    const auditPath = join(root, 'audit.json');
    const outputPath = join(root, 'meta', 'player-roles-manual.csv');
    await writeFile(auditPath, JSON.stringify(auditFixture));
    const first = await buildManualRoleOverrides({ auditPath, outputPath });
    assert.deepEqual({ added: first.added, totalRows: first.totalRows }, { added: 3, totalRows: 3 });
    const filled = (await readFile(outputPath, 'utf8')).replace('21233,Canyon,,,', '21233,Canyon,jungle,leaguepedia-position,2026-12-13');
    await writeFile(outputPath, filled);
    const second = await buildManualRoleOverrides({ auditPath, outputPath });
    assert.equal(second.added, 0);
    assert.equal(second.totalRows, 3);
    const after = await readFile(outputPath, 'utf8');
    assert.ok(after.includes('21233,Canyon,jungle,leaguepedia-position,2026-12-13'), 'curated fills are never overwritten by reseeding');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
