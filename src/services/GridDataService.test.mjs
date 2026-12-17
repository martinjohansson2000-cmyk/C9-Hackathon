import assert from 'node:assert/strict';
import test from 'node:test';
import { GridDataService } from './GridDataService.ts';
import { getDraftSequence } from '../core/draftCore.ts';

const champions = [{
  id: 99,
  name: 'Test Champion',
  title: 'The test champion',
  roles: ['Mid'],
  region: 'Runeterra',
  image: 'test.png',
  gridId: 'grid-champion',
}];

const fixtures = {
  'series.csv': 'title,series_id,event,stage,scheduled_start,teams,file\nlol,series-1,Test Event,Final,2026-01-01T10:00:00Z,Team One;Team Two,series.csv',
  'games.csv': '\uFEFFtitle,series_id,game_id,riot_match_id,game_number,map,patch,started_at,finished,winner_team_id,team1_id,team1_name,team1_side,team1_score,team2_id,team2_name,team2_side,team2_score\nlol,series-1,game-1,KR_123,1,Summoner Rift,16.23,2026-01-01T10:00:00Z,True,team-1,team-1,Team One,blue,1,team-2,Team Two,red,0',
  'teams.csv': 'title,team_id,name,other_names,series_count,events,first_seen,last_seen\nlol,team-1,Team One,,1,Test Event,2026-01-01,2026-01-01',
  'rosters.csv': 'title,series_id,game_id,game_number,team_id,team_name,side,player_id,player_name,character_id,character_name,participation_status,role\nlol,series-1,game-1,1,team-1,Team One,blue,player-1,Player One,grid-champion,Test Champion,active,Top',
  'draft-turn-index.json': JSON.stringify({
    version: 4,
    generatedAt: '2026-01-01T10:00:00Z',
    completedGames: 1,
    indexedGames: 1,
    turns: {},
    patchesByRecency: ['16.23'],
    objectiveGames: [{
      gameId: 'game-1',
      winnerTeamId: 'team-1',
      team1Id: 'team-1',
      team1Side: 'blue',
      team2Id: 'team-2',
      team2Side: 'red',
      weight: 1,
      objectives: [{ kind: 'dragon', teamId: 'team-1', atSeconds: 360 }],
    }],
    scoutingGames: [],
  }),
};

test('configured professional team names remain available when optional GRID teams metadata is absent', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('', { status: 404 });
  try {
    const service = new GridDataService();
    await service.loadMetadata(champions);
    const teams = service.getTeams();

    assert.ok(teams.some(({ name, region }) => name === 'T1' && region === 'Korea · LCK'));
    assert.ok(teams.some(({ name }) => name === 'Gen.G Esports'));
    assert.ok(teams.some(({ name }) => name === 'G2 Esports'));
    assert.ok(teams.every((team) => !('players' in team)));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('GRID game lineups preserve champion IDs, actual player tags, and lane labels', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const file = Object.keys(fixtures).find((name) => String(input).endsWith(name));
    return file ? new Response(fixtures[file], { status: 200 }) : new Response('', { status: 404 });
  };

  try {
    const service = new GridDataService();
    await service.loadMetadata(champions);
    assert.equal(service.getGames()[0].riotMatchId, 'KR_123');
    const lineup = await service.getDraftLineup('series-1', 1);

    assert.deepEqual(lineup.blue[0], { championId: 99, playerId: 'player-1', playerName: 'Player One', role: 'Top' });
    assert.deepEqual(lineup.red, []);
    assert.deepEqual(await service.getDraftPicks('series-1', 1), { blue: [99], red: [] });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('GRID roster ingestion removes duplicate participant picks even when a duplicate row has shifted champion fields', async () => {
  const originalFetch = globalThis.fetch;
  const data = {
    ...fixtures,
    'rosters.csv': [
      'title,series_id,game_id,game_number,team_id,team_name,side,player_id,player_name,character_id,character_name,participation_status,role',
      'lol,series-1,game-1,1,team-1,Team One,blue,player-1,Player One,grid-champion,Test Champion,active,Top',
      'lol,series-1,game-1,1,team-1,Team One,blue,player-1,Player One,unknown-champion,Wrong Shifted Champion,active,Top',
    ].join('\n'),
  };
  globalThis.fetch = async (input) => {
    const file = Object.keys(data).find((name) => String(input).endsWith(`/${name}`));
    return file ? new Response(data[file], { status: 200 }) : new Response('', { status: 404 });
  };

  try {
    const service = new GridDataService();
    await service.loadMetadata(champions);
    const lineup = await service.getDraftLineup('series-1', 1);
    assert.equal(lineup.blue.length, 1);
    assert.equal(lineup.blue[0].playerId, 'player-1');
    assert.equal(lineup.blue[0].championId, 99, 'the first catalog-resolved champion remains authoritative');
    assert.equal(lineup.blue[0].role, 'Top');
    assert.doesNotMatch(JSON.stringify(lineup), /NaN|undefined/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('GRID game lineups exclude explicitly inactive roster rows', async () => {
  const originalFetch = globalThis.fetch;
  const data = {
    ...fixtures,
    'rosters.csv': [
      'title,series_id,game_id,game_number,team_id,team_name,side,player_id,player_name,character_id,character_name,participation_status,role',
      'lol,series-1,game-1,1,team-1,Team One,blue,player-1,Player One,grid-champion,Test Champion,active,Top',
      'lol,series-1,game-1,1,team-1,Team One,blue,player-sub,Substitute,grid-champion,Test Champion,inactive,Top',
    ].join('\n'),
  };
  globalThis.fetch = async (input) => {
    const file = Object.keys(data).find((name) => String(input).endsWith(`/${name}`));
    return file ? new Response(data[file], { status: 200 }) : new Response('', { status: 404 });
  };

  try {
    const service = new GridDataService();
    await service.loadMetadata(champions);
    const lineup = await service.getDraftLineup('series-1', 1);
    assert.deepEqual(lineup.blue.map(({ playerId }) => playerId), ['player-1'], 'the inactive substitute never enters the recorded lineup');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('GRID placeholder sessions are removed before hub, lineup, player, and patch indexes are assembled', async () => {
  const originalFetch = globalThis.fetch;
  const scoutingGame = (gameId, gameNumber, startedAt) => {
    let pickSlot = 0;
    return {
      seriesId: 'series-1', gameId, gameNumber, patch: '16.23', startedAt, winnerTeamId: 'team-1', hasExactPickOrder: true,
      actions: getDraftSequence('blue').map(({ side, type }, index) => ({
        sequenceNumber: index + 1,
        teamId: side === 'blue' ? 'team-1' : 'team-2',
        side,
        type,
        championId: 200 + index,
        ...(type === 'pick' ? { pickSlot: ++pickSlot } : {}),
      })),
    };
  };
  const rosterHeader = fixtures['rosters.csv'].split('\n')[0];
  const gameHeader = fixtures['games.csv'].split('\n')[0];
  const data = {
    ...fixtures,
    'games.csv': [gameHeader, fixtures['games.csv'].split('\n')[1],
      'lol,series-1,game-2,KR_124,2,Summoner Rift,16.23,2026-01-02T10:00:00Z,True,team-1,team-1,Team One,blue,1,team-2,Team Two,red,0'].join('\n'),
    'rosters.csv': [rosterHeader,
      'lol,series-1,game-1,1,team-1,Team One,blue,test-player,LECTest1,grid-champion,Test Champion,active,Top',
      'lol,series-1,game-2,2,team-1,Team One,blue,player-clean, Player One ,grid-champion,Test Champion,active,Mid',
      'lol,series-1,game-2,2,team-1,,blue,missing-team-name,Inactive Row,grid-champion,Test Champion,inactive,Top',
      'lol,series-1,game-2,2,team-2,Team Two,red,player-red,Red Player,grid-champion,Test Champion,active,Top'].join('\n'),
    'draft-turn-index.json': JSON.stringify({
      ...JSON.parse(fixtures['draft-turn-index.json']),
      scoutingGames: [
        scoutingGame('game-1', 1, '2026-01-01T10:00:00Z'),
        scoutingGame('game-2', 2, '2026-01-02T10:00:00Z'),
      ],
    }),
  };
  globalThis.fetch = async (input) => {
    const file = Object.keys(data).find((name) => String(input).endsWith(`/${name}`));
    return file ? new Response(data[file], { status: 200 }) : new Response('', { status: 404 });
  };

  try {
    const service = new GridDataService();
    await service.loadMetadata(champions);
    assert.deepEqual(service.getGames().map(({ gameId }) => gameId), ['game-2']);
    assert.deepEqual((await service.getDraftLineup('series-1', 1)).blue, []);
    assert.equal((await service.getDraftLineup('series-1', 2)).blue[0].playerName, 'Player One');
    assert.deepEqual((await service.getLatestRoster('team-1')).map(({ name }) => name), ['Player One']);

    const insights = await service.getDraftInsights(champions);
    assert.deepEqual(insights.draftTurnIndex.scoutingGames.map(({ gameId }) => gameId), ['game-2']);
    assert.equal(insights.patchMetaByChampion.patchGamesTotal, 1);
    assert.equal(insights.rosterIntelligence.playersById['test-player'], undefined);
    assert.equal(insights.rosterIntelligence.playersById['player-clean'].playerName, 'Player One');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('GRID replay bundles load by matching series and game identity, with missing bundles treated as unavailable', async () => {
  const originalFetch = globalThis.fetch;
  const bundle = {
    version: 1,
    seriesId: 'series-1',
    gameId: 'game-1',
    source: 'grid-series-state',
    sources: ['grid-series-state', 'grid-file-download'],
    envelopes: [{ occurredAt: '2026-01-01T10:00:00Z', events: [{ type: 'update', seriesState: {
      id: 'series-1',
      games: [{ id: 'game-1', clock: { currentSeconds: 600 }, teams: [{ id: 'team-1', side: 'blue', netWorth: 1000 }] }],
    } }] }],
    events: [],
    matchV5Timeline: {
      matchId: 'KR_123',
      positions: [{ participantId: 1, playerId: 'player-1', teamId: 'team-1', side: 'blue', gameSeconds: 30, x: 7435, y: 7490, xPct: 50, yPct: 50, source: 'match-v5' }],
      eventPositions: [],
    },
    gameMetadata: {
      gameNumber: 1,
      winnerTeamId: 'team-1',
      draftActions: [{ sequenceNumber: 1, type: 'pick', teamId: 'team-1', championId: '99', side: 'blue', playerId: 'player-1', playerName: 'Player One', role: 'Top', pickSlot: 1 }],
      teams: [{ id: 'team-1', side: 'blue', players: [{ id: 'player-1', name: 'Player One', kills: 2, deaths: 1, assists: 3, netWorth: 12450 }] }],
    },
  };
  globalThis.fetch = async (input) => String(input).endsWith('/replays/game-1.json')
    ? new Response(JSON.stringify(bundle), { status: 200 })
    : new Response('', { status: 404 });

  try {
    const service = new GridDataService();
    const loaded = await service.getReplayData('series-1', 'game-1');
    assert.equal(loaded?.replay.atSeconds('game-1', 600)?.teams[0].netWorth, 1000);
    assert.equal(loaded?.source, 'grid-series-state');
    assert.deepEqual(loaded?.sources, ['grid-series-state', 'grid-file-download']);
    assert.equal(loaded?.matchV5Timeline?.positions[0].playerId, 'player-1');
    assert.equal(loaded?.matchV5Timeline?.positions[0].xPct, 50);
    assert.equal(loaded?.gameMetadata?.draftActions?.[0].playerId, 'player-1');
    assert.equal(loaded?.gameMetadata?.teams?.[0].players?.[0].netWorth, 12450);
    assert.equal(await service.getReplayData('series-1', 'missing-game'), null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('a replay bundle that appears after an initial 404 can be loaded in the same session', async () => {
  const originalFetch = globalThis.fetch;
  let bundleAvailable = false;
  let replayRequests = 0;
  const bundle = { version: 1, seriesId: 'series-1', gameId: 'game-1', envelopes: [], events: [] };
  globalThis.fetch = async (input) => {
    if (!String(input).endsWith('/replays/game-1.json')) return new Response('', { status: 404 });
    replayRequests += 1;
    return bundleAvailable
      ? new Response(JSON.stringify(bundle), { status: 200 })
      : new Response('', { status: 404 });
  };

  try {
    const service = new GridDataService();
    assert.equal(await service.getReplayData('series-1', 'game-1'), null);
    bundleAvailable = true;
    assert.ok(await service.getReplayData('series-1', 'game-1'));
    assert.equal(replayRequests, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('GRID replay loader resolves bundles that identify a different game to unavailable instead of throwing', async () => {
  const originalFetch = globalThis.fetch;
  const bundle = { version: 1, seriesId: 'series-1', gameId: 'other-game', envelopes: [], events: [] };
  globalThis.fetch = async () => new Response(JSON.stringify(bundle), { status: 200 });
  try {
    assert.equal(await new GridDataService().getReplayData('series-1', 'game-1'), null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('draft insights wait for shared GRID metadata and return patch, date and recent-pool evidence', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (input) => {
    const url = String(input);
    requests.push(url);
    const file = Object.keys(fixtures).find((name) => url.endsWith(name));
    if (!file) return new Response('', { status: 404 });
    if (file === 'games.csv') await new Promise((resolve) => setTimeout(resolve, 5));
    return new Response(fixtures[file], { status: 200 });
  };

  try {
    const service = new GridDataService();
    const metadataLoad = service.loadMetadata(champions);
    const insightLoad = service.getDraftInsights(champions);
    const [, insights] = await Promise.all([metadataLoad, insightLoad]);

    assert.equal(insights.games, 1);
    assert.equal(insights.observations, 1);
    assert.equal(insights.currentPatch, '26.23');
    assert.equal(insights.currentPatchPickCounts[99], 1);
    assert.equal(insights.teams['team-1'].championPicks[99], 1);
    assert.equal(insights.teams['team-1'].recentPlayerChampionPicks['player-1'][99], 1);
    assert.equal(insights.teams['team-1'].recentGames, 1);
    assert.equal(insights.teams['team-1'].recentPlayerGameCounts['player-1'], 1);
    assert.equal(insights.draftTacticalEvidence.playerChampions['player-1:99'].games, 1);
    assert.equal(insights.draftTacticalEvidence.players['player-1'].wins, 1);
    assert.equal(insights.draftTacticalEvidence.champions['99'].wins, 1);
    assert.equal(insights.draftTacticalEvidence.champions['99'].weightedGames, insights.draftTacticalEvidence.champions['99'].weightedWins);
    assert.deepEqual(insights.draftTurnIndex.patchesByRecency, ['26.23']);
    assert.equal(insights.draftTurnIndex.objectiveGames[0].patch, '26.23');
    assert.deepEqual(insights.macroGames[0].teamChampionIds['team-1'], [99]);
    assert.equal(insights.macroGames[0].objectives[0].kind, 'dragon');
    assert.equal(insights.macroGames[0].seriesId, 'series-1');
    assert.equal(insights.macroGames[0].gameNumber, 1);
    assert.equal(insights.macroGames[0].startedAt, '2026-01-01T10:00:00Z');
    assert.equal(insights.macroGames[0].patch, '26.23');
    assert.deepEqual(insights.draftTurnIndex.scoutingGames, []);
    assert.deepEqual(insights.dateRange, { first: '2026-01-01T10:00:00Z', last: '2026-01-01T10:00:00Z' });
    assert.deepEqual(requests.map((url) => url.split('/').at(-1)), ['series.csv', 'games.csv', 'teams.csv', 'player-roles.csv', 'player-roles-manual.csv', 'discovered-series.csv', 'discovered-games.csv', 'rosters.csv', 'discovered-rosters.csv', 'draft-turn-index.json']);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('discovered Tier 1 archive rosters inform year continuity but remain out of active scouting samples', async () => {
  const originalFetch = globalThis.fetch;
  const gameHeader = 'title,series_id,game_id,riot_match_id,game_number,map,patch,started_at,finished,winner_team_id,team1_id,team1_name,team1_side,team1_score,team2_id,team2_name,team2_side,team2_score';
  const rosterHeader = 'title,series_id,game_id,game_number,team_id,team_name,side,player_id,player_name,character_id,character_name,participation_status,role';
  const rosterLines = (seriesId, gameId, topId) => [
    [topId, 'Top', 0], ['jungle', 'Jungle', 1], ['mid', 'Mid', 2], ['bot', 'ADC', 3], ['support', 'Support', 4],
  ].map(([playerId, role, index]) => `lol,${seriesId},${gameId},1,team-1,Team One,blue,${playerId},${playerId},grid-champion,Test Champion,active,${role}`).join('\n');
  const data = {
    ...fixtures,
    'series.csv': 'title,series_id,event,stage,scheduled_start,teams,file\nlol,series-current,LCK 2026,Final,2026-01-01T10:00:00Z,Team One;Team Two,series.csv',
    'games.csv': [gameHeader,
      'lol,series-current,game-current,,1,Summoner Rift,16.23,2026-01-01T10:00:00Z,True,team-1,team-1,Team One,blue,1,team-2,Team Two,red,0',
    ].join('\n'),
    'rosters.csv': [rosterHeader, rosterLines('series-current', 'game-current', 'new-top')].join('\n'),
    'discovered-series.csv': 'title,series_id,event,stage,scheduled_start,teams,file\nlol,oe-series,LCK 2014,Final,2014-01-01T10:00:00Z,Team One;Team Two,series.csv',
    'discovered-games.csv': [gameHeader,
      'lol,oe-series,oe:game-old,,1,Summoner Rift,4.1,2014-01-01T10:00:00Z,True,team-1,team-1,Team One,blue,1,team-2,Team Two,red,0',
    ].join('\n'),
    'discovered-rosters.csv': [rosterHeader, rosterLines('oe-series', 'oe:game-old', 'old-top', true)].join('\n'),
    'draft-turn-index.json': JSON.stringify({ ...JSON.parse(fixtures['draft-turn-index.json']), scoutingGames: [] }),
  };
  globalThis.fetch = async (input) => {
    const file = Object.keys(data).find((name) => String(input).endsWith(`/${name}`));
    return file ? new Response(data[file], { status: 200 }) : new Response('', { status: 404 });
  };

  try {
    const service = new GridDataService();
    const insights = await service.getDraftInsights(champions);
    const team = insights.rosterIntelligence.teams['team-1'];
    assert.deepEqual(team.yearlyRosters.map(({ year }) => year), [2026, 2014]);
    assert.equal(team.yearlyRosters.find(({ year }) => year === 2014).players[0].playerId, 'old-top');
    assert.equal(team.currentLineupGames, 1, 'archive lineup does not change current GRID continuity classification');
    assert.equal(team.totalIndexedGames, 1, 'discovered games do not inflate Coach game counts');
    assert.equal(insights.rosterIntelligence.playersById['old-top'], undefined, 'archive players stay out of Coach player histories');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('refreshDraftInsights clears cached insights and reloads served roster data', async () => {
  const originalFetch = globalThis.fetch;
  let rosterRequests = 0;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.endsWith('/rosters.csv')) rosterRequests += 1;
    const file = Object.keys(fixtures).find((name) => url.endsWith(name));
    return file ? new Response(fixtures[file], { status: 200 }) : new Response('', { status: 404 });
  };

  try {
    const service = new GridDataService();
    await service.loadMetadata(champions);
    await service.getDraftInsights(champions);
    await service.getDraftInsights(champions);
    assert.equal(rosterRequests, 1, 'second read is served from the cached insights promise');
    await service.refreshDraftInsights(champions);
    assert.equal(rosterRequests, 2, 'refresh reloads roster data from the served index');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('draft insights aggregate patch-wide champion strength and same-role matchup records', async () => {
  const originalFetch = globalThis.fetch;
  let pickSlot = 0;
  const scoutingGame = {
    seriesId: 'series-1', gameId: 'game-1', gameNumber: 1, patch: '16.23',
    startedAt: '2026-01-01T10:00:00Z', winnerTeamId: 'team-1',
    actions: getDraftSequence('blue').map(({ side, type }, index) => ({
      sequenceNumber: index + 1,
      teamId: side === 'blue' ? 'team-1' : 'team-2',
      side,
      type,
      championId: index === 6 ? 99 : 200 + index,
      ...(type === 'pick' ? { pickSlot: ++pickSlot } : {}),
    })),
  };
  const index = { ...JSON.parse(fixtures['draft-turn-index.json']), scoutingGames: [scoutingGame] };
  const data = { ...fixtures, 'draft-turn-index.json': JSON.stringify(index) };
  globalThis.fetch = async (input) => {
    const file = Object.keys(data).find((name) => String(input).endsWith(`/${name}`));
    return file ? new Response(data[file], { status: 200 }) : new Response('', { status: 404 });
  };

  try {
    const insights = await new GridDataService().getDraftInsights(champions);
    assert.equal(insights.patchMetaByChampion.patchGamesTotal, 1);
    assert.equal(insights.patchMetaByChampion.activePatch, '26.23');
    assert.equal(insights.patchMetaByChampion.champions[99].patchPickCount, 1);
    assert.equal(insights.patchMetaByChampion.champions[99].patchWins, 1);
    assert.equal(insights.patchMetaByChampion.champions[99].patchAvgPickOrder, 1);
    assert.equal(insights.teams['team-1'].championOutcomes[99].wins, 1);
    assert.equal(insights.teams['team-1'].championRoleGames[99].Top, 1);
    assert.equal(insights.matchupMatrix.overall['99:207'].gamesAgainst, 1);
    assert.equal(Object.keys(insights.matchupMatrix.sameRole).length, 0, 'only explicit roster roles produce same-role evidence');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('international series stay browsable in the hub but out of scouting insights', async () => {
  const originalFetch = globalThis.fetch;
  const scoutingActions = (firstPickChampionId, offset, blueTeamId, redTeamId) => {
    let pickSlot = 0;
    return getDraftSequence('blue').map(({ side, type }, index) => ({
      sequenceNumber: index + 1,
      teamId: side === 'blue' ? blueTeamId : redTeamId,
      side,
      type,
      championId: index === 6 ? firstPickChampionId : offset + index,
      ...(type === 'pick' ? { pickSlot: ++pickSlot } : {}),
    }));
  };
  const draftTurnIndex = JSON.parse(fixtures['draft-turn-index.json']);
  const index = {
    ...draftTurnIndex,
    scoutingGames: [
      { seriesId: 'series-1', gameId: 'game-1', gameNumber: 1, patch: '16.23', startedAt: '2026-01-01T10:00:00Z', winnerTeamId: 'team-1', actions: scoutingActions(99, 300, 'team-1', 'team-2') },
      { seriesId: 'series-2', gameId: 'game-2', gameNumber: 1, patch: '16.99', startedAt: '2026-10-01T10:00:00Z', winnerTeamId: 'team-9', actions: scoutingActions(555, 700, 'team-9', 'team-1') },
    ],
    objectiveGames: [
      ...draftTurnIndex.objectiveGames,
      { gameId: 'game-2', winnerTeamId: 'team-9', team1Id: 'team-9', team1Side: 'blue', team2Id: 'team-1', team2Side: 'red', weight: 1, objectives: [{ kind: 'dragon', teamId: 'team-9', atSeconds: 360 }] },
    ],
  };
  const data = {
    ...fixtures,
    'series.csv': [
      fixtures['series.csv'],
      'lol,series-2,Worlds 2026,Final,2026-10-01T10:00:00Z,Team Intl;Team One,series-2.csv',
    ].join('\n'),
    'games.csv': [
      fixtures['games.csv'],
      'lol,series-2,game-2,KR_999,1,Summoner Rift,16.99,2026-10-01T10:00:00Z,True,team-9,team-9,Team Intl,blue,1,team-1,Team One,red,0',
    ].join('\n'),
    'rosters.csv': [
      fixtures['rosters.csv'],
      'lol,series-2,game-2,1,team-9,Team Intl,blue,player-intl,Intl Player,grid-champion,Test Champion,active,Top',
    ].join('\n'),
    'draft-turn-index.json': JSON.stringify(index),
  };
  globalThis.fetch = async (input) => {
    const file = Object.keys(data).find((name) => String(input).endsWith(name));
    return file ? new Response(data[file], { status: 200 }) : new Response('', { status: 404 });
  };

  try {
    const service = new GridDataService();
    await service.loadMetadata(champions);
    assert.ok(service.getGames().some((game) => game.gameId === 'game-2'), 'international game remains browsable in the hub');
    assert.ok(service.getSeries().some((entry) => entry.seriesId === 'series-2'), 'international series appears in the hub series list');
    assert.equal(service.getGamesBySeriesId('series-2').length, 1, 'hub game pane scopes to the international series');
    const lineup = await service.getDraftLineup('series-2', 1);
    assert.deepEqual(lineup.blue.map(({ playerId }) => playerId), ['player-intl'], 'hub lineup resolves for international games');
    assert.equal(lineup.blue[0]?.role, 'Top');
    const insights = await service.getDraftInsights(champions);
    assert.equal(insights.teams['team-9'], undefined, 'international team never enters scouting profiles');
    assert.equal(insights.rosterIntelligence.teams['team-9'], undefined, 'international team never enters roster intelligence');
    assert.ok(insights.teams['team-1'], 'regional team still scouted');
    assert.equal(insights.games, 1, 'international finished games stay out of the scouting game count');
    assert.equal(insights.currentPatch, '26.23', 'an INTL-only newer patch never becomes the regional current patch');
    assert.deepEqual(insights.patchGames, { '26.23': 1 }, 'international games stay out of per-patch cohort counts');
    assert.equal(insights.dateRange?.last, '2026-01-01T10:00:00Z', 'international games stay out of the scouting date range');
    assert.equal(insights.draftTurnIndex.scoutingGames.length, 1, 'only the regional scouting game remains');
    assert.ok(insights.draftTurnIndex.scoutingGames.every((game) => game.seriesId !== 'series-2'));
    assert.ok(insights.macroGames.some((game) => game.gameId === 'game-1'), 'regional macro game remains');
    assert.ok(insights.macroGames.every((game) => game.gameId !== 'game-2'), 'international games stay out of macro slices');
    assert.equal(insights.patchMetaByChampion.patchGamesTotal, 1, 'patch cohort counts regional scouting games only');
    assert.equal(insights.patchMetaByChampion.champions[555], undefined, 'INTL-only champion never enters patch cohort meta');
    assert.ok(!Object.keys(insights.matchupMatrix.overall).some((key) => key.split(':').includes('555')), 'INTL picks stay out of the matchup matrix');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('international replay bundles load in the hub replay viewer path', async () => {
  const originalFetch = globalThis.fetch;
  const bundle = {
    version: 1,
    seriesId: 'series-2',
    gameId: 'game-2',
    source: 'grid-series-state',
    sources: ['grid-series-state'],
    envelopes: [{ occurredAt: '2026-10-01T11:00:00Z', events: [{ type: 'update', seriesState: {
      id: 'series-2',
      games: [{ id: 'game-2', clock: { currentSeconds: 600 }, teams: [{ id: 'team-9', side: 'blue', netWorth: 2000 }] }],
    } }] }],
    events: [],
  };
  globalThis.fetch = async (input) => String(input).endsWith('/replays/game-2.json')
    ? new Response(JSON.stringify(bundle), { status: 200 })
    : new Response('', { status: 404 });

  try {
    const service = new GridDataService();
    const loaded = await service.getReplayData('series-2', 'game-2');
    assert.equal(loaded?.replay.atSeconds('game-2', 600)?.teams[0].netWorth, 2000, 'international bundle replays like any hub series');
    assert.equal(loaded?.source, 'grid-series-state');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('verified player-profile roles attach to hub lineups and fill verified lanes without rewriting match records', async () => {
  const originalFetch = globalThis.fetch;
  const data = {
    ...fixtures,
    'rosters.csv': [
      'title,series_id,game_id,game_number,team_id,team_name,side,player_id,player_name,character_id,character_name,participation_status,role',
      'lol,series-1,game-1,1,team-1,Team One,blue,player-1,Player One,grid-champion,Test Champion,active,Top',
      'lol,series-1,game-1,1,team-1,Team One,blue,player-2,Player Two,grid-champion,Test Champion,active,',
    ].join('\n'),
    'player-roles.csv': [
      'player_id,nickname,roles,team_id,source',
      'player-1,Player One,jungle,team-1,grid-central-player-profile',
      'player-2,Player Two,mid,team-1,grid-central-player-profile',
    ].join('\n'),
    'player-roles-manual.csv': [
      'playerId,playerName,role,source,verifiedAt',
      'player-2,Player Two,support,leaguepedia-position,2026-12-13',
      'player-3,Player Three,,,',
    ].join('\n'),
  };
  globalThis.fetch = async (input) => {
    const file = Object.keys(data).find((name) => String(input).endsWith(name));
    return file ? new Response(data[file], { status: 200 }) : new Response('', { status: 404 });
  };

  try {
    const service = new GridDataService();
    await service.loadMetadata(champions);
    assert.deepEqual(service.getPlayerProfileRoles('player-2'), ['mid']);
    assert.deepEqual(service.getPlayerManualRoles('player-2'), ['support'], 'manual overrides load below API profile roles');
    assert.deepEqual(service.getPlayerManualRoles('player-3'), [], 'blank manual rows are ignored safely');

    const lineup = await service.getDraftLineup('series-1', 1);
    const profileOnly = lineup.blue.find(({ playerId }) => playerId === 'player-2');
    assert.equal(profileOnly?.role, '', 'the per-game roster role stays empty: profile data never rewrites match records');
    assert.deepEqual(profileOnly?.profileRoles, ['mid'], 'verified profile roles ride along with distinct provenance');
    assert.deepEqual(profileOnly?.manualRoles, ['support'], 'manual overrides attach as their own provenance field');
    const explicit = lineup.blue.find(({ playerId }) => playerId === 'player-1');
    assert.equal(explicit?.role, 'Top');

    const insights = await service.getDraftInsights(champions);
    const activeTwo = insights.rosterIntelligence.teams['team-1'].activeRoster.find(({ playerId }) => playerId === 'player-2');
    assert.equal(activeTwo?.role, 'Mid', 'single-lane profile role fills the active roster lane when the row has no explicit role (profile precedence over manual)');
    assert.deepEqual(insights.teams['team-1'].championRoleGames[99], { Top: 1 }, 'the shared game occurrence stays attributed once, to the explicit CSV lane');
    assert.deepEqual(insights.rosterIntelligence.playersById['player-2'].rolesPlayed, {}, 'no lane history is fabricated from profile registration data');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('champion role games attribute appearances to the playing player verified lane, never catalog roles', async () => {
  const originalFetch = globalThis.fetch;
  const header = 'title,series_id,game_id,game_number,team_id,team_name,side,player_id,player_name,character_id,character_name,participation_status';
  const data = {
    ...fixtures,
    'games.csv': [
      'title,series_id,game_id,riot_match_id,game_number,map,patch,started_at,finished,winner_team_id,team1_id,team1_name,team1_side,team1_score,team2_id,team2_name,team2_side,team2_score',
      'lol,series-1,game-1,KR_1,1,Summoner Rift,16.23,2026-01-01T10:00:00Z,True,team-1,team-1,Team One,blue,1,team-2,Team Two,red,0',
      'lol,series-1,game-2,KR_2,2,Summoner Rift,16.23,2026-01-02T10:00:00Z,True,team-1,team-1,Team One,blue,1,team-2,Team Two,red,0',
      'lol,series-1,game-3,KR_3,3,Summoner Rift,16.23,2026-01-03T10:00:00Z,True,team-1,team-1,Team One,blue,1,team-2,Team Two,red,0',
      'lol,series-1,game-4,KR_4,4,Summoner Rift,16.23,2026-01-04T10:00:00Z,True,team-1,team-1,Team One,blue,1,team-2,Team Two,red,0',
    ].join('\n'),
    'rosters.csv': [
      header,
      'lol,series-1,game-1,1,team-1,Team One,blue,player-1,Player One,grid-champion,Test Champion,active',
      'lol,series-1,game-2,2,team-1,Team One,blue,player-2,Player Two,grid-champion,Test Champion,active',
      'lol,series-1,game-3,3,team-1,Team One,blue,player-3,Player Three,grid-champion,Test Champion,active',
      'lol,series-1,game-4,4,team-1,Team One,blue,player-4,Player Four,grid-champion,Test Champion,active',
    ].join('\n'),
    'player-roles.csv': [
      'player_id,nickname,roles,team_id,source',
      'player-1,Player One,jungle,team-1,grid-central-player-profile',
      'player-2,Player Two,mid;top,team-1,grid-central-player-profile',
      'player-4,Player Four,mid,team-1,grid-central-player-profile',
    ].join('\n'),
    'player-roles-manual.csv': [
      'playerId,playerName,role,source,verifiedAt',
      'player-3,Player Three,support,leaguepedia-position,2026-12-13',
      'player-4,Player Four,support,leaguepedia-position,2026-12-13',
    ].join('\n'),
  };
  globalThis.fetch = async (input) => {
    const file = Object.keys(data).find((name) => String(input).endsWith(name));
    return file ? new Response(data[file], { status: 200 }) : new Response('', { status: 404 });
  };

  try {
    const service = new GridDataService();
    await service.loadMetadata(champions);
    const insights = await service.getDraftInsights(champions);
    assert.deepEqual(
      insights.teams['team-1'].championRoleGames[99],
      { Jungle: 1, Support: 1, Mid: 1 },
      'single-lane profile, manual-only, and profile-over-manual players attribute their games; the multi-lane profile player stays unattributed',
    );
    assert.deepEqual(insights.teams['team-1'].championRoleGamesByGame['game-1'][99], { Jungle: 1 }, 'per-game tallies keep each appearance attributable to its slice game');
    assert.deepEqual(insights.teams['team-1'].championRoleGamesByGame['game-3'][99], { Support: 1 });
    assert.deepEqual(insights.teams['team-1'].championRoleGamesByGame['game-4'][99], { Mid: 1 }, 'profile precedence over manual is preserved per game');
    assert.equal(insights.teams['team-1'].championRoleGamesByGame['game-2'], undefined, 'the multi-lane profile player contributes no per-game lane');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('conflicting rows for one game appearance cannot double-attribute a champion to two lanes', async () => {
  const originalFetch = globalThis.fetch;
  const data = {
    ...fixtures,
    'games.csv': [
      'title,series_id,game_id,riot_match_id,game_number,map,patch,started_at,finished,winner_team_id,team1_id,team1_name,team1_side,team1_score,team2_id,team2_name,team2_side,team2_score',
      'lol,series-1,game-1,KR_1,1,Summoner Rift,16.23,2026-01-01T10:00:00Z,True,team-1,team-1,Team One,blue,1,team-2,Team Two,red,0',
      'lol,series-1,game-2,KR_2,2,Summoner Rift,16.23,2026-01-02T10:00:00Z,True,team-1,team-1,Team One,blue,1,team-2,Team Two,red,0',
    ].join('\n'),
    'rosters.csv': [
      'title,series_id,game_id,game_number,team_id,team_name,side,player_id,player_name,character_id,character_name,participation_status,role',
      // Same game+champion: explicit Top row first, profile-Mid row second.
      'lol,series-1,game-1,1,team-1,Team One,blue,player-a,Player A,grid-champion,Test Champion,active,Top',
      'lol,series-1,game-1,1,team-1,Team One,blue,player-b,Player B,grid-champion,Test Champion,active,',
      // No CSV roles: profile-Jungle row first, manual-Support row second.
      'lol,series-1,game-2,2,team-1,Team One,blue,player-c,Player C,grid-champion,Test Champion,active,',
      'lol,series-1,game-2,2,team-1,Team One,blue,player-d,Player D,grid-champion,Test Champion,active,',
    ].join('\n'),
    'player-roles.csv': [
      'player_id,nickname,roles,team_id,source',
      'player-b,Player B,mid,team-1,grid-central-player-profile',
      'player-c,Player C,jungle,team-1,grid-central-player-profile',
    ].join('\n'),
    'player-roles-manual.csv': [
      'playerId,playerName,role,source,verifiedAt',
      'player-d,Player D,support,leaguepedia-position,2026-12-13',
    ].join('\n'),
  };
  globalThis.fetch = async (input) => {
    const file = Object.keys(data).find((name) => String(input).endsWith(name));
    return file ? new Response(data[file], { status: 200 }) : new Response('', { status: 404 });
  };

  try {
    const service = new GridDataService();
    await service.loadMetadata(champions);
    const insights = await service.getDraftInsights(champions);
    const profile = insights.teams['team-1'];
    assert.deepEqual(profile.championRoleGames[99], { Top: 1, Jungle: 1 }, 'each game occurrence is attributed to exactly one lane: explicit CSV role wins game 1, first player-resolved row wins game 2');
    assert.deepEqual(profile.championRoleGamesByGame['game-1'][99], { Top: 1 });
    assert.deepEqual(profile.championRoleGamesByGame['game-2'][99], { Jungle: 1 });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('discovered MSI/Worlds index surfaces in the hub while staying out of scouting slices', async () => {
  const originalFetch = globalThis.fetch;
  const gamesHeader = fixtures['games.csv'].split('\n')[0].replace(/^\uFEFF/, '');
  const data = {
    'discovered-series.csv': [
      'series_id,event,stage,scheduled_start,teams,file',
      'series-w,Worlds - 2025 (Swiss: Swiss),Swiss,2025-10-15T00:00:00Z,Team Intl vs Team One,discovered/series-w',
    ].join('\n'),
    'discovered-games.csv': [
      gamesHeader,
      'lol,series-w,game-w,KR_W,1,Summoner Rift,16.99,2025-10-15T00:00:00Z,True,team-9,team-9,Team Intl,blue,1,team-1,Team One,red,0',
      'lol,series-1,game-1,KR_123,1,Summoner Rift,16.23,2026-01-01T10:00:00Z,True,team-1,team-1,Team One,blue,1,team-2,Team Two,red,0',
      'lol,oe-series,oe:duplicate-1,OE_DUP_1,1,Summoner Rift,26.1,2026-01-01T10:05:00Z,True,team-1,team-1,Team One,blue,1,team-2,Team Two,red,0',
      'lol,series-1,game-1-alt-id,KR_123,1,Summoner Rift,16.23,2026-01-01T10:00:00Z,True,team-1,team-1,Team One,blue,1,team-2,Team Two,red,0',
    ].join('\n'),
    'discovered-rosters.csv': [
      'title,series_id,game_id,game_number,team_id,team_name,side,player_id,player_name,character_id,character_name,participation_status',
      'lol,series-w,game-w,1,team-9,Team Intl,blue,player-intl,Intl Player,grid-champion,Test Champion,active',
    ].join('\n'),
    ...fixtures,
  };
  globalThis.fetch = async (input) => {
    const file = Object.keys(data).find((name) => String(input).endsWith(name));
    return file ? new Response(data[file], { status: 200 }) : new Response('', { status: 404 });
  };

  try {
    const service = new GridDataService();
    await service.loadMetadata(champions);
    assert.ok(service.getSeries().some((entry) => entry.seriesId === 'series-w'), 'discovered Worlds series appears in the hub series list');
    assert.equal(service.getGamesBySeriesId('series-w').length, 1, 'discovered Worlds game appears in the hub games pane');
    assert.equal(service.getGamesBySeriesId('series-1').length, 1, 'a game present in both indexes is deduplicated by game id');
    assert.equal(service.getGames().length, 2, 'hub game list contains each ingested game exactly once');
    assert.ok(!service.getGames().some((game) => game.gameId === 'oe:duplicate-1'), 'an imported row twinning a GRID game on date + teams + game number is skipped cross-source');
    assert.ok(!service.getGames().some((game) => game.gameId === 'game-1-alt-id'), 'a re-ingested GRID row with a variant id but identical date + teams + game number is also skipped');
    const lineup = await service.getDraftLineup('series-w', 1);
    assert.deepEqual(lineup.blue.map(({ playerId }) => playerId), ['player-intl'], 'hub lineup resolves from discovered rosters');

    const insights = await service.getDraftInsights(champions);
    assert.equal(insights.teams['team-9'], undefined, 'discovered INTL team never enters scouting profiles');
    assert.equal(insights.games, 1, 'discovered games stay out of the scouting game count');
    assert.equal(insights.currentPatch, '26.23', 'discovered INTL patch never becomes the regional current patch');
    assert.deepEqual(insights.patchGames, { '26.23': 1 }, 'discovered games stay out of patch cohort counts');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('duplicate series and game rows within one index file are deduplicated by id', async () => {
  const originalFetch = globalThis.fetch;
  const duplicateGames = [
    fixtures['games.csv'],
    fixtures['games.csv'].split('\n').at(-1),
  ].join('\n');
  const duplicateSeries = [
    fixtures['series.csv'],
    fixtures['series.csv'].split('\n').at(-1),
  ].join('\n');
  const data = { ...fixtures, 'games.csv': duplicateGames, 'series.csv': duplicateSeries };
  globalThis.fetch = async (input) => {
    const file = Object.keys(data).find((name) => String(input).endsWith(name));
    return file ? new Response(data[file], { status: 200 }) : new Response('', { status: 404 });
  };
  try {
    const service = new GridDataService();
    await service.loadMetadata(champions);
    assert.equal(service.getGames().length, 1, 'duplicate game rows collapse to the first occurrence');
    assert.equal(service.getSeries().length, 1, 'duplicate series rows collapse to the first occurrence');
    assert.equal(service.getGamesBySeriesId('series-1').length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('imported OE roster rows resolve champions by name with roles and unmapped fallback', async () => {
  const originalFetch = globalThis.fetch;
  const data = {
    'discovered-rosters.csv': [
      'title,series_id,game_id,game_number,team_id,team_name,side,player_id,player_name,character_id,character_name,participation_status,role',
      'lol,oe-series,oe:game-1,1,oe-team-blue,Blue Team,blue,oe-p1,Carry Player,,Test Champion,active,ADC',
      'lol,oe-series,oe:game-1,1,oe-team-blue,Blue Team,blue,oe-p2,Jungle Player,,Graves,active,Jungle',
    ].join('\n'),
    ...fixtures,
  };
  globalThis.fetch = async (input) => {
    const file = Object.keys(data).find((name) => String(input).endsWith(name));
    return file ? new Response(data[file], { status: 200 }) : new Response('', { status: 404 });
  };
  try {
    const service = new GridDataService();
    await service.loadMetadata(champions);
    const lineup = await service.getDraftLineup('oe-series', 1);
    assert.equal(lineup.blue.length, 2, 'both imported picks render');
    const mapped = lineup.blue.find((pick) => pick.playerId === 'oe-p1');
    assert.equal(mapped?.championId, 99, 'champion resolved by recorded name when character_id is absent');
    assert.equal(mapped?.role, 'Bot', 'recorded ADC role is normalized to the canonical Bot lane');
    const unmapped = lineup.blue.find((pick) => pick.playerId === 'oe-p2');
    assert.ok((unmapped?.championId ?? 0) < 0, 'unmapped champion gets a stable negative fallback id');
    assert.equal(unmapped?.championName, 'Graves', 'unmapped champion keeps its recorded name');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('GRID insights expose active roster continuity and roster-weighted side records', async () => {
  const originalFetch = globalThis.fetch;
  const header = 'title,series_id,game_id,game_number,team_id,team_name,side,player_id,player_name,character_id,character_name,participation_status,role';
  const players = [
    ['top', 'Top'], ['jungle', 'Jungle'], ['mid', 'Mid'], ['bot', 'ADC'], ['support', 'Support'],
  ];
  const data = {
    ...fixtures,
    'rosters.csv': [header, ...players.map(([id, role]) =>
      `lol,series-1,game-1,1,team-1,Team One,blue,player-${id},Player ${id},grid-champion,Test Champion,active,${role}`)].join('\n'),
  };
  globalThis.fetch = async (input) => {
    const file = Object.keys(data).find((name) => String(input).endsWith(name));
    return file ? new Response(data[file], { status: 200 }) : new Response('', { status: 404 });
  };

  try {
    const insights = await new GridDataService().getDraftInsights(champions);
    const roster = insights.rosterIntelligence.teams['team-1'];
    assert.equal(roster.activeStarterCount, 5);
    assert.deepEqual(roster.activeRoster.map(({ role }) => role), ['Top', 'Jungle', 'Mid', 'Bot', 'Support']);
    assert.equal(roster.gameContinuity[0].classification, 'CURRENT_LINEUP');
    assert.equal(roster.gameContinuity[0].weight, 1);
    assert.equal(insights.teams['team-1'].sideRecord.blue.games, 1);
    assert.ok(insights.teams['team-1'].weightedSideRecord.blue.games > 0);
    assert.ok(insights.teams['team-1'].weightedSideRecord.blue.games <= 1);
    assert.equal(insights.macroGames[0].teamWeights['team-1'], 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('does not fabricate lanes when the roster export has no role column', async () => {
  const originalFetch = globalThis.fetch;
  const laneChampions = [
    { id: 1, name: 'Top Champion', title: '', roles: ['Top'], region: 'Runeterra', image: 'top.png', gridId: 'grid-top' },
    { id: 2, name: 'Jungle Champion', title: '', roles: ['Jungle'], region: 'Runeterra', image: 'jungle.png', gridId: 'grid-jungle' },
    { id: 3, name: 'Offmeta Pick', title: '', roles: ['Top'], region: 'Runeterra', image: 'offmeta.png', gridId: 'grid-offmeta' },
    { id: 4, name: 'Mid Champion', title: '', roles: ['Mid'], region: 'Runeterra', image: 'mid.png', gridId: 'grid-mid' },
    { id: 5, name: 'Bot Champion', title: '', roles: ['Bot'], region: 'Runeterra', image: 'bot.png', gridId: 'grid-bot' },
    { id: 6, name: 'Support Champion', title: '', roles: ['Support'], region: 'Runeterra', image: 'support.png', gridId: 'grid-support' },
  ];
  const header = 'title,series_id,game_id,game_number,team_id,team_name,side,player_id,player_name,character_id,character_name,participation_status';
  const lineupFor = (gameId, gameNumber, junglerGridId) => [
    `lol,series-1,${gameId},${gameNumber},team-1,Team One,blue,player-top,Top Player,grid-top,Top Champion,active`,
    `lol,series-1,${gameId},${gameNumber},team-1,Team One,blue,player-kryra,KryRa,${junglerGridId},${junglerGridId === 'grid-jungle' ? 'Jungle Champion' : 'Offmeta Pick'},active`,
    `lol,series-1,${gameId},${gameNumber},team-1,Team One,blue,player-mid,Mid Player,grid-mid,Mid Champion,active`,
    `lol,series-1,${gameId},${gameNumber},team-1,Team One,blue,player-bot,Bot Player,grid-bot,Bot Champion,active`,
    `lol,series-1,${gameId},${gameNumber},team-1,Team One,blue,player-support,Support Player,grid-support,Support Champion,active`,
  ];
  const games = [
    'title,series_id,game_id,riot_match_id,game_number,map,patch,started_at,finished,winner_team_id,team1_id,team1_name,team1_side,team1_score,team2_id,team2_name,team2_side,team2_score',
    'lol,series-1,game-1,KR_1,1,Summoner Rift,16.23,2026-01-01T10:00:00Z,True,team-1,team-1,Team One,blue,1,team-2,Team Two,red,0',
    'lol,series-1,game-2,KR_2,2,Summoner Rift,16.23,2026-01-02T10:00:00Z,True,team-1,team-1,Team One,blue,1,team-2,Team Two,red,0',
    'lol,series-1,game-3,KR_3,3,Summoner Rift,16.23,2026-01-03T10:00:00Z,True,team-1,team-1,Team One,blue,1,team-2,Team Two,red,0',
  ].join('\n');
  const data = {
    ...fixtures,
    'games.csv': games,
    'rosters.csv': [
      header,
      ...lineupFor('game-1', 1, 'grid-jungle'),
      ...lineupFor('game-2', 2, 'grid-jungle'),
      ...lineupFor('game-3', 3, 'grid-offmeta'),
    ].join('\n'),
  };
  globalThis.fetch = async (input) => {
    const file = Object.keys(data).find((name) => String(input).endsWith(name));
    return file ? new Response(data[file], { status: 200 }) : new Response('', { status: 404 });
  };

  try {
    const insights = await new GridDataService().getDraftInsights(laneChampions);
    assert.equal(insights.teams['team-1'].championRoleGames[2], undefined, 'no champion role games are inferred without explicit role data');
    assert.equal(insights.teams['team-1'].championRoleGames[3], undefined);
    assert.deepEqual(insights.rosterIntelligence.playersById['player-kryra'].rolesPlayed, {}, 'no lane history is fabricated from champion metadata');
    const activeKryra = insights.rosterIntelligence.teams['team-1'].activeRoster.find(({ playerId }) => playerId === 'player-kryra');
    assert.equal(activeKryra?.role, null, 'missing lane stays explicitly unassigned instead of guessing Top');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('GRID insights reject stale v2 turn indexes instead of attaching them to v3 profiles', async () => {
  const originalFetch = globalThis.fetch;
  const staleIndex = { ...JSON.parse(fixtures['draft-turn-index.json']), version: 2 };
  const data = { ...fixtures, 'draft-turn-index.json': JSON.stringify(staleIndex) };
  globalThis.fetch = async (input) => {
    const file = Object.keys(data).find((name) => String(input).endsWith(name));
    return file ? new Response(data[file], { status: 200 }) : new Response('', { status: 404 });
  };

  try {
    const insights = await new GridDataService().getDraftInsights(champions);
    assert.equal(insights.draftTurnIndex, undefined);
    assert.equal(insights.macroGames, undefined);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('GRID insights keep legacy v3 pick-index data usable while scouting refresh is unavailable', async () => {
  const originalFetch = globalThis.fetch;
  const legacyIndex = { ...JSON.parse(fixtures['draft-turn-index.json']), version: 3 };
  delete legacyIndex.scoutingGames;
  const data = { ...fixtures, 'draft-turn-index.json': JSON.stringify(legacyIndex) };
  globalThis.fetch = async (input) => {
    const file = Object.keys(data).find((name) => String(input).endsWith(name));
    return file ? new Response(data[file], { status: 200 }) : new Response('', { status: 404 });
  };

  try {
    const insights = await new GridDataService().getDraftInsights(champions);
    assert.equal(insights.draftTurnIndex.version, 3);
    assert.equal(insights.draftTurnIndex.scoutingGames, undefined);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('GRID insights accept the v5 turn index and preserve recorded winnerTeamId values', async () => {
  const originalFetch = globalThis.fetch;
  const v5Index = { ...JSON.parse(fixtures['draft-turn-index.json']), version: 5 };
  const data = { ...fixtures, 'draft-turn-index.json': JSON.stringify(v5Index) };
  globalThis.fetch = async (input) => {
    const file = Object.keys(data).find((name) => String(input).endsWith(name));
    return file ? new Response(data[file], { status: 200 }) : new Response('', { status: 404 });
  };

  try {
    const insights = await new GridDataService().getDraftInsights(champions);
    assert.equal(insights.draftTurnIndex.version, 5);
    assert.equal(insights.draftTurnIndex.objectiveGames[0].winnerTeamId, 'team-1', 'v5 objective-game winnerTeamId survives loading');
    assert.equal(insights.macroGames[0].winnerTeamId, 'team-1', 'derived macro game keeps the recorded winner');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('draft evidence excludes unfinished games and discounts older patches', async () => {
  const originalFetch = globalThis.fetch;
  const recentDate = new Date(Date.now() - 86_400_000).toISOString();
  const olderDate = new Date(Date.now() - 60 * 86_400_000).toISOString();
  const unfinishedDate = new Date(Date.now() + 3_600_000).toISOString();
  const games = [
    'title,series_id,game_id,game_number,map,patch,started_at,finished,winner_team_id,team1_id,team1_name,team1_side,team1_score,team2_id,team2_name,team2_side,team2_score',
    `lol,series-1,old-game,1,Summoner Rift,16.22,${olderDate},True,team-1,team-1,Team One,blue,1,team-2,Team Two,red,0`,
    `lol,series-1,new-game,2,Summoner Rift,16.23,${recentDate},True,team-1,team-1,Team One,blue,1,team-2,Team Two,red,0`,
    `lol,series-1,unfinished-game,3,Summoner Rift,16.23,${unfinishedDate},False,,team-1,Team One,blue,0,team-2,Team Two,red,0`,
  ].join('\n');
  const rosters = [
    'title,series_id,game_id,game_number,team_id,team_name,side,player_id,player_name,character_id,character_name,participation_status',
    'lol,series-1,old-game,1,team-1,Team One,blue,player-1,Player One,grid-champion,Test Champion,active',
    'lol,series-1,new-game,2,team-1,Team One,blue,player-1,Player One,grid-champion-2,Other Champion,active',
    'lol,series-1,unfinished-game,3,team-1,Team One,blue,player-1,Player One,grid-champion,Test Champion,active',
  ].join('\n');
  const data = { ...fixtures, 'games.csv': games, 'rosters.csv': rosters };
  globalThis.fetch = async (input) => {
    const file = Object.keys(data).find((name) => String(input).endsWith(name));
    return file ? new Response(data[file], { status: 200 }) : new Response('', { status: 404 });
  };

  try {
    const service = new GridDataService();
    const insights = await service.getDraftInsights([
      champions[0],
      { ...champions[0], id: 100, name: 'Other Champion', gridId: 'grid-champion-2' },
    ]);
    const profile = insights.teams['team-1'];

    assert.equal(profile.championPicks[99], 1);
    assert.equal(profile.championPicks[100], 1);
    assert.ok(profile.weightedPlayerChampionPicks['player-1'][100] < 1);
    assert.ok(profile.weightedPlayerChampionPicks['player-1'][99] < 1);
    assert.ok(insights.weightedChampionPickCounts[100] > insights.weightedChampionPickCounts[99]);
    assert.ok(profile.weightedPlayerGames['player-1'] < 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('GRID insights expose observed champion pair and role matchup records', async () => {
  const originalFetch = globalThis.fetch;
  const tacticalChampions = [
    { ...champions[0], roles: ['Mid'] },
    { ...champions[0], id: 100, name: 'Mid B', gridId: 'grid-mid-b', roles: ['Mid'] },
    { ...champions[0], id: 101, name: 'Bot A', gridId: 'grid-bot-a', roles: ['ADC'] },
    { ...champions[0], id: 102, name: 'Support A', gridId: 'grid-support-a', roles: ['Support'] },
    { ...champions[0], id: 103, name: 'Bot B', gridId: 'grid-bot-b', roles: ['Bot'] },
    { ...champions[0], id: 104, name: 'Support B', gridId: 'grid-support-b', roles: ['Support'] },
  ];
  const rosterRows = [
    ['team-1', 'blue', 'player-1', 'grid-champion'],
    ['team-1', 'blue', 'player-2', 'grid-bot-a'],
    ['team-1', 'blue', 'player-3', 'grid-support-a'],
    ['team-2', 'red', 'player-4', 'grid-mid-b'],
    ['team-2', 'red', 'player-5', 'grid-bot-b'],
    ['team-2', 'red', 'player-6', 'grid-support-b'],
  ];
  const data = {
    ...fixtures,
    'rosters.csv': [
      'title,series_id,game_id,game_number,team_id,team_name,side,player_id,player_name,character_id,character_name,participation_status',
      ...rosterRows.map(([teamId, side, playerId, championId]) =>
        `lol,series-1,game-1,1,${teamId},${teamId},${side},${playerId},${playerId},${championId},${championId},active`,
      ),
    ].join('\n'),
  };
  globalThis.fetch = async (input) => {
    const file = Object.keys(data).find((name) => String(input).endsWith(name));
    return file ? new Response(data[file], { status: 200 }) : new Response('', { status: 404 });
  };

  try {
    const insights = await new GridDataService().getDraftInsights(tacticalChampions);

    assert.deepEqual(insights.draftTacticalEvidence.championPairs['101:102'], {
      games: 1,
      wins: 1,
      weightedGames: insights.draftTacticalEvidence.championPairs['101:102'].weightedGames,
      weightedWins: insights.draftTacticalEvidence.championPairs['101:102'].weightedWins,
      weightedGamesSquared: insights.draftTacticalEvidence.championPairs['101:102'].weightedGames ** 2,
    });
    assert.ok(insights.draftTacticalEvidence.championPairs['101:102'].weightedGames > 0);
    assert.equal(insights.draftTacticalEvidence.laneMatchups['Mid:99:100'].games, 1);
    assert.equal(insights.draftTacticalEvidence.laneMatchups['Mid:99:100'].blueWins, 1);
    assert.equal(insights.draftTacticalEvidence.laneMatchups['Bot:101:103'].games, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('2014 Oracle Elixir game stats deduplicate player rows and retain lane deltas and side objectives', async () => {
  const originalFetch = globalThis.fetch;
  const header = 'game_id,player_id,player_name,side,role,kills,deaths,assists,gold,cs,damage,vision,duration_sec,dragons,barons,heralds,grubs,atakhans,towers,inhibitors,firstblood,firstdragon,firsttower,firstbaron,firstherald,gold_diff_10,gold_diff_15,team_kills,team_deaths,opponent_dragons,elemental_drakes,elders,turret_plates,wards_placed,wards_killed,control_wards_bought';
  const rows = [];
  for (const side of ['blue', 'red']) {
    for (let index = 0; index < 5; index += 1) {
      rows.push([
        'oe:game-stats', `${side}-player-${index}`, `${side} 2014 player ${index}`, side, index === 3 ? 'ADC' : ['Top', 'Jungle', 'Middle', 'ADC', 'Support'][index],
        String(index + 1), String(index), String(index + 2), String(12000 + index * 100), String(250 + index),
        String(20000 + index * 500), String(30 + index), '1800',
        side === 'blue' ? '2' : '1', side === 'blue' ? '1' : '0', side === 'blue' ? '1' : '0', side === 'blue' ? '6' : '3',
        side === 'blue' ? '1' : '0', side === 'blue' ? '8' : '4', side === 'blue' ? '2' : '1',
        side === 'blue' && index === 0 ? '1' : '0', side === 'blue' && index === 0 ? '1' : '0',
        side === 'blue' && index === 0 ? '1' : '0', side === 'blue' && index === 0 ? '1' : '0',
        side === 'blue' && index === 0 ? '1' : '0', String((side === 'blue' ? 100 : -100) + index),
        String((side === 'blue' ? 250 : -250) + index), side === 'blue' ? '20' : '12', side === 'blue' ? '12' : '20',
        side === 'blue' ? '1' : '2', side === 'blue' ? '1' : '0', side === 'blue' ? '0' : '1',
        side === 'blue' ? '40' : '35', '10', '7', '5',
      ]);
    }
  }
  rows.push([...rows[0]]);
  const statsCsv = [header, ...rows.map((row) => row.join(','))].join('\n');
  globalThis.fetch = async (input) => String(input).endsWith('oracles-elixir-stats-2014.csv')
    ? new Response(statsCsv, { status: 200 })
    : new Response('', { status: 404 });

  try {
    const stats = await new GridDataService().getOraclesGameStats(2014);
    const game = stats.get('oe:game-stats');
    assert.ok(game);
    assert.equal(game.players.length, 10, 'a game has one player-stat row per recorded participant');
    assert.equal(game.durationSec, 1800);
    assert.equal(game.players[3].role, 'Bot', 'ADC normalizes to the canonical Bot role');
    assert.equal(game.players[0].gold, 12000);
    assert.equal(game.players[0].cs, 250);
    assert.equal(game.players[0].damage, 20000);
    assert.equal(game.players[0].vision, 30);
    assert.equal(game.players[0].goldDiff10, 100, 'lane gold difference stays attached to its player');
    assert.equal(game.players[0].goldDiff15, 250);
    assert.equal(game.teamGoldDiff10BySide.blue, 510, 'team difference is derived from all five recorded lane differences');
    assert.equal(game.teamGoldDiff10BySide.red, -490);
    assert.equal(game.objectives.find(({ key }) => key === 'dragons').blue, 2);
    assert.equal(game.objectives.find(({ key }) => key === 'towers').red, 4);
    assert.equal(game.objectives.find(({ key }) => key === 'grubs').blue, 6);
    assert.equal(game.firstBaronSide, 'blue');
    assert.equal(game.firstHeraldSide, 'blue');
    assert.equal(game.firstBloodSide, 'blue');
    assert.equal(game.firstDragonSide, 'blue');
    assert.equal(game.firstTowerSide, 'blue');
    assert.equal(game.teams.blue.kills, 20);
    assert.equal(game.teams.red.deaths, 20);
    assert.equal(game.players[0].wardsPlaced, 10, 'ward counts retain player-level provenance');
    assert.equal(game.teams.blue.opponentGrubs, null, 'a missing CSV column remains unavailable instead of becoming zero');
    assert.equal(game.players.every((player) => Number.isFinite(player.kills)), true);
    assert.doesNotMatch(JSON.stringify(game), /NaN|undefined/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Leaguepedia item builds load only explicit participant lists from public data files', async () => {
  const originalFetch = globalThis.fetch;
  const csv = [
    'game_id,champion_id,champion_name,item_names,source,leaguepedia_game_id',
    'oe:game-items,76,Nidalee,"Control Ward;Zhonya\'s Hourglass",leaguepedia-cargo,LCK/Cup_1_1',
    'oe:game-items,268,Azir,,leaguepedia-cargo,LCK/Cup_1_1',
  ].join('\n');
  const requestedUrls = [];
  globalThis.fetch = async (input) => {
    requestedUrls.push(String(input));
    return String(input).endsWith('/data/leaguepedia-items-2014.csv')
      ? new Response(csv, { status: 200 })
      : new Response('', { status: 404 });
  };

  try {
    const builds = await new GridDataService().getLeaguepediaGameItems(2014);
    assert.deepEqual([...builds.get('oe:game-items')], [[76, {
      itemNames: ['Control Ward', "Zhonya's Hourglass"],
      source: 'leaguepedia-cargo',
    }]], 'empty item lists do not create fabricated participant builds');
    assert.ok(requestedUrls.includes('/data/leaguepedia-items-2014.csv'));
    assert.deepEqual(await new GridDataService().getLeaguepediaGameItems(2013), new Map());
  } finally {
    globalThis.fetch = originalFetch;
  }
});