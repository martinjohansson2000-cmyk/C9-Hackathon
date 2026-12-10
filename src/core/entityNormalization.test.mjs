import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeEntityName, slugifyEntityName } from './entityNormalization.ts';

test('normalizes accented names and punctuation consistently for entity matching', () => {
  assert.equal(normalizeEntityName('K’Sante'), 'ksante');
  assert.equal(normalizeEntityName('Team Liquid'), 'teamliquid');
  assert.equal(normalizeEntityName('Café—Team'), 'cafeteam');
  assert.equal(normalizeEntityName(null), '');
  assert.equal(slugifyEntityName('Café—Team'), 'cafe-team');
  assert.equal(slugifyEntityName(' Cloud9 '), 'cloud9');
});