import assert from 'node:assert/strict';
import test from 'node:test';
import { getActiveInventorySlot, layoutActiveInventory, readInventory, readSummonerSpells } from './InventoryTracker.ts';

const item = (id, fields = {}) => ({ id, quantity: 1, equipped: 1, stashed: 0, ...fields });

test('reads item slot, numeric identity, quantity, and stashed metadata from GRID inventory rows', () => {
  const items = readInventory({ inventory: { items: [
    item('uuid-1', { name: 'Health Potion', slotIndex: 0, numericId: 2003 }),
    item('uuid-2', { name: 'Control Ward', slot: 4, quantity: 2, stashed: 1 }),
    item('uuid-3', { name: 'Charge item', charges: 3 }),
  ] } });
  assert.deepEqual(items.map(({ slot, slotIndex, numericId, quantity, charges, stashed }) => ({ slot, slotIndex, numericId, quantity, charges, stashed })), [
    { slot: undefined, slotIndex: 0, numericId: 2003, quantity: 1, charges: undefined, stashed: false },
    { slot: 4, slotIndex: undefined, numericId: undefined, quantity: 2, charges: undefined, stashed: true },
    { slot: undefined, slotIndex: undefined, numericId: undefined, quantity: 1, charges: 3, stashed: false },
  ]);
});

test('layouts six stable active slots, a dedicated trinket, stashed items, and overflow separately', () => {
  const items = [
    item('sixth-index', { name: 'Boots', slotIndex: 5 }),
    item('first', { name: 'Blade', slot: 1 }),
    item('trinket', { name: 'Ward', slotIndex: 6 }),
    item('stashed', { name: 'Potion', slotIndex: 1, stashed: 1 }),
    item('fallback', { name: 'Unslotted' }),
    item('extra-trinket', { name: 'Other Trinket', slotType: 'trinket' }),
  ];
  const layout = layoutActiveInventory(items);
  assert.equal(layout.slots.length, 6);
  assert.equal(layout.slots[0]?.id, 'first');
  assert.equal(layout.slots[1]?.id, 'fallback');
  assert.equal(layout.slots[5]?.id, 'sixth-index');
  assert.equal(layout.trinket?.id, 'trinket');
  assert.deepEqual(layout.stashed.map(({ id }) => id), ['stashed']);
  assert.deepEqual(layout.overflow.map(({ id }) => id), ['extra-trinket']);
});

test('keeps six empty slots explicit when inventory is unavailable', () => {
  const layout = layoutActiveInventory([]);
  assert.deepEqual(layout.slots, [null, null, null, null, null, null]);
  assert.equal(layout.trinket, null);
  assert.deepEqual(layout.stashed, []);
  assert.deepEqual(layout.overflow, []);
});

test('recognizes trinkets by Data Dragon ID, aliases, and explicit trinket slot metadata', () => {
  assert.equal(getActiveInventorySlot(item('wards', { numericId: 3340 })), 'trinket');
  assert.equal(getActiveInventorySlot(item('lens', { name: 'Oracle Lens' })), 'trinket');
  assert.equal(getActiveInventorySlot(item('farsight', { numericId: 3363 })), 'trinket');
  assert.equal(getActiveInventorySlot(item('slot-six', { slot: 6 })), 'trinket');
  assert.equal(getActiveInventorySlot(item('slot-seven', { slot: 7 })), 'trinket');
  assert.equal(getActiveInventorySlot(item('active-six', { slotIndex: 5 })), 5);
});

test('normalizes zero-based and one-based explicit inventory slots into the same six-slot grid', () => {
  const zeroBased = Array.from({ length: 6 }, (_, slot) => item(`zero-${slot}`, { slot }))
    .concat(item('zero-trinket', { slot: 6, slotType: 'trinket' }));
  const zeroLayout = layoutActiveInventory(zeroBased);
  assert.deepEqual(zeroLayout.slots.map((entry) => entry?.id), Array.from({ length: 6 }, (_, slot) => `zero-${slot}`));
  assert.equal(zeroLayout.trinket?.id, 'zero-trinket');

  const oneBased = Array.from({ length: 6 }, (_, index) => item(`one-${index + 1}`, { slot: index + 1 }));
  const oneLayout = layoutActiveInventory(oneBased);
  assert.deepEqual(oneLayout.slots.map((entry) => entry?.id), Array.from({ length: 6 }, (_, index) => `one-${index + 1}`));
  assert.equal(oneLayout.trinket, null);
});

test('reads Live Client summonerSpellOne and summonerSpellTwo as D/F and preserves charges', () => {
  assert.deepEqual(readSummonerSpells({
    summonerSpellOne: { id: '11', displayName: 'Smite', charges: 2 },
    summonerSpellTwo: { id: '4', displayName: 'Flash' },
  }), {
    observed: true,
    spells: [
      { id: '11', name: 'Smite', slot: 'D', charges: 2 },
      { id: '4', name: 'Flash', slot: 'F' },
    ],
  });
});

test('does not report null direct spell fields as observed spell data', () => {
  assert.deepEqual(readSummonerSpells({ summonerSpellOne: null, summonerSpellTwo: null }), { observed: false, spells: [] });
});

test('reads D/F summoner spells only when their explicit slot is available', () => {
  assert.deepEqual(readSummonerSpells({ summonerSpells: [
    { id: 'flash', name: 'Flash', slot: 'D' },
    { id: 'ignite', name: 'Ignite', slot: 'F' },
  ] }), {
    observed: true,
    spells: [{ id: 'flash', name: 'Flash', slot: 'D' }, { id: 'ignite', name: 'Ignite', slot: 'F' }],
  });
  assert.deepEqual(readSummonerSpells({}), { observed: false, spells: [] });
  assert.deepEqual(readSummonerSpells({ spellD: 'Flash', spellF: { id: '14', name: 'Ignite' } }), {
    observed: true,
    spells: [{ id: 'Flash', name: 'Flash', slot: 'D' }, { id: '14', name: 'Ignite', slot: 'F' }],
  });
});