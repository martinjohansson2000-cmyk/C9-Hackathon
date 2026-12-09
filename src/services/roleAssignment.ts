import type { SelectedPlayer } from '../types/Draft';
import { enumerateRoleAssignments, normalizeDraftRole } from '../core/draftCore.ts';

export const LANE_ROLES = ['Top', 'Jungle', 'Mid', 'Bot', 'Support'] as const;

export interface PlayerRoleHistory {
  playerId: string;
  gameId: string;
  playedAt: string;
  roles: string[];
}

export function resolvePickRoleAssignments(
  picks: readonly { championId: number; slot: number }[],
  rolesBySlot: readonly string[],
): Record<number, string> {
  return Object.fromEntries(picks.flatMap(({ championId, slot }) => {
    const role = rolesBySlot[slot]?.trim();
    return role && role !== 'Unassigned' ? [[championId, role]] : [];
  }));
}

const MIN_ROLE_EVIDENCE = 0.75;

function normalizeRole(role: string): string | null {
  return normalizeDraftRole(role);
}

export function assignLatestLineup(players: SelectedPlayer[], history: PlayerRoleHistory[]): SelectedPlayer[] {
  const playerIds = new Set(players.map((player) => player.playerId));
  const historyByPlayer = new Map<string, PlayerRoleHistory[]>();

  for (const entry of history) {
    if (!playerIds.has(entry.playerId)) continue;
    const entries = historyByPlayer.get(entry.playerId) || [];
    entries.push(entry);
    historyByPlayer.set(entry.playerId, entries);
  }

  const scores = players.map((player) => {
    const playerHistory = [...(historyByPlayer.get(player.playerId) || [])]
      .sort((a, b) => b.playedAt.localeCompare(a.playedAt));
    const seenGames = new Set<string>();
    const roleScores = new Map<string, number>();
    let historyIndex = 0;

    for (const entry of playerHistory) {
      if (seenGames.has(entry.gameId)) continue;
      seenGames.add(entry.gameId);
      const roles = [...new Set(entry.roles.map(normalizeRole).filter((role): role is string => role !== null))];
      if (roles.length === 0) continue;

      const recencyWeight = Math.pow(0.9, historyIndex++);
      const roleWeight = recencyWeight / roles.length;
      for (const role of roles) {
        roleScores.set(role, (roleScores.get(role) || 0) + roleWeight);
      }
    }

    return roleScores;
  });

  const assignments = enumerateRoleAssignments(scores.map((roleScores) => LANE_ROLES.flatMap((role) => {
    const score = roleScores.get(role) || 0;
    return score >= MIN_ROLE_EVIDENCE ? [{ role, score }] : [];
  })), LANE_ROLES);
  const bestScore = Math.max(-1, ...assignments.map(({ score }) => score));
  const bestAssignments = assignments
    .filter(({ score }) => Math.abs(score - bestScore) <= 0.000001)
    .map(({ roles }) => roles);

  const resolvedRoles = players.map((_, playerIndex) => {
    const role = bestAssignments[0]?.[playerIndex] ?? null;
    if (!role || bestAssignments.some((assignment) => assignment[playerIndex] !== role)) return 'Unassigned';
    return role;
  });

  return players
    .map((player, index) => ({ player: { ...player, role: resolvedRoles[index] }, originalIndex: index }))
    .sort((a, b) => {
      const aIndex = LANE_ROLES.indexOf(a.player.role as typeof LANE_ROLES[number]);
      const bIndex = LANE_ROLES.indexOf(b.player.role as typeof LANE_ROLES[number]);
      if (aIndex === -1 && bIndex === -1) return a.originalIndex - b.originalIndex;
      if (aIndex === -1) return 1;
      if (bIndex === -1) return -1;
      return aIndex - bIndex;
    })
    .map(({ player }) => player);
}