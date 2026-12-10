import assert from 'node:assert/strict';
import test from 'node:test';
import { GridDataService } from './GridDataService.ts';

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

test('GRID replay bundles load by matching series and game identity, with missing bundles treated as unavailable', async () => {
  const originalFetch = globalThis.fetch;
  const bundle = {
    version: 1,
    seriesId: 'series-1',
    gameId: 'game-1',
    source: 'grid-series-state',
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
  };
  globalThis.fetch = async (input) => String(input).endsWith('/replays/game-1.json')
    ? new Response(JSON.stringify(bundle), { status: 200 })
    : new Response('', { status: 404 });

  try {
    const service = new GridDataService();
    const loaded = await service.getReplayData('series-1', 'game-1');
    assert.equal(loaded?.replay.atSeconds('game-1', 600)?.teams[0].netWorth, 1000);
    assert.equal(loaded?.source, 'grid-series-state');
    assert.equal(loaded?.matchV5Timeline?.positions[0].playerId, 'player-1');
    assert.equal(loaded?.matchV5Timeline?.positions[0].xPct, 50);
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

test('GRID replay loader rejects bundles that identify a different game', async () => {
  const originalFetch = globalThis.fetch;
  const bundle = { version: 1, seriesId: 'series-1', gameId: 'other-game', envelopes: [], events: [] };
  globalThis.fetch = async () => new Response(JSON.stringify(bundle), { status: 200 });
  try {
    await assert.rejects(new GridDataService().getReplayData('series-1', 'game-1'), /does not match/);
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
    assert.equal(insights.currentPatch, '16.23');
    assert.equal(insights.currentPatchPickCounts[99], 1);
    assert.equal(insights.teams['team-1'].championPicks[99], 1);
    assert.equal(insights.teams['team-1'].recentPlayerChampionPicks['player-1'][99], 1);
    assert.equal(insights.teams['team-1'].recentGames, 1);
    assert.equal(insights.draftTacticalEvidence.playerChampions['player-1:99'].games, 1);
    assert.equal(insights.draftTacticalEvidence.players['player-1'].wins, 1);
    assert.equal(insights.draftTacticalEvidence.champions['99'].wins, 1);
    assert.equal(insights.draftTacticalEvidence.champions['99'].weightedGames, insights.draftTacticalEvidence.champions['99'].weightedWins);
    assert.deepEqual(insights.macroGames[0].teamChampionIds['team-1'], [99]);
    assert.equal(insights.macroGames[0].objectives[0].kind, 'dragon');
    assert.equal(insights.macroGames[0].seriesId, 'series-1');
    assert.equal(insights.macroGames[0].gameNumber, 1);
    assert.equal(insights.macroGames[0].startedAt, '2026-01-01T10:00:00Z');
    assert.equal(insights.macroGames[0].patch, '16.23');
    assert.deepEqual(insights.draftTurnIndex.scoutingGames, []);
    assert.deepEqual(insights.dateRange, { first: '2026-01-01T10:00:00Z', last: '2026-01-01T10:00:00Z' });
    assert.deepEqual(requests.map((url) => url.split('/').at(-1)), ['series.csv', 'games.csv', 'teams.csv', 'rosters.csv', 'draft-turn-index.json']);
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