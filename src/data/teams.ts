import { CURRENT_TEAMS_2026, SECONDARY_TEAMS_2026 } from './currentTeams2026.ts';

export interface Team {
  id: string;
  name: string;
  region: string;
  aliases?: string[];
}

function teamId(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export const TEAMS: Team[] = [...CURRENT_TEAMS_2026, ...SECONDARY_TEAMS_2026]
  .map((team) => ({ ...team, id: teamId(team.name) }))
  .sort((left, right) => left.region.localeCompare(right.region) || left.name.localeCompare(right.name));

export const REGIONS: string[] = [...new Set(TEAMS.map((team) => team.region))]
  .sort((left, right) => left.localeCompare(right));

export function getTeamsByRegion(): Record<string, Team[]> {
  return Object.fromEntries(REGIONS.map((region) => [
    region,
    TEAMS.filter((team) => team.region === region),
  ]));
}