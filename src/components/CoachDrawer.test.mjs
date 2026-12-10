import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { ReplayBuilder } from '../domain/replay/ReplayBuilder.ts';
import { getDraftSequence } from '../core/draftCore.ts';

let viteServer;
let CoachDrawer;
let ReplayStage;

before(async () => {
  viteServer = await createServer({ server: { middlewareMode: true }, appType: 'custom' });
  ({ CoachDrawer } = await viteServer.ssrLoadModule('/src/components/CoachDrawer.tsx'));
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
        playerChampionPicks: { 'opponent-player': { 11: 7 } },
        playerGameCounts: { 'opponent-player': 9 },
        playerNames: { 'opponent-player': 'Opponent Player' },
      },
      'blue-grid': { matches: 12, championPicks: { 22: 10, 33: 8, 44: 4 } },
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
});

test('Match Hub context appears in the Coach header and updates with the selected match', () => {
  const first = renderTab('opponent', { contextLabel: 'Regional Playoffs · North vs. South · GAME 1 · PATCH 16.1' });
  const second = renderTab('opponent', { contextLabel: 'Regional Playoffs · North vs. South · GAME 2 · PATCH 16.2' });

  assert.match(first, /GAME 1 · PATCH 16\.1/);
  assert.match(second, /GAME 2 · PATCH 16\.2/);
});

test('Draft Approach tab renders the sample-limited forecast and does not fabricate outcome or counter claims', () => {
  const markup = renderTab('approach');
  assert.match(markup, /LIVE DRAFT FORECAST/);
  assert.match(markup, /RECOMMENDED BANS/);
  assert.match(markup, /PRIORITY PICKS &amp; FLEX OPTIONS/);
  assert.match(markup, /DENIALS, COUNTERS &amp; WIN CONDITIONS/);
  assert.match(markup, /Synergy \/ archetype disruption candidates/);
  assert.match(markup, /Key draft risks/);
  assert.match(markup, /Safe blind-pick quality is not measured/);
  assert.match(markup, /No indexed opponent drafts are available/);
  assert.match(markup, /Champion-vs-champion counter evidence is not provided/);
  assert.match(markup, /LIMITED SUPPORT/);
  assert.match(markup, /UNAVAILABLE/);
});

test('Draft Approach renders deterministic profile-backed bans, priority/flex picks, denials, and coverage cues', () => {
  const firstRender = renderTab('approach', populatedApproachProps);
  const secondRender = renderTab('approach', populatedApproachProps);

  assert.equal(firstRender, secondRender);
  assert.match(firstRender, /Recorded Ban/);
  assert.match(firstRender, /Phase 1 ban history includes Recorded Ban/);
  assert.match(firstRender, /Phase 2 ban history includes Late Ban/);
  assert.match(firstRender, /BASED ON 3 DRAFTS · LIMITED SAMPLE/);
  assert.match(firstRender, /Opponent Player/);
  assert.match(firstRender, /Comfort Threat/);
  assert.match(firstRender, /Shared Priority/);
  assert.match(firstRender, /Flex Priority/);
  assert.match(firstRender, /historical signals, not forecasts/);
  assert.match(firstRender, /counter matchups, blind-pick safety, and draft win conditions are not validated/i);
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