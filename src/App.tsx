import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { normalizeEntityName } from './core/entityNormalization.ts';
import { getDraftPolicyRoleState } from './core/draftCore.ts';
import { countPatchOverviewGamesByPatch, CURRENT_LIVE_PATCH, formatPatchLabel, formatPatchOptionLabel, parsePatchKey } from './core/patchMeta.ts';
import { HISTORICAL_PATCHES, mergePatchCatalogs } from './core/riotPatchCatalog.ts';
import { listScoutingPatches } from './core/teamScouting.ts';
import { loadPatchBalanceFeed } from './core/patchBalanceFeed.ts';
import { useDraftConsole } from './hooks/useDraftConsole.ts';
import { ChampionPool } from './components/ChampionPool.tsx';
import { CoachDrawer } from './components/CoachDrawer.tsx';
import { shouldAutoActivateLiveTab, type CoachSection } from './components/coachTabGuidance.ts';
import { diffNewGameIds, fetchGameIdSnapshot, launchStatusLabel, summarizeRoleAudit, type LaunchDataStatus } from './services/liveDataRefresh.ts';
import { DraftBoard } from './components/DraftBoard.tsx';
import { MatchDataHub } from './components/MatchDataHub.tsx';
import { TeamMark } from './components/TeamMark.tsx';
import type { TeamIdentity } from './components/TeamMark.tsx';
import { getTeamsByRegion, REGIONS } from './data/teams.ts';
import type { Team } from './data/teams.ts';
import { championService, updateDataDragonVersion } from './services/ChampionService.ts';
import { checkPatchLaunch, readPatchLaunchCache, resolveLatestPatchSelection } from './services/patchLaunchUpdater.ts';
import { gridDataService } from './services/GridDataService.ts';
import { buildDraftDecision } from './services/DraftDecisionEngine.ts';
import { planDraftScenarios } from './services/DraftScenarioPlanner.ts';
import type { DraftScenarioInput } from './services/DraftScenarioPlanner.ts';
import { buildDraftPickEvidence } from './services/DraftTurnHistory.ts';
import { getDraftSetupValidationError } from './services/DraftSeriesState.ts';
import { loadOptionalDraftPolicySnapshot } from './services/OptionalDraftPolicySnapshot.ts';
import type { OptionalDraftPolicySnapshotLoadResult } from './services/OptionalDraftPolicySnapshot.ts';
import type { DraftInsights } from './services/DraftAnalysis.ts';
import type { Champion } from './types/Champion.ts';
import type { GridGame, GridSeries } from './types/MatchData.ts';
import type { SelectedPlayer, TeamSide } from './types/Draft.ts';

const TEAMS_BY_REGION = getTeamsByRegion();

type Workspace = 'draft' | 'hub';
type CoachTab = CoachSection;

function resolveGridTeam(team: TeamIdentity | undefined, teams: ReturnType<typeof gridDataService.getTeams>) {
  if (!team) return undefined;
  const names = [team.name, ...(team.aliases || [])].map(normalizeEntityName);
  return teams.find((candidate) => names.includes(normalizeEntityName(candidate.name)));
}

function TeamSelect({
  side,
  value,
  otherValue,
  disabled,
  onChange,
}: {
  side: TeamSide;
  value: Team | null;
  otherValue: Team | null;
  disabled: boolean;
  onChange: (value: Team | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [expandedRegions, setExpandedRegions] = useState<Record<string, boolean>>({});
  const rootRef = useRef<HTMLDivElement>(null);
  const normalizedQuery = query.trim().toLowerCase();

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const chooseTeam = (team: Team | null) => {
    onChange(team);
    setOpen(false);
    setQuery('');
    setExpandedRegions({});
  };

  return (
    <div ref={rootRef} className={`team-select-card ${side}${open ? ' is-open' : ''}`}>
      <span className="team-select-topline mono">{side === 'blue' ? 'BLUE SIDE' : 'RED SIDE'} <i>·</i> {side === 'blue' ? 'FIRST PICK' : 'COUNTERPICK'}</span>
      <button
        type="button"
        className="team-select-trigger"
        aria-label={`${side} side team: ${value?.name || 'select team'}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="team-select-identity">
          {value && <TeamMark team={value} />}
          <span className="team-select-copy"><strong>{value?.name || 'SELECT TEAM'}</strong><small>{value?.region || 'Choose a region and team'}</small></span>
          <span className="select-chevron" aria-hidden="true">⌄</span>
        </span>
      </button>
      {open && <div className="team-select-menu" role="dialog" aria-label={`Select ${side} side team`}>
        <label className="team-select-search-wrap">
          <span className="visually-hidden">Search teams or regions</span>
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search teams or regions" autoFocus />
        </label>
        <div className="team-select-regions">
          {REGIONS.map((region) => {
            const teams = (TEAMS_BY_REGION[region] || []).filter((team) =>
              `${team.name} ${team.region}`.toLowerCase().includes(normalizedQuery));
            if (teams.length === 0) return null;
            const expanded = expandedRegions[region] ?? normalizedQuery.length > 0;
            return (
              <section className="team-select-region" key={region}>
                <button
                  type="button"
                  className="team-select-region-toggle mono"
                  aria-expanded={expanded}
                  onClick={() => setExpandedRegions((current) => ({ ...current, [region]: !expanded }))}
                >
                  <span>{region}</span><small>{teams.length}</small><span className={expanded ? 'region-caret is-expanded' : 'region-caret'} aria-hidden="true">⌄</span>
                </button>
                {expanded && <div className="team-select-options" role="listbox" aria-label={`${region} teams`}>
                  {teams.map((team) => {
                    const isOtherTeam = team.id === otherValue?.id;
                    return (
                      <button
                        key={team.id}
                        type="button"
                        role="option"
                        aria-selected={team.id === value?.id}
                        disabled={isOtherTeam}
                        className="team-select-option"
                        onClick={() => chooseTeam(team)}
                      >
                        <TeamMark team={team} compact />
                        <span>{team.name}</span>
                        {team.id === value?.id && <span className="team-select-check" aria-hidden="true">✓</span>}
                      </button>
                    );
                  })}
                </div>}
              </section>
            );
          })}
          {normalizedQuery && !REGIONS.some((region) => (TEAMS_BY_REGION[region] || []).some((team) => `${team.name} ${team.region}`.toLowerCase().includes(normalizedQuery)))
            && <p className="team-select-no-results">No teams match this search.</p>}
        </div>
        {value && <button type="button" className="team-select-clear" onClick={() => chooseTeam(null)}>CLEAR SELECTION</button>}
      </div>}
    </div>
  );
}

function PatchSelect({
  options,
  value,
  gamesByPatch,
  onChange,
}: {
  options: string[];
  value: string;
  gamesByPatch: Readonly<Record<string, number>>;
  onChange: (patch: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [yearFilter, setYearFilter] = useState('all');
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuPosition, setMenuPosition] = useState<{ left: number; top?: number; bottom?: number; width: number; maxHeight: number } | null>(null);
  const patchYears = [...new Set(options
    .map((patch) => parsePatchKey(patch)?.year)
    .filter((year): year is number => year !== undefined))].sort((left, right) => right - left);
  const visibleOptions = yearFilter === 'all'
    ? options
    : options.filter((patch) => String(parsePatchKey(patch)?.year ?? '') === yearFilter);
  const groupedOptions = new Map<string, { label: string; patches: string[] }>();
  for (const patch of visibleOptions) {
    const year = parsePatchKey(patch)?.year;
    if (year === undefined) continue;
    const label = String(year);
    const group = groupedOptions.get(label) ?? { label, patches: [] };
    group.patches.push(patch);
    groupedOptions.set(label, group);
  }

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target) && !menuRef.current?.contains(event.target)) setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const positionMenu = () => {
      const trigger = triggerRef.current?.getBoundingClientRect();
      if (!trigger) return;
      const edge = 12;
      const gap = 7;
      const width = Math.min(230, window.innerWidth - edge * 2);
      const below = window.innerHeight - trigger.bottom - edge - gap;
      const above = trigger.top - edge - gap;
      const openAbove = below < 260 && above > below;
      const availableHeight = Math.max(80, Math.min(360, openAbove ? above : below));
      const left = Math.max(edge, Math.min(trigger.right - width, window.innerWidth - width - edge));
      setMenuPosition({
        left,
        width,
        maxHeight: availableHeight,
        ...(openAbove ? { bottom: window.innerHeight - trigger.top + gap } : { top: trigger.bottom + gap }),
      });
    };
    positionMenu();
    window.addEventListener('resize', positionMenu);
    const handleScroll = (event: Event) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return;
      positionMenu();
    };
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      window.removeEventListener('resize', positionMenu);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [open]);

  const choosePatch = (patch: string) => {
    onChange(patch);
    setOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <div ref={rootRef} className={`patch-select${open ? ' is-open' : ''}`}>
      <button
        ref={triggerRef}
        type="button"
        className="patch-select-trigger mono"
        aria-label={`Game patch: ${formatPatchLabel(value)}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <strong>{formatPatchLabel(value)}</strong><span className="select-chevron" aria-hidden="true">⌄</span>
      </button>
      {open && menuPosition && createPortal(<div ref={menuRef} className="patch-select-menu" style={menuPosition} role="dialog" aria-label="Select game patch">
        <label className="patch-select-year-control mono">
          <span>PATCH YEAR</span>
          <select aria-label="Filter patches by year" value={yearFilter} onChange={(event) => setYearFilter(event.currentTarget.value)}>
            <option value="all">ALL YEARS</option>
            {patchYears.map((year) => <option key={year} value={year}>{year}</option>)}
          </select>
        </label>
        <div className="patch-select-options" role="radiogroup" aria-label="Game patches">
          {[...groupedOptions.values()].map(({ label, patches }) => (
            <section className="patch-select-year-group" key={label}>
              <span className="patch-select-year-label mono">{label}</span>
              {patches.map((patch) => (
                <button
                  key={formatPatchLabel(patch)}
                  type="button"
                  role="radio"
                  aria-checked={formatPatchLabel(patch) === formatPatchLabel(value)}
                  className="patch-select-option mono"
                  onClick={() => choosePatch(patch)}
                >
                  PATCH {formatPatchOptionLabel(patch, gamesByPatch)}{formatPatchLabel(patch) === formatPatchLabel(value) && <span aria-hidden="true">✓</span>}
                </button>
              ))}
            </section>
          ))}
        </div>
      </div>, document.body)}
    </div>
  );
}

function SetupScreen({
  champions,
  loadStatus,
  blueTeam,
  redTeam,
  setBlueTeam,
  setRedTeam,
  patchOptions,
  gamesByPatch,
  selectedPatch,
  setSelectedPatch,
  draft,
  onStart,
  error,
}: {
  champions: Champion[];
  loadStatus: 'loading' | 'ready' | 'failed';
  blueTeam: Team | null;
  redTeam: Team | null;
  setBlueTeam: (value: Team | null) => void;
  setRedTeam: (value: Team | null) => void;
  patchOptions: string[];
  gamesByPatch: Readonly<Record<string, number>>;
  selectedPatch: string;
  setSelectedPatch: (patch: string) => void;
  draft: ReturnType<typeof useDraftConsole>;
  onStart: () => void;
  error: string | null;
}) {
  return (
    <main className="setup-screen">
      <div className="setup-ambient" aria-hidden="true" />
      <section className="setup-content">
        <div className="setup-heading">
          <span className="eyebrow mono">COMPETITIVE DRAFT WORKSPACE · {champions.length || '—'} CHAMPIONS</span>
          <h1>Set the matchup.</h1>
          <p>Choose your teams and draft side. Then work through the live pick/ban sequence.</p>
        </div>

        <div className="matchup-grid">
          <TeamSelect side="blue" value={blueTeam} otherValue={redTeam} disabled={false} onChange={setBlueTeam} />
          <div className="matchup-divider"><span className="mono">VS</span><i /></div>
          <TeamSelect side="red" value={redTeam} otherValue={blueTeam} disabled={false} onChange={setRedTeam} />
        </div>

        <div className="setup-options">
          <div className="control-group">
            <span className="control-label mono">FIRST PICK SIDE</span>
            <div className="segmented-control">
              {(['blue', 'red'] as const).map((side) => <button key={side} type="button" className={draft.firstPickSide === side ? `segment ${side} is-selected` : 'segment'} aria-pressed={draft.firstPickSide === side} onClick={() => draft.setFirstPickSide(side)}>{side.toUpperCase()} FIRST</button>)}
            </div>
          </div>
          <div className="control-group">
            <span className="control-label mono">COACHING PERSPECTIVE</span>
            <div className="segmented-control">
              {(['blue', 'red'] as const).map((side) => <button key={side} type="button" className={draft.coachingSide === side ? `segment ${side} is-selected` : 'segment'} aria-pressed={draft.coachingSide === side} onClick={() => draft.setCoachingSide(side)}>{side.toUpperCase()} SIDE</button>)}
            </div>
          </div>
          <div className="control-group">
            <span className="control-label mono">SERIES LENGTH</span>
            <div className="segmented-control compact">
              {([1, 3, 5] as const).map((length) => <button key={length} type="button" className={draft.seriesLength === length ? 'segment is-selected' : 'segment'} aria-pressed={draft.seriesLength === length} onClick={() => draft.setSeriesLength(length)}>{`BO${length}`}</button>)}
            </div>
          </div>
          <div className="control-group">
            <span className="control-label mono">PATCH</span>
            <PatchSelect options={patchOptions} value={selectedPatch} gamesByPatch={gamesByPatch} onChange={setSelectedPatch} />
          </div>
        </div>

        {error && <p className="setup-error" role="alert">{error}</p>}
        <div className="setup-footer">
          <p className="setup-source mono">{loadStatus === 'loading' ? 'LOADING CHAMPION CATALOG…' : loadStatus === 'failed' ? 'CHAMPION CATALOG UNAVAILABLE' : `DRAFT ORDER · ${draft.order.length} CANONICAL ACTIONS`}</p>
          <button type="button" className="start-draft-btn" onClick={onStart} disabled={loadStatus !== 'ready' || !blueTeam || !redTeam}>
            START DRAFT <span aria-hidden="true">→</span>
          </button>
        </div>
      </section>
    </main>
  );
}

function App() {
  const [cachedPatchLaunch] = useState(() => readPatchLaunchCache());
  const [champions, setChampions] = useState<Champion[]>([]);
  const championIds = useMemo(() => champions.map(({ id }) => id), [champions]);
  const draft = useDraftConsole(championIds);
  const [loadStatus, setLoadStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [insights, setInsights] = useState<DraftInsights | null>(null);
  const [policySnapshotResult, setPolicySnapshotResult] = useState<OptionalDraftPolicySnapshotLoadResult | null>(null);
  const [gridTeams, setGridTeams] = useState<ReturnType<typeof gridDataService.getTeams>>([]);
  const [gridSeries, setGridSeries] = useState<GridSeries[]>([]);
  const [gridGames, setGridGames] = useState<GridGame[]>([]);
  const [lineups, setLineups] = useState<Record<string, SelectedPlayer[]>>({});
  const [setupError, setSetupError] = useState<string | null>(null);
  const [selectedPatch, setSelectedPatch] = useState(cachedPatchLaunch?.latestPatch ?? CURRENT_LIVE_PATCH);
  const [officialPatchOptions, setOfficialPatchOptions] = useState<string[]>(cachedPatchLaunch?.patches ?? []);
  const [patchCatalogStatus, setPatchCatalogStatus] = useState<'checking' | 'updated' | 'current' | 'offline'>('checking');
  const [latestDetectedPatch, setLatestDetectedPatch] = useState(cachedPatchLaunch?.latestPatch ?? '');
  const [workspace, setWorkspace] = useState<Workspace>('draft');
  const [coachOpen, setCoachOpen] = useState(false);
  const [coachTab, setCoachTab] = useState<CoachTab>('opponent');
  const [dataStatus, setDataStatus] = useState<LaunchDataStatus>('updating');
  const [structuralWarningCount, setStructuralWarningCount] = useState(0);
  const [missingExplicitCount, setMissingExplicitCount] = useState(0);
  const [structuralDetail, setStructuralDetail] = useState<{ incomplete: number; thin: number; broken: number; extras: number } | null>(null);
  const [newGamesCount, setNewGamesCount] = useState(0);
  const [dismissedNewGamesCount, setDismissedNewGamesCount] = useState(0);
  const followsLatestPatchRef = useRef(true);
  useEffect(() => {
    let active = true;
    void checkPatchLaunch().then((result) => {
      if (!active) return;
      if (result.patches.length) setOfficialPatchOptions(result.patches);
      if (result.latestPatch) setLatestDetectedPatch(result.latestPatch);
      if (result.ddragonVersion) updateDataDragonVersion(result.ddragonVersion);
      setPatchCatalogStatus(result.status);
      if (result.isNewPatch && result.latestPatch && followsLatestPatchRef.current) {
        const previouslySeenPatch = result.previousPatch ?? cachedPatchLaunch?.latestPatch ?? CURRENT_LIVE_PATCH;
        setSelectedPatch((current) => resolveLatestPatchSelection(
          current, result.latestPatch!, previouslySeenPatch, followsLatestPatchRef.current,
        ));
      }
    }).catch(() => {
      if (active) setPatchCatalogStatus('offline');
    });
    return () => { active = false; };
  }, [cachedPatchLaunch]);
  const chooseSetupPatch = (patch: string) => {
    followsLatestPatchRef.current = false;
    setSelectedPatch(patch);
  };
  const patchOptions = useMemo(() => mergePatchCatalogs(
    [CURRENT_LIVE_PATCH, selectedPatch],
    HISTORICAL_PATCHES,
    officialPatchOptions,
    Object.keys(loadPatchBalanceFeed()),
    listScoutingPatches(insights?.draftTurnIndex),
  ), [insights?.draftTurnIndex, officialPatchOptions, selectedPatch]);
  const patchGameCounts = useMemo(
    () => countPatchOverviewGamesByPatch(insights?.draftTurnIndex?.scoutingGames ?? []),
    [insights?.draftTurnIndex?.scoutingGames],
  );
  const sessionGameIdsRef = useRef<Set<string> | null>(null);
  const draftWasActiveRef = useRef(false);
  const draftIsActive = draft.activeGame?.status === 'drafting';

  useEffect(() => {
    if (shouldAutoActivateLiveTab(draftWasActiveRef.current, draftIsActive)) {
      setCoachTab('live');
    }
    draftWasActiveRef.current = draftIsActive;
  }, [draftIsActive]);

  useEffect(() => {
    let active = true;
    void (async () => {
      const loaded = await championService.loadChampions();
      if (!active) return;
      setChampions(loaded);
      if (loaded.length === 0) {
        setLoadStatus('failed');
        return;
      }
      try {
        await gridDataService.loadMetadata(loaded);
        if (!active) return;
        const teams = [...gridDataService.getTeams()];
        setGridTeams(teams);
        setGridSeries([...gridDataService.getSeries()]);
        setGridGames([...gridDataService.getGames()]);
        sessionGameIdsRef.current = new Set(gridDataService.getGames().map((game) => game.gameId));
        if (teams.length > 0) {
          try {
            const historicalInsights = await gridDataService.getDraftInsights(loaded);
            if (active) setInsights(historicalInsights);
          } catch {
            if (active) { setInsights(null); setDataStatus('error'); }
          }
        }
      } catch {
        if (active) setInsights(null);
      }
      if (active) setLoadStatus('ready');
    })();
    return () => { active = false; };
  }, []);

  // Launch-time ingestion runs after initial readiness (never blocking it):
  // ask the dev/preview server to run the Node ingestion sweep + role audit
  // (credentials stay server-side; unavailable in production builds, where
  // we fall through to the served-data refresh), then reload insights fresh.
  const launchIngestionStartedRef = useRef(false);
  useEffect(() => {
    if (!insights || champions.length === 0 || launchIngestionStartedRef.current) return;
    launchIngestionStartedRef.current = true;
    let active = true;
    void (async () => {
      setDataStatus('updating');
      let serverAuditTotals: { incomplete?: number; genuineIncomplete?: number; extraNonStarterTeamGames?: number; thinGameCount?: number; bundlesUnparseable?: number; missingExplicitRoles?: number; missingExplicitRoleWarnings?: number } | null = null;
      try {
        const startResponse = await fetch('/api/grid/launch-ingestion', { method: 'POST' });
        const startBody = await startResponse.json().catch(() => null) as { status?: string } | null;
        if (startResponse.ok && startBody && typeof startBody.status === 'string') {
          for (let attempt = 0; attempt < 40 && active; attempt += 1) {
            await new Promise((resolve) => { setTimeout(resolve, 3000); });
            const pollBody = await fetch('/api/grid/launch-ingestion')
              .then((response) => response.json())
              .catch(() => null) as { status?: string; audit?: { totals?: { incomplete?: number; genuineIncomplete?: number; extraNonStarterTeamGames?: number; thinGameCount?: number; bundlesUnparseable?: number; missingExplicitRoles?: number; missingExplicitRoleWarnings?: number } } } | null;
            if (!pollBody || typeof pollBody.status !== 'string') break;
            if (pollBody.audit?.totals) serverAuditTotals = pollBody.audit.totals;
            if (pollBody.status !== 'running') break;
          }
        }
      } catch { /* dev endpoint unavailable: served-data refresh below still runs */ }
      if (!active) return;
      try {
        const refreshed = await gridDataService.refreshDraftInsights(champions);
        if (!active) return;
        setInsights(refreshed);
        const audit = summarizeRoleAudit(refreshed);
        setMissingExplicitCount(serverAuditTotals?.missingExplicitRoleWarnings ?? serverAuditTotals?.missingExplicitRoles ?? audit.missingRoleWarnings);
        const incomplete = serverAuditTotals?.genuineIncomplete ?? serverAuditTotals?.incomplete ?? audit.incompleteTeams;
        const broken = serverAuditTotals?.bundlesUnparseable ?? 0;
        const thin = serverAuditTotals?.thinGameCount ?? 0;
        setStructuralDetail({ incomplete, thin, broken, extras: serverAuditTotals?.extraNonStarterTeamGames ?? 0 });
        const structuralWarnings = incomplete + broken;
        setStructuralWarningCount(structuralWarnings);
        setDataStatus(structuralWarnings > 0 ? 'audit-warnings' : 'done');
      } catch {
        if (active) setDataStatus('error');
      }
    })();
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [insights === null]);

  useEffect(() => {
    let active = true;
    const checkForNewGames = async () => {
      const snapshot = sessionGameIdsRef.current;
      if (!snapshot) return;
      const latest = await fetchGameIdSnapshot();
      if (!active || !latest) return;
      const added = diffNewGameIds(snapshot, latest);
      if (added.length > 0) setNewGamesCount(added.length);
    };
    const interval = window.setInterval(() => { void checkForNewGames(); }, 120_000);
    const onVisible = () => { if (document.visibilityState === 'visible') void checkForNewGames(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  useEffect(() => {
    if (championIds.length === 0) return;
    let active = true;
    void loadOptionalDraftPolicySnapshot(championIds)
      .then((result) => { if (active) setPolicySnapshotResult(result); });
    return () => { active = false; };
  }, [championIds]);

  const blueTeam = draft.blueTeam;
  const redTeam = draft.redTeam;
  const boardTeams = useMemo(() => ({
    blue: blueTeam || { name: '', region: '' },
    red: redTeam || { name: '', region: '' },
  }), [blueTeam, redTeam]);
  const blueGridTeam = resolveGridTeam(blueTeam || undefined, gridTeams);
  const redGridTeam = resolveGridTeam(redTeam || undefined, gridTeams);
  const gridTeamIds = useMemo(() => ({
    ...(blueGridTeam ? { blue: blueGridTeam.teamId } : {}),
    ...(redGridTeam ? { red: redGridTeam.teamId } : {}),
  }), [blueGridTeam, redGridTeam]);
  const playersBySide = useMemo(() => ({
    blue: blueGridTeam ? lineups[blueGridTeam.teamId] || [] : [],
    red: redGridTeam ? lineups[redGridTeam.teamId] || [] : [],
  }), [blueGridTeam, lineups, redGridTeam]);
  const rosterIds = useMemo(() => [...new Set([blueGridTeam?.teamId, redGridTeam?.teamId].filter((id): id is string => !!id))], [blueGridTeam, redGridTeam]);
  const draftPickEvidence = useMemo(() => {
    if (!insights?.draftTurnIndex || Object.keys(gridTeamIds).length === 0) return undefined;
    return buildDraftPickEvidence(
      insights.draftTurnIndex,
      gridTeamIds,
      draft.draftState.gameNumber,
      championIds,
    );
  }, [championIds, draft.draftState.gameNumber, gridTeamIds, insights?.draftTurnIndex]);

  useEffect(() => {
    let active = true;
    if (rosterIds.length === 0) {
      setLineups({});
      return () => { active = false; };
    }
    void Promise.all(rosterIds.map(async (teamId) => [teamId, await gridDataService.getLatestRoster(teamId)] as const))
      .then((entries) => {
        if (active) setLineups(Object.fromEntries(entries));
      })
      .catch(() => {
        if (active) setLineups({});
      });
    return () => { active = false; };
  }, [rosterIds]);

  const championById = useMemo(() => new Map(champions.map((champion) => [champion.id, champion])), [champions]);
  const roleCatalog = useMemo(() => Object.fromEntries(champions.map(({ id, roles }) => [id, { roles }])), [champions]);
  const roleStates = useMemo(() => ({
    blue: getDraftPolicyRoleState(draft.draftState.picks.blue.map(({ championId }) => championId), roleCatalog),
    red: getDraftPolicyRoleState(draft.draftState.picks.red.map(({ championId }) => championId), roleCatalog),
  }), [draft.draftState.picks, roleCatalog]);
  const decisionInput = useMemo<DraftScenarioInput | undefined>(() => {
    if (!draft.series || !draft.activeGame || !champions.length || (draft.draftState.phase !== 'ban' && draft.draftState.phase !== 'pick')) {
      return undefined;
    }
    const userSide = draft.draftState.userSide;
    const opponentSide: TeamSide = userSide === 'blue' ? 'red' : 'blue';
    const userTeamId = gridTeamIds[userSide];
    const opponentTeamId = gridTeamIds[opponentSide];
    const userRoster = userTeamId ? lineups[userTeamId] || [] : [];
    const opponentRoster = opponentTeamId ? lineups[opponentTeamId] || [] : [];
    const playerNames = Object.fromEntries([...userRoster, ...opponentRoster].map((player) => [player.playerId, player.name]));
    const input: DraftScenarioInput = {
      state: draft.draftState,
      champions,
      ...(insights ? { insights } : {}),
      ...(insights?.draftTacticalEvidence ? { draftTacticalEvidence: insights.draftTacticalEvidence } : {}),
      ...(draftPickEvidence ? { draftPickEvidence } : {}),
      ...(policySnapshotResult?.snapshot ? { policySnapshot: policySnapshotResult.snapshot } : {}),
      ...(userTeamId && insights?.teams[userTeamId] ? { userProfile: insights.teams[userTeamId] } : {}),
      ...(opponentTeamId && insights?.teams[opponentTeamId] ? { opponentProfile: insights.teams[opponentTeamId] } : {}),
      ...(userRoster.length ? { userRoles: userRoster.map((player) => player.role).filter(Boolean), userPlayerIds: userRoster.map((player) => player.playerId) } : {}),
      ...(opponentRoster.length ? { opponentRoles: opponentRoster.map((player) => player.role).filter(Boolean), opponentPlayerIds: opponentRoster.map((player) => player.playerId) } : {}),
      ...(Object.keys(playerNames).length ? { playerNames } : {}),
      ...(Object.keys(gridTeamIds).length ? { teamIds: gridTeamIds } : {}),
      teamNames: { blue: boardTeams.blue.name, red: boardTeams.red.name },
    };
    return input;
  }, [boardTeams, champions, draft.activeGame, draft.draftState, draft.series, draftPickEvidence, gridTeamIds, insights, lineups, policySnapshotResult?.snapshot]);

  const decisionContext = useMemo(() => {
    if (!decisionInput) return { scenarios: [], decision: undefined };
    const scenarios = planDraftScenarios(decisionInput);
    return { scenarios, decision: buildDraftDecision(decisionInput, scenarios) };
  }, [decisionInput]);

  const policySnapshotStatus = policySnapshotResult?.reason;

  const onStart = () => {
    const validation = getDraftSetupValidationError(draft.blueTeam?.id, draft.redTeam?.id);
    if (validation) {
      setSetupError(validation === 'teams-must-differ' ? 'Select two different teams.' : 'Select both teams before starting.');
      return;
    }
    if (!draft.start(championIds)) {
      setSetupError('The draft cannot start until the champion catalog is available.');
      return;
    }
    setSetupError(null);
  };

  const onTeamChange = (side: TeamSide, team: Team | null) => {
    setSetupError(null);
    draft.setTeam(side, team);
  };

  const canLockRecommendation = !!draft.activeGame
    && draft.activeGame.status === 'drafting'
    && draft.activeAction?.side === draft.coachingSide
    && draft.activeAction?.type === decisionContext.decision?.actionType;
  const resetSeries = () => {
    setCoachOpen(false);
    draft.reset();
  };

  return (
    <div className="app-shell">
      <header className="app-header">
        <a className="brand" href="#draft-room" onClick={(event) => { event.preventDefault(); setWorkspace('draft'); }} aria-label="Rift Draft home">
          <span className="brand-mark" aria-hidden="true" />
          <span>RIFT <b>DRAFT</b></span>
        </a>
        <nav className="main-nav" aria-label="Main navigation">
          <button type="button" className={workspace === 'draft' ? 'nav-button is-active' : 'nav-button'} onClick={() => setWorkspace('draft')}>Draft Room</button>
          <button type="button" className={workspace === 'hub' ? 'nav-button is-active' : 'nav-button'} onClick={() => { setCoachOpen(false); setWorkspace('hub'); }}>Match Data Hub</button>
        </nav>
        <div className="header-meta mono"><span className="live-dot" />{draft.series ? `GAME ${draft.activeGameIndex + 1} · ${draft.draftState.phase.toUpperCase()}` : 'DRAFT CONSOLE'}<span className={`data-status data-status-${dataStatus}`} role="status" title={structuralDetail ? `Structural warnings: ${structuralDetail.incomplete} incomplete lineups · ${structuralDetail.thin} thin bundles (missing champion identity) · ${structuralDetail.broken} unparseable bundles · ${structuralDetail.extras} extra non-starter entities excluded · WARNING: ${missingExplicitCount.toLocaleString('en-US')} players with ROLE UNASSIGNED (missing explicit role data — unresolved data gap)` : undefined}>{launchStatusLabel(dataStatus, structuralWarningCount, missingExplicitCount)}</span><span className={`patch-catalog-status patch-catalog-${patchCatalogStatus}`} role="status" title={patchCatalogStatus === 'offline' ? 'Data Dragon is unavailable; cached patch options remain selectable.' : patchCatalogStatus === 'updated' ? 'A newer Data Dragon patch was detected and added to setup.' : 'Patch selector uses the latest cached or detected patch catalog.'}>{patchCatalogStatus === 'updated' ? `PATCH ${formatPatchLabel(latestDetectedPatch)} READY` : patchCatalogStatus === 'offline' ? `PATCH CACHE ${formatPatchLabel(latestDetectedPatch || selectedPatch)}` : patchCatalogStatus === 'checking' ? 'PATCH CHECKING' : `PATCH ${formatPatchLabel(latestDetectedPatch || selectedPatch)}`}</span></div>
      </header>
      {newGamesCount > 0 && newGamesCount !== dismissedNewGamesCount && (
        <div className="restart-banner" role="status">
          <span>{newGamesCount} new game{newGamesCount === 1 ? '' : 's'} available — restart to load the fresh set cleanly.</span>
          <button type="button" className="restart-banner-action" onClick={() => window.location.reload()}>RESTART NOW</button>
          <button type="button" className="restart-banner-dismiss" aria-label="Dismiss new games alert" onClick={() => setDismissedNewGamesCount(newGamesCount)}>×</button>
        </div>
      )}

      <main className="app-main">
        {workspace === 'hub'
          ? <MatchDataHub series={gridSeries} games={gridGames} champions={champions} draftState={draft.draftState} insights={insights} loading={loadStatus === 'loading'} macroGames={insights?.macroGames} />
          : !draft.series
            ? <div className="setup-workspace">
              <SetupScreen
                champions={champions}
                loadStatus={loadStatus}
                blueTeam={blueTeam}
                redTeam={redTeam}
                setBlueTeam={(value) => onTeamChange('blue', value)}
                setRedTeam={(value) => onTeamChange('red', value)}
                patchOptions={patchOptions}
                gamesByPatch={patchGameCounts}
                selectedPatch={selectedPatch}
                setSelectedPatch={chooseSetupPatch}
                draft={draft}
                onStart={onStart}
                error={setupError}
              />
              <ChampionPool
                champions={champions}
                isAvailable={draft.isChampionAvailable}
                isBanned={draft.isChampionBanned}
                isPicked={draft.isChampionPicked}
                onChoose={(id) => draft.activeAction && draft.applyAction(draft.activeAction.type, id)}
                actionType={draft.activeAction?.type || 'pick'}
                enabled={false}
              />
            </div>
            : <div className="draft-workspace">
              <div className="workspace-bar">
                <div className="workspace-matchup">
                  {blueTeam && <TeamMark team={blueTeam} compact />}
                  <strong>{blueTeam?.name}</strong><span>VS</span><strong>{redTeam?.name}</strong>
                  {redTeam && <TeamMark team={redTeam} compact />}
                </div>
                <span className="workspace-patch mono">PATCH {formatPatchLabel(selectedPatch)}</span>
                <div className="workspace-actions">
                  <button type="button" className="quiet-button mono" onClick={draft.undo} disabled={!draft.activeGame || draft.activeGame.status !== 'drafting' || draft.draftState.history.length === 0}>UNDO</button>
                  <button type="button" className="quiet-button reset-button mono" onClick={resetSeries}>RESET SERIES</button>
                </div>
              </div>

              <div className="draft-board-area">
                <DraftBoard
                  state={draft.draftState}
                  order={draft.order}
                  currentAction={draft.activeAction}
                  championById={championById}
                  teams={boardTeams}
                  roleStates={roleStates}
                  playersBySide={playersBySide}
                  game={draft.activeGame}
                  series={draft.series}
                  activeGameIndex={draft.activeGameIndex}
                  onChooseGame={draft.chooseGame}
                />
              </div>

              {draft.activeGame?.status === 'complete'
                ? <section className="completed-state"><span className="eyebrow mono">GAME {draft.activeGame.gameNumber} COMPLETE</span><h2>Review the recorded draft.</h2><p>Choose another available game tab or open Coach for the action log.</p></section>
                : <ChampionPool
                  champions={champions}
                  isAvailable={draft.isChampionAvailable}
                  isBanned={draft.isChampionBanned}
                  isPicked={draft.isChampionPicked}
                  onChoose={(id) => draft.activeAction && draft.applyAction(draft.activeAction.type, id)}
                  actionType={draft.activeAction?.type || 'pick'}
                  enabled={draft.activeGame?.status === 'drafting' && !!draft.activeAction}
                />}
            </div>}
      </main>

      {workspace === 'draft' && (
        <CoachDrawer
          open={coachOpen}
          onOpenChange={setCoachOpen}
          tab={coachTab}
          onTabChange={setCoachTab}
          hasTeams={!!blueTeam && !!redTeam}
          state={draft.draftState}
          game={draft.activeGame || null}
          teams={boardTeams}
          insights={insights}
          gridTeamIds={gridTeamIds}
          lineups={lineups}
          championById={championById}
          decision={decisionContext.decision}
          scenarios={decisionContext.scenarios}
          selectedPatch={selectedPatch}
          patchOptions={patchOptions}
          policySnapshotStatus={policySnapshotStatus}
          canLockRecommendation={canLockRecommendation}
          onLock={(id) => draft.activeAction && draft.applyAction(draft.activeAction.type, id)}
        />
      )}
    </div>
  );
}

export default App;