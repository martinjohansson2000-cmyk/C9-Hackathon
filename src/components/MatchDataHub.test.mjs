import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { filterGridSeries } from '../services/MatchDataPresentation.ts';

let viteServer;
let MatchDataHub;
let GameLineup;
let OracleGameBreakdown;
let OracleReplayUnavailable;

before(async () => {
  viteServer = await createServer({ server: { middlewareMode: true }, appType: 'custom' });
  ({ MatchDataHub, GameLineup, OracleGameBreakdown, OracleReplayUnavailable } = await viteServer.ssrLoadModule('/src/components/MatchDataHub.tsx'));
});

after(async () => {
  await viteServer?.close();
});

const draftState = {
  gameNumber: 1,
  phase: 'setup',
  side: 'blue',
  userSide: 'blue',
  firstSide: 'blue',
  bans: { blue: [], red: [] },
  picks: { blue: [], red: [] },
  fearlessPool: null,
  history: [],
  redoStack: [],
  slotHistory: [],
  slotRedoStack: [],
  currentBanIndex: 0,
  currentPickIndex: 0,
};

const series = [
  { seriesId: 'series-alpha', teams: 'Alpha vs. Beta', event: 'LCK Spring', stage: 'Playoffs', scheduledStart: '2026-06-01T09:00:00Z' },
  { seriesId: 'series-gamma', teams: 'Gamma vs. Delta', event: 'LEC Summer', stage: 'Groups', scheduledStart: '2026-06-02T09:00:00Z' },
];

const games = [
  {
    seriesId: 'series-alpha', gameId: 'game-alpha-1', gameNumber: 1, patch: '16.24',
    startedAt: '2026-06-01T10:00:00Z', finished: true, winnerTeamId: 'team-alpha',
    team1Id: 'team-alpha', team1Name: 'Alpha', team1Side: 'blue',
    team2Id: 'team-beta', team2Name: 'Beta', team2Side: 'red',
  },
  {
    seriesId: 'series-gamma', gameId: 'game-gamma-1', gameNumber: 1, patch: '16.24',
    startedAt: '2026-06-02T10:00:00Z', finished: true, winnerTeamId: 'team-gamma',
    team1Id: 'team-gamma', team1Name: 'Gamma', team1Side: 'blue',
    team2Id: 'team-delta', team2Name: 'Delta', team2Side: 'red',
  },
];

function renderHub(overrides = {}) {
  return renderToStaticMarkup(React.createElement(MatchDataHub, {
    series,
    games,
    champions: [],
    draftState,
    insights: null,
    loading: false,
    macroGames: [],
    ...overrides,
  }));
}

test('Match Data Hub browses pro series with per-series game counts and clean prompts', () => {
  const markup = renderHub();

  assert.match(markup, /Match Data Hub/);
  assert.match(markup, /aria-label="Filter by year"/);
  assert.match(markup, /aria-label="Filter by region"/);
  assert.match(markup, /<option value="Korea">Korea<\/option>/);
  assert.match(markup, /aria-label="Filter by event"/);
  assert.match(markup, /aria-label="Filter by patch"/);
  assert.match(markup, /aria-label="Filter by tier"/);
  assert.match(markup, /<option value="all"(?: selected="")?>All tiers<\/option>/);
  assert.match(markup, /<option value="tier1">Tier 1<\/option>/);
  assert.match(markup, /<option value="tier2_plus">Tier 2\+<\/option>/);
  assert.match(markup, /aria-label="Sort series"/);
  assert.match(markup, /<option value="2026">2026<\/option>/);
  assert.match(markup, /Alpha vs\. Beta/);
  assert.match(markup, /Gamma vs\. Delta/);
  assert.match(markup, /2 \/ 2/, 'pane header reports the filtered/total series count');
  assert.match(markup, /2 GAMES/, 'pane header reports the game count for the visible series');
  assert.match(markup, /Select a series to view its recorded games/, 'games pane prompts before a selection');
  assert.match(markup, /Select a game to inspect its recorded roster and available game details/, 'details pane prompts before a selection');
  assert.doesNotMatch(markup, /NaN|undefined/);
});

test('Match Data Hub keeps HLL games available and labels both tiers', () => {
  const tierSeries = [
    { seriesId: 'tier1', teams: 'Alpha vs Beta', event: 'LCK Spring 2026', stage: 'Groups', scheduledStart: '2026-06-01T09:00:00Z' },
    { seriesId: 'tier2', teams: 'Phantasma vs Valerion', event: 'HLL 2026', stage: 'Spring', scheduledStart: '2026-06-02T09:00:00Z' },
  ];
  const tierGames = [
    { ...games[0], seriesId: 'tier1', gameId: 'tier1-game-1' },
    { ...games[1], seriesId: 'tier2', gameId: 'tier2-game-1' },
    { ...games[1], seriesId: 'tier2', gameId: 'tier2-game-2', gameNumber: 2 },
  ];
  const markup = renderHub({ series: tierSeries, games: tierGames });

  assert.match(markup, /TIER 1/);
  assert.match(markup, /TIER 2\+/);
  assert.match(markup, /Phantasma vs Valerion/);
  assert.match(markup, /3 GAMES/, 'all indexed games remain available under All tiers');
  assert.doesNotMatch(markup, /NaN|undefined/);
});

test('GameLineup renders imported OE picks, normalized roles, unmapped names, and bans without fake pick order', () => {
  const championById = new Map([[99, { id: 99, name: 'Test Champion', title: '', roles: ['Bot'], region: '', image: 'test.png' }]]);
  const markup = renderToStaticMarkup(React.createElement(GameLineup, {
    lineup: {
      blue: [
        { championId: 99, playerId: 'oe-p1', playerName: 'Carry Player', role: 'Bot' },
        { championId: -12345, championName: 'Graves', playerId: 'oe-p2', playerName: 'Jungle Player', role: 'Jungle' },
      ],
      red: [],
    },
    side: 'blue',
    championById,
    team: { teamId: 'oe-blue', name: 'Blue Team', region: 'LCK', players: [] },
    draftActions: [
      { sequenceNumber: 1, type: 'ban', side: 'blue', championId: -999, championName: 'Missing Ban' },
      { sequenceNumber: 2, type: 'pick', side: 'blue', championId: 99, pickSlot: 1 },
    ],
    importedOrder: true,
    itemBuildsByChampion: new Map([[99, { itemNames: ['Rabadon’s Deathcap', 'Void Staff'], source: 'leaguepedia-cargo' }]]),
  }));

  assert.match(markup, /Test Champion/);
  assert.match(markup, /Leaguepedia items · Rabadon’s Deathcap, Void Staff/);
  assert.match(markup, /Carry Player/);
  assert.match(markup, /Graves/, 'unmapped legacy champion renders by recorded name');
  assert.match(markup, /Jungle Player/);
  assert.match(markup, />Bot</, 'ADC-derived lane displays as BOT-family role text');
  assert.match(markup, /Missing Ban/, 'unmapped ban renders by name');
  assert.doesNotMatch(markup, /PICK 1/, 'no fake sequential pick label for reconstructed order');
  assert.doesNotMatch(markup, /NaN|undefined/);
});

test('Match Data Hub deduplicates participant rows and keeps archive champion and IGN text readable', async () => {
  const longChampion = '2014 Archive Champion With A Long Name';
  const longIgn = '2014 Archive Player Handle';
  const markup = renderToStaticMarkup(React.createElement(React.Fragment, null,
    React.createElement(GameLineup, {
      lineup: {
        blue: [
          { championId: -14001, championName: longChampion, playerId: 'player-2014', playerName: longIgn, role: 'ADC' },
          { championId: -14002, championName: 'Duplicate shifted champion', playerId: 'player-2014', playerName: longIgn, role: 'Bot' },
        ],
        red: [],
      },
      side: 'blue',
      championById: new Map(),
      team: { teamId: 'oe-blue', name: '2014 Archive Team', region: '', players: [] },
      importedOrder: true,
    }),
    React.createElement(GameLineup, {
      lineup: {
        blue: [],
        red: [{ championId: -2025, championName: '2025 Champion', playerId: 'player-2025', playerName: '2025 Player IGN', role: 'MID' }],
      },
      side: 'red',
      championById: new Map(),
      team: { teamId: 'grid-red', name: '2025 Grid Team', region: '', players: [] },
    }),
  ));

  assert.equal((markup.match(/2014 Archive Champion With A Long Name/g) ?? []).length, 1);
  assert.equal((markup.match(/2014 Archive Player Handle/g) ?? []).length, 1);
  assert.doesNotMatch(markup, /Duplicate shifted champion/);
  assert.match(markup, /2025 Champion/);
  assert.match(markup, /2025 Player IGN/);
  assert.match(markup, />Bot</, 'ADC is normalized to the canonical Bot lane');
  assert.doesNotMatch(markup, /NaN|undefined/);

  const css = await readFile(new URL('../App.css', import.meta.url), 'utf8');
  for (const selector of ['.hub-lineup-pick .hub-lineup-champion', '.hub-lineup-pick .hub-lineup-player']) {
    const rule = css.match(new RegExp(`${selector.replaceAll('.', '\\.')} \\{[^}]*\\}`))?.[0] ?? '';
    assert.match(rule, /white-space: normal/, `${selector} wraps instead of collapsing to a narrow ellipsis`);
    assert.match(rule, /overflow-wrap: anywhere/);
    assert.doesNotMatch(rule, /text-overflow: ellipsis/);
  }
});

test('Oracle game breakdown renders recorded player stats, objectives, BOT normalization, and honest missing values', () => {
  const teams = {
    blue: { teamId: 'oe-blue', name: 'Blue Team', region: 'LCK', players: [] },
    red: { teamId: 'oe-red', name: 'Red Team', region: 'LCK', players: [] },
  };
  const lineup = {
    blue: [{ championId: 99, playerId: 'oe-blue-player', playerName: 'Blue Carry', role: 'Bot' }],
    red: [{ championId: -123, championName: 'Unknown Legacy Pick', playerId: 'oe-red-player', playerName: 'Red Mid', role: 'Mid' }],
  };
  const stats = {
    durationSec: 1865,
    goldDiff10: 1234,
    goldDiff15: 2234,
    teamGoldDiff10BySide: { blue: 1234, red: -1234 },
    teamGoldDiff15BySide: { blue: 2234, red: -2234 },
    firstBloodSide: 'blue',
    firstDragonSide: 'red',
    firstTowerSide: null,
    firstBaronSide: 'blue',
    firstHeraldSide: null,
    objectives: [
      { key: 'towers', label: 'Towers', blue: 8, red: 4 },
      { key: 'dragons', label: 'Dragons', blue: 3, red: 2 },
      { key: 'barons', label: 'Barons', blue: 1, red: 0 },
      { key: 'heralds', label: 'Heralds', blue: 1, red: null },
      { key: 'grubs', label: 'Void grubs', blue: 6, red: 3 },
    ],
    teams: {
      blue: { kills: 20, deaths: 12, opponentDragons: 2, elementalDrakes: 2, elders: 0, turretPlates: 40, opponentGrubs: 3, opponentHeralds: 0, opponentBarons: 0, opponentTowers: 4, opponentInhibitors: 1 },
      red: { kills: 12, deaths: 20, opponentDragons: 3, elementalDrakes: 1, elders: 0, turretPlates: 35, opponentGrubs: 6, opponentHeralds: 1, opponentBarons: 1, opponentTowers: 8, opponentInhibitors: 2 },
    },
    players: [
      { playerId: 'oe-blue-player', side: 'blue', role: 'ADC', kills: 7, deaths: 1, assists: 9, gold: 15000, cs: 280, damage: 35000, vision: 42, goldDiff10: 400, goldDiff15: 800, wardsPlaced: 9, wardsKilled: 5, controlWardsBought: 4 },
      { playerId: 'oe-blue-player', side: 'blue', role: 'ADC', kills: 7, deaths: 1, assists: 9, gold: 15000, cs: 280, damage: 35000, vision: 42, goldDiff10: 400, goldDiff15: 800, wardsPlaced: 9, wardsKilled: 5, controlWardsBought: 4 },
      { playerId: 'oe-red-player', side: 'red', role: 'Middle', kills: 3, deaths: 4, assists: 5, gold: 12000, cs: 240, damage: null, vision: 30, goldDiff10: null, goldDiff15: -200, wardsPlaced: 7, wardsKilled: 3, controlWardsBought: 2 },
    ],
  };
  const championById = new Map([[99, { id: 99, name: 'Test Champion', title: '', roles: ['Bot'], region: '', image: 'test.png' }]]);
  const markup = renderToStaticMarkup(React.createElement(OracleGameBreakdown, { stats, lineup, teams, championById }));

  assert.match(markup, /31:05/, 'duration renders as mm:ss');
  assert.match(markup, /Gold difference @10/);
  assert.match(markup, /K \/ D \/ A/);
  assert.match(markup, /Blue Carry/);
  assert.match(markup, /Test Champion/);
  assert.match(markup, />BOT</, 'ADC is rendered as the canonical BOT role');
  assert.match(markup, /7 \/ 1 \/ 9/);
  assert.match(markup, /35,000/);
  assert.match(markup, /Wards P \/ K \/ control/);
  assert.match(markup, /Void grubs/);
  assert.match(markup, /Elemental drakes/);
  assert.match(markup, /Elder dragons/);
  assert.match(markup, /Turret plates/);
  assert.match(markup, /First Baron: <strong>Blue Team/);
  assert.match(markup, /First Herald: <strong>—/);
  assert.match(markup, /Replay|not recorded|—/, 'unavailable numbers use an em dash rather than a fabricated zero');
  assert.equal((markup.match(/>7 \/ 1 \/ 9<\/td>/g) ?? []).length, 1, 'duplicate Oracle stat rows for one player render only once');
  assert.doesNotMatch(markup, /NaN|undefined/);
});

test('Oracle replay fallback states that timestamped events are not present in the CSV', () => {
  const teams = {
    blue: { teamId: 'oe-blue', name: 'Blue Team', region: 'LCK', players: [] },
    red: { teamId: 'oe-red', name: 'Red Team', region: 'LCK', players: [] },
  };
  const markup = renderToStaticMarkup(React.createElement(OracleReplayUnavailable, { gameNumber: 2, teams }));
  assert.match(markup, /Replay timeline — Oracle’s Elixir CSV records final game statistics, not timestamped replay events/);
  assert.match(markup, /NO TIMELINE/);
  assert.doesNotMatch(markup, /NaN|undefined/);
});

test('Match Data Hub filtering matches teams, events, and patches', () => {
  const gamesBySeries = new Map([
    ['series-alpha', [games[0]]],
    ['series-gamma', [games[1]]],
  ]);

  assert.deepEqual(filterGridSeries(series, gamesBySeries, 'alpha').map((item) => item.seriesId), ['series-alpha']);
  assert.deepEqual(filterGridSeries(series, gamesBySeries, 'LEC').map((item) => item.seriesId), ['series-gamma']);
  assert.deepEqual(filterGridSeries(series, gamesBySeries, '16.24').map((item) => item.seriesId), ['series-gamma', 'series-alpha'], 'results sort newest scheduled start first');
  assert.deepEqual(filterGridSeries(series, gamesBySeries, 'no-such-team'), []);
  assert.deepEqual(filterGridSeries(series, gamesBySeries, '').map((item) => item.seriesId), ['series-gamma', 'series-alpha']);
});

test('Match Data Hub renders clean loading and empty states', () => {
  const loading = renderHub({ loading: true });
  assert.match(loading, /LOADING GRID DATA/);

  const empty = renderHub({ series: [], games: [] });
  assert.match(empty, /NO GRID MATCH DATA/);
  assert.match(empty, /No series metadata is available/);
  assert.doesNotMatch(empty, /NaN|undefined/);
});
