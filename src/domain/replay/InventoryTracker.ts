import type { GridObject } from './GameState.ts';

export interface ItemSnapshot {
  id: string;
  name?: string;
  numericId?: number;
  slot?: number;
  slotIndex?: number;
  slotType?: string;
  quantity: number;
  charges?: number;
  equipped: boolean;
  stashed: boolean;
}

export interface SummonerSpellSnapshot {
  id?: string;
  name?: string;
  slot: 'D' | 'F' | null;
  charges?: number;
}

function isSet(value: unknown): boolean {
  return value === true || (typeof value === 'number' && value > 0) || value === 'true'
    || (typeof value === 'string' && Number(value) > 0);
}

function readCount(...values: unknown[]): number | undefined {
  const value = values.find((candidate) => typeof candidate === 'number' && Number.isSafeInteger(candidate) && candidate >= 0);
  return typeof value === 'number' ? value : undefined;
}

export function readInventory(player: GridObject): ItemSnapshot[] {
  const inventory = player.inventory as GridObject | undefined;
  const items = Array.isArray(inventory?.items) ? inventory.items as GridObject[] : [];
  return items.flatMap(item => {
    if (item.id === undefined) return [];
    const charges = readCount(item.charges, item.ammo, item.stacks);
    const quantity = typeof item.quantity === 'number' ? item.quantity : 1;
    return quantity > 0 ? [{
      id: String(item.id),
      ...(typeof item.name === 'string' ? { name: item.name } : {}),
      ...(typeof item.numericId === 'number' && Number.isSafeInteger(item.numericId) && item.numericId > 0
        ? { numericId: item.numericId }
        : typeof item.itemId === 'number' && Number.isSafeInteger(item.itemId) && item.itemId > 0
          ? { numericId: item.itemId }
          : {}),
      ...(typeof item.slot === 'number' && Number.isSafeInteger(item.slot) ? { slot: item.slot } : {}),
      ...(typeof item.slotIndex === 'number' && Number.isSafeInteger(item.slotIndex) ? { slotIndex: item.slotIndex } : {}),
      ...(typeof item.slotType === 'string' ? { slotType: item.slotType } : typeof item.itemType === 'string' ? { slotType: item.itemType } : {}),
      quantity,
      ...(charges !== undefined ? { charges } : {}),
      equipped: isSet(item.equipped),
      stashed: isSet(item.stashed),
    }] : [];
  });
}

function summonerSlot(value: unknown): 'D' | 'F' | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const normalized = String(value).trim().toUpperCase();
  if (normalized === 'D' || normalized === 'SUMMONER_D' || normalized === '4') return 'D';
  if (normalized === 'F' || normalized === 'SUMMONER_F' || normalized === '5') return 'F';
  return null;
}

function readSpell(value: unknown, slot: 'D' | 'F' | null): SummonerSpellSnapshot | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string' || typeof value === 'number') {
    const text = String(value);
    if (!text.trim()) return undefined;
    return { id: text, name: text, slot };
  }
  if (typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as GridObject;
  const id = record.id ?? record.spellId ?? record.summonerSpellId;
  const name = typeof record.name === 'string' ? record.name
    : typeof record.displayName === 'string' ? record.displayName
      : typeof record.rawDisplayName === 'string' ? record.rawDisplayName : undefined;
  if (id === undefined && !name) return undefined;
  const charges = readCount(record.charges, record.ammo, record.quantity);
  return {
    ...(id !== undefined ? { id: String(id) } : {}),
    ...(name ? { name } : {}),
    slot,
    ...(charges !== undefined ? { charges } : {}),
  };
}

export function readSummonerSpells(player: GridObject): { observed: boolean; spells: SummonerSpellSnapshot[] } {
  const source = player.summonerSpells ?? player.spells;
  const direct = source && typeof source === 'object' && !Array.isArray(source) ? source as GridObject : player;
  const directSlots = [
    { slot: 'D' as const, key: direct.summonerSpellD ?? direct.D ?? direct.spellD ?? direct.summonerSpellOne ?? direct.summonerSpell1 ?? direct.spell1 },
    { slot: 'F' as const, key: direct.summonerSpellF ?? direct.F ?? direct.spellF ?? direct.summonerSpellTwo ?? direct.summonerSpell2 ?? direct.spell2 },
  ];
  const directSpells = directSlots.flatMap(({ key, slot }) => {
    const spell = readSpell(key, slot);
    return spell ? [spell] : [];
  });
  if (!Array.isArray(source)) return { observed: directSpells.length > 0, spells: directSpells };

  const spells = source.flatMap((spell) => {
    if (!spell || typeof spell !== 'object' || Array.isArray(spell)) return [];
    const record = spell as GridObject;
    const parsed = readSpell(record, summonerSlot(record.slot ?? record.key ?? record.position));
    return parsed ? [parsed] : [];
  });
  for (const directSpell of directSpells) {
    if (!spells.some((spell) => spell.slot === directSpell.slot)) spells.push(directSpell);
  }
  return { observed: true, spells };
}

export interface ActiveInventoryLayout {
  slots: Array<ItemSnapshot | null>;
  trinket: ItemSnapshot | null;
  stashed: ItemSnapshot[];
  overflow: ItemSnapshot[];
}

type InventorySlotConvention = 'zero-based' | 'one-based';

function isTrinketItem(item: ItemSnapshot, canonicalItemId?: number): boolean {
  const slotType = item.slotType?.toLowerCase();
  return Boolean(slotType?.includes('trinket') || [3340, 3363, 3364].includes(canonicalItemId ?? item.numericId ?? -1)
    || /stealthward|oraclelens|farsightalteration/.test(item.name?.toLowerCase().replace(/[^a-z0-9]/g, '') ?? ''));
}

export function getActiveInventorySlot(
  item: ItemSnapshot,
  canonicalItemId?: number,
  slotConvention: InventorySlotConvention = 'zero-based',
): number | 'trinket' | null {
  if (isTrinketItem(item, canonicalItemId)) return 'trinket';
  if (item.slotIndex !== undefined) {
    if (item.slotIndex === 6) return 'trinket';
    if (item.slotIndex >= 0 && item.slotIndex <= 5) return item.slotIndex;
  }
  if (item.slot !== undefined) {
    if (item.slot === 7 || (item.slot === 6 && slotConvention === 'zero-based')) return 'trinket';
    if (slotConvention === 'one-based' && item.slot >= 1 && item.slot <= 6) return item.slot - 1;
    if (slotConvention === 'zero-based' && item.slot >= 0 && item.slot <= 5) return item.slot;
  }
  return null;
}

export function layoutActiveInventory(
  items: readonly ItemSnapshot[],
  resolveItemId: (item: ItemSnapshot) => number | undefined = (item) => item.numericId,
): ActiveInventoryLayout {
  const slots: Array<ItemSnapshot | null> = Array.from({ length: 6 }, () => null);
  const stashed: ItemSnapshot[] = [];
  const overflow: ItemSnapshot[] = [];
  let trinket: ItemSnapshot | null = null;
  const pending: ItemSnapshot[] = [];
  const slotValues = items.flatMap((item) => !item.stashed && item.slot !== undefined && item.slotIndex === undefined
    && !isTrinketItem(item, resolveItemId(item)) ? [item.slot] : []);
  const hasZeroBasedSlot = slotValues.includes(0);
  const hasCompleteOneBasedRange = [1, 2, 3, 4, 5, 6].every((slot) => slotValues.includes(slot));
  // A complete 1–6 set is one-based; otherwise slot 0 or an isolated slot 6 indicates the 0–5 + trinket format.
  const slotConvention: InventorySlotConvention = hasZeroBasedSlot || (slotValues.includes(6) && !hasCompleteOneBasedRange)
    ? 'zero-based' : 'one-based';

  for (const item of items) {
    if (item.stashed) {
      stashed.push(item);
      continue;
    }
    const slot = getActiveInventorySlot(item, resolveItemId(item), slotConvention);
    if (slot === 'trinket') {
      if (trinket) overflow.push(item);
      else trinket = item;
      continue;
    }
    if (slot === null) {
      pending.push(item);
      continue;
    }
    if (slots[slot]) pending.push(item);
    else slots[slot] = item;
  }

  for (const item of pending) {
    const nextSlot = slots.findIndex((slot) => slot === null);
    if (nextSlot < 0) overflow.push(item);
    else slots[nextSlot] = item;
  }
  return { slots, trinket, stashed, overflow };
}
