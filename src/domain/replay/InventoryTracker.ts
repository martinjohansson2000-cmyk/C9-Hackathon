import type { GridObject } from './GameState.ts';

export interface ItemSnapshot {
  id: string;
  name?: string;
  quantity: number;
  equipped: boolean;
  stashed: boolean;
}

export function readInventory(player: GridObject): ItemSnapshot[] {
  const inventory = player.inventory as GridObject | undefined;
  const items = Array.isArray(inventory?.items) ? inventory.items as GridObject[] : [];
  return items.flatMap(item => {
    if (item.id === undefined) return [];
    const quantity = typeof item.quantity === 'number' ? item.quantity : 1;
    return quantity > 0 ? [{
      id: String(item.id),
      ...(typeof item.name === 'string' ? { name: item.name } : {}),
      quantity,
      equipped: item.equipped === true,
      stashed: item.stashed === true,
    }] : [];
  });
}
