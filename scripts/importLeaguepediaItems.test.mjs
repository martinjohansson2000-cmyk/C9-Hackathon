import assert from 'node:assert/strict';
import test from 'node:test';
import {
  fetchLeaguepediaCargoYear,
  getLeaguepediaEventSearchTerms,
  matchLeaguepediaCargoRows,
  parseLeaguepediaGameNumber,
  parseLeaguepediaItemNames,
} from './importLeaguepediaItems.mjs';

test('parses Cargo game numbers and recorded item slots without inventing entries', () => {
  assert.equal(parseLeaguepediaGameNumber('LCK/2025 Season/Cup_Finals_1_3'), 3);
  assert.equal(parseLeaguepediaGameNumber('LCK/2025 Season/Cup_Finals'), undefined);
  assert.deepEqual(parseLeaguepediaItemNames("Control Ward; Zhonya's Hourglass; ;Zhonya's Hourglass"), [
    'Control Ward', "Zhonya's Hourglass",
  ]);
  assert.deepEqual(parseLeaguepediaItemNames(''), []);
});

test('matches Cargo builds to a unique Hub game by timestamp, team pair, game number, and champion', () => {
  const hubGames = [{
    game_id: 'oe:2025-final-1',
    game_number: '1',
    started_at: '2025-02-23T06:21:00Z',
    team1_name: 'Hanwha Life Esports',
    team2_name: 'Gen.G',
  }];
  const cargoRows = [
    { title: {
      GameId: 'LCK/2025 Season/Cup_Finals_1_1', Link: 'Canyon', Champion: 'Nidalee',
      Items: 'Control Ward;Zhonya\'s Hourglass;Liandry\'s Torment', 'DateTime UTC': '2025-02-23 06:21:00',
      Team1: 'Hanwha Life Esports', Team2: 'Gen.G',
    } },
    { title: {
      GameId: 'LCK/2025 Season/Cup_Finals_1_1', Link: 'Chovy', Champion: 'Azir',
      Items: '', 'DateTime UTC': '2025-02-23 06:21:00', Team1: 'Hanwha Life Esports', Team2: 'Gen.G',
    } },
  ];
  const result = matchLeaguepediaCargoRows(cargoRows, hubGames, new Map([['nidalee', 76], ['azir', 268]]));

  assert.equal(result.itemBuildsByGame.size, 1);
  assert.deepEqual([...result.itemBuildsByGame.get('oe:2025-final-1').values()], [{
    championId: 76,
    championName: 'Nidalee',
    itemNames: ['Control Ward', "Zhonya's Hourglass", "Liandry's Torment"],
    leaguepediaGameId: 'LCK/2025 Season/Cup_Finals_1_1',
  }]);
  assert.equal(result.unmatchedCargoGames, 0);
  assert.equal(result.ambiguousCargoGames, 0);
  assert.equal(result.unmappedChampions, 0);
});

test('does not attach item builds to ambiguous matches or unmapped champions', () => {
  const base = {
    game_number: '1', started_at: '2025-02-23T06:21:00Z',
    team1_name: 'Hanwha Life Esports', team2_name: 'Gen.G',
  };
  const cargoRows = [{ title: {
    GameId: 'LCK/2025 Season/Cup_Finals_1_1', Champion: 'Unknown', Items: 'Boots',
    'DateTime UTC': '2025-02-23 06:21:00', Team1: 'Hanwha Life Esports', Team2: 'Gen.G',
  } }];
  const ambiguous = matchLeaguepediaCargoRows(cargoRows, [
    { ...base, game_id: 'grid:one' }, { ...base, game_id: 'oe:one' },
  ], new Map());
  assert.equal(ambiguous.ambiguousCargoGames, 1);
  assert.equal(ambiguous.itemBuildsByGame.size, 0);

  const mirrored = matchLeaguepediaCargoRows(cargoRows, [
    { ...base, game_id: 'grid:one', hubRowSource: 'base' },
    { ...base, game_id: 'oe:one', hubRowSource: 'discovered' },
  ], new Map([['unknown', 99]]));
  assert.equal(mirrored.ambiguousCargoGames, 0);
  assert.equal(mirrored.itemBuildsByGame.has('grid:one'), true, 'exact archive copies map to the base Hub row');

  const discoveredCopies = matchLeaguepediaCargoRows(cargoRows, [
    { ...base, game_id: 'grid:one', hubRowSource: 'discovered' },
    { ...base, game_id: 'oe:one', hubRowSource: 'discovered' },
  ], new Map([['unknown', 99]]));
  assert.equal(discoveredCopies.itemBuildsByGame.has('grid:one'), true, 'when no base row exists, exact copies map to the first Hub-discovered row');

  const unmapped = matchLeaguepediaCargoRows(cargoRows, [{ ...base, game_id: 'oe:one' }], new Map());
  assert.equal(unmapped.unmappedChampions, 1);
  assert.equal(unmapped.itemBuildsByGame.size, 0);
});

test('queries list-valued item data separately from date/team game metadata', async () => {
  const requests = [];
  const fetchImpl = async (url) => {
    const params = new URL(url).searchParams;
    requests.push(params);
    const cargoquery = params.get('tables') === 'ScoreboardGames'
      ? [{ title: {
        GameId: 'LCK/2025 Season/Cup_Finals_1_1', DateTime_UTC: '2025-02-23 06:21:00',
        Team1: 'Hanwha Life Esports', Team2: 'Gen.G',
      } }]
      : [{ title: {
        GameId: 'LCK/2025 Season/Cup_Finals_1_1', Champion: 'Nidalee', Items: 'Control Ward;Zhonya\'s Hourglass',
        OverviewPage: 'LCK/2025 Season/Cup Finals',
      } }];
    return { ok: true, headers: { get: () => null }, json: async () => ({ cargoquery }) };
  };
  const result = await fetchLeaguepediaCargoYear(2025, { fetchImpl, pageDelayMs: 0, eventNames: ['LCK'] });

  assert.equal(requests.length, 2);
  assert.equal(requests[0].get('tables'), 'ScoreboardGames');
  assert.equal(requests[0].get('fields').includes('DateTime_UTC'), true);
  assert.equal(requests[0].get('fields').includes('Items'), false);
  assert.match(requests[0].get('where'), /OverviewPage LIKE '%2025%'/);
  assert.match(requests[0].get('where'), /OverviewPage LIKE 'LCK\/%'/);
  assert.equal(requests[1].get('tables'), 'ScoreboardPlayers');
  assert.equal(requests[1].get('fields').includes('Items'), true);
  assert.equal(requests[1].get('fields').includes('DateTime_UTC'), false);
  assert.match(requests[1].get('where'), /OverviewPage LIKE 'LCK\/%'/);
  assert.equal(requests[1].has('join_on'), false);
  assert.equal(result.metadataRows, 1);
  assert.equal(result.playerItemRows, 1);
  assert.equal(result.pages, 2);
  assert.equal(result.rows[0].title.Team1, 'Hanwha Life Esports');
  assert.equal(result.rows[0].title['DateTime UTC'], '2025-02-23 06:21:00');
});

test('derives event search terms from only local games in the requested year', () => {
  const terms = getLeaguepediaEventSearchTerms([
    { game_id: 'grid-lck-a', started_at: '2025-02-01T10:00:00Z', game_number: 1, team1_name: 'A', team2_name: 'B', event: 'LCK Spring' },
    { game_id: 'grid-lck-b', started_at: '2025-02-02T10:00:00Z', game_number: 1, team1_name: 'A', team2_name: 'B', event: 'LCK Spring' },
    { game_id: 'grid-academic', started_at: '2025-03-01T10:00:00Z', game_number: 1, team1_name: 'C', team2_name: 'D', event: 'Academic Esports World Tournament' },
    { game_id: 'grid-worlds', started_at: '2026-10-01T10:00:00Z', game_number: 1, team1_name: 'C', team2_name: 'D', event: 'Worlds' },
  ], 2025);
  assert.deepEqual(terms, ['LCK']);
});