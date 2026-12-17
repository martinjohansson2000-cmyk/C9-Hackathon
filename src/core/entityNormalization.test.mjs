import assert from 'node:assert/strict';
import test from 'node:test';
import { isTestOrPlaceholderPlayerName, normalizeEntityName, normalizePlayerName, slugifyEntityName } from './entityNormalization.ts';

test('normalizes accented names and punctuation consistently for entity matching', () => {
  assert.equal(normalizeEntityName('K’Sante'), 'ksante');
  assert.equal(normalizeEntityName('Team Liquid'), 'teamliquid');
  assert.equal(normalizeEntityName('Café—Team'), 'cafeteam');
  assert.equal(normalizeEntityName(null), '');
  assert.equal(slugifyEntityName('Café—Team'), 'cafe-team');
  assert.equal(slugifyEntityName(' Cloud9 '), 'cloud9');
});

test('player names are trimmed and tournament test accounts are recognized', () => {
  assert.equal(normalizePlayerName(' Player '), 'Player');
  assert.equal(normalizePlayerName(null), '');
  for (const name of ['LECTest1', 'LCKTest', 'LPLTest12', 'LTATest', 'PECTest', 'Placeholder', 'Observer', 'Ref']) {
    assert.equal(isTestOrPlaceholderPlayerName(name), true, `${name} is a test or placeholder account`);
  }
  assert.equal(isTestOrPlaceholderPlayerName('Faker'), false);
});