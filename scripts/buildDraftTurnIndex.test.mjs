import assert from 'node:assert/strict';
import test from 'node:test';
import { draftTurnIndexManifestOutputs, getDraftValidationError, getObjectiveKind, toObjectiveObservation } from './buildDraftTurnIndex.mjs';
import { getDraftSequence } from '../src/core/draftCore.ts';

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