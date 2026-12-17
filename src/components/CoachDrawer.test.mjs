import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { ReplayBuilder } from '../domain/replay/ReplayBuilder.ts';
import { getDraftSequence } from '../core/draftCore.ts';

let viteServer;
let CoachDrawer;
let buildLiveDraftPreview;
let ReplayStage;

before(async () => {
  viteServer = await createServer({ server: { middlewareMode: true }, appType: 'custom' });
  ({ CoachDrawer } = await viteServer.ssrLoadModule('/src/components/CoachDrawer.tsx'));
  ({ buildLiveDraftPreview } = await viteServer.ssrLoadModule('/src/components/liveDraftPreview.ts'));
  ({ ReplayStage } = await viteServer.ssrLoadModule('/src/components/replay/ReplayStage.tsx'));
});

after(async () => {
  await viteServer?.close();
});

const baseProps = {
  open: true,
  onOpenChange() {},
  tab: 'opponent',
  onTabChange() {},
  hasTeams: true,
  state: { userSide: 'blue', history: [], phase: 'setup', bans: { blue: [], red: [] }, picks: { blue: [], red: [] } },
  game: null,
  teams: { blue: { teamId: 'blue-grid', name: 'Blue Org', region: 'LCK' }, red: { teamId: 'red-grid', name: 'Red Org', region: 'LEC' } },
  insights: null,
  selectedPatch: '26.24',
  gridTeamIds: { blue: 'blue-grid', red: 'red-grid' },
  lineups: {},
  championById: new Map(),
  scenarios: [],
  canLockRecommendation: false,
  onLock() {},
};

function renderTab(tab, overrides = {}) {
  return renderToStaticMarkup(React.createElement(CoachDrawer, { ...baseProps, tab, ...overrides }));
}

function makeScoutingGame(gameNumber) {
  const bluePicks = gameNumber === 2 ? [33, 34, 35, 36, 81] : [22, 33, 34, 35, 36];
  const redPicks = gameNumber === 2 ? [11, 22, 77, 78, 80] : [11, 77, 78, 79, 80];
  let bluePickIndex = 0;
  let redPickIndex = 0;
  let pickSlot = 0;
  return {
    seriesId: `series-${gameNumber}`,
    gameId: `game-${gameNumber}`,
    gameNumber,
    patch: '16.1',
    event: 'LCK',
    startedAt: `2026-01-0${gameNumber}T10:00:00Z`,
    actions: getDraftSequence('blue').map(({ side, type }, index) => {
      if (type === 'pick') {
        pickSlot += 1;
        return { sequenceNumber: index + 1, teamId: `${side}-grid`, side, type, championId: side === 'blue' ? bluePicks[bluePickIndex++] : redPicks[redPickIndex++], pickSlot };
      }
      const sequenceNumber = index + 1;
      const championId = side === 'red' && sequenceNumber === 2 ? 88
        : side === 'red' && sequenceNumber === 13 ? 89
          : 100 + gameNumber * 20 + sequenceNumber;
      return { sequenceNumber, teamId: `${side}-grid`, side, type, championId };
    }),
  };
}

const populatedApproachProps = {
  insights: {
    draftTurnIndex: {
      version: 4, generatedAt: '2026-01-01T00:00:00Z', completedGames: 3, indexedGames: 3,
      patchesByRecency: ['16.1'], turns: {}, objectiveGames: [],
      scoutingGames: [1, 2, 3].map(makeScoutingGame),
    },
    teams: {
      'red-grid': {
        matches: 12,
        championPicks: { 11: 12, 22: 8, 44: 4 },
        championRoleGames: { 11: { Mid: 3 }, 22: { Top: 2, Mid: 1 } },
        recentPlayerChampionPicks: { 'opponent-player': { 11: 7 } },
        recentPlayerGameCounts: { 'opponent-player': 9 },
        playerChampionPicks: { 'opponent-player': { 11: 7 } },
        playerGameCounts: { 'opponent-player': 9 },
        playerNames: { 'opponent-player': 'Opponent Player' },
      },
      'blue-grid': {
        matches: 12,
        championPicks: { 22: 10, 33: 8, 44: 4 },
        championRoleGames: { 22: { Top: 4, Mid: 3 }, 33: { Top: 4, Jungle: 3 } },
      },
    },
    patchMetaByChampion: {
      activePatch: '16.1', patches: ['16.1'], patchWindow: 'Patch 16.1', patchGamesTotal: 3,
      champions: {
        11: { championId: 11, patchGamesTotal: 3, patchPickCount: 2, patchBanCount: 1, patchWins: 1, patchOutcomePicks: 2, patchPresenceRate: 1, patchWinRate: 0.5, patchAvgPickOrder: 6, patchTierLabel: 'Contested Staple' },
        22: { championId: 22, patchGamesTotal: 3, patchPickCount: 3, patchBanCount: 0, patchWins: 2, patchOutcomePicks: 3, patchPresenceRate: 1, patchWinRate: 2 / 3, patchAvgPickOrder: 2, patchTierLabel: 'Patch Power Pick' },
        33: { championId: 33, patchGamesTotal: 3, patchPickCount: 2, patchBanCount: 0, patchWins: 1, patchOutcomePicks: 2, patchPresenceRate: 2 / 3, patchWinRate: 0.5, patchAvgPickOrder: 3, patchTierLabel: 'Contested Staple' },
      },
    },
  },
  championById: new Map([
    [11, { id: 11, name: 'Comfort Threat', key: 'ComfortThreat', roles: ['Mid'] }],
    [22, { id: 22, name: 'Shared Priority', key: 'SharedPriority', roles: ['Top', 'Mid'] }],
    [33, { id: 33, name: 'Flex Priority', key: 'FlexPriority', roles: ['Top', 'Jungle'] }],
    [44, { id: 44, name: 'Follow-up Pick', key: 'FollowupPick', roles: ['Bot'] }],
    [55, { id: 55, name: 'Other Pick', key: 'OtherPick', roles: ['Support'] }],
    [66, { id: 66, name: 'Final Pick', key: 'FinalPick', roles: ['Jungle'] }],
    [88, { id: 88, name: 'Recorded Ban', key: 'RecordedBan', roles: ['Mid'] }],
    [89, { id: 89, name: 'Late Ban', key: 'LateBan', roles: ['Jungle'] }],
  ]),
  lineups: { 'red-grid': [{ playerId: 'opponent-player', name: 'Opponent Player', role: 'Mid' }] },
};
const populatedOpponentProps = { ...populatedApproachProps, selectedPatch: '16.1' };

test('Opponent tab keeps the existing eight scouting cards, side/window filters, and honest missing-index state', () => {
  const markup = renderTab('opponent');
  const opponentTab = markup.indexOf('>OPPONENT</button>');
  const patchOverviewTab = markup.indexOf('>PATCH OVERVIEW</button>');
  const approachTab = markup.indexOf('>DRAFT APPROACH</button>');
  assert.ok(opponentTab >= 0 && patchOverviewTab > opponentTab && approachTab > patchOverviewTab, 'Patch Overview sits between Opponent and Draft Approach');
  for (const label of [
    'TOP PICKS', 'TOP BANS', 'RISING PICK PRIORITY', 'DECLINING PICK PRIORITY', 'PRIORITY PICKS', 'SAVED FOR LAST', 'MOST COMMON DUOS', 'MOST COMMON BACK-TO-BACK PICKS',
  ]) assert.match(markup, new RegExp(label));
  assert.match(markup, /Filter scouting by map side/);
  assert.match(markup, /DATA WINDOW/);
  assert.doesNotMatch(markup, /Filter scouting by event/, 'event selector stays hidden outside year mode');
  assert.match(markup, /draft.turn.index/i);

  const populated = renderTab('opponent', populatedOpponentProps);
  assert.match(populated, /<option value="year">Select a Year<\/option>/, 'DATA WINDOW exposes a single Select a Year option instead of one option per year');
  assert.match(populated, /<option value="patch">Select a Patch<\/option>/, 'DATA WINDOW exposes a single Select a Patch option');
  assert.doesNotMatch(populated, /<option value="year-2026">2026<\/option>/, 'individual years are not listed inside the main dropdown');
  assert.doesNotMatch(populated, /Filter scouting by year/, 'year subsection stays hidden outside Year mode');
  assert.doesNotMatch(populated, /Filter scouting by patch/, 'patch subsection stays hidden outside Select a Patch mode');
  const topPicksSection = populated.slice(populated.indexOf('TOP PICKS'), populated.indexOf('TOP BANS'));
  assert.match(topPicksSection, /Filter top picks by role/);
  assert.match(topPicksSection, />BOT<\/button>/, 'bottom lane tab uses the BOT label');
  assert.doesNotMatch(topPicksSection, /ADC\/BOT/, 'no ADC/BOT label remains in the picks card');
  const topBansSection = populated.slice(populated.indexOf('TOP BANS'), populated.indexOf('RISING'));
  assert.match(topBansSection, /Filter top bans by role/, 'TOP BANS carries the same role filter row as TOP PICKS');
  assert.match(topBansSection, />BOT<\/button>/, 'TOP BANS bottom-lane tab uses the BOT label');
  assert.match(topBansSection, />MID<\/small>/, 'unobserved power bans fall back to catalog lanes (Recorded Ban)');
  assert.match(topBansSection, />JUNGLE<\/small>/, 'catalog lane badges render for bans without observed lanes (Late Ban)');
  assert.doesNotMatch(topBansSection, /ADC\/BOT/, 'no ADC/BOT label remains in the bans card');
  assert.match(topPicksSection, />MID<\/small>/, 'TOP PICKS rows carry player-derived role tags');
  assert.match(topPicksSection, />TOP \/ MID<\/small>/, 'a champion played in two lanes shows both observed lanes');
});

test('Patch Overview defaults to setup patch and exposes slice filters, patch pulse, movers, and champion meta', async () => {
  const index = populatedApproachProps.insights.draftTurnIndex;
  const roleByChampion = { 11: 'Mid', 22: 'Top', 33: 'Jungle', 44: 'Bot', 55: 'Support', 66: 'Jungle', 88: 'Mid', 89: 'Jungle' };
  const teamsWithRoleEvidence = Object.fromEntries(Object.entries(populatedApproachProps.insights.teams).map(([teamId, profile]) => [teamId, {
    ...profile,
    championRoleGamesByGame: Object.fromEntries(index.scoutingGames.map((game) => [game.gameId, Object.fromEntries(game.actions
      .filter((action) => action.type === 'pick' && action.teamId === teamId && roleByChampion[action.championId])
      .map((action) => [action.championId, { [roleByChampion[action.championId]]: 1 }]))])),
  }]));
  const overviewProps = {
    ...populatedApproachProps,
    selectedPatch: '16.1',
    patchOptions: ['26.24', '26.23', '16.1'],
    insights: {
      ...populatedApproachProps.insights,
      teams: teamsWithRoleEvidence,
      draftTurnIndex: {
        ...index,
        patchesByRecency: ['16.2', '16.1'],
        scoutingGames: [
          ...index.scoutingGames.map((entry, position) => ({
            ...entry,
            event: position === 0 ? 'LCK Spring' : 'LEC Spring',
            winnerTeamId: position % 2 === 0 ? 'blue-grid' : 'red-grid',
          })),
          { ...index.scoutingGames[0], gameId: 'mover-prior-game', patch: '15.24', event: 'LCK Spring', startedAt: '2025-12-20T10:00:00Z' },
        ],
      },
    },
  };
  const markup = renderTab('patch-overview', overviewProps);

  assert.match(markup, /PATCH OVERVIEW · META PULSE/);
  assert.match(markup, /Patch overview patch filter/);
  assert.match(markup, /Patch overview league filter/);
  assert.match(markup, /Patch overview map side filter/);
  const filterRow = markup.match(/<section class="patch-overview-filters"[^>]*>[\s\S]*?<\/section>/)?.[0] ?? '';
  assert.doesNotMatch(filterRow, /ROLE|SORT BY/);
  assert.doesNotMatch(markup, /Patch overview role filter|Patch overview sort order/);
  assert.match(markup, /selected=""?[^>]*>26\.01|<option value="26\.01" selected/);
  assert.match(markup, /SETUP PATCH · 26\.01/);
  assert.match(markup, /Patch Overview starts on the Setup patch\. Switching this local filter does not change Setup or Draft Approach\./);
  assert.match(markup, /Sort by CHAMPION \/ ROLE descending/);
  assert.match(markup, /Sort by PRESENCE % descending/);
  assert.match(markup, /aria-sort="descending"/);
  assert.match(markup, /Sort meta movers by CHAMPION \/ ROLE descending/);
  assert.match(markup, /Sort meta movers by PROJECTED PRESENCE % descending/);
  assert.match(markup, /aria-label="Meta Movers role filter"/);
  const moverRoleControls = markup.match(/<div class="patch-overview-role-filter"[^>]*>[\s\S]*?<\/div>/)?.[0] ?? '';
  assert.equal((moverRoleControls.match(/<button\b/g) ?? []).length, 6, 'Meta Movers exposes All Roles and the five canonical role filters');
  for (const role of ['All Roles', 'TOP', 'JUNGLE', 'MID', 'BOT', 'SUPPORT']) assert.ok(moverRoleControls.includes(`>${role}</button>`));
  assert.match(markup, /class="patch-overview-mover-table"/);
  assert.match(markup, /class="patch-overview-mover-champion-button"/);
  assert.match(markup, /aria-label="Show expected presence details for [^"]+" aria-expanded="false"/);
  assert.match(markup, /class="patch-overview-mover-presence (?:rising|falling)"/);
  assert.match(markup, /PROJECTED PRESENCE/);
  assert.doesNotMatch(markup, /TREND ±PP/);
  assert.doesNotMatch(markup, /Restore meta movers magnitude order|Meta movers role sorting|DELTA ORDER/);
  assert.doesNotMatch(markup, /<button[^>]*>\s*ROLE\s*↕\s*<\/button>/);
  assert.match(markup, /PATCH 26\.24 · 0G · NO PRO GAMES/);
  assert.match(markup, /PATCH 26\.23 · 0G · NO PRO GAMES/);
  assert.match(markup, /PATCH PULSE/);
  assert.match(markup, /BLUE [\d.]+%/);
  assert.match(markup, /RED [\d.]+%/);
  assert.match(markup, /META MOVERS/);
  assert.match(markup, /CHAMPION META/);
  assert.match(markup, />TOP<\/b>/);
  assert.match(markup, /PRESENCE %|PICK %|BAN %|WIN RATE %/);
  assert.doesNotMatch(markup, /NaN|Infinity|undefined/);

  const zeroGameMarkup = renderTab('patch-overview', {
    ...overviewProps,
    selectedPatch: '26.24',
    insights: {
      ...overviewProps.insights,
      draftTurnIndex: {
        ...overviewProps.insights.draftTurnIndex,
        patchesByRecency: ['26.23'],
        scoutingGames: overviewProps.insights.draftTurnIndex.scoutingGames.map((entry) => ({ ...entry, patch: '26.23' })),
      },
    },
  });
  assert.match(zeroGameMarkup, /0G PATCH FALLBACK/);
  assert.match(zeroGameMarkup, /26\.23 → 26\.24 · DEFAULT ±7pp PRIOR/);
  assert.doesNotMatch(zeroGameMarkup, /META MOVERS|RISING PRESENCE|FALLING PRESENCE|Waiting for recorded professional games on this patch/);
  assert.doesNotMatch(zeroGameMarkup, /class="mono falling">-[\d.]+ pp/);
  assert.match(zeroGameMarkup, /PATCH 26\.24 · 0G · NO PRO GAMES/);
  assert.match(zeroGameMarkup, /BLUE —/);
  assert.match(zeroGameMarkup, /RED —/);
  assert.doesNotMatch(zeroGameMarkup, /BLUE 0\.0%|RED 0\.0%/, 'zero-game win rates remain unavailable rather than appearing as measured zero');
  assert.match(zeroGameMarkup, /PREDICTED PATCH EFFECTS/);
  assert.doesNotMatch(zeroGameMarkup, /Projected split:/, 'pick/ban projections are limited to expanded champion details');
  assert.doesNotMatch(zeroGameMarkup, /Projected (?:pick|ban) presence rises/, 'pick/ban shift reasoning stays inside the collapsed champion detail');
  assert.match(zeroGameMarkup, /Baseline comparison \(presence MAE; calibration for presence ≥5%\)/);
  assert.match(zeroGameMarkup, /Brier —, log loss —/, 'calibration is unavailable when this slice has no scored forecasts');
  assert.match(zeroGameMarkup, /class="patch-overview-projection-table"/);
  assert.match(zeroGameMarkup, /Sort predicted patch effects by CHAMPION descending/);
  assert.match(zeroGameMarkup, /Sort predicted patch effects by PROJECTED PRESENCE % descending/);
  assert.match(zeroGameMarkup, /Sort predicted patch effects by EST\. CHANGE FROM LAST PRO descending/);
  assert.match(zeroGameMarkup, /aria-sort="descending"/);
  assert.doesNotMatch(zeroGameMarkup, /OBSERVED · 0 GAMES · WIN RATE — · TREND —/);
  assert.match(zeroGameMarkup, /No professional games have been recorded on patch 26\.24 yet\. These pre-series estimates use the recent 2025\+ Tier 1 baseline from 26\.23\./);
  assert.match(zeroGameMarkup, /Predictions are not observed match results\. Historical pre-2025 pairs are used only for patch-delta calibration/);
  assert.match(zeroGameMarkup, /WALK-FORWARD LOW · SPEARMAN/);
  assert.match(zeroGameMarkup, /class="patch-overview-projection-confidence confidence-low"[^>]*>Low<\/span>/);
  assert.match(zeroGameMarkup, /class="[^"]*patch-overview-projection-uncertainty[^"]*"[^>]*>±\d+\.\d+ pp<\/small>/);
  assert.doesNotMatch(zeroGameMarkup, /SORT BY|Patch overview projection sort order|Role \(TOP → SUPPORT\)|Role \(SUPPORT → TOP\)/);
  assert.match(zeroGameMarkup, /PROJECTED PRESENCE/);
  const projectionRoleControls = zeroGameMarkup.match(/<div class="patch-overview-role-filter"[^>]*>[\s\S]*?<\/div>/)?.[0] ?? '';
  assert.match(projectionRoleControls, /aria-label="Patch Overview role filters; click the active role again to clear"/);
  assert.equal((projectionRoleControls.match(/<button\b/g) ?? []).length, 6, 'projection controls expose All champions and the five canonical role buttons');
  assert.match(projectionRoleControls, /aria-label="Show all champions"[^>]*aria-pressed="true"[^>]*>All champions<\/button>/);
  assert.doesNotMatch(projectionRoleControls, /ROLE\s*·|ALL ROLES/, 'projection role controls avoid a redundant role label');
  for (const role of ['TOP', 'JUNGLE', 'MID', 'BOT', 'SUPPORT']) assert.match(projectionRoleControls, new RegExp(`>${role}<\\/button>`));
  assert.ok(projectionRoleControls.indexOf('>TOP</button>') < projectionRoleControls.indexOf('>JUNGLE</button>'));
  assert.ok(projectionRoleControls.indexOf('>JUNGLE</button>') < projectionRoleControls.indexOf('>MID</button>'));
  assert.ok(projectionRoleControls.indexOf('>MID</button>') < projectionRoleControls.indexOf('>BOT</button>'));
  assert.ok(projectionRoleControls.indexOf('>BOT</button>') < projectionRoleControls.indexOf('>SUPPORT</button>'));
  assert.ok(projectionRoleControls.includes('>TOP</button>'), 'role filters remain above the predicted effects table');
  assert.ok(projectionRoleControls.indexOf('>SUPPORT</button>') < zeroGameMarkup.indexOf('class="patch-overview-projection-table"'));
  const projectionTable = zeroGameMarkup.match(/<table class="patch-overview-projection-table">[\s\S]*?<\/table>/)?.[0] ?? '';
  assert.doesNotMatch(projectionTable, /ROLE UNASSIGNED|class="patch-overview-role-badges"/, 'role badges are omitted from the projection table');
  assert.ok(projectionTable.indexOf('PROJECTED PRESENCE %') < projectionTable.indexOf('EST. CHANGE FROM LAST PRO'));
  assert.match(projectionTable, /\+[\d.]+ pp|-[\d.]+ pp/);
  assert.match(projectionTable, /class="patch-overview-projection-values"><strong class="mono type-metric"[^>]*>\d+\.\d+%<\/strong><strong class="mono type-metric(?: rising| falling)?"[^>]*>[+-]\d+\.\d+ pp<\/strong>/, 'projected presence and estimated change appear side by side as tabular metrics');
  const projectionChampionButtons = projectionTable.match(/<button[^>]*class="patch-overview-projection-champion-button"[\s\S]*?<\/button>/g) ?? [];
  assert.ok(projectionChampionButtons.length > 0, 'every projection champion is presented as an expandable button');
  assert.match(projectionChampionButtons[0], /aria-expanded="false"/);
  assert.match(projectionChampionButtons[0], /aria-controls="patch-overview-projection-detail-\d+"/);
  assert.doesNotMatch(projectionChampionButtons[0], /<small/, 'champion subtext is removed from the closed row');
  assert.ok(projectionChampionButtons.every((button) => (button.match(/projection-early-tag/g) ?? []).length <= 1), 'collapsed rows show at most one concise signal tag');
  const componentSource = await readFile(new URL('./CoachDrawer.tsx', import.meta.url), 'utf8');
  assert.match(componentSource, /onClick=\{\(\) => setRoleFilter\('ALL'\)\}/, 'All champions clears the role-scoped projection filter');
  assert.match(componentSource, /Game 1 presence:[\s\S]*deeper Fearless games \(G2–G5\)/, 'the expanded explanation keeps fresh-draft and Fearless-depth evidence separate');
  assert.match(componentSource, /earlyCounterWinRate[\s\S]*earlyCounterGames/, 'counter wording displays measured rate and sample only');
  assert.match(componentSource, /onClick=\{\(\) => setExpandedProjectionKey\(isExpanded \? null : key\)\}/, 'champion click toggles its estimate explanation');
  assert.match(componentSource, /className="patch-overview-projection-detail patch-overview-mover-detail"[\s\S]*?initial=\{\{ height: 0, opacity: 0, y: -4 \}\}[\s\S]*?animate=\{\{ height: 'auto', opacity: 1, y: 0 \}\}[\s\S]*?exit=\{\{ height: 0, opacity: 0, y: -4 \}\}/, 'estimate details enter and exit with an animation');
  assert.match(componentSource, /Different roster · \$\{yearRosterContinuity\.matchedPlayers\}\/5 players match current lineup/);
  assert.match(componentSource, /Pre-Fearless era · turn-order inference excluded/);
  assert.match(componentSource, /EST\. CHANGE FROM LAST PRO/);
  assert.match(componentSource, /Weighted last-pro baseline across/);
  assert.match(componentSource, /formatPatchPresenceSplitShift\([\s\S]*?entry\.baselinePickRate[\s\S]*?entry\.baselineBanRate[\s\S]*?entry\.projectedPickRate[\s\S]*?entry\.projectedBanRate/,
    'pick/ban movement explanation is generated from baseline and projected rates only');
  assert.match(componentSource, /\{splitShiftNote && <p className="patch-overview-detail-copy">\{splitShiftNote\}<\/p>\}/,
    'opposing movement explanation is rendered only in the expanded detail panel');
  assert.match(componentSource, /Primary role: \{entry\.primaryRole \?\? 'Unassigned'\} · recency-weighted 2025\+ Tier 1 role profile/);
  assert.match(componentSource, /entry\.emergingRoles\.map\(\(candidate\)/, 'expanded estimates show candidate role evidence and sample caveats');
  assert.match(componentSource, /Direct patch notes explicitly scoped to this role/);
  assert.match(componentSource, /role-scoped item\/build evidence was available/);
  assert.match(componentSource, /item\.buildCount\}\/\$\{item\.gameCount\}/, 'item evidence reports build counts and sample size');
  assert.match(componentSource, /sample shrinkage \(reliability/);
  assert.match(componentSource, /small sample; damped/);
  assert.match(componentSource, /No measured same-role matchup context was available/);
  assert.match(componentSource, /Dominant recency-weighted role in 2025\+ Tier 1 games/);
  assert.match(componentSource, /formatPatchOverviewRoleFitNote\(entry\.roleHistoryCounts, entry\.roleShares, roleFilter === 'ALL' \? undefined : roleFilter\)/, 'expanded estimates explain the role fit using recorded pro role assignments');
  assert.match(componentSource, /patch-to-patch variation ±\{entry\.baselinePresenceStdDevPp\.toFixed\(1\)\} pp/);
  assert.match(componentSource, /Game 1 presence:[\s\S]*deeper Fearless games \(G2–G5\)/, 'the explanation separates exact Game 1 and deeper Fearless evidence');
  assert.match(componentSource, /formatPatchOverviewCauseDescription\(cause, entry\.championName\)/, 'expanded cause rows use natural-language descriptions');
  assert.match(componentSource, /patchBalanceFeed: PATCH_BALANCE_FEED/, 'the patch predictor receives the structured balance feed');
  assert.doesNotMatch(componentSource, /fitPatchImpactCalibration\(tierOnePatchOverviewGames\(games\)/, 'the component does not fit calibration on the selected target patch and leak its outcomes into forecasts');
  assert.doesNotMatch(componentSource, /ROLE LIKELIHOOD ·|PREDICTED MATCHUP RIPPLE \$\{|PROJECTED SYSTEM EXPOSURE \$\{/);
  const css = await readFile(new URL('../App.css', import.meta.url), 'utf8');
  const sharedCss = await readFile(new URL('../index.css', import.meta.url), 'utf8');
  assert.match(css, /--type-body:\s*\.875rem/);
  assert.match(css, /--type-helper:\s*\.8125rem/);
  assert.match(sharedCss, /\.app-main p, \.coach-content p, \.hub-page p \{ font-size: var\(--type-body\);/);
  assert.match(sharedCss, /\.app-header \.brand \{ font-size: var\(--type-label\); \}/);
  assert.match(sharedCss, /\.app-header \.nav-button, \.coach-tab \{ font-size: var\(--type-control\); \}/);
  assert.doesNotMatch(sharedCss, /\.side-switch \{/, 'no side-switch styles remain for the removed coach-header selector');
  assert.match(sharedCss, /\.coach-content table th \{ font-size: var\(--type-table-header\);/);
  assert.match(sharedCss, /\.coach-content table td \{ font-size: var\(--type-table-cell\);/);
  assert.match(sharedCss, /\.coach-content \.patch-overview-projection-values strong \{[^}]*font-variant-numeric: tabular-nums; white-space: nowrap;/);
  assert.match(sharedCss, /\.coach-content \.patch-overview-mover-detail-note \{ display: block; overflow: visible; white-space: normal; overflow-wrap: anywhere;/);
  assert.match(sharedCss, /\.mono, \.font-mono, \.coach-content table td, \.replay-player-stats, \.replay-score-center > strong \{ font-variant-numeric: tabular-nums;/);
  assert.match(css, /\.patch-overview-projection-table-wrap \{[^}]*max-height: 460px; overflow: auto;/, 'projection rows scroll within a ten-row-height viewport');
  assert.match(css, /\.patch-overview-detail-copy \{[^}]*font-variant-numeric: tabular-nums;/, 'role and impact sentences keep numeric values aligned');
  assert.doesNotMatch(zeroGameMarkup, /CHAMPION META|patch-overview-table-section|patch-overview-table-wrap/, 'Champion Meta table is omitted when no games are recorded');
  assert.doesNotMatch(zeroGameMarkup, /NaN|Infinity|undefined/);

  const emptyMarkup = renderTab('patch-overview', { ...baseProps, tab: 'patch-overview', hasTeams: false, insights: null });
  assert.match(emptyMarkup, /0 ELIGIBLE GAMES/);
  assert.doesNotMatch(emptyMarkup, /Select both teams|NaN|Infinity|undefined/);
});

test('Predicted Patch Effects renders through ten target games and hides after the limit', () => {
  const referenceGame = {
    ...makeScoutingGame(1),
    gameId: 'projection-gate-reference',
    seriesId: 'projection-gate-reference-series',
    patch: '16.1',
  };
  const targetGames = (count) => Array.from({ length: count }, (_, index) => ({
    ...makeScoutingGame(index + 1),
    gameId: `projection-gate-target-${index}`,
    seriesId: `projection-gate-target-series-${index}`,
    patch: '16.2',
    event: 'LCK Spring',
    startedAt: `2026-01-${String(index + 4).padStart(2, '0')}T10:00:00Z`,
  }));
  const renderGames = (scoutingGames) => renderTab('patch-overview', {
    ...populatedApproachProps,
    selectedPatch: '16.2',
    insights: {
      ...populatedApproachProps.insights,
      draftTurnIndex: {
        ...populatedApproachProps.insights.draftTurnIndex,
        patchesByRecency: ['16.2', '16.1'],
        scoutingGames: [referenceGame, ...scoutingGames],
      },
    },
  });
  const atLimitMarkup = renderGames(targetGames(10));
  const overLimitMarkup = renderGames(targetGames(11));

  assert.match(atLimitMarkup, /PREDICTED PATCH EFFECTS/);
  assert.match(atLimitMarkup, /PROJECTED · 10G/);
  assert.doesNotMatch(overLimitMarkup, /PREDICTED PATCH EFFECTS/);
  assert.doesNotMatch(atLimitMarkup, /NaN|Infinity|undefined/);
  assert.match(atLimitMarkup, /Evidence tiers are not probabilities/);
  assert.match(atLimitMarkup, /Walk-forward confidence-tier diagnostics/);
  assert.match(atLimitMarkup, /High-tier MAE ordering is not validated yet/);
  assert.match(atLimitMarkup, />Low</);
});

test('Patch Overview role badges use per-game played roles instead of champion catalog flex roles', () => {
  const game = makeScoutingGame(1);
  const markup = renderTab('patch-overview', {
    ...populatedApproachProps,
    selectedPatch: '16.1',
    insights: {
      ...populatedApproachProps.insights,
      draftTurnIndex: { ...populatedApproachProps.insights.draftTurnIndex, scoutingGames: [game] },
      teams: {
        ...populatedApproachProps.insights.teams,
        'blue-grid': { championRoleGamesByGame: { [game.gameId]: { 22: { Top: 1 } } } },
      },
    },
  });
  const championCell = markup.indexOf('<strong title="Shared Priority">');
  assert.ok(championCell >= 0, 'active picked champion is present in the Champion Meta table');
  const row = markup.slice(markup.lastIndexOf('<tr', championCell), markup.indexOf('</tr>', championCell));
  assert.match(row, />TOP<\/b>/, 'verified TOP role remains visible');
  assert.doesNotMatch(row, />MID<\/b>/, 'catalog-only MID role is not displayed');
});

test('Opponent data window uses the patch selected in setup instead of the newest indexed patch', () => {
  const setupPatchProps = {
    ...populatedApproachProps,
    selectedPatch: '16.1',
    insights: {
      ...populatedApproachProps.insights,
      draftTurnIndex: {
        ...populatedApproachProps.insights.draftTurnIndex,
        patchesByRecency: ['16.2', '16.1'],
        scoutingGames: [...populatedApproachProps.insights.draftTurnIndex.scoutingGames, { ...makeScoutingGame(4), patch: '16.2' }],
      },
    },
  };
  const markup = renderTab('opponent', setupPatchProps);

  assert.match(markup, /Setup patch · 26\.01/, 'the default data-window choice names the setup patch using its normalized display label');
  assert.match(markup, /BASED ON 3 DRAFTS/, 'opponent scouting is filtered to the three setup-patch drafts, not the newest-patch draft');
});

test('year subsection carries the filter-bar surface while staying hidden outside year mode', async () => {
  const css = await readFile(new URL('../App.css', import.meta.url), 'utf8');
  const subsectionRule = css.match(/\.scouting-year-subsection \{[^}]*\}/)?.[0] ?? '';
  assert.match(subsectionRule, /border: 1px solid var\(--border\)/, 'subsection border matches the filter bar');
  assert.match(subsectionRule, /border-radius: 4px/, 'subsection corner radius matches the filter bar');
  assert.match(subsectionRule, /background: var\(--surface\)/, 'subsection fill matches the filter bar surface');
  assert.match(subsectionRule, /padding: 9px 11px/, 'subsection padding matches the filter bar');
  assert.match(css, /\.scouting-card-header small \{[^}]*text-overflow: ellipsis/, 'long event-name window labels ellipsize instead of overflowing the header');

  const markup = renderTab('opponent', populatedOpponentProps);
  assert.doesNotMatch(markup, /scouting-year-subsection/, 'subsection container only renders in year mode');
});

test('coach overlay and drawer stay below the visible header', async () => {
  const css = await readFile(new URL('../App.css', import.meta.url), 'utf8');
  // index.css imports App.css and then re-declares the drawer surfaces, so
  // both stylesheets must preserve the header offset.
  const indexCss = await readFile(new URL('../index.css', import.meta.url), 'utf8');
  assert.match(css, /\.app-shell \{ --coach-header-offset: 56px;/, 'desktop offset matches the header height');
  assert.match(css, /\.app-shell \{ --coach-header-offset: 92px;/, 'mobile offset accounts for the wrapped header');
  assert.match(css, /\.coach-overlay \{[^}]*top: var\(--coach-header-offset\);/, 'overlay starts below the header');
  const drawerRule = css.match(/\.coach-drawer \{[^}]*\}/)?.[0] ?? '';
  const indexDrawerRule = indexCss.match(/\.coach-drawer \{[^}]*\}/)?.[0] ?? '';
  assert.match(drawerRule, /position: absolute;/, 'drawer is positioned inside the offset overlay rather than relative to the viewport');
  assert.match(drawerRule, /inset: 0;/, 'drawer fills the overlay without applying its header offset twice');
  assert.match(indexDrawerRule, /position: absolute;/, 'index.css drawer override keeps the drawer inside the overlay');
  assert.match(indexDrawerRule, /inset: 0;/, 'index.css drawer override fills the overlay');
  assert.doesNotMatch(drawerRule, /border-top:/, 'drawer has no top border creating a seam under the header');
  assert.doesNotMatch(indexDrawerRule, /border-top:/, 'index.css drawer override has no top border creating a seam under the header');
  assert.match(css, /\.scouting-heading \.team-mark \{ width: 114px; height: 114px;/, 'briefing team emblem is the previous 76px size increased by 50%');
  assert.match(css, /\.scouting-heading \.team-mark \{[^}]*border: 0;/, 'briefing team emblem has no border frame');
  assert.match(css, /\.scouting-heading \.team-mark \{[^}]*background: transparent/, 'briefing team emblem has no box background');
  assert.match(css, /\.team-mark img \{[^}]*object-fit: contain/, 'team logo keeps its aspect ratio inside the enlarged emblem');
});

test('Opponent TOP PICKS fall back to aggregate championRoleGames cleanly when per-game tallies are absent', () => {
  // populatedApproachProps' red-grid profile supplies championRoleGames but
  // no championRoleGamesByGame: badges/counts/rates must render from the
  // aggregate without NaN or undefined leaks.
  const populated = renderTab('opponent', populatedOpponentProps);
  const topPicksSection = populated.slice(populated.indexOf('TOP PICKS'), populated.indexOf('TOP BANS'));

  assert.match(topPicksSection, />MID<\/small>/, 'aggregate Mid lane renders as the row badge');
  assert.match(topPicksSection, />TOP \/ MID<\/small>/, 'aggregate multi-lane history renders both lanes in All Roles');
  assert.match(topPicksSection, /100\.0%/, 'window rate renders from the brief pick rate');
  assert.match(topPicksSection, /3 picks/, 'window pick count renders alongside the badge');
  assert.doesNotMatch(topPicksSection, /ROLE NOT RECORDED/, 'every rendered cataloged champion resolves a lane at some tier');
  assert.doesNotMatch(topPicksSection, /NaN|undefined/, 'absent per-game tallies never surface as NaN or undefined');

  const trendSection = populated.slice(populated.indexOf('RISING PICK PRIORITY'), populated.indexOf('PRIORITY PICKS'));
  assert.match(trendSection, /DECLINING PICK PRIORITY/, 'falling direction is labeled declining pick priority');
  assert.doesNotMatch(trendSection, /scouting-info/, 'trend headers carry no info-circle button');
  assert.match(trendSection, /RISING PICK PRIORITY[\s\S]*DECLINING PICK PRIORITY/, 'both trend titles carry pick priority wording');
  assert.doesNotMatch(trendSection, /presence/i, 'no presence wording remains in trend labels or tooltips');
  assert.match(trendSection, /Filter rising pick priority by role/, 'rising card carries role filter controls');
  assert.match(trendSection, /Filter declining pick priority by role/, 'declining card carries role filter controls');
  assert.match(trendSection, />BOT<\/button>/, 'trend role tabs use the BOT label');
  assert.match(trendSection, /NO PRIOR PATCH/, 'single-patch fixture header names the missing prior patch instead of a games window');
  assert.match(trendSection, /0 prior-patch · 3 latest-patch drafts/, 'limited notice counts stay anchored to the patches');
  assert.doesNotMatch(trendSection, /EARLIER HALF|RECENT HALF|PRIOR \d+ GAMES/, 'no expanded game-window labels leak into patch mode');
  assert.doesNotMatch(trendSection, /NaN|undefined/);

  const timingSection = populated.slice(populated.indexOf('AVERAGE PICK SLOT'), populated.indexOf('MOST COMMON DUOS'));
  assert.match(timingSection, /1ST PICK/, 'timing axis starts at the team 1st pick');
  assert.match(timingSection, /5TH PICK/, 'timing axis ends at the team 5th pick');
  assert.doesNotMatch(timingSection, /10TH PICK|of 10/, 'no overall-draft-order scale remains in the timing cards');
  assert.match(timingSection, /Filter priority picks by role/, 'priority card carries role filter controls');
  assert.match(timingSection, /Filter saved for last by role/, 'saved-for-last card carries role filter controls');
  assert.match(timingSection, />BOT<\/button>/, 'timing role tabs use the BOT label');
  assert.doesNotMatch(timingSection, /scouting-timing-patch/, 'patch labels stay hidden outside the all-patches window');
  assert.doesNotMatch(timingSection, /NaN|undefined/);
});

test('rank rows #4+ omit inline role labels and bars fill to the displayed rate', () => {
  const game = (n) => ({
    seriesId: `series-${n}`,
    gameId: `game-${n}`,
    gameNumber: 1,
    patch: '16.1',
    event: 'LCK Spring 2026',
    startedAt: `2026-01-0${n}T10:00:00Z`,
    actions: [11, 22, 33, 44].map((championId, i) => ({
      sequenceNumber: i * 2 + 1, teamId: 'red-grid', side: 'red', type: 'pick', championId, pickSlot: i + 1,
    })),
  });
  const markup = renderTab('opponent', {
    ...populatedOpponentProps,
    insights: {
      ...populatedApproachProps.insights,
      draftTurnIndex: { ...populatedApproachProps.insights.draftTurnIndex, scoutingGames: [1, 2, 3, 4].map(game) },
    },
  });
  const listSection = markup.slice(markup.indexOf('scouting-rank-list'), markup.indexOf('</ol>'));

  assert.ok(listSection.length > 0, 'rank list renders beyond the podium');
  assert.doesNotMatch(listSection, /ROLE NOT RECORDED|>\s*(TOP|JUNGLE|MID|BOT|SUPPORT)\s*<\/small>/, 'no inline role labels sit beside the row bars');
  const widths = [...listSection.matchAll(/width:\s*([\d.]+)%/g)].map((match) => Number(match[1]));
  assert.ok(widths.length >= 1, 'rank rows render rate bars');
  assert.ok(widths.every((width) => width >= 0 && width <= 100), 'bar fills stay bounded by the displayed percentage');
  assert.deepEqual(widths, widths.map(() => 100), 'each bar fills exactly its displayed 100% rate (picked in all 4 drafts), not a rescaled maximum');
  const podiumClasses = [...markup.matchAll(/podium-(\d)/g)].map((match) => Number(match[1]));
  assert.deepEqual(podiumClasses.slice(0, 3), [2, 1, 3], 'podium renders #2 left, #1 center, #3 right');
  const podiumNames = [...markup.matchAll(/<strong title="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(podiumNames.slice(0, 3), ['Shared Priority', 'Comfort Threat', 'Flex Priority'], 'tied counts break deterministically by championId so #1 center holds the highest-ranked entry');
  assert.match(listSection, /100\.0%/, 'displayed rate matches the bar fill');
  assert.doesNotMatch(listSection, /NaN|undefined/);

  const backSection = markup.slice(markup.indexOf('MOST COMMON BACK-TO-BACK PICKS'));
  const backRows = backSection.split('<li').slice(1).filter((row) => row.includes('scouting-pair-rate-bar'));
  assert.ok(backRows.length >= 1, 'back-to-back list rows render beyond the featured pair');
  for (const row of backRows) {
    const width = Number(row.match(/width:\s*([\d.]+)%/)?.[1]);
    const displayed = Number(row.match(/(\d+\.\d)%<\/b>/)?.[1]);
    assert.ok(Number.isFinite(width) && width >= 0 && width <= 100, `back-to-back bar width ${width} stays bounded`);
    assert.ok(Number.isFinite(displayed), 'back-to-back row displays a percentage');
    assert.ok(Math.abs(width - displayed) < 0.1, `back-to-back bar fill ${width}% matches displayed ${displayed}%`);
  }
  assert.doesNotMatch(backSection, /NaN|undefined/);
});

test('duo rank rows fill bars to their displayed percentages without rescaling', () => {
  const populated = renderTab('opponent', populatedOpponentProps);
  const duosSection = populated.slice(populated.indexOf('MOST COMMON DUOS'), populated.indexOf('MOST COMMON BACK-TO-BACK PICKS'));
  const rows = duosSection.split('<li').slice(1);

  assert.ok(rows.length >= 1, 'duo list rows render beyond the featured pair');
  for (const row of rows) {
    const width = Number(row.match(/width:\s*([\d.]+)%/)?.[1]);
    const displayed = Number(row.match(/(\d+\.\d)%<\/b>/)?.[1]);
    assert.ok(Number.isFinite(width) && width >= 0 && width <= 100, `bar width ${width} stays bounded`);
    assert.ok(Number.isFinite(displayed), 'row displays a percentage');
    assert.ok(Math.abs(width - displayed) < 0.1, `bar fill ${width}% matches displayed ${displayed}%`);
  }
  assert.doesNotMatch(duosSection, /NaN|undefined/);
});

test('enemy briefing header renders the active five-man roster with portraits and safe fallbacks', () => {
  const markup = renderTab('opponent', {
    ...populatedOpponentProps,
    insights: {
      ...populatedApproachProps.insights,
      rosterIntelligence: {
        teams: {
          'red-grid': {
            continuityBadge: '5/5 active starters · 3 indexed games',
            activeRoster: [
              { playerId: 'p-sup', playerName: 'SupportMain', role: null },
              { playerId: 'p-bot', playerName: 'BotCarry', role: 'Bot' },
              { playerId: 'p-mid', playerName: 'Mid Player', lane: 'MID' },
              { playerId: 'p-jg', playerName: 'Jungler', position: 'jungle' },
              { playerId: 'p-top', playerName: 'TopLaner', role: 'Top', imageUrl: 'https://example.com/top.png' },
            ],
          },
        },
        playersById: {},
      },
    },
  });
  const heading = markup.slice(markup.indexOf('ENEMY SCOUTING BRIEFING'), markup.indexOf('BASED ON'));

  assert.match(heading, /TopLaner/, 'roster renders player names inside the briefing header');
  assert.match(heading, /BotCarry/, 'bot player renders by name');
  assert.match(heading, />TOP</, 'lane labels render in roster order');
  assert.match(heading, />BOT</, 'bottom lane uses the BOT label');
  assert.doesNotMatch(heading, /<img/, 'roster chips render no player portrait images');
  assert.doesNotMatch(heading, /scouting-roster-initials/, 'roster chips render no initials monograms either');
  assert.match(heading, /ROLE UNASSIGNED/, 'unresolved lanes stay explicit instead of guessed');
  const orderedNames = ['TopLaner', 'Jungler', 'Mid Player', 'BotCarry', 'SupportMain'];
  const positions = orderedNames.map((name) => heading.indexOf(name));
  assert.ok(positions.every((position) => position >= 0), 'every roster player renders');
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, 'chips render left-to-right TOP -> JUNGLE -> MID -> BOT -> SUPPORT (unassigned last)');
  assert.doesNotMatch(heading, /NaN|undefined/);
});

test('Opponent TOP PICKS treat an empty per-game tally map as absent and keep aggregate badges', () => {
  const markup = renderTab('opponent', {
    ...populatedOpponentProps,
    insights: {
      ...populatedApproachProps.insights,
      teams: {
        ...populatedApproachProps.insights.teams,
        'red-grid': { ...populatedApproachProps.insights.teams['red-grid'], championRoleGamesByGame: {} },
      },
    },
  });
  const topPicksSection = markup.slice(markup.indexOf('TOP PICKS'), markup.indexOf('TOP BANS'));

  assert.match(topPicksSection, />MID<\/small>/, 'empty per-game map falls back to aggregate lane badges');
  assert.match(topPicksSection, />TOP \/ MID<\/small>/);
  assert.doesNotMatch(topPicksSection, /NaN|undefined/);
  assert.doesNotMatch(topPicksSection, /ROLE NOT RECORDED/, 'an empty map alone never marks every pick unassigned');
});

test('Match Hub context appears in the Coach header and updates with the selected match', () => {
  const first = renderTab('opponent', { contextLabel: 'Regional Playoffs · North vs. South · GAME 1 · PATCH 16.1' });
  const second = renderTab('opponent', { contextLabel: 'Regional Playoffs · North vs. South · GAME 2 · PATCH 16.2' });

  assert.match(first, /GAME 1 · PATCH 16\.1/);
  assert.match(second, /GAME 2 · PATCH 16\.2/);
});

test('Draft Approach shows a concise plain-English briefing and an honest zero-game watch', () => {
  const markup = renderTab('approach');
  assert.match(markup, /Pre-draft summary/);
  assert.match(markup, /Blue Org vs\. Red Org/);
  assert.match(markup, /Blue Side/);
  assert.match(markup, /New-patch watch/);
  assert.match(markup, /Phase 1 ban priority/);
  assert.match(markup, /What stands out/);
  assert.match(markup, /Opponent roster weaknesses &amp; how to punish/);
  assert.match(markup, /Draft game plans/);
  assert.match(markup, /Plan 1|Use first-pick control/);
  assert.doesNotMatch(markup, /<select\b|<input\b|ALL-CAPS · DOT-SEPARATED|PATCH GAP|PROJECTED ITEM\/SYSTEM EXPOSURE/);
  assert.doesNotMatch(markup, /NaN|Infinity|undefined/);
});

test('Draft Approach is side-locked, evidence-grounded, and renders five roles plus three plans', () => {
  const blueMarkup = renderTab('approach', { ...populatedApproachProps, selectedPatch: '16.1' });
  assert.match(blueMarkup, /Blue Side/);
  assert.match(blueMarkup, /Phase 1 ban priority/);
  assert.match(blueMarkup, /Opponent habits and your roster edge/);
  for (const role of ['TOP', 'JUNGLE', 'MID', 'BOT', 'SUPPORT']) assert.match(blueMarkup, new RegExp(`>${role}<`));
  assert.match(blueMarkup, /Use first-pick control/);
  assert.match(blueMarkup, /Pinch a narrow pool and disrupt a duo/);
  assert.match(blueMarkup, /Protect comfort and punish a lane/);
  assert.match(blueMarkup, /B1/);
  assert.doesNotMatch(blueMarkup, /New-patch watch/);
  assert.doesNotMatch(blueMarkup, /<select\b|<input\b|aria-label="Role filter"|Patch cohort scope|Side for this plan/);
  assert.doesNotMatch(blueMarkup, /NaN|Infinity|undefined/);

  const redMarkup = renderTab('approach', {
    ...populatedApproachProps,
    selectedPatch: '16.1',
    state: { ...baseProps.state, userSide: 'red' },
  });
  assert.match(redMarkup, /Selected side: Red Side/);
  assert.match(redMarkup, /R1\/R2/);
  assert.match(redMarkup, /R5/);
  assert.doesNotMatch(redMarkup, /<select\b|<input\b|NaN|undefined/);
});

test('Patch Overview and Draft Approach label counter-nerf matchup ripples as projections', async () => {
  const roleByChampion = { 22: 'Top', 23: 'Top', 24: 'Top', 33: 'Jungle', 34: 'Mid', 35: 'Bot', 36: 'Support', 77: 'Jungle', 78: 'Mid', 79: 'Bot', 80: 'Support' };
  const games = Array.from({ length: 40 }, (_, index) => {
    const bluePicks = index < 10 ? [24, 33, 34, 35, 36] : [22, 33, 34, 35, 36];
    const redPicks = [23, 77, 78, 79, 80];
    let sequenceNumber = 0;
    const actions = [
      ...bluePicks.map((championId, pickSlot) => ({ sequenceNumber: ++sequenceNumber, teamId: 'blue-grid', side: 'blue', type: 'pick', pickSlot: pickSlot + 1, championId })),
      ...redPicks.map((championId, pickSlot) => ({ sequenceNumber: ++sequenceNumber, teamId: 'red-grid', side: 'red', type: 'pick', pickSlot: pickSlot + 1, championId })),
    ];
    return { gameId: `ripple-game-${index}`, seriesId: `ripple-series-${index}`, gameNumber: index + 1, patch: '26.23', event: 'LCK Spring', winnerTeamId: 'red-grid', actions };
  });
  const teamProfiles = Object.fromEntries(['blue-grid', 'red-grid'].map((teamId) => {
    const championRoleGames = {};
    const championRoleGamesByGame = {};
    for (const game of games) {
      const observed = {};
      for (const action of game.actions.filter((entry) => entry.teamId === teamId && entry.type === 'pick')) {
        const role = roleByChampion[action.championId];
        if (!role) continue;
        observed[action.championId] = { [role]: 1 };
        championRoleGames[action.championId] ??= {};
        championRoleGames[action.championId][role] = (championRoleGames[action.championId][role] ?? 0) + 1;
      }
      championRoleGamesByGame[game.gameId] = observed;
    }
    return [teamId, { championRoleGames, championRoleGamesByGame }];
  }));
  const rippleProps = {
    ...populatedApproachProps,
    selectedPatch: '26.24',
    championById: new Map([
      [23, { id: 23, name: 'Counter', key: 'Counter', title: 'Counter', roles: ['Top'], region: 'Other', image: '' }],
      [24, { id: 24, name: 'Countered', key: 'Countered', title: 'Countered', roles: ['Top'], region: 'Other', image: '' }],
    ]),
    insights: {
      ...populatedApproachProps.insights,
      teams: teamProfiles,
      draftTurnIndex: { ...populatedApproachProps.insights.draftTurnIndex, patchesByRecency: ['26.23'], scoutingGames: games },
    },
  };

  const overviewMarkup = renderTab('patch-overview', rippleProps);
  assert.match(overviewMarkup, /class="patch-overview-projection-champion-button"/, 'the 0G projection is available through champion disclosures');
  assert.doesNotMatch(overviewMarkup, /PREDICTED MATCHUP RIPPLE|PROJECTED SYSTEM EXPOSURE/, 'projection causes are not shown under the closed champion row');
  const componentSource = await readFile(new URL('./CoachDrawer.tsx', import.meta.url), 'utf8');
  assert.match(componentSource, /className="patch-overview-detail-copy">\{entry\.proImpactNote\}<\/p>/, 'expanded projection details include the champion-specific natural-language impact summary');
  assert.doesNotMatch(overviewMarkup, /NaN|Infinity|undefined/);

  const approachMarkup = renderTab('approach', rippleProps);
  assert.match(approachMarkup, /New-patch watch/);
  assert.match(approachMarkup, /same-role|matchup edge/i);
  assert.doesNotMatch(approachMarkup, /<select\b|<input\b|PROJECTED MATCHUP RIPPLE|PROJECTED ITEM\/SYSTEM EXPOSURE|NaN|Infinity|undefined/);
});

test('Draft Approach renders deterministic Tier 1-backed plans and ignores lower-tier games', () => {
  const lowerTierGame = {
    ...makeScoutingGame(4),
    seriesId: 'hll-series',
    gameId: 'hll-game',
    event: 'HLL 2026',
    patch: '26.24',
  };
  const liveApproachProps = {
    ...populatedApproachProps,
    insights: {
      ...populatedApproachProps.insights,
      draftTurnIndex: {
        ...populatedApproachProps.insights.draftTurnIndex,
        patchesByRecency: ['26.24'],
        scoutingGames: [...populatedApproachProps.insights.draftTurnIndex.scoutingGames.map((entry) => ({
          ...entry,
          patch: '26.24',
          winnerTeamId: entry.gameNumber === 2 ? 'red-grid' : 'blue-grid',
        })), lowerTierGame],
      },
      patchMetaByChampion: {
        ...populatedApproachProps.insights.patchMetaByChampion,
        activePatch: '26.24',
        patches: ['26.24'],
        patchWindow: 'Patch 26.24',
      },
    },
  };
  const firstRender = renderTab('approach', liveApproachProps);
  const secondRender = renderTab('approach', liveApproachProps);

  assert.equal(firstRender, secondRender);
  assert.match(firstRender, /Pre-draft summary/);
  assert.match(firstRender, /Phase 1 ban priority/);
  assert.match(firstRender, /Three ways to enter the draft/);
  assert.match(firstRender, /Comfort Threat/);
  assert.match(firstRender, /Shared Priority/);
  assert.match(firstRender, /Flex Priority/);
  assert.match(firstRender, /Plan 1/);
  assert.match(firstRender, /Plan 2/);
  assert.match(firstRender, /Plan 3/);
  assert.match(firstRender, /B1/);
  assert.match(firstRender, /uses 3 confirmed indexed professional games/, 'HLL records do not inflate the Coach tab patch sample');
  assert.doesNotMatch(firstRender, /draft-approach-controls|aria-label="Side for this plan"|aria-label="Patch cohort scope"|<select\b|<input\b/);
  assert.doesNotMatch(firstRender, /MUST BAN|EARLY ANCHOR|FLEX WEAPON|GLOBAL PATCH POWER|PATCH GAP|NaN|undefined/);
});

test('Draft Approach adds a concise New-patch Watch only when the selected patch has no games', () => {
  const markup = renderTab('approach', populatedApproachProps);

  assert.match(markup, /New-patch watch/);
  assert.match(markup, /No professional games are indexed on patch/);
  assert.match(markup, /<span class="mono tabular-nums">26\.24<\/span>/);
  assert.match(markup, /26\.01<\/span> is the latest populated patch/);
  assert.doesNotMatch(markup, /Patch cohort scope|Patch gap|DEFAULT ±7pp PRIOR|<select\b|<input\b|NaN|undefined/);
});

test('Draft Approach summary shows index freshness, per-team patch counts, first pick, and Fearless locks', () => {
  const priorGame = {
    index: 0, gameNumber: 1, status: 'complete', firstPickSide: 'blue', phase: 'complete', side: 'blue',
    bans: { blue: [], red: [] },
    picks: { blue: [{ championId: 22, order: 1, slot: 0 }], red: [{ championId: 11, order: 2, slot: 0 }] },
    completedRoleAssignments: { blue: { Top: 22 }, red: { Mid: 11 } },
    fearlessPool: null, history: [], redoStack: [], slotHistory: [], slotRedoStack: [], currentBanIndex: 0, currentPickIndex: 0,
  };
  const currentGame = { ...priorGame, index: 1, gameNumber: 2, status: 'drafting', firstPickSide: 'red', phase: 'ban' };
  const markup = renderTab('approach', {
    ...populatedApproachProps,
    selectedPatch: '26.24',
    state: { ...baseProps.state, gameNumber: 2, firstSide: 'red', fearlessPool: [33, 44] },
    game: currentGame,
    series: [priorGame, currentGame],
  });

  assert.match(markup, /Index updated Jan 1, 2026/, 'summary surfaces the draft-turn index generatedAt date');
  assert.match(markup, /involving Blue Org/, 'summary separates the coached team’s patch games');
  assert.match(markup, /involving Red Org/, 'summary separates the opponent’s patch games');
  assert.match(markup, /Red Side picks first/, 'summary names the actual first-pick side');
  assert.match(markup, /2 champions locked from earlier drafts are out of this game/, 'prior Fearless picks are reported as locked context');
  assert.match(markup, /Roles you set earlier are reflected below/, 'coach summary surfaces the user’s finished-draft role calls');
  assert.match(markup, /Shared Priority \(Top\)/, 'prior role summary names the champion placed on Top');
  assert.match(markup, /Comfort Threat \(Mid\)/, 'prior role summary names the champion placed on Mid');
  assert.doesNotMatch(markup, /NaN|undefined/);
});

test('Review audits selected replay actions, threat stats, and available next-game sequence', () => {
  const scoutingGames = populatedApproachProps.insights.draftTurnIndex.scoutingGames.map((entry, index) => ({
    ...entry,
    seriesId: 'review-series',
    gameNumber: index + 1,
  }));
  const draftActions = getDraftSequence('blue').map(({ side, type }, index) => ({
    sequenceNumber: index + 1,
    type,
    teamId: `${side}-grid`,
    championId: String(200 + index),
    side,
    ...(type === 'pick' ? { pickSlot: Math.floor(index / 2) + 1 } : {}),
  }));
  const gameMetadata = {
    gameNumber: 1,
    winnerTeamId: 'blue-grid',
    checkpoints: {
      at10m: { gameSeconds: 600, goldDiff: -800, blueKills: 3, redKills: 4 },
      at15m: { gameSeconds: 900, goldDiff: 1200, blueKills: 8, redKills: 6 },
    },
    draftActions,
    teams: [
      { id: 'blue-grid', side: 'blue', players: [] },
      { id: 'red-grid', side: 'red', players: [{ id: 'opponent-player', name: 'Opponent Player', role: 'Mid', kills: 4, deaths: 1, assists: 6, netWorth: 14800 }] },
    ],
  };
  const markup = renderTab('review', {
    ...populatedApproachProps,
    insights: {
      ...populatedApproachProps.insights,
      draftTurnIndex: { ...populatedApproachProps.insights.draftTurnIndex, scoutingGames },
    },
    reviewContext: {
      game: { gameId: 'review-game-1', seriesId: 'review-series', gameNumber: 1, finished: true, winnerTeamId: 'blue-grid' },
      gameMetadata,
    },
  });

  assert.match(markup, /DRAFT EXECUTION SCORECARD/);
  assert.match(markup, /KEY THREAT · RECORDED GAME STATS/);
  assert.match(markup, /K\/D\/A 4\/1\/6/);
  assert.match(markup, /NET WORTH 14[\u00a0,]800/);
  assert.match(markup, /NEXT-GAME SERIES EVIDENCE/);
  assert.match(markup, /RECORDED DRAFT SEQUENCE/);
  assert.match(markup, /Blue Org recorded as winner/);
  assert.match(markup, /WIN CONDITION VERIFICATION/);
  assert.match(markup, /Blue Org trailed by 800 gold · kills 3–4 · Blue Org won the game/);
  assert.match(markup, /Blue Org led by 1[,\u00a0]200 gold · kills 8–6 · Blue Org won the game/);
});

test('live draft preview computes pool pruning and Phase-2 alerts without mutating draft state', () => {
  const state = {
    userSide: 'blue',
    side: 'blue',
    phase: 'pick',
    gameNumber: 1,
    firstSide: 'blue',
    bans: { blue: [1], red: [] },
    picks: {
      blue: [{ championId: 2, order: 0, slot: 0 }],
      red: [{ championId: 3, order: 1, slot: 0 }],
    },
    history: Array.from({ length: 12 }, () => ({})),
    redoStack: [],
    slotHistory: [],
    slotRedoStack: [],
    fearlessPool: null,
    currentBanIndex: 5,
    currentPickIndex: 2,
  };
  const before = JSON.stringify(state);
  const preview = buildLiveDraftPreview(state, 9, 20, [
    { banChampionId: 9, banType: 'COMFORT_DENIAL' },
    { banChampionId: 8, banType: 'COUNTER_PROTECTION', pairedTargetChampionId: 9 },
    { banChampionId: 7, banType: 'COUNTER_PROTECTION', pairedTargetChampionId: 42 },
    { banChampionId: 6, banType: 'PATCH_POWER_DENIAL' },
  ]);
  assert.equal(preview.actionType, 'pick');
  assert.equal(preview.side, 'blue');
  assert.equal(preview.availableChampionCount, 16, 'previewed champion leaves the pool without touching the board');
  assert.deepEqual(preview.phaseTwoAlertChampionIds, [8, 6], 'counter-protection for the previewed lock opens; the previewed champion itself is pruned');
  assert.equal(JSON.stringify(state), before, 'preview computation does not mutate draft state');

  const banPreview = buildLiveDraftPreview({ ...state, phase: 'ban' }, 9, 20, []);
  assert.equal(banPreview.actionType, 'ban');
});

test('Live Draft tab renders the preview-mode toggle beside the lock actions', () => {
  const champion = populatedApproachProps.championById.get(11);
  const scenario = {
    recommendation: { champion },
    score: 1.5,
    whyNow: 'Preview fixture reason.',
    tradeoff: 'Preview fixture tradeoff.',
    confidence: 'medium',
    confidenceSampleCount: 3,
    confidenceSampleSource: 'games',
    evidence: [],
    lookaheadLine: [],
    prefix: [],
    opponentReply: [],
  };
  const markup = renderTab('live', {
    ...populatedApproachProps,
    state: {
      userSide: 'blue', side: 'blue', phase: 'ban', gameNumber: 1, firstSide: 'blue',
      history: Array.from({ length: 12 }, () => ({})), redoStack: [], slotHistory: [], slotRedoStack: [],
      bans: { blue: [], red: [] }, picks: { blue: [], red: [] }, fearlessPool: null, currentBanIndex: 0, currentPickIndex: 0,
    },
    game: { gameNumber: 1, status: 'drafting' },
    decision: {
      actionType: 'ban',
      roleNeeded: '',
      roleOptions: [],
      styleOptions: [],
      styleNeeded: '',
      openResponsibilities: [],
      openRoleProbabilities: {},
      openRoleCount: 0,
      candidates: [scenario],
      evidence: [],
      stability: { label: 'steady' },
    },
    scenarios: [scenario],
    canLockRecommendation: true,
  });
  assert.match(markup, /PREVIEW MODE/);
  assert.match(markup, /LOCK IN Comfort Threat/);
  assert.match(markup, /BLUE SIDE/);
  assert.match(markup, /EVIDENCE CONTRIBUTIONS · Comfort Threat \(MID ·/, 'evidence header names the inspected champion, role, and tier');
  assert.match(markup, /Inspect recommendation evidence/);
});

test('Live tab renders Turn-0 opening guidance from the Draft Approach plan before any action is locked', () => {
  const markup = renderTab('live', {
    ...populatedApproachProps,
    state: {
      userSide: 'blue', side: 'blue', phase: 'ban', gameNumber: 1, firstSide: 'blue',
      history: [], redoStack: [], slotHistory: [], slotRedoStack: [],
      bans: { blue: [], red: [] }, picks: { blue: [], red: [] }, fearlessPool: null, currentBanIndex: 0, currentPickIndex: 0,
    },
    game: { gameNumber: 1, status: 'drafting' },
    decision: undefined,
    scenarios: [],
    canLockRecommendation: false,
  });
  assert.match(markup, /TURN 0/);
  assert.match(markup, /OPENING BAN · Comfort Threat/);
  assert.match(markup, /Must Ban Comfort Threat/);
});

test('Live Turn-0 advice excludes champions locked by earlier Fearless drafts', () => {
  const priorGame = {
    index: 0, gameNumber: 1, status: 'complete', firstPickSide: 'blue', phase: 'complete', side: 'blue',
    bans: { blue: [], red: [] },
    picks: { blue: [{ championId: 11, order: 1, slot: 0 }], red: [] },
    fearlessPool: null, history: [], redoStack: [], slotHistory: [], slotRedoStack: [], currentBanIndex: 0, currentPickIndex: 0,
  };
  const currentGame = { ...priorGame, index: 1, gameNumber: 2, status: 'drafting', firstPickSide: 'red', phase: 'setup', picks: { blue: [], red: [] } };
  const markup = renderTab('live', {
    ...populatedApproachProps,
    state: {
      userSide: 'blue', side: 'blue', phase: 'ban', gameNumber: 2, firstSide: 'red',
      history: [], redoStack: [], slotHistory: [], slotRedoStack: [],
      bans: { blue: [], red: [] }, picks: { blue: [], red: [] }, fearlessPool: [22, 33], currentBanIndex: 0, currentPickIndex: 0,
    },
    game: currentGame,
    series: [priorGame, currentGame],
    decision: undefined,
    scenarios: [],
    canLockRecommendation: false,
  });
  assert.doesNotMatch(markup, /OPENING BAN · Comfort Threat/, 'locked champion is not recommended as a ban');
  assert.doesNotMatch(markup, /Must Ban Comfort Threat/);
  assert.match(markup, /No recommendations are available for this position/, 'with the locked comfort removed, no substitute opening call is invented');
});

test('coach drawer renders all five clickable section tabs with the active tab selected', () => {
  const markup = renderTab('approach', { ...populatedApproachProps, onTabChange: () => {} });
  for (const [id, label] of [['opponent', 'OPPONENT'], ['patch-overview', 'PATCH OVERVIEW'], ['approach', 'DRAFT APPROACH'], ['live', 'LIVE DRAFT'], ['review', 'REVIEW']]) {
    assert.match(markup, new RegExp(`id="coach-tab-${id}"[^>]*>${label}</button>`), `${label} tab button renders`);
  }
  assert.match(markup, /coach-tab-approach[^>]*aria-selected="true"/);
  assert.match(markup, /coach-tab-live[^>]*aria-selected="false"/);
  assert.match(markup, /coach-tab-opponent[^>]*aria-selected="false"/);
  assert.doesNotMatch(markup, /coaching-side-switch|aria-label="Coaching side"/, 'side selection lives in setup, not in the coach tab');
});

test('replay component renders ten estimated player markers, fixed six-slot inventories, trinkets, spells, and metric fallbacks', () => {
  const replay = new ReplayBuilder('series-1');
  const sides = ['blue', 'red'];
  const makeTeams = () => sides.map((side) => ({
    id: `${side}-grid`,
    side,
    name: `${side} team`,
    netWorth: side === 'blue' ? 6000 : 5500,
    players: ['Top', 'Jungle', 'Mid', 'Bot', 'Support'].map((role, index) => ({
      id: `${side}-player-${index}`,
      name: `${side} player ${index}`,
      role,
      character: { id: String(index + 1), name: `Champion ${index + 1}` },
      kills: index, deaths: 0, assists: 2, level: 8 + index,
      totalMoneyEarned: 6000 + index * 100, netWorth: 5000 + index * 100,
      totalMinionsKilled: 100 + index, neutralMinionsKilled: index,
      ...(index !== 4 ? { inventory: { items: index === 0 ? [
        { id: 'item-slot-1', name: 'World Atlas', slotIndex: 0, quantity: 2, equipped: 1, stashed: 0 },
        { id: '3340', name: 'Stealth Ward', slot: 6, quantity: 1, equipped: 1, stashed: 0 },
      ] : [] } } : {}),
      summonerSpells: index === 0 ? [{ id: 'flash', name: 'Flash', slot: 'D' }, { id: '14', name: 'Ignite', slot: 'F' }] : [],
    })),
  }));
  for (const seconds of [0, 600]) replay.push({ events: [{ type: 'series-state-updated', seriesState: {
    id: 'series-1', games: [{ id: 'game-1', clock: { currentSeconds: seconds }, teams: makeTeams(), structures: [] }],
  } }] });
  const teams = {
    blue: { teamId: 'blue-grid', name: 'Blue Org', region: 'LCK', players: [] },
    red: { teamId: 'red-grid', name: 'Red Org', region: 'LEC', players: [] },
  };
  const lineup = Object.fromEntries(sides.map((side) => [side, Array.from({ length: 5 }, (_, index) => ({
    championId: index + 1,
    playerId: `${side}-player-${index}`,
    playerName: `${side} player ${index}`,
    role: ['Top', 'Jungle', 'Mid', 'Bot', 'Support'][index],
  }))]));
  const markup = renderToStaticMarkup(React.createElement(ReplayStage, {
    game: { seriesId: 'series-1', gameId: 'game-1', gameNumber: 1, map: 'Summoner Rift', patch: '16.1', startedAt: '', finished: true, winnerTeamId: 'blue-grid', team1Id: 'blue-grid', team1Name: 'Blue Org', team1Side: 'blue', team1Score: 1, team2Id: 'red-grid', team2Name: 'Red Org', team2Side: 'red', team2Score: 0 },
    teams,
    lineup,
    championById: new Map(),
    replayData: { replay, events: [] },
    replayLoading: false,
    onRetryReplay() {},
  }));

  assert.equal((markup.match(/class="replay-map-player replay-map-player-/g) || []).length, 10);
  assert.equal((markup.match(/class="replay-item-slot"/g) || []).length, 60);
  assert.equal((markup.match(/class="replay-trinket-slot"/g) || []).length, 10);
  assert.match(markup, /CS\/JNG/);
  assert.match(markup, /K\/D\/A/);
  assert.match(markup, /aria-label="Summoner spells"/);
  assert.match(markup, /GRID 0 · MATCH-V5 0 · ESTIMATED 10/);
  assert.match(markup, /ESTIMATED · NOT COORDINATE TELEMETRY/);
  assert.match(markup, /INVENTORY NOT OBSERVED/);
});