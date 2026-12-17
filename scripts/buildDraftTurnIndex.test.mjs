import assert from 'node:assert/strict';
import test from 'node:test';
import { canonicalPatchId, draftTurnIndexManifestOutputs, getDraftValidationError, getObjectiveKind, toDraftScoutingGame, toObjectiveObservation } from './buildDraftTurnIndex.mjs';
import { getDraftSequence } from '../src/core/draftCore.ts';
import { PatchVersionSchema } from '../src/core/ingestionSchemas.ts';
import { DRAFT_TURN_INDEX_VERSION } from '../src/services/DraftTurnHistory.ts';

test('draft turn index schema version is v5', () => {
  assert.equal(DRAFT_TURN_INDEX_VERSION, 5);
});

test('patch ingestion canonicalizes supported aliases and rejects nonexistent era labels', () => {
  assert.equal(canonicalPatchId('14.3'), '14.3');
  assert.equal(canonicalPatchId('15.1.1'), '25.S1.1');
  assert.equal(canonicalPatchId('20.1'), '10.1', 'calendar-year labels use the historical Riot patch identity');
  assert.equal(canonicalPatchId('26.01'), '26.01');
  assert.equal(canonicalPatchId('12.24'), '');
  assert.equal(canonicalPatchId('25.S2.1'), '');
  assert.equal(PatchVersionSchema.safeParse('25.S1.3').success, true);
  assert.equal(PatchVersionSchema.safeParse('25.S1.4').success, false);
  assert.equal(PatchVersionSchema.safeParse('12.24').success, false);
  assert.equal(PatchVersionSchema.safeParse('20.1').success, true);
});

test('validates turns from first-action selection priority independently of map side', () => {
  const game = {team1Id: 'blue-team', team1Side: 'blue', team2Id: 'red-team', team2Side: 'red'};
  for (const firstSide of ['blue', 'red']) {
    const actions = getDraftSequence(firstSide).map(({side, type}, index) => ({
      sequenceNumber: index + 1,
      teamId: side === 'blue' ? game.team1Id : game.team2Id,
      type,
      championId: index + 1,
    }));
    assert.equal(getDraftValidationError(actions, game), undefined);
    if (firstSide === 'red') {
      const invalid = actions.map((action) => ({...action}));
      invalid[0].teamId = game.team1Id;
      assert.equal(getDraftValidationError(invalid, game)?.reason, 'sideOrder');
    }
  }
});

test('rejects repeated champion actions before indexing turn evidence', () => {
  const game = {team1Id: 'blue-team', team1Side: 'blue', team2Id: 'red-team', team2Side: 'red'};
  const actions = getDraftSequence('blue').map(({side, type}, index) => ({
    sequenceNumber: index + 1,
    teamId: side === 'blue' ? game.team1Id : game.team2Id,
    type,
    championId: index + 1,
  }));
  actions[19].championId = actions[0].championId;

  assert.equal(getDraftValidationError(actions, game)?.reason, 'duplicateChampion');
});

test('scouting records preserve validated chronology, side attribution and global pick slots', () => {
  const game = {
    seriesId: 'series-1', gameId: 'game-1', gameNumber: 1, patch: '16.23',
    startedAt: '2026-01-01T10:00:00Z',
    winnerTeamId: 'red-team',
    team1Id: 'blue-team', team1Side: 'blue', team2Id: 'red-team', team2Side: 'red',
  };
  const actions = getDraftSequence('blue').map(({ side, type }, index) => ({
    sequenceNumber: index + 1,
    type,
    teamId: side === 'blue' ? game.team1Id : game.team2Id,
    championId: index + 1,
  }));

  assert.equal(getDraftValidationError(actions, game), undefined);
  const record = toDraftScoutingGame(game, actions);
  assert.equal(record.seriesId, 'series-1');
  assert.equal(record.gameId, 'game-1');
  assert.equal(record.actions.length, 20);
  assert.deepEqual(record.actions.slice(6, 12).map(({ pickSlot }) => pickSlot), [1, 2, 3, 4, 5, 6]);
  assert.equal(record.actions[19].pickSlot, 10);
  assert.equal(record.actions[0].teamId, 'blue-team');
  assert.equal(record.actions[1].side, 'red');
  assert.equal(record.winnerTeamId, 'red-team');
  assert.equal(record.patch, '26.23', 'indexed scouting games use canonical annual patch identifiers');
  assert.equal(record.seasonYear, 2026);
  assert.equal(record.isFearlessEra, true);
  assert.equal(record.hasExactPickOrder, true, 'builder games carry real sequential Series State order');
});

test('GRID scouting games index observed participant inventories without inventing missing item data', () => {
  const game = {
    seriesId: 'series-items', gameId: 'game-items', gameNumber: 1, patch: '26.23',
    startedAt: '2026-10-01T10:00:00Z', team1Id: 'blue-team', team1Side: 'blue', team2Id: 'red-team', team2Side: 'red',
  };
  const actions = getDraftSequence('blue').map(({ side, type }, index) => ({
    sequenceNumber: index + 1,
    type,
    teamId: side === 'blue' ? game.team1Id : game.team2Id,
    championId: index + 1,
  }));
  const record = toDraftScoutingGame(game, actions, 'LCK', {
    teams: [{ players: [
      { character: { id: 'grid-champion-1' }, inventory: { items: [
        { id: 'item-uuid-1', name: 'Test Item', quantity: 1 },
        { numericId: 3001, name: 'Boots', quantity: 1 },
      ] } },
      { character: { id: 'grid-champion-2' } },
    ] }],
  }, new Map([['grid-champion-1', 42], ['grid-champion-2', 43]]));

  assert.equal(record.hasItemData, true);
  assert.deepEqual(record.itemParticipants, [{
    championId: 42, hasItemData: true, itemIds: ['item-uuid-1', '3001'], itemNames: ['Test Item', 'Boots'],
  }]);
  const unavailable = toDraftScoutingGame(game, actions);
  assert.equal(unavailable.hasItemData, false);
  assert.equal(unavailable.itemParticipants, undefined);
});

test('maps GRID objective kills to explicit macro categories', () => {
  assert.equal(getObjectiveKind('player-killed-ATierNPC', 'SRU_Dragon_Water'), 'dragon');
  assert.equal(getObjectiveKind('player-killed-ATierNPC', 'SRU_Baron'), 'baron');
  assert.equal(getObjectiveKind('player-killed-BTierNPC', 'SRU_RiftHerald'), 'herald');
  assert.equal(getObjectiveKind('player-killed-STierNPC', 'SRU_VoidGrub'), 'void-grubs');
  assert.equal(getObjectiveKind('player-killed-ATierNPC', 'SRU_Atakhan'), 'atakhan');
  assert.equal(getObjectiveKind('player-completed-destroyTower'), 'tower');
  assert.equal(getObjectiveKind('player-killed-BTierNPC', 'SRU_Blue'), undefined);
});

test('keeps game, team and player attribution on objective observations', () => {
  const event = {
    type: 'player-killed-ATierNPC',
    actor: { id: 'player-1', state: { teamId: 'team-1' } },
    target: { id: 'SRU_Dragon_Fire' },
    seriesStateDelta: { games: [{ id: 'game-1' }] },
  };

  assert.deepEqual(toObjectiveObservation(event, '2026-01-01T10:06:00.000Z'), {
    gameId: 'game-1',
    kind: 'dragon',
    teamId: 'team-1',
    playerId: 'player-1',
    occurredAt: '2026-01-01T10:06:00.000Z',
  });
  assert.equal(toObjectiveObservation({ ...event, actor: { state: {} } }, event.occurredAt), undefined);
});

test('cache-only indexing omits the public export but retains the private Parquet cache', () => {
  const normal = draftTurnIndexManifestOutputs();
  const cacheOnly = draftTurnIndexManifestOutputs(true);

  assert.equal(normal.length, 2);
  assert.equal(cacheOnly.length, 1);
  assert.match(cacheOnly[0].path, /\.draft-lab[\\/]analytics-cache[\\/]draft-turn-picks\.parquet$/);
});

test('public-index-only manifest mode does not declare the existing private cache as an output', () => {
  const publicIndexOnly = draftTurnIndexManifestOutputs(false, true);
  const noOutputs = draftTurnIndexManifestOutputs(true, true);

  assert.equal(publicIndexOnly.length, 1);
  assert.equal(publicIndexOnly[0].name, 'Public draft-turn index');
  assert.equal(noOutputs.length, 0);
});