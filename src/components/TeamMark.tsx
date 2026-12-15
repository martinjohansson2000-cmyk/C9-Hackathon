import { useState } from 'react';
import { TEAM_LOGOS } from '../data/teamLogos.ts';

export interface TeamIdentity {
  name: string;
  region: string;
  aliases?: string[];
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();
}

export function TeamMark({ team, compact = false }: { team: TeamIdentity; compact?: boolean }) {
  const [failed, setFailed] = useState(false);
  const logo = TEAM_LOGOS[team.name]
    ?? team.aliases?.map((alias) => TEAM_LOGOS[alias]).find((entry) => entry !== undefined);

  return (
    <span className={`team-mark${compact ? ' team-mark-compact' : ''}`} aria-hidden="true">
      {logo && !failed
        ? <img src={logo} alt="" onError={() => setFailed(true)} />
        : <span>{initials(team.name)}</span>}
    </span>
  );
}