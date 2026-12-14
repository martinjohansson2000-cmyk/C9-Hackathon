import { parseCsvLine } from '../core/csv.ts';
import type { DraftInsights } from './DraftAnalysis.ts';

export type LaunchDataStatus = 'updating' | 'done' | 'audit-warnings' | 'error';

export interface RoleAuditSummary {
  /**
   * Structural completeness warnings only (incomplete starting fives,
   * unparseable bundles). Kept distinct from `missingRoleWarnings` so a
   * complete lineup with missing lane data is never mistaken for a
   * structural break — and vice versa.
   */
  warnings: number;
  teamsWithIssues: number;
  unresolvedRoles: number;
  missingExplicitRoles: number;
  /**
   * Visible warning count for players rendered as ROLE UNASSIGNED because
   * no explicit lane exists in the source data (`missing-explicit-role`).
   * This is an unresolved data gap, surfaced alongside — never merged
   * into — the structural warning count, and never filled by slot-order
   * or champion/history guessing.
   */
  missingRoleWarnings: number;
  incompleteTeams: number;
}

/**
 * Post-ingest role validation over the loaded roster intelligence (Match
 * Data Hub metadata scope, not scouting slices). `warnings` counts only
 * structural incompleteness; `missingRoleWarnings` separately counts the
 * ROLE UNASSIGNED rows as an unresolved data-gap warning.
 */
export function summarizeRoleAudit(insights: DraftInsights | null | undefined): RoleAuditSummary {
  const teams = insights?.rosterIntelligence?.teams ?? {};
  let missingExplicitRoles = 0;
  let incompleteTeams = 0;
  for (const team of Object.values(teams)) {
    missingExplicitRoles += team.activeRoster.filter((player) => !player.role).length;
    if (team.activeStarterCount < 5) incompleteTeams += 1;
  }
  return {
    warnings: incompleteTeams,
    teamsWithIssues: incompleteTeams,
    unresolvedRoles: missingExplicitRoles,
    missingExplicitRoles,
    missingRoleWarnings: missingExplicitRoles,
    incompleteTeams,
  };
}

export type LineupCompleteness =
  | { kind: 'complete'; starters: number }
  | { kind: 'extra-non-starter'; starters: number; extras: number }
  | { kind: 'unverified-extra'; starters: number; extras: number }
  | { kind: 'incomplete'; starters: number };

export interface LineupCompletenessPlayer {
  championName?: string | null;
  participationStatus?: string | null;
}

function hasKnownStatus(player: LineupCompletenessPlayer): boolean {
  return player.participationStatus === 'active' || player.participationStatus === 'inactive';
}

function analyzeLineup<T extends LineupCompletenessPlayer>(players: readonly T[]): { classification: LineupCompleteness; starters: T[] } {
  const championed = players.filter((player) => Boolean(player.championName));
  const all = [...players];
  if (players.length < 5) return { classification: { kind: 'incomplete', starters: players.length }, starters: all };
  if (players.length === 5) return { classification: { kind: 'complete', starters: 5 }, starters: all };
  if (championed.length === 5) {
    return { classification: { kind: 'extra-non-starter', starters: 5, extras: players.length - 5 }, starters: championed };
  }
  // Explicit status resolves the extra only when it does not contradict
  // champion evidence: either it cleanly leaves five actives with no
  // championed player marked inactive, or exactly five of >5 championed
  // players are active. A championed `inactive` inside a five-champion
  // lineup is handled by the champion rule above and is never demoted.
  const activePlayers = players.filter((player) => player.participationStatus === 'active');
  const inactiveChampioned = championed.filter((player) => player.participationStatus === 'inactive').length;
  if (players.every(hasKnownStatus) && activePlayers.length === 5 && inactiveChampioned === 0) {
    return { classification: { kind: 'extra-non-starter', starters: 5, extras: players.length - 5 }, starters: activePlayers };
  }
  if (championed.length > 5 && championed.every(hasKnownStatus)) {
    const activeChampioned = championed.filter((player) => player.participationStatus === 'active');
    if (activeChampioned.length === 5) {
      return { classification: { kind: 'extra-non-starter', starters: 5, extras: players.length - 5 }, starters: activeChampioned };
    }
  }
  return {
    classification: { kind: 'unverified-extra', starters: championed.length, extras: players.length - championed.length },
    starters: all,
  };
}

/**
 * Classifies one team-game lineup from its entities. A sixth entity with no
 * champion identity (sub/coach/observer rows in GRID snapshots and roster
 * exports) is a non-starter extra, not a roster break; six championed
 * entities cannot be distinguished from champion data alone and stay
 * unverified — unless explicit `participationStatus` values cleanly split
 * them into exactly five `active` starters without contradiction. Status
 * never demotes a championed player on its own: GRID snapshots can mark a
 * championed starter `inactive` while the other four starters are `active`,
 * so status is only a tie-breaker when champion data cannot decide.
 * Fewer than five entities is a genuine truncation.
 *
 * Two observed upstream malformations therefore stay flagged rather than
 * being repaired here (no player, champion, or role is ever fabricated):
 * a four-entity snapshot whose fifth player entity is absent from GRID
 * entirely (the draft pick exists but carries no player identity), and a
 * six-entity snapshot where every entity is championed and `active` while
 * the snapshot champions contradict the draft team ownership. See
 * docs/match-replay-data.md for the diagnosed series.
 */
export function classifyLineupCompleteness(
  players: readonly LineupCompletenessPlayer[],
): LineupCompleteness {
  return analyzeLineup(players).classification;
}

/**
 * The starter subset for display/audit: for `extra-non-starter` lineups this
 * is the five championed players, or the five `active` players when
 * participation status resolved the snapshot. Every other classification
 * keeps all entities untouched.
 */
export function selectLineupStarters<T extends LineupCompletenessPlayer>(players: readonly T[]): T[] {
  return analyzeLineup(players).starters;
}

export function launchStatusLabel(status: LaunchDataStatus, structuralWarningCount: number, missingRoleWarningCount = 0): string {
  const roleGap = missingRoleWarningCount > 0
    ? ` · ${missingRoleWarningCount.toLocaleString('en-US')} ROLE UNASSIGNED`
    : '';
  switch (status) {
    case 'updating': return 'UPDATING DATA…';
    case 'audit-warnings': return `DATA CURRENT · ${structuralWarningCount} STRUCTURAL WARNING${structuralWarningCount === 1 ? '' : 'S'}${roleGap}`;
    case 'error': return 'DATA REFRESH FAILED';
    default: return `DATA CURRENT${roleGap}`;
  }
}

/**
 * Fetches the served games index and returns its game-id set, or null when
 * the index cannot be read (callers keep their previous snapshot).
 */
export async function fetchGameIdSnapshot(
  fetchImpl: typeof fetch = globalThis.fetch,
  basePath = '/grid-data',
): Promise<Set<string> | null> {
  let response: Response;
  try {
    response = await fetchImpl(`${basePath}/meta/games.csv`);
  } catch {
    return null;
  }
  if (!response.ok) return null;
  let text: string;
  try {
    text = await response.text();
  } catch {
    return null;
  }
  const lines = text.split(/\r?\n/).filter(Boolean);
  if (lines.length === 0) return null;
  const headers = parseCsvLine(lines[0].replace(/^\uFEFF/, ''), { trimCells: true });
  const gameIdIndex = headers.indexOf('game_id');
  if (gameIdIndex < 0) return null;
  const ids = new Set<string>();
  for (const line of lines.slice(1)) {
    const gameId = parseCsvLine(line)[gameIdIndex]?.trim();
    if (gameId) ids.add(gameId);
  }
  return ids;
}

export function diffNewGameIds(before: ReadonlySet<string>, after: ReadonlySet<string>): string[] {
  return [...after].filter((gameId) => !before.has(gameId));
}
