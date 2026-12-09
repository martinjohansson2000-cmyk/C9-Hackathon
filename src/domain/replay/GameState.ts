export type GridObject = { [key: string]: unknown };

function identity(value: GridObject): string | undefined {
  const id = value.id;
  return id === undefined ? undefined : String(id);
}

/** Merge GRID's sparse absolute state snapshots. Arrays of entities are matched by id. */
export function mergeGridState(previous: GridObject, update: GridObject): GridObject {
  const result: GridObject = { ...previous };
  for (const [key, next] of Object.entries(update)) {
    const current = previous[key];
    if (Array.isArray(next)) {
      if (key === 'items') {
        // GRID's item arrays are event-local observations; expose only the latest set and mark it partial.
        result[key] = next;
      } else if (next.every(item => item && typeof item === 'object' && !Array.isArray(item) && identity(item as GridObject) !== undefined)) {
        const entities = new Map((Array.isArray(current) ? current : []).map(item => [identity(item as GridObject)!, item as GridObject]));
        for (const item of next as GridObject[]) {
          const id = identity(item)!;
          entities.set(id, mergeGridState(entities.get(id) ?? {}, item));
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
