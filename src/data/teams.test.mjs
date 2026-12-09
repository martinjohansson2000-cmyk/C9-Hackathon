import assert from 'node:assert/strict';
import test from 'node:test';
import { getTeamsByRegion, REGIONS, TEAMS } from './teams.ts';

test('team directory has unique stable IDs and is sorted by region then name', () => {
  assert.ok(TEAMS.length > 0);
  assert.equal(new Set(TEAMS.map(({ id }) => id)).size, TEAMS.length);
  assert.ok(TEAMS.every(({ id, name, region }) => id && name && region));

  const sorted = [...TEAMS].sort((left, right) => left.region.localeCompare(right.region) || left.name.localeCompare(right.name));
  assert.deepEqual(TEAMS.map(({ id }) => id), sorted.map(({ id }) => id));
  assert.deepEqual(REGIONS, [...new Set(TEAMS.map(({ region }) => region))].sort((left, right) => left.localeCompare(right)));
});

test('region groupings contain every team exactly once', () => {
  const grouped = getTeamsByRegion();
  const flattened = REGIONS.flatMap((region) => grouped[region]);

  assert.equal(flattened.length, TEAMS.length);
  assert.deepEqual(new Set(flattened.map(({ id }) => id)), new Set(TEAMS.map(({ id }) => id)));
  assert.ok(REGIONS.every((region) => grouped[region].every((team) => team.region === region)));
});