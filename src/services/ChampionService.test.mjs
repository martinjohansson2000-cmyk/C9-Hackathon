import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { getChampionIconUrl, getChampionIconUrls } from './ChampionService.ts';

const champion = (name, image) => ({
  id: 1,
  name,
  title: '',
  roles: [],
  region: '',
  image,
  gamesPlayed: 0,
});

test('uses canonical Riot champion keys and keeps the catalog image as a fallback', () => {
  const wukong = champion('Wukong', 'wukong.png');
  const candidates = getChampionIconUrls(wukong);

  assert.match(getChampionIconUrl(wukong), /\/MonkeyKing\.png$/);
  assert.ok(candidates.some((url) => url.endsWith('/Wukong.png')));
  assert.ok(candidates.some((url) => url.endsWith('/wukong.png')));
});

test('uses champion names for regular Data Dragon portrait keys', () => {
  const aatrox = champion('Aatrox', 'aatrox.png');

  assert.match(getChampionIconUrl(aatrox), /\/Aatrox\.png$/);
});

test('served champion catalog stays hygienic: unique ids/names and valid draft-role vocabulary', async () => {
  const catalog = JSON.parse(await readFile(new URL('../../public/data/champions.json', import.meta.url), 'utf8'));
  assert.ok(Array.isArray(catalog) && catalog.length >= 150, 'catalog loads as a champion array');

  const ids = catalog.map((entry) => entry.id);
  assert.equal(new Set(ids).size, ids.length, 'champion ids are unique');
  const names = catalog.map((entry) => String(entry.name || '').trim().toLowerCase());
  assert.equal(new Set(names).size, names.length, 'champion names are unique');
  assert.ok(names.every((name) => name.length > 0), 'every champion has a name');

  const vocabulary = new Set(['Top', 'Jungle', 'Mid', 'Bot', 'Support', 'ADC']);
  for (const entry of catalog) {
    assert.ok(Array.isArray(entry.roles) && entry.roles.length > 0, `${entry.name} must declare at least one role`);
    for (const role of entry.roles) {
      assert.ok(vocabulary.has(role), `${entry.name} uses non-canonical role "${role}" (ADC normalizes to Bot downstream)`);
    }
    assert.match(String(entry.image || ''), /\.png$/i, `${entry.name} keeps a catalog image fallback`);
  }

  // Locke is a real GRID-picked champion in the fresh corpus (83 picked
  // games tallied to Mid-lane players, 0 to Top), not a Top placeholder.
  const locke = catalog.find((entry) => entry.name === 'Locke');
  assert.ok(locke, 'Locke catalog entry exists');
  assert.deepEqual(locke.roles, ['Mid']);
  assert.ok(locke.gamesPlayed >= 83, 'Locke gamesPlayed reflects observed picked games');
});