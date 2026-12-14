import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';
import { parseGridFileDownloadJsonl } from './gridFileDownload.mjs';
import { createReplayBuilder } from '../src/domain/replay/ReplayBundle.ts';
import { toGameReplayBundle } from './buildReplayBundles.mjs';

const seriesId = 'series-1';
const gameId = 'game-1';

test('parses JSONL line by line and keeps state deltas out of absolute replay envelopes', async () => {
  const transactions = [
    {
      id: 'tx-1',
      correlationId: 'corr-1',
      seriesId,
      sequenceNumber: 1,
      sessionSequenceNumber: 9,
      occurredAt: '2026-01-01T10:00:00Z',
      publishedAt: '2026-01-01T10:00:01Z',
      events: [{
        id: 'kill-1',
        type: 'player-killed-player',
        action: 'kill',
        includesFullState: false,
        revertedEventId: 'prior-event',
        actor: { id: 'p-blue', state: { teamId: 'team-blue', side: 'blue', clock: { currentSeconds: 123 } } },
        target: { id: 'p-red', state: { teamId: 'team-red', side: 'red' } },
        seriesStateDelta: { games: [{ id: gameId, teams: [{ id: 'team-blue', kills: 1 }] }] },
      }],
    },
    {
      id: 'tx-2',
      seriesId,
      sequenceNumber: 2,
      events: [{
        id: 'full-state-1',
        type: 'series-state-updated',
        seriesState: { id: seriesId, games: [{ id: gameId, clock: { currentSeconds: 200 }, teams: [{ id: 'team-blue', side: 'blue', netWorth: 1000 }] }] },
      }],
    },
  ];
  const jsonl = `${transactions.map((transaction) => JSON.stringify(transaction)).join('\r\n')}\r\n`;
  const records = await parseGridFileDownloadJsonl(Readable.from([jsonl]), { seriesId });
  const game = records.get(gameId);
  assert.ok(game);
  assert.equal(game.envelopes.length, 2);
  assert.equal(game.envelopes[0].correlationId, 'corr-1');
  assert.equal(game.envelopes[0].sessionSequenceNumber, 9);
  assert.equal(game.envelopes[0].publishedAt, '2026-01-01T10:00:01Z');
  assert.deepEqual(game.envelopes[0].events[0].seriesStateDelta.games[0].id, gameId);
  assert.equal(game.envelopes[0].events[0].revertedEventId, 'prior-event');
  assert.equal(game.envelopes[1].events[0].seriesState.games[0].clock.currentSeconds, 200);
  assert.equal(game.events.length, 1);
  assert.deepEqual(game.events[0], {
    id: 'game-1:tx-1:kill-1',
    gameSeconds: 123,
    occurredAt: '2026-01-01T10:00:00Z',
    type: 'player-killed-player',
    category: 'kill',
    actorId: 'p-blue',
    actorTeamId: 'team-blue',
    actorSide: 'blue',
    targetId: 'p-red',
    targetTeamId: 'team-red',
    targetSide: 'red',
  });
  const bundle = toGameReplayBundle(seriesId, gameId, game.envelopes, undefined, 'grid-file-download');
  assert.deepEqual(createReplayBuilder(bundle).observationTimes(gameId), [200]);
});

test('does not infer an event timestamp from a later full-state clock or misassign multi-game events', async () => {
  const transaction = {
    seriesId,
    events: [{
      type: 'player-killed-player',
      seriesState: { id: seriesId, games: [
        { id: 'game-1', clock: { currentSeconds: 500 } },
        { id: 'game-2', clock: { currentSeconds: 600 } },
      ] },
    }],
  };
  const records = await parseGridFileDownloadJsonl(Readable.from([`${JSON.stringify(transaction)}\n`]), { seriesId });
  assert.deepEqual([...records.keys()].sort(), ['game-1', 'game-2']);
  assert.ok([...records.values()].every(({ events }) => events.length === 0));
});

test('rejects malformed or mismatched JSONL records with a line-specific error', async () => {
  await assert.rejects(() => parseGridFileDownloadJsonl(Readable.from(['{"seriesId":"other","events":[]}\n']), { seriesId }), /line 1 belongs to series other/);
  await assert.rejects(() => parseGridFileDownloadJsonl(Readable.from(['{}\n{"seriesId":"other","events":[]}\n']), { seriesId }), /line 2 belongs to series other/);
  await assert.rejects(() => parseGridFileDownloadJsonl(Readable.from(['{}\nnot-json\n']), { seriesId: undefined }), /line 2/);
});