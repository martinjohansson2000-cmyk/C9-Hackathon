import type { GridObject } from './GameState.ts';

export interface ObjectiveCounts {
  dragons: number;
  barons: number;
  elders: number;
}

export function countObjectives(team: GridObject): ObjectiveCounts {
  const objectives = Array.isArray(team.objectives) ? team.objectives as GridObject[] : [];
  return objectives.reduce<ObjectiveCounts>((counts, objective) => {
    const type = String(objective.type ?? '').toLowerCase();
    if (type.includes('elder')) counts.elders += 1;
    else if (type.includes('dragon')) counts.dragons += 1;
    else if (type.includes('baron')) counts.barons += 1;
    return counts;
  }, { dragons: 0, barons: 0, elders: 0 });
}
