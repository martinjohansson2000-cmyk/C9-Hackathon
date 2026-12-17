import assert from 'node:assert/strict';
import test from 'node:test';
import { canonicalGameKey, dedupeGamesByCanonicalKey } from './gameIdentity.ts';

test('canonical game key prefers trimmed gameId and falls back to series + game number + start', () => {
  assert.equal(canonicalGameKey({ gameId: ' game-1 ' }), 'id:game-1');
  assert.equal(
    canonicalGameKey({ gameId: '', seriesId: 'series-1', gameNumber: 2, startedAt: '2026-01-01T00:00:00Z' }),
    'fallback:series-1:2:2026-01-01T00:00:00Z',
  );
  assert.equal(
    canonicalGameKey({ gameId: '   ', seriesId: 'series-1', gameNumber: '2', startedAt: '2026-01-01T00:00:00Z' }),
    'fallback:series-1:2:2026-01-01T00:00:00Z',
    'blank ids fall back instead of collapsing every id-less game into one key',
  );
  assert.notEqual(canonicalGameKey({}, 0), canonicalGameKey({}, 1), 'fully empty rows stay distinct by occurrence');
});

test('dedupe keeps the first occurrence per canonical key', () => {
  const games = [
    { gameId: 'game-1', marker: 'first' },
    { gameId: 'game-1', marker: 'duplicate' },
    { gameId: ' game-1 ', marker: 'whitespace-duplicate' },
    { gameId: '', seriesId: 'series-1', gameNumber: 2, startedAt: '2026-01-02T00:00:00Z', marker: 'fallback-first' },
    { gameId: '', seriesId: 'series-1', gameNumber: 2, startedAt: '2026-01-02T00:00:00Z', marker: 'fallback-duplicate' },
    { gameId: '', seriesId: 'series-1', gameNumber: 3, startedAt: '2026-01-02T00:00:00Z', marker: 'fallback-distinct' },
  ];
  const deduped = dedupeGamesByCanonicalKey(games);
  assert.deepEqual(deduped.map((game) => game.marker), ['first', 'fallback-first', 'fallback-distinct']);
});
