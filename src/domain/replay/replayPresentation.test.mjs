import assert from 'node:assert/strict';
import test from 'node:test';
import { getSummonerSpellIconUrl, resolveReplayChampion } from './replayPresentation.ts';

const champions = [
  { id: 1, name: 'Trundle', gridId: 'champion-grid-id', title: '', roles: ['Jungle'], region: '', image: '' },
  { id: 2, name: 'Ahri', gridId: 'ahri-grid-id', title: '', roles: ['Mid'], region: '', image: '' },
];

test('resolves a replay player character by its GRID ID before falling back to name', () => {
  assert.equal(resolveReplayChampion('champion-grid-id', 'Different label', champions), champions[0]);
  assert.equal(resolveReplayChampion('2', undefined, champions), champions[1]);
  assert.equal(resolveReplayChampion(undefined, 'AHRI', champions), champions[1]);
  assert.equal(resolveReplayChampion('unknown-id', 'Unknown champion', champions), undefined);
});

test('resolves observed D/F summoner spells to patch-aware Data Dragon icons and leaves unknown spells unavailable', () => {
  assert.equal(getSummonerSpellIconUrl({ id: 'flash', name: 'Flash', slot: 'D' }, '16.1', '16.19.1'),
    'https://ddragon.leagueoflegends.com/cdn/16.1.1/img/spell/SummonerFlash.png');
  assert.equal(getSummonerSpellIconUrl({ id: '14', name: 'Ignite', slot: 'F' }, '16.1.1', '16.19.1'),
    'https://ddragon.leagueoflegends.com/cdn/16.1.1/img/spell/SummonerDot.png');
  assert.equal(getSummonerSpellIconUrl({ id: 'unknown', name: 'Unknown spell', slot: null }, undefined, '16.19.1'), null);
});