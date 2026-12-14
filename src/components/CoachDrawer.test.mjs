import assert from 'node:assert/strict';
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

test('Opponent tab keeps the existing eight scouting cards, side/window filters, and honest missing-index state', () => {
  const markup = renderTab('opponent');
  const opponentTab = markup.indexOf('>OPPONENT</button>');
  const approachTab = markup.indexOf('>DRAFT APPROACH</button>');
  assert.ok(opponentTab >= 0 && approachTab > opponentTab, 'Opponent remains the first tab before Draft Approach');
  for (const label of [
    'TOP PICKS', 'TOP BANS', 'RISING', 'FALLING', 'PRIORITY PICKS', 'SAVED FOR LAST', 'MOST COMMON DUOS', 'MOST COMMON BACK-TO-BACK PICKS',
  ]) assert.match(markup, new RegExp(label));
  assert.match(markup, /Filter scouting by map side/);
  assert.match(markup, /DATA WINDOW/);
  assert.match(markup, /draft.turn.index/i);

  const populated = renderTab('opponent', populatedApproachProps);
  const topPicksSection = populated.slice(populated.indexOf('TOP PICKS'), populated.indexOf('TOP BANS'));
  assert.match(topPicksSection, /Filter top picks by role/);
  assert.match(topPicksSection, />ADC\/BOT<\/button>/);
  assert.match(topPicksSection, />MID<\/small>/, 'TOP PICKS rows carry resolved role tags');
  assert.match(topPicksSection, />TOP<\/small>/);
});

test('Match Hub context appears in the Coach header and updates with the selected match', () => {
  const first = renderTab('opponent', { contextLabel: 'Regional Playoffs · North vs. South · GAME 1 · PATCH 16.1' });
  const second = renderTab('opponent', { contextLabel: 'Regional Playoffs · North vs. South · GAME 2 · PATCH 16.2' });

  assert.match(first, /GAME 1 · PATCH 16\.1/);
  assert.match(second, /GAME 2 · PATCH 16\.2/);
});

test('Draft Approach tab leads with team-named actions and avoids unsupported outcome or counter claims', () => {
  const markup = renderTab('approach');
  assert.match(markup, /KEY THREAT · Red Org/);
  assert.match(markup, /GLOBAL PATCH POWER/);
  assert.match(markup, /WHO TO BAN · AND WHY/);
  assert.match(markup, /WHO TO LOCK &amp; FLEX · Blue Org/);
  assert.match(markup, /WIN CONDITION · Blue Org/);
  assert.match(markup, /VIEW UNDERLYING MATCH STATS/);
  assert.match(markup, /OPPONENT DRAFT TENDENCIES · Red Org/);
  assert.match(markup, /PRIORITY PICKS &amp; FLEX OPTIONS/);
  assert.match(markup, /Most common opponent duos/);
  assert.match(markup, /Key draft risks/);
  assert.doesNotMatch(markup, /catalog roles describe flexibility|consider this pool-denial option only when it fits|not probabilities, causal ban effects/i);
  assert.doesNotMatch(markup, /safe blind-pick quality is not measured|does not estimate the effect of banning/i);
  assert.match(markup, /LIMITED SUPPORT/);
  assert.match(markup, /UNAVAILABLE/);
});

test('Draft Approach renders deterministic profile-backed bans, priority/flex picks, denials, and coverage cues', () => {
  const firstRender = renderTab('approach', populatedApproachProps);
  const secondRender = renderTab('approach', populatedApproachProps);

  assert.equal(firstRender, secondRender);
  assert.match(firstRender, /Patch Power Pick/);
  assert.match(firstRender, /Recorded Ban/);
  assert.match(firstRender, /Phase 1 ban history includes Recorded Ban/);
  assert.match(firstRender, /Phase 2 ban history includes Late Ban/);
  assert.match(firstRender, /BASED ON 3 DRAFTS · LIMITED SAMPLE/);
  assert.match(firstRender, /Opponent Player/);
  assert.match(firstRender, /Comfort Threat/);
  assert.match(firstRender, /Shared Priority/);
  assert.match(firstRender, /Flex Priority/);
  assert.match(firstRender, /BAN #1/);
  assert.match(firstRender, /Blue Org should flex Shared Priority across Top \/ Mid/);
  assert.match(firstRender, /Blue Org should flex Flex Priority across Top \/ Jungle/);
  assert.match(firstRender, /Key Threat: Opponent Player/);
  assert.match(firstRender, /Red Org: 3 DRAFTS/);
  assert.match(firstRender, /MUST BAN/);
  assert.match(firstRender, /Must Ban Comfort Threat — Blue Org has no proven answer in Mid/);
  assert.match(firstRender, /Blue Side/);
  assert.match(firstRender, /Red Side/);
  assert.match(firstRender, /Current Patch \(3 games\)/);
  assert.match(firstRender, /Last 2 Patches \(3 games\)/);
  assert.match(firstRender, /All Indexed \(3 games\)/);
  assert.match(firstRender, /EARLY ANCHOR · B1 · #1/);
  assert.match(firstRender, /LIVE PATCH 26\.24 · COHORT 26\.1 · EARLIER/, 'patch badge shows the live target beside the cohort patch');
  assert.doesNotMatch(firstRender, /aria-label="Role filter"/, 'role filter strip stays out of the Draft Approach header');
  assert.match(firstRender, /FLEX WEAPON · B2\/B3 · #2/);
  assert.doesNotMatch(firstRender, /catalog roles describe flexibility|consider this pool-denial option only when it fits|not probabilities, causal ban effects/i);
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

test('coach drawer renders all four clickable section tabs with the active tab selected', () => {
  const markup = renderTab('approach', { ...populatedApproachProps, onTabChange: () => {} });
  for (const [id, label] of [['opponent', 'OPPONENT'], ['approach', 'DRAFT APPROACH'], ['live', 'LIVE DRAFT'], ['review', 'REVIEW']]) {
    assert.match(markup, new RegExp(`id="coach-tab-${id}"[^>]*>${label}</button>`), `${label} tab button renders`);
  }
  assert.match(markup, /coach-tab-approach[^>]*aria-selected="true"/);
  assert.match(markup, /coach-tab-live[^>]*aria-selected="false"/);
  assert.match(markup, /coach-tab-opponent[^>]*aria-selected="false"/);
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