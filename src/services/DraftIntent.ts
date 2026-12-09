import type { Champion } from '../types/Champion.ts';
import { getDraftApproachStyles } from './DraftApproaches.ts';
import type { DraftApproachStyle } from './DraftApproaches.ts';
import { getDraftPolicyRoleState, normalizeDraftRole, rerankCandidateSet } from '../core/draftCore.ts';

const ROLES = ['Top', 'Jungle', 'Mid', 'Bot', 'Support'];

export interface DraftIntent {
  roleNeeded?: string;
  roleOptions: string[];
  styleNeeded?: DraftApproachStyle;
  styleOptions: DraftApproachStyle[];
  styleStatus: 'unresolved' | 'uncovered' | 'already-represented';
  resolvedResponsibilities: string[];
  openResponsibilities: string[];
  flexibleResponsibilities: string[];
  openRoleCount: number;
  openRoleProbabilities: Record<string, number>;
}

function normalizeRole(role: string) {
  return normalizeDraftRole(role) || role;
}

function verifiedRosterRoles(roles?: string[]) {
  const normalized = [...new Set((roles || []).map(normalizeRole).filter((role) => ROLES.includes(role)))];
  return normalized.length === ROLES.length ? normalized : undefined;
}

export function deriveDraftIntent(
  pickedChampionIds: number[],
  champions: Champion[],
  lead: Champion,
  availableRoles?: string[],
  lockedRoleAssignments?: Record<number, string>,
): DraftIntent {
  const championById = new Map(champions.map((champion) => [champion.id, champion]));
  const roleCatalog = Object.fromEntries(champions.map(({ id, roles }) => [id, { roles }])) as Record<number, {roles: string[]}>;
  const roleState = getDraftPolicyRoleState(
    pickedChampionIds,
    roleCatalog,
    verifiedRosterRoles(availableRoles),
    lockedRoleAssignments,
  );
  const leadRoles = lead.roles.map(normalizeRole).filter((role) => roleState.open.includes(role));
  const definitelyOpenLeadRoles = leadRoles.filter((role) => roleState.definitelyOpen.includes(role));
  const flexibleLeadRoles = leadRoles.filter((role) => roleState.flexible.includes(role));
  const roleOptions = leadRoles.filter((role) => definitelyOpenLeadRoles.includes(role) || flexibleLeadRoles.includes(role));
  const coveredStyles = new Set(pickedChampionIds.flatMap((id) => {
    const champion = championById.get(id);
    return champion ? getDraftApproachStyles(champion) : [];
  }));
  const leadStyles = getDraftApproachStyles(lead);
  const styleOptions = leadStyles.filter((style) => !coveredStyles.has(style));
  const styleNeeded = styleOptions.length === 1 ? styleOptions[0] : undefined;

  return {
    roleNeeded: definitelyOpenLeadRoles.length === 1 && flexibleLeadRoles.length === 0
      ? definitelyOpenLeadRoles[0]
      : undefined,
    roleOptions,
    styleNeeded,
    styleOptions,
    styleStatus: leadStyles.length === 0 ? 'unresolved' : styleNeeded ? 'uncovered' : 'already-represented',
    resolvedResponsibilities: roleState.resolved,
    openResponsibilities: roleState.definitelyOpen,
    flexibleResponsibilities: roleState.flexible,
    openRoleCount: roleState.openCount,
    openRoleProbabilities: roleState.openProbabilities,
  };
}

export function isIntentPreservingCandidate(
  champion: Champion,
  intent: Pick<DraftIntent, 'roleOptions' | 'styleNeeded' | 'styleOptions'>,
) {
  const roles = champion.roles.map(normalizeRole);
  const matchesRole = intent.roleOptions.length === 0 || intent.roleOptions.some((role) => roles.includes(role));
  const neededStyles = intent.styleOptions?.length ? intent.styleOptions : intent.styleNeeded ? [intent.styleNeeded] : [];
  const matchesStyle = neededStyles.length === 0 || getDraftApproachStyles(champion).some((style) => neededStyles.includes(style));
  return matchesRole && matchesStyle;
}

export function selectIntentPreservingCandidates<T extends { champion: Champion }>(
  candidates: T[],
  intent: Pick<DraftIntent, 'roleOptions' | 'styleNeeded' | 'styleOptions'>,
  limit = 3,
): T[] {
  return candidates.filter(({ champion }) => isIntentPreservingCandidate(champion, intent)).slice(0, limit);
}

export function isIntentPreservingAlternative(
  candidate: Champion,
  primary: Champion,
  intent: Pick<DraftIntent, 'roleOptions' | 'styleNeeded' | 'styleOptions'>,
) {
  const targetRoles = intent.roleOptions.length
    ? intent.roleOptions
    : primary.roles.map(normalizeRole).filter((role) => ROLES.includes(role));
  const targetStyles = intent.styleOptions.length
    ? intent.styleOptions
    : intent.styleNeeded ? [intent.styleNeeded] : getDraftApproachStyles(primary);
  const candidateRoles = candidate.roles.map(normalizeRole);
  const candidateStyles = getDraftApproachStyles(candidate);
  const matchesRole = targetRoles.length === 0 || targetRoles.some((role) => candidateRoles.includes(role));
  const matchesStyle = targetStyles.length === 0 || targetStyles.some((style) => candidateStyles.includes(style));
  return matchesRole && matchesStyle;
}

export function selectDiverseDraftCandidates<T extends { champion: Champion }>(
  candidates: T[],
  intent: DraftIntent,
  limit = 3,
): T[] {
  const primary = candidates[0]?.champion;
  if (!primary) return [];
  return rerankCandidateSet(candidates, ({ champion }) =>
    isIntentPreservingAlternative(champion, primary, intent), limit);
}