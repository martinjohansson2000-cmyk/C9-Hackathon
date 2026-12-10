export type GridObject = { [key: string]: unknown };

function identity(value: GridObject, collection?: string): string | undefined {
  const id = value.id;
  if (id === undefined) return undefined;
  const identifier = String(id);
  if (collection === 'teams') {
    const side = value.side === 'blue' || value.side === 'red' ? value.side : '';
    return `${identifier}\u0000${side}`;
  }
  if (collection === 'structures' || collection === 'players') {
    const teamId = value.teamId === undefined ? '' : String(value.teamId);
    return `${identifier}\u0000${teamId}`;
  }
  return identifier;
}

function findMergeKey(entities: Map<string, GridObject>, item: GridObject, collection: string): string | undefined {
  const directKey = identity(item, collection);
  if (directKey && entities.has(directKey)) return directKey;
  const id = identity(item);
  if (!id) return directKey;
  const compatible = [...entities.entries()].filter(([, entity]) => identity(entity) === id
    && (item.side === undefined || entity.side === undefined || entity.side === item.side)
    && (item.teamId === undefined || entity.teamId === undefined || entity.teamId === item.teamId));
  const exact = compatible.filter(([, entity]) => (item.side === undefined || entity.side === item.side)
    && (item.teamId === undefined || entity.teamId === item.teamId));
  if (exact.length === 1) return exact[0]?.[0];
  if (compatible.length > 1) return undefined;
  return compatible.length === 1 ? compatible[0]?.[0] : directKey;
}

/** Merge GRID's sparse absolute state snapshots. Team, player, and structure arrays retain their available scope. */
export function mergeGridState(previous: GridObject, update: GridObject): GridObject {
  const result: GridObject = { ...previous };
  for (const [key, next] of Object.entries(update)) {
    const current = previous[key];
    if (Array.isArray(next)) {
      if (key === 'items') {
        // GRID's item arrays are event-local observations; expose only the latest set and mark it partial.
        result[key] = next;
      } else if (next.every(item => item && typeof item === 'object' && !Array.isArray(item) && identity(item as GridObject, key) !== undefined)) {
        const entities = new Map((Array.isArray(current) ? current : []).map(item => [identity(item as GridObject, key)!, item as GridObject]));
        for (const item of next as GridObject[]) {
          const mergeKey = findMergeKey(entities, item, key);
          if (mergeKey === undefined) continue;
          entities.set(mergeKey, mergeGridState(entities.get(mergeKey) ?? {}, item));
        }
        result[key] = [...entities.values()];
      } else {
        result[key] = next;
      }
    } else if (next && typeof next === 'object') {
      result[key] = mergeGridState(current && typeof current === 'object' && !Array.isArray(current) ? current as GridObject : {}, next as GridObject);
    } else {
      result[key] = next;
    }
  }
  return result;
}

export function findById(values: unknown, id: string): GridObject | undefined {
  if (!Array.isArray(values)) return undefined;
  return values.find(value => value && typeof value === 'object' && String((value as GridObject).id) === id) as GridObject | undefined;
}
