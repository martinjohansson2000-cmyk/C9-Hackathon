export type LeagueTier = 'tier1' | 'tier2_plus';

const TIER_ONE_LEAGUE_CODES = ['LCK', 'LPL', 'LEC', 'LCS', 'LTA', 'CBLOL', 'LCP', 'PCS', 'VCS', 'LJL', 'LLA', 'TCL', 'LCO', 'LMS'];

/** Classifies only established top-flight leagues and major international events as Tier 1. */
export function classifyLeagueTier(event: string | null | undefined): LeagueTier {
  const normalized = String(event ?? '').trim().toUpperCase().replace(/&/g, ' AND ');
  if (!normalized) return 'tier2_plus';

  if (/\b(?:ACADEMY|CHALLENGERS?|CL|ERL|NACL|LDL|HLL|COLLEGIATE|COLLEGE|UNIVERSITY|AMATEUR|DEVELOPMENT|MINOR|QUALIFIERS?|REGIONAL|EMEA MASTERS)\b/.test(normalized)) {
    return 'tier2_plus';
  }
  if (/\b(?:WORLDS?|WORLD CHAMPIONSHIP|MSI|MID[- ]SEASON INVITATIONAL|FIRST STAND|ESPORTS WORLD CUP)\b/.test(normalized)) {
    return 'tier1';
  }
  const leaguePattern = new RegExp(`(?:^|[^A-Z0-9])(?:${TIER_ONE_LEAGUE_CODES.join('|')})(?:$|[^A-Z0-9])`);
  return leaguePattern.test(normalized) ? 'tier1' : 'tier2_plus';
}

/** Keep scouting inputs limited to explicitly recognized Tier 1 competitions. */
export function tierOneScoutingGames<T extends { event?: string | null }>(games: readonly T[] | undefined): T[] {
  return (games ?? []).filter((game) => classifyLeagueTier(game.event) === 'tier1');
}