import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createSeriesStateEnvelope,
  fetchGridSeriesState,
  GRID_SERIES_STATE_ENDPOINTS,
  GRID_SERIES_STATE_QUERY,
} from './gridSeriesState.mjs';

test('fetches Series State from the selected GRID tier using x-api-key and GraphQL variables', async () => {
  let requestedUrl;
  let requestedOptions;
  const expectedState = { id: 'series-1', games: [{ id: 'game-1' }] };
  const state = await fetchGridSeriesState('series-1', {
    apiKey: 'secret-test-key',
    apiTier: 'open',
    fetchImpl: async (url, options) => {
      requestedUrl = url;
      requestedOptions = options;
      return Response.json({ data: { seriesState: expectedState } });
    },
  });

  assert.equal(requestedUrl, GRID_SERIES_STATE_ENDPOINTS.open);
  assert.equal(requestedOptions.method, 'POST');
  assert.equal(requestedOptions.headers['x-api-key'], 'secret-test-key');
  const request = JSON.parse(requestedOptions.body);
  assert.equal(request.variables.id, 'series-1');
  assert.equal(request.query, GRID_SERIES_STATE_QUERY);
  assert.deepEqual(state, expectedState);
});

test('supports the commercial GRID endpoint without allowing arbitrary credential destinations', async () => {
  let requestedUrl;
  await fetchGridSeriesState('series-1', {
    apiKey: 'secret-test-key',
    apiTier: 'commercial',
    fetchImpl: async (url) => {
      requestedUrl = url;
      return Response.json({ data: { seriesState: { id: 'series-1', games: [] } } });
    },
  });
  assert.equal(requestedUrl, GRID_SERIES_STATE_ENDPOINTS.commercial);

  await assert.rejects(() => fetchGridSeriesState('series-1', {
    apiKey: 'secret-test-key',
    apiTier: 'https://attacker.example/graphql',
    fetchImpl: async () => assert.fail('must not fetch an arbitrary endpoint'),
  }), /API tier/);
});

test('fails closed for missing keys, GraphQL errors, missing series, and mismatched series IDs', async () => {
  await assert.rejects(() => fetchGridSeriesState('series-1', {
    apiKey: '', fetchImpl: async () => assert.fail('must not fetch without a key'),
  }), /GRID_API_KEY/);
  await assert.rejects(() => fetchGridSeriesState('series-1', {
    apiKey: 'key', fetchImpl: async () => Response.json({ errors: [{ message: 'Access denied' }] }),
  }), /Access denied/);
  await assert.rejects(() => fetchGridSeriesState('series-1', {
    apiKey: 'key', fetchImpl: async () => Response.json({ data: { seriesState: null } }),
  }), /no Series State/);
  await assert.rejects(() => fetchGridSeriesState('series-1', {
    apiKey: 'key', fetchImpl: async () => Response.json({ data: { seriesState: { id: 'series-2', games: [] } } }),
  }), /returned series series-2/);
});

test('wraps a fetched final state as an absolute observation and never fabricates event time', () => {
  const state = { id: 'series-1', games: [{ id: 'game-1', clock: { currentSeconds: 100 }, teams: [] }] };
  const [envelope] = createSeriesStateEnvelope(state);
  assert.equal(envelope.occurredAt, undefined);
  assert.equal(envelope.events[0].seriesState, state);
  assert.equal(envelope.events[0].type, 'grid-series-state-snapshot');
});