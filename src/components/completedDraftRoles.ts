import { DRAFT_ROLES, enumerateRoleAssignments, normalizeDraftRole, type DraftRole } from '../core/draftCore.ts';
import type { Champion } from '../types/Champion.ts';

export type CompletedRoleAssignment = Record<DraftRole, number | null>;

/**
 * Predict a role for every picked champion, then fill any roles the catalog
 * prediction could not cover with the remaining champions. Scoring prefers
 * the champion's catalog roles (earlier-listed first) and the lane that
 * matches the team's pick order, so flex picks land in a sensible default
 * lane that the coach can still drag elsewhere.
 */
export function predictCompletedRoleAssignments(
  picksInOrder: readonly number[],
  championById: ReadonlyMap<number, Champion>,
): CompletedRoleAssignment {
  const optionsByItem = picksInOrder.map((championId, pickIndex) => {
    const catalogRoles = [...new Set((championById.get(championId)?.roles ?? [])
      .map((role) => normalizeDraftRole(role))
      .filter((role): role is DraftRole => Boolean(role)))];
    const referenceRole = DRAFT_ROLES[pickIndex] ?? DRAFT_ROLES[DRAFT_ROLES.length - 1];
    return catalogRoles.map((role, roleIndex) => ({
      role,
      score: 100 - roleIndex * 5 - (role === referenceRole ? 0 : 8),
    }));
  });

  const solutions = enumerateRoleAssignments(optionsByItem, DRAFT_ROLES, true);
  let best: (typeof solutions)[number] | undefined;
  for (const solution of solutions) {
    const covered = solution.roles.filter(Boolean).length;
    const bestCovered = best?.roles.filter(Boolean).length ?? -1;
    if (covered > bestCovered || (covered === bestCovered && best && solution.score > best.score)) {
      best = solution;
    }
  }

  const assignment = Object.fromEntries(DRAFT_ROLES.map((role) => [role, null])) as CompletedRoleAssignment;
  const assignedChampions = new Set<number>();
  best?.roles.forEach((role, pickIndex) => {
    const championId = picksInOrder[pickIndex];
    if (role && championId !== undefined && assignment[role as DraftRole] === null) {
      assignment[role as DraftRole] = championId;
      assignedChampions.add(championId);
    }
  });

  // Fill remaining roles with the champions the prediction could not place.
  picksInOrder.forEach((championId, pickIndex) => {
    if (assignedChampions.has(championId)) return;
    const referenceRole = DRAFT_ROLES[pickIndex];
    const freeRoles = DRAFT_ROLES.filter((role) => assignment[role] === null);
    const target = (referenceRole && freeRoles.includes(referenceRole) ? referenceRole : freeRoles[0]) as DraftRole | undefined;
    if (target) {
      assignment[target] = championId;
      assignedChampions.add(championId);
    }
  });

  return assignment;
}

/** Move the champion at `fromRole` onto `toRole`, swapping occupants if occupied. */
export function applyCompletedRoleDrop(
  assignment: CompletedRoleAssignment,
  fromRole: DraftRole,
  toRole: DraftRole,
): CompletedRoleAssignment {
  if (fromRole === toRole) return assignment;
  return {
    ...assignment,
    [fromRole]: assignment[toRole],
    [toRole]: assignment[fromRole],
  };
}
