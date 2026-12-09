import assert from 'node:assert/strict';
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