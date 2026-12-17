import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildChampionNameMap,
  canonicalPatchForOraclesRow,
  crossSourceGameKey,
  normalizeChampionKey,
  normalizeOraclesGame,
  ORACLES_STATS_HEADER,
  isOraclesArchiveScoutingEligibleDate,
  isOraclesScoutingEligibleDate,
  mergeOraclesScoutingGames,
} from './importOraclesElixir.mjs';

const championMap = buildChampionNameMap(
  Array.from({ length: 20 }, (_, index) => ({ id: index + 1, name: `Champ${index + 1}` })),
);

function participantRows({ bansComplete = true } = {}) {
  const positions = ['top', 'jungle', 'mid', 'adc', 'support'];
  const makeRow = (side, slot) => {
    const participantid = side === 'blue' ? slot + 1 : slot + 6;
    const championNumber = side === 'blue' ? slot + 1 : slot + 6;
    const banBase = side === 'blue' ? 11 : 16;
    return {
      gameid: '999-999_game_1',
      datacompleteness: 'complete',
      url: '',
      league: 'LCK',
      year: '2026',
      split: 'Spring',
      playoffs: '0',
      date: '2026-02-01 17:00:00',
      game: '1',
      patch: '16.5',
      participantid: String(participantid),
      side: side === 'blue' ? 'Blue' : 'Red',
      position: positions[slot],
      playername: `${side}-player-${slot}`,
      playerid: `oe:player:${side}-${slot}`,
      teamname: side === 'blue' ? 'Blue Team' : 'Red Team',
      teamid: `oe:team:${side}`,
      firstPick: side === 'blue' && slot === 0 ? '1' : '0',
      champion: `Champ${championNumber}`,
      gamelength: '1800',
      kills: String(slot + 1),
      deaths: String(slot),
      assists: String(slot + 2),
      totalgold: String(12000 + slot),
      earnedgold: '11000',
      'total cs': String(250 + slot),
      minionkills: '220',
      monsterkills: '30',
      damagetochampions: String(20000 + slot),
      visionscore: String(40 + slot),
      dragons: side === 'blue' ? '2' : '1',
      barons: side === 'blue' ? '1' : '0',
      heralds: side === 'blue' ? '1' : '0',
      void_grubs: side === 'blue' ? '6' : '3',
      atakhans: side === 'blue' ? '1' : '0',
      towers: side === 'blue' ? '8' : '4',
      inhibitors: side === 'blue' ? '2' : '1',
      teamkills: side === 'blue' ? '20' : '12',
      teamdeaths: side === 'blue' ? '12' : '20',
      opp_dragons: side === 'blue' ? '1' : '2',
      elementaldrakes: side === 'blue' ? '1' : '0',
      elders: side === 'blue' ? '0' : '1',
      turretplates: side === 'blue' ? '40' : '35',
      wardsplaced: String(10 + slot),
      wardskilled: String(7 + slot),
      controlwardsbought: String(5 + slot),
      opp_void_grubs: side === 'blue' ? '3' : '6',
      opp_heralds: side === 'blue' ? '0' : '1',
      opp_barons: side === 'blue' ? '0' : '1',
      opp_towers: side === 'blue' ? '4' : '8',
      opp_inhibitors: side === 'blue' ? '1' : '2',
      golddiffat10: String((side === 'blue' ? 100 : -100) + slot),
      golddiffat15: String((side === 'blue' ? 250 : -250) + slot),
      ban1: side === 'blue' && !bansComplete ? '' : `Champ${banBase}`,
      ban2: `Champ${banBase + 1}`,
      ban3: `Champ${banBase + 2}`,
      ban4: `Champ${banBase + 3}`,
      ban5: `Champ${banBase + 4}`,
      result: side === 'blue' ? '1' : '0',
    };
  };
  return [
    ...Array.from({ length: 5 }, (_, slot) => makeRow('blue', slot)),
    ...Array.from({ length: 5 }, (_, slot) => makeRow('red', slot)),
  ];
}

test('canonical patch resolves annual aliases without rewriting historical season patches', () => {
  assert.equal(canonicalPatchForOraclesRow({ date: '2026-02-01 17:00:00', patch: '16.5' }), '26.05');
  assert.equal(canonicalPatchForOraclesRow({ date: '2014-01-14 17:52:02', patch: '3.15' }), '3.15');
  assert.equal(canonicalPatchForOraclesRow({ date: '2025-01-15 17:00:00', patch: '15.1' }), '25.S1.1');
  assert.equal(canonicalPatchForOraclesRow({ date: '2025-02-19 17:00:00', patch: '15.4' }), '25.4');
  assert.equal(canonicalPatchForOraclesRow({ date: '2025-04-30 17:00:00', patch: '25.S2.1' }), '');
  assert.equal(canonicalPatchForOraclesRow({ date: '2025-01-08 17:00:00', patch: 'V25.S1.1' }), '25.S1.1');
});

test('champion name keys normalize apostrophes and spacing for cross-source mapping', () => {
  assert.equal(normalizeChampionKey("K'Sante"), 'ksante');
  assert.equal(normalizeChampionKey('Kai’Sa'), 'kaisa');
  const map = buildChampionNameMap([{ id: 7, name: "K'Sante" }, { id: 8, name: 'Kai’Sa' }]);
  assert.equal(map.get(normalizeChampionKey('KSante')), 7);
  assert.equal(map.get(normalizeChampionKey("Kai'Sa")), 8);
});

test('cross-source key uses date, sorted teams, and game number', () => {
  const a = crossSourceGameKey({ startedAt: '2026-02-01T17:00:00.000Z', teamNames: ['Blue Team', 'Red Team'], gameNumber: 1 });
  const b = crossSourceGameKey({ startedAt: '2026-02-01T09:00:00.000Z', teamNames: ['red team', 'BLUE TEAM'], gameNumber: '1' });
  assert.equal(a, b);
});

test('normalizes a complete Oracle game into hub rows and a canonical 20-action scouting game', () => {
  const normalized = normalizeOraclesGame(participantRows(), championMap);

  assert.equal(normalized.gameRow[2], 'oe:999-999_game_1');
  assert.equal(normalized.gameRow[6], '26.05', 'patch canonicalized by annual-cycle year and sequence');
  assert.equal(normalized.gameRow[9], 'oe:team:blue', 'winner team id from the result=1 rows');
  assert.equal(normalized.rosterRows.length, 10);
  assert.equal(normalized.rolesByPlayer['oe:player:blue-3'], 'Bot', 'adc position normalizes to Bot');
  assert.equal(normalized.rosterRows.find((row) => row[7] === 'oe:player:blue-3')?.[12], 'Bot', 'hub roster rows carry the normalized role column');
  assert.deepEqual(normalized.bansBySide.blue, ['Champ11', 'Champ12', 'Champ13', 'Champ14', 'Champ15']);
  assert.equal(normalized.rolesByPlayer['oe:player:red-0'], 'Top');

  assert.ok(normalized.scoutingGame, 'complete mapped draft produces a scouting game');
  assert.equal(normalized.scoutingGame.actions.length, 20);
  assert.deepEqual(
    normalized.scoutingGame.actions.filter((action) => action.type === 'pick').map((action) => action.pickSlot),
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    'pick slots are global draft order',
  );
  assert.ok(normalized.scoutingGame.actions.filter((action) => action.type === 'ban').every((action) => action.pickSlot === undefined));
  assert.equal(new Set(normalized.scoutingGame.actions.map((action) => action.championId)).size, 20, 'no champion repeats across picks and bans');
  assert.equal(normalized.scoutingGame.seasonYear, 2026);
  assert.equal(normalized.scoutingGame.isFearlessEra, true);
  assert.equal(normalized.scoutingGame.hasExactPickOrder, false, 'reconstructed OE order is flagged synthetic');
  assert.equal(normalized.scoutingGame.hasItemData, false, 'Oracle rows contain no participant inventory fields');
  assert.equal(normalized.scoutingGame.itemParticipants, undefined, 'item purchases are never fabricated');
});

test('placeholder accounts invalidate Oracle sessions and player names are trimmed', () => {
  const rows = participantRows();
  rows[0].playername = ' LECTest1 ';
  rows[1].playername = ' Player One ';
  const normalized = normalizeOraclesGame(rows, championMap);

  assert.equal(normalized.invalidSession, true);
  assert.ok(normalized.invalidSessionReasons.includes('placeholder_account'));
  assert.equal(normalized.rosterRows.find((row) => row[7] === rows[1].playerid)?.[8], 'Player One');
});

test('legacy team names preserve sessions with absent IDs while missing side names invalidate them', () => {
  const legacyRows = participantRows().map((row) => ({ ...row, teamid: '' }));
  const legacy = normalizeOraclesGame(legacyRows, championMap);
  assert.equal(legacy.invalidSession, false);
  assert.equal(legacy.gameRow[11], 'Blue Team');
  assert.equal(legacy.gameRow[15], 'Red Team');

  const missingSideRows = participantRows().map((row) => ({
    ...row,
    ...(row.side === 'Red' ? { teamname: '' } : {}),
  }));
  const missingSide = normalizeOraclesGame(missingSideRows, championMap);
  assert.equal(missingSide.invalidSession, true);
  assert.ok(missingSide.invalidSessionReasons.includes('missing_team_identity'));
});

test('imported series identity uses a sorted team pair regardless of Blue/Red order', () => {
  const normal = normalizeOraclesGame(participantRows(), championMap);
  const reversedRows = participantRows().map((row) => ({
    ...row,
    side: row.side === 'Blue' ? 'Red' : 'Blue',
    teamname: row.teamname === 'Blue Team' ? 'Red Team' : 'Blue Team',
    teamid: row.teamid === 'oe:team:blue' ? 'oe:team:red' : 'oe:team:blue',
    firstPick: row.firstPick === '1' ? '0' : '1',
    gameid: '999-999_game_2',
  }));
  const reversed = normalizeOraclesGame(reversedRows, championMap);

  assert.equal(normal.seriesRow[0], reversed.seriesRow[0]);
  assert.equal(normal.gameRow[1], reversed.gameRow[1]);
});

test('normalizes the full Oracle per-player and per-team scoreboard schema without inventing blank values', () => {
  const rows = participantRows();
  rows[0].damagetochampions = '';
  const normalized = normalizeOraclesGame(rows, championMap);
  const columns = ORACLES_STATS_HEADER.split(',');
  const values = Object.fromEntries(columns.map((column, index) => [column, normalized.statsRows[0][index]]));

  assert.equal(values.kills, '1');
  assert.equal(values.gold, '12000');
  assert.equal(values.cs, '250');
  assert.equal(values.damage, '');
  assert.equal(values.vision, '40');
  assert.equal(values.duration_sec, '1800');
  assert.equal(values.dragons, '2');
  assert.equal(values.grubs, '6');
  assert.equal(values.team_kills, '20');
  assert.equal(values.opponent_dragons, '1');
  assert.equal(values.wards_placed, '10');
  assert.equal(values.gold_diff_10, '100');
  assert.equal(values.gold_diff_15, '250');
  assert.ok(normalized.statsRows.every((row) => row.length === columns.length));
  assert.doesNotMatch(JSON.stringify(normalized.statsRows), /NaN|undefined/);
});

test('2014 Oracle ingestion deduplicates player rows before roster and scoreboard serialization', () => {
  const rows = participantRows();
  rows[0].year = '2014';
  rows[0].date = '2014-06-01 17:00:00';
  rows[0].patch = '3.15';
  rows[0].gameid = '2014-duplicate-roster';
  rows.push({
    ...rows[0],
    participantid: '1.5',
    playername: ' blue-player-0 ',
    champion: 'Wrong Shifted Champion',
    kills: '999',
  });

  const normalized = normalizeOraclesGame(rows, championMap);

  assert.equal(normalized.gameRow[6], '3.15', 'pre-2024 season patch identifiers are not rewritten as 2024 annual patches');
  assert.equal(normalized.rosterRows.length, 10);
  assert.equal(normalized.statsRows.length, 10);
  assert.equal(new Set(normalized.rosterRows.map((row) => `${row[6]}|${row[7]}`)).size, 10);
  assert.equal(normalized.rosterRows.find((row) => row[7] === 'oe:player:blue-0')?.[10], 'Champ1');
  assert.equal(normalized.statsRows[0][4], '1', 'the canonical player row retains its measured KDA');
  assert.ok(normalized.scoutingGame, 'complete pre-Fearless drafts remain available for historical scouting');
  assert.equal(normalized.scoutingGame.hasExactPickOrder, false);
  assert.doesNotMatch(JSON.stringify(normalized), /NaN|undefined/);
});

test('pre-2025 Oracle games support historical scouting but remain excluded from exact-order inference', () => {
  assert.equal(isOraclesScoutingEligibleDate('2014-06-01'), true);
  assert.equal(isOraclesScoutingEligibleDate('2024-12-31'), true);
  assert.equal(isOraclesScoutingEligibleDate('2025-12-31'), true);
  assert.equal(isOraclesScoutingEligibleDate('2026-01-01'), true);
  assert.equal(isOraclesScoutingEligibleDate('2027-01-01'), false);
  const imported = normalizeOraclesGame(participantRows(), championMap).scoutingGame;
  assert.equal(imported.hasExactPickOrder, false, 'synthetic canonical actions are never marked as observed turn order');
  assert.equal(isOraclesArchiveScoutingEligibleDate('2014-06-01'), true);
  assert.equal(isOraclesArchiveScoutingEligibleDate('2013-12-31'), false);
});

test('Oracle index refresh enriches existing team aliases idempotently without rewriting draft actions', () => {
  const original = [
    { gameId: 'oe:existing', source: undefined, hasExactPickOrder: false, actions: [{ type: 'pick', championId: 7 }] },
    { gameId: 'grid:existing', source: 'grid', actions: [{ type: 'pick', championId: 8 }] },
  ];
  const incoming = [
    { gameId: 'oe:existing', source: 'oracles_elixir', team1Id: 'oe-a', team2Id: 'oe-b', team1Name: 'Legacy Org', team2Name: 'Rival', actions: [{ type: 'pick', championId: 99 }] },
    { gameId: 'oe:new', source: 'oracles_elixir', team1Id: 'oe-c', team2Id: 'oe-d', team1Name: 'New Org', team2Name: 'Rival', actions: [{ type: 'pick', championId: 9 }] },
  ];
  const merged = mergeOraclesScoutingGames(original, incoming);

  assert.equal(merged.games.length, 3);
  assert.equal(merged.appendedCount, 1);
  assert.equal(merged.metadataUpdated, 1);
  assert.equal(merged.games[0].team1Name, 'Legacy Org');
  assert.equal(merged.games[0].hasItemData, false, 'older Oracle index rows gain explicit unavailable item coverage');
  assert.equal(merged.games[2].hasItemData, false, 'new Oracle records explicitly report unavailable item data');
  assert.deepEqual(merged.games[0].actions, original[0].actions, 'the original actions remain unchanged');
  assert.deepEqual(original[0], { gameId: 'oe:existing', source: undefined, hasExactPickOrder: false, actions: [{ type: 'pick', championId: 7 }] }, 'source index rows remain immutable');
  const repeated = mergeOraclesScoutingGames(merged.games, incoming);
  assert.equal(repeated.appendedCount, 0);
  assert.equal(repeated.metadataUpdated, 0);
});

test('incomplete bans keep the game hub-importable but out of scouting', () => {
  const normalized = normalizeOraclesGame(participantRows({ bansComplete: false }), championMap);
  assert.equal(normalized.scoutingGame, null);
  assert.equal(normalized.gameRow[2], 'oe:999-999_game_1', 'hub row is still produced');
  assert.equal(normalized.rosterRows.length, 10);
});
