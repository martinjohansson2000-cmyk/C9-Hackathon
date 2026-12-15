import type { GridObject } from './GameState.ts';

export interface ObjectiveCounts {
  dragons: number;
  barons: number;
  elders: number;
  heralds: number;
  voidGrubs: number;
  atakhans: number;
}

/**
 * Cumulative per-team objective counters from GRID team objective records
 * (e.g. `slayInfernalDrake`, `slayRiftHerald`, `slayVoidGrub`,
 * `slayVoraciousAtakhan`). Elder dragons are counted separately from other
 * drakes. Categories absent from the observed records count as zero only
 * within an observed snapshot; callers must gate display on the snapshot's
 * `objectivesObserved` flag so unrecorded games never read as zero.
 */
export function countObjectives(team: GridObject): ObjectiveCounts {
  const objectives = Array.isArray(team.objectives) ? team.objectives as GridObject[] : [];
  return objectives.reduce<ObjectiveCounts>((counts, objective) => {
    const type = String(objective.type ?? '').toLowerCase();
    if (type.includes('atakhan')) counts.atakhans += 1;
    else if (type.includes('herald')) counts.heralds += 1;
    else if (type.includes('voidgrub')) counts.voidGrubs += 1;
    else if (type.includes('elder')) counts.elders += 1;
    else if (type.includes('dragon') || type.includes('drake')) counts.dragons += 1;
    else if (type.includes('baron') || type.includes('nashor')) counts.barons += 1;
    return counts;
  }, { dragons: 0, barons: 0, elders: 0, heralds: 0, voidGrubs: 0, atakhans: 0 });
}
