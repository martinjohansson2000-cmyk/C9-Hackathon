import assert from 'node:assert/strict';
import test from 'node:test';
import { loadReplayBundle } from './replayLoader.ts';

const validBundle = { version: 1, seriesId: 'series-1', gameId: 'game-1', envelopes: [], events: [] };

test('loads a valid bundle and requests the encoded dual-path replay URL', async () => {
  const urls = [];
  const result = await loadReplayBundle({
    seriesId: 'series-1',
    gameId: 'game 1/x',
    fetchImpl: async (url) => {
      urls.push(String(url));
      return new Response(JSON.stringify({ ...validBundle, gameId: 'game 1/x' }), { status: 200 });
    },
  });
  assert.equal(result.status, 'ready');
  assert.equal(result.bundle.gameId, 'game 1/x');
  assert.deepEqual(urls, ['/grid-data/replays/game%201%2Fx.json']);
});

test('resolves missing, unreachable, and invalid bundles to a clean unavailable state', async () => {
  const missing = await loadReplayBundle({
    seriesId: 'series-1', gameId: 'game-1',
    fetchImpl: async () => new Response('', { status: 404 }),
  });
  assert.deepEqual(missing, { status: 'unavailable', reason: 'missing' });

  const unreachable = await loadReplayBundle({
    seriesId: 'series-1', gameId: 'game-1',
    fetchImpl: async () => { throw new Error('network down'); },
  });
  assert.deepEqual(unreachable, { status: 'unavailable', reason: 'unreachable' });

  const serverError = await loadReplayBundle({
    seriesId: 'series-1', gameId: 'game-1',
    fetchImpl: async () => new Response('', { status: 500 }),
  });
  assert.deepEqual(serverError, { status: 'unavailable', reason: 'unreachable' });

  const malformedJson = await loadReplayBundle({
    seriesId: 'series-1', gameId: 'game-1',
    fetchImpl: async () => new Response('not json', { status: 200 }),
  });
  assert.deepEqual(malformedJson, { status: 'unavailable', reason: 'invalid' });

  const wrongSchema = await loadReplayBundle({
    seriesId: 'series-1', gameId: 'game-1',
    fetchImpl: async () => new Response(JSON.stringify({ version: 99 }), { status: 200 }),
  });
  assert.deepEqual(wrongSchema, { status: 'unavailable', reason: 'invalid' });

  const mismatchedGame = await loadReplayBundle({
    seriesId: 'series-1', gameId: 'game-1',
    fetchImpl: async () => new Response(JSON.stringify({ ...validBundle, gameId: 'other-game' }), { status: 200 }),
  });
  assert.deepEqual(mismatchedGame, { status: 'unavailable', reason: 'invalid' });
});
