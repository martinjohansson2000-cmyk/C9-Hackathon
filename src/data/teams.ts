import { CURRENT_TEAMS_2026, SECONDARY_TEAMS_2026 } from './currentTeams2026.ts';
import { slugifyEntityName } from '../core/entityNormalization.ts';

export interface Team {
  id: string;
  name: string;
  region: string;
  aliases?: string[];
}

export const TEAMS: Team[] = [...CURRENT_TEAMS_2026, ...SECONDARY_TEAMS_2026]
  .map((team) => ({ ...team, id: slugifyEntityName(team.name) }))
  .sort((left, right) => left.region.localeCompare(right.region) || left.name.localeCompare(right.name));

export const REGIONS: string[] = [...new Set(TEAMS.map((team) => team.region))]
  .sort((left, right) => left.localeCompare(right));

export function getTeamsByRegion(): Record<string, Team[]> {
  return Object.fromEntries(REGIONS.map((region) => [
    region,
    TEAMS.filter((team) => team.region === region),
  ]));
}