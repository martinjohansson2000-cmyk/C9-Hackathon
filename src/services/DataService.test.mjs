import assert from 'node:assert/strict';
import test from 'node:test';
import { DataService } from './DataService.ts';
import { GridRosterRowSchema, MatchDataSchema, parseGridRosterRow, PatchVersionSchema, SerializedDraftTurnStateSchema } from '../core/ingestionSchemas.ts';

const validMatch = {
  matchId: 'game-001',
  gameNumber: 1,
  patch: '16.2',
  region: 'EMEA',
  tier: 'Pro',
  teams: { blue: 'Team A', red: 'Team B' },
  participants: [{ summonerName: 'Player One', championId: 1, role: 'Bot', team: 'blue' }],
  bans: [{ championId: 2, team: 'red', pickTurn: 1 }],
  picks: [{ championId: 1, team: 'blue', pickTurn: 7 }],
  winner: 'blue',
  duration: 1800,
  timestamp: 1760000000000,
};

test('strict match schema validates patch, player identity, roles, and nested records', () => {
  assert.equal(MatchDataSchema.safeParse(validMatch).success, true);
  assert.equal(MatchDataSchema.safeParse({
    ...validMatch,
    participants: [{ ...validMatch.participants[0], role: 'adc', team: 'BLUE' }],
  }).success, true);
  assert.equal(PatchVersionSchema.safeParse('16.2.1').success, true);
  assert.equal(PatchVersionSchema.safeParse('Spring 2026').success, false);
  assert.equal(MatchDataSchema.safeParse({ ...validMatch, patch: 'unknown' }).success, false);
  assert.equal(MatchDataSchema.safeParse({
    ...validMatch,
    participants: [{ ...validMatch.participants[0], role: 'Roamer' }],
  }).success, false);
  assert.equal(MatchDataSchema.safeParse({
    ...validMatch,
    participants: [{ ...validMatch.participants[0], summonerName: '  ' }],
  }).success, false);
  assert.equal(MatchDataSchema.safeParse({ ...validMatch, unexpected: true }).success, false);
  assert.equal(GridRosterRowSchema.safeParse({ game_id: 'g1', player_id: 1001, team_id: 'blue-1', character_name: 'Rakan', title: 'lol' }).success, true);
  assert.equal(GridRosterRowSchema.safeParse({ game_id: 'g1', player_id: 'p1', team_id: 'blue-1', character_name: 'Rakan', unused: 'vendor field' }).success, false);
  assert.equal(parseGridRosterRow({ game_id: 'g1', player_id: 'p1', team_id: 'blue-1', character_name: 'Rakan', unused: 'vendor field' }).success, true);
  const withRole = parseGridRosterRow({ game_id: 'g1', player_id: 'p1', team_id: 'blue-1', character_name: 'Rakan', role: 'Support' });
  assert.equal(withRole.success, true, 'an explicit roster role column is forwarded when present');
  assert.equal(withRole.data.role, 'Support');
  assert.equal(GridRosterRowSchema.safeParse({ game_id: '', player_id: 'p1', team_id: 'blue-1', character_name: 'Rakan' }).success, false);
});

test('serialized turn schema rejects duplicate actions and inconsistent progress', () => {
  const state = {
    stepIndex: 2,
    firstSide: 'blue',
    picks: { blue: [10], red: [] },
    bans: { blue: [11], red: [] },
    unavailableChampions: [10, 11],
    fearlessPool: null,
  };
  assert.equal(SerializedDraftTurnStateSchema.safeParse(state).success, true);
  assert.equal(SerializedDraftTurnStateSchema.safeParse({
    ...state,
    picks: { blue: [10], red: [10] },
  }).success, false);
  assert.equal(SerializedDraftTurnStateSchema.safeParse({ ...state, stepIndex: 1 }).success, false);
  assert.equal(SerializedDraftTurnStateSchema.safeParse({ ...state, unavailableChampions: [10] }).success, false);
  assert.equal(SerializedDraftTurnStateSchema.safeParse({ ...state, unavailableChampions: [10, 11, 11] }).success, false);
});

test('JSON import quarantines malformed rows and preserves valid matches', async () => {
  const service = new DataService();
  const result = await service.parseJsonMatchData(JSON.stringify([
    validMatch,
    { ...validMatch, matchId: 'bad-patch', patch: 'unknown' },
    { ...validMatch, matchId: 'bad-player', participants: [{ ...validMatch.participants[0], championId: 0 }] },
  ]));

  assert.deepEqual(result.matches.map(({ matchId }) => matchId), ['game-001']);
  assert.equal(result.quarantinedRecords?.length, 2);
  assert.ok(result.quarantinedRecords?.[0].issues.some((issue) => issue.includes('patch')));
});

test('CSV import requires valid explicit values and handles quoted team names', async () => {
  const service = new DataService();
  const csv = [
    'matchId,gameNumber,patch,region,tier,blueTeam,redTeam,winner,duration,timestamp',
    'game-001,1,16.2,EMEA,Pro,"Team, A",Team B,blue,1800,1760000000000',
    'game-002,1,Unknown,EMEA,Pro,Team C,Team D,red,1800,1760000000001',
  ].join('\n');
  const result = await service.parseCsvMatchData(csv);

  assert.equal(result.matches.length, 1);
  assert.equal(result.matches[0].teams.blue, 'Team, A');
  assert.equal(result.quarantinedRecords?.length, 1);
  await assert.rejects(service.parseCsvMatchData('matchId,patch\ngame-001,Unknown'), /No valid match records/);
});