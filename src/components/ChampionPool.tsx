import { useState } from 'react';
import type { Champion } from '../types/Champion.ts';
import { DRAFT_ROLES, normalizeDraftRole } from '../core/draftCore.ts';
import { getChampionIconUrl } from '../services/ChampionService.ts';

const ROLE_FILTERS = ['All', ...DRAFT_ROLES] as const;
type RoleFilter = typeof ROLE_FILTERS[number];

interface ChampionPoolProps {
  champions: Champion[];
  isAvailable: (championId: number) => boolean;
  isBanned: (championId: number) => boolean;
  isPicked: (championId: number) => boolean;
  onChoose: (championId: number) => void;
  actionType: 'pick' | 'ban';
  enabled: boolean;
}

export function ChampionPool({
  champions,
  isAvailable,
  isBanned,
  isPicked,
  onChoose,
  actionType,
  enabled,
}: ChampionPoolProps) {
  const [query, setQuery] = useState('');
  const [role, setRole] = useState<RoleFilter>('All');
  const normalizedQuery = query.trim().toLowerCase();
  const filtered = champions.filter((champion) => {
    const matchesText = !normalizedQuery
      || champion.name.toLowerCase().includes(normalizedQuery)
      || champion.title.toLowerCase().includes(normalizedQuery);
    const matchesRole = role === 'All' || champion.roles.some((candidate) => normalizeDraftRole(candidate) === role);
    return matchesText && matchesRole;
  });

  return (
    <section className="pool-section" aria-labelledby="pool-heading">
      <div className="pool-inner max-w-6xl mx-auto w-full">
        <header className="pool-header">
          <div className="pool-heading-group">
            <span className="eyebrow mono">AVAILABLE CHAMPIONS</span>
            <h2 id="pool-heading">Champion pool <span className="pool-count mono">{filtered.length}<i>/</i>{champions.length}</span></h2>
          </div>
          <label className="search-wrap">
            <span className="visually-hidden">Search champions</span>
            <span className="search-icon" aria-hidden="true">⌕</span>
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search champions" />
            {query && <button className="clear-search" type="button" onClick={() => setQuery('')} aria-label="Clear champion search">×</button>}
          </label>
        </header>

        <div className="pool-toolbar">
          <div className="role-filters" aria-label="Filter champions by role">
            {ROLE_FILTERS.map((candidate) => (
              <button
                key={candidate}
                type="button"
                className={role === candidate ? 'role-filter is-active' : 'role-filter'}
                aria-pressed={role === candidate}
                onClick={() => setRole(candidate)}
              >
                {candidate === 'All' ? 'ALL' : candidate.toUpperCase()}
              </button>
            ))}
          </div>
          <span className="pool-action mono">{enabled ? `${actionType.toUpperCase()} PHASE` : 'START DRAFT TO LOCK PICKS'}</span>
        </div>

        <div className="champ-scroll-area">
          <div className="champion-grid" aria-live="polite">
            {filtered.map((champion) => {
              const eligible = isAvailable(champion.id);
              const available = enabled && eligible;
              const reason = isBanned(champion.id) ? 'BANNED' : isPicked(champion.id) ? 'PICKED' : 'FEARLESS';
              const inactive = !enabled && eligible;
              return (
                <button
                  key={champion.id}
                  type="button"
                  className={`champion-card${!eligible ? ' is-unavailable' : ''}${inactive ? ' is-inactive' : ''}`}
                  onClick={() => available && onChoose(champion.id)}
                  disabled={!available}
                  title={available ? champion.name : `${champion.name} · ${inactive ? 'DRAFT NOT STARTED' : reason}`}
                  aria-label={available ? `Choose ${champion.name} for ${actionType}` : `${champion.name}, ${inactive ? 'draft not started' : reason.toLowerCase()}`}
                >
                  <span className="champion-card-art"><img src={getChampionIconUrl(champion)} alt="" loading="lazy" /></span>
                  <span className="champion-card-name">{champion.name}</span>
                  {!eligible && <span className="champion-state mono">{reason}</span>}
                </button>
              );
            })}
            {filtered.length === 0 && <p className="pool-empty">No champions match this search.</p>}
          </div>
        </div>
      </div>
    </section>
  );
}