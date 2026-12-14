import assert from 'node:assert/strict';
import test from 'node:test';
import { buildItemIconCatalog, dataDragonVersionForPatch, getItemIconUrl, getReplayItemPresentation, normalizeItemName } from './itemIconCatalog.ts';

test('normalizes item names independent of punctuation and whitespace', () => {
  assert.equal(normalizeItemName('  World-Atlas! '), 'worldatlas');
  assert.equal(normalizeItemName("Kai'Sa’s Item"), 'kaisasitem');
});

test('maps GRID UUID item records by normalized name to Data Dragon item icons', () => {
  const catalog = buildItemIconCatalog({ data: {
    '3865': { name: 'World Atlas' },
    '3157': { name: 'Zhonya’s Hourglass' },
  } }, '16.19.1');

  assert.equal(getItemIconUrl({ id: '8ab7ac32-702d-3c63-8dea-be07300d075e', name: 'World Atlas' }, catalog),
    'https://ddragon.leagueoflegends.com/cdn/16.19.1/img/item/3865.png');
  assert.equal(getItemIconUrl({ id: 'numeric-id', name: "Zhonya's Hourglass" }, catalog),
    'https://ddragon.leagueoflegends.com/cdn/16.19.1/img/item/3157.png');
  assert.equal(getItemIconUrl({ id: 'unknown-uuid', name: 'Unknown item' }, catalog), null);
});

test('resolves named aliases and stack or charge variants without losing the readable fallback', () => {
  const catalog = buildItemIconCatalog({ data: {
    '3865': { name: 'World Atlas' },
    '3599': { name: 'Black Spear' },
  } }, '16.19.1');

  assert.equal(getItemIconUrl({ id: 'grid-world-atlas', name: 'World Atlas (3 charges)' }, catalog),
    'https://ddragon.leagueoflegends.com/cdn/16.19.1/img/item/3865.png');
  assert.equal(getItemIconUrl({ id: 'grid-black-spear', name: "Kalista’s Black Spear" }, catalog),
    'https://ddragon.leagueoflegends.com/cdn/16.19.1/img/item/3599.png');
});

test('item presentation preserves stack/stash badges and readable fallback after an image failure', () => {
  const catalog = buildItemIconCatalog({ data: { '3865': { name: 'World Atlas' } } }, '16.19.1');
  const item = { id: 'grid-uuid', name: 'World Atlas (3 charges)', quantity: 3, equipped: false, stashed: true };
  const resolved = getReplayItemPresentation(item, catalog);
  assert.equal(resolved.iconUrl, 'https://ddragon.leagueoflegends.com/cdn/16.19.1/img/item/3865.png');
  assert.equal(resolved.quantityBadge, 3);
  assert.equal(resolved.isStashed, true);
  assert.match(resolved.title, /stashed.*quantity 3/);

  const failed = getReplayItemPresentation(item, catalog, true);
  assert.equal(failed.iconUrl, null);
  assert.equal(failed.fallbackLabel, 'WO');
});

test('item presentation exposes recorded charges when quantity is not the stack count', () => {
  const catalog = buildItemIconCatalog({ data: {} }, '16.19.1');
  const item = { id: 'grid-charge-item', name: 'Charge item', quantity: 1, charges: 2, equipped: true, stashed: false };

  const presentation = getReplayItemPresentation(item, catalog);

  assert.equal(presentation.quantityBadge, 2);
  assert.match(presentation.title, /charges 2/);
});

test('uses a patch-specific Data Dragon version when the patch is known', () => {
  assert.equal(dataDragonVersionForPatch('16.19', '16.20.1'), '16.19.1');
  assert.equal(dataDragonVersionForPatch('16.19.2', '16.20.1'), '16.19.2');
  assert.equal(dataDragonVersionForPatch(undefined, '16.20.1'), '16.20.1');
  assert.equal(dataDragonVersionForPatch('26.19', '16.20.1'), '16.19.1', 'canonical year-format patches map back to season-format Data Dragon versions');
  assert.equal(dataDragonVersionForPatch('25.17', '16.20.1'), '15.17.1');
});

test('resolves all three trinket icons by numeric id and by display name', () => {
  const catalog = buildItemIconCatalog({ data: {
    '3340': { name: 'Stealth Ward' },
    '3363': { name: 'Farsight Alteration' },
    '3364': { name: 'Oracle Lens' },
  } }, '16.19.1');
  for (const [id, name] of [['3340', 'Stealth Ward'], ['3363', 'Farsight Alteration'], ['3364', 'Oracle Lens']]) {
    assert.equal(
      getItemIconUrl({ id, name }, catalog),
      `https://ddragon.leagueoflegends.com/cdn/16.19.1/img/item/${id}.png`,
    );
    assert.equal(
      getItemIconUrl({ id: `grid-uuid-${id}`, name }, catalog),
      `https://ddragon.leagueoflegends.com/cdn/16.19.1/img/item/${id}.png`,
      `${name} resolves from a GRID record without a numeric id`,
    );
    assert.equal(
      getItemIconUrl({ id }, catalog),
      `https://ddragon.leagueoflegends.com/cdn/16.19.1/img/item/${id}.png`,
      `${id} resolves from its numeric id alone`,
    );
  }
});