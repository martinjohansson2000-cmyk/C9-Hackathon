import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createSeriesStateEnvelope,
  fetchGridSeriesState,
  GridPermanentSeriesError,
  GRID_SERIES_STATE_BASE_QUERY,
  GRID_SERIES_STATE_CORE_QUERY,
  GRID_SERIES_STATE_ENDPOINTS,
  GRID_SERIES_STATE_NO_ROLES_QUERY,
  GRID_SERIES_STATE_QUERY,
  GRID_SERIES_STATE_REPLAY_QUERY,
  isPermanentGridSeriesFailure,
  summarizeSeriesStateCoverage,
} from './gridSeriesState.mjs';

test('fetches Series State with optional ordered draft actions and x-api-key headers', async () => {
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
  assert.match(request.query, /draftActions \{ sequenceNumber type drafter \{ id type \} draftable \{ id name \} \}/);
  assert.deepEqual(state, expectedState);
});

test('retries HTTP 429 Series State responses with backoff before succeeding', async () => {
  const delays = [];
  let calls = 0;
  const state = await fetchGridSeriesState('series-1', {
    apiKey: 'secret-test-key',
    baseDelayMs: 100,
    randomImpl: () => 0,
    sleepImpl: async (ms) => { delays.push(ms); },
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) return new Response('rate limited', { status: 429, headers: { 'Retry-After': '1' } });
      if (calls === 2) return new Response('unavailable', { status: 503 });
      return Response.json({ data: { seriesState: { id: 'series-1', games: [{ id: 'game-1' }] } } });
    },
  });
  assert.equal(state.id, 'series-1');
  assert.equal(calls, 3);
  assert.deepEqual(delays, [1000, 200]);
});

test('paces every Series State attempt per series through the injected pacer', async () => {
  const waits = [];
  let calls = 0;
  await fetchGridSeriesState('series-1', {
    apiKey: 'secret-test-key',
    pacer: { waitForSlot: async (bucket, seriesId) => { waits.push([bucket, seriesId]); } },
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) return Response.json({ errors: [{ message: 'Cannot query field draftActions' }] });
      return Response.json({ data: { seriesState: { id: 'series-1', games: [{ id: 'game-1' }] } } });
    },
  });
  assert.equal(calls, 2);
  assert.deepEqual(waits, [['seriesState', 'series-1'], ['seriesState', 'series-1']], 'variant fallbacks pace against the same series window');
});

test('retries GraphQL rate-limit errors on the same Series State query variant', async () => {
  const queries = [];
  const delays = [];
  let calls = 0;
  const state = await fetchGridSeriesState('series-1', {
    apiKey: 'secret-test-key',
    baseDelayMs: 100,
    randomImpl: () => 0,
    sleepImpl: async (ms) => { delays.push(ms); },
    fetchImpl: async (_url, options) => {
      calls += 1;
      queries.push(JSON.parse(options.body).query);
      if (calls <= 2) return Response.json({ errors: [{ message: 'You have exceeded your rate limit, please try again later' }] });
      return Response.json({ data: { seriesState: { id: 'series-1', games: [{ id: 'game-1' }] } } });
    },
  });
  assert.equal(state.id, 'series-1');
  assert.equal(calls, 3);
  assert.ok(queries.every((query) => query === GRID_SERIES_STATE_QUERY), 'throttling retries the same variant instead of burning fallbacks');
  assert.deepEqual(delays, [100, 200]);
});

test('fails fast on persistent Series State rate limiting without trying fallback variants', async () => {
  let calls = 0;
  await assert.rejects(() => fetchGridSeriesState('series-1', {
    apiKey: 'secret-test-key',
    maxRetries: 2,
    sleepImpl: async () => {},
    randomImpl: () => 0,
    fetchImpl: async () => {
      calls += 1;
      return Response.json({ errors: [{ message: 'You have exceeded your rate limit, please try again later' }] });
    },
  }), /rate limit/);
  assert.equal(calls, 3, 'one initial attempt plus two retries on the first variant only');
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

test('a null Series State is a permanent upstream failure, unlike transient fetch errors', async () => {
  await assert.rejects(() => fetchGridSeriesState('series-dead', {
    apiKey: 'key', fetchImpl: async () => Response.json({ data: { seriesState: null } }),
  }), (error) => {
    assert.ok(error instanceof GridPermanentSeriesError);
    assert.equal(error.code, 'GRID_PERMANENT_SERIES_FAILURE');
    assert.equal(error.seriesId, 'series-dead');
    assert.equal(isPermanentGridSeriesFailure(error), true);
    return true;
  });

  assert.equal(isPermanentGridSeriesFailure(new Error('GRID Series State 2979664 contains no games with IDs')), true);
  assert.equal(isPermanentGridSeriesFailure(new Error('GRID returned no Series State for series 2788248')), true);
  assert.equal(isPermanentGridSeriesFailure(new Error('GRID Series State request failed with HTTP 503; confirm API tier and series coverage')), false);
  assert.equal(isPermanentGridSeriesFailure(new Error('GRID returned series series-2 for requested series series-1')), false);
  assert.equal(isPermanentGridSeriesFailure(new Error('GRID Series State GraphQL error for series x: Access denied')), false);
  assert.equal(isPermanentGridSeriesFailure(null), false);
  assert.equal(isPermanentGridSeriesFailure('GRID returned no Series State for series x'), false, 'a bare string is not a structured failure');
});

test('wraps a fetched final state as an absolute observation and never fabricates event time', () => {
  const state = { id: 'series-1', games: [{ id: 'game-1', clock: { currentSeconds: 100 }, teams: [] }] };
  const [envelope] = createSeriesStateEnvelope(state);
  assert.equal(envelope.occurredAt, undefined);
  assert.equal(envelope.events[0].seriesState, state);
  assert.equal(envelope.events[0].type, 'grid-series-state-snapshot');
});

test('falls back to a minimal stable field selection when optional GraphQL fields are unavailable', async () => {
  const queries = [];
  let diagnostics;
  const state = await fetchGridSeriesState('series-1', {
    apiKey: 'key',
    onDiagnostics: (summary) => { diagnostics = summary; },
    fetchImpl: async (_url, options) => {
      const { query } = JSON.parse(options.body);
      queries.push(query);
      if (queries.length <= 3) return Response.json({ errors: [{ message: 'Cannot query optional schema field' }] });
      return Response.json({ data: { seriesState: {
        id: 'series-1',
        games: [{ id: 'game-1', teams: [{ id: 'team-1', players: [{ id: 'player-1', name: 'P' }] }] }],
      } } });
    },
  });

  assert.equal(queries.length, 4);
  assert.equal(queries[0], GRID_SERIES_STATE_QUERY);
  assert.equal(queries[1], GRID_SERIES_STATE_NO_ROLES_QUERY);
  assert.equal(queries[2], GRID_SERIES_STATE_BASE_QUERY);
  assert.equal(queries[3], GRID_SERIES_STATE_REPLAY_QUERY);
  assert.equal(state.games.length, 1);
  assert.equal(diagnostics.queryVariant, 'replay-telemetry-fallback');
  assert.deepEqual(diagnostics.games[0].optionalValues.playerKills, 0);
});

test('uses the core query only after both richer field selections are rejected', async () => {
  const queries = [];
  const state = await fetchGridSeriesState('series-1', {
    apiKey: 'key',
    fetchImpl: async (_url, options) => {
      const { query } = JSON.parse(options.body);
      queries.push(query);
      if (queries.length < 5) return Response.json({ errors: [{ message: 'optional schema field unavailable' }] });
      return Response.json({ data: { seriesState: { id: 'series-1', games: [{ id: 'game-1' }] } } });
    },
  });
  assert.deepEqual(queries, [GRID_SERIES_STATE_QUERY, GRID_SERIES_STATE_NO_ROLES_QUERY, GRID_SERIES_STATE_BASE_QUERY, GRID_SERIES_STATE_REPLAY_QUERY, GRID_SERIES_STATE_CORE_QUERY]);
  assert.equal(state.games[0].id, 'game-1');
});

test('every Series State query variant requests explicit role ids and participation status', () => {
  for (const query of [GRID_SERIES_STATE_QUERY, GRID_SERIES_STATE_BASE_QUERY, GRID_SERIES_STATE_REPLAY_QUERY]) {
    assert.ok(query.includes('roles { id }'), 'queries ask GRID for PlayerRole ids instead of a nonexistent role field');
    assert.ok(query.includes('participationStatus'), 'queries ask GRID for the explicit participation enum');
  }
  // Version-gated fallbacks omit PlayerRole ids (rejected with
  // "only available from version 3.43" on pre-3.43 series) but keep the
  // explicit participation enum.
  for (const query of [GRID_SERIES_STATE_NO_ROLES_QUERY, GRID_SERIES_STATE_CORE_QUERY]) {
    assert.ok(!query.includes('roles { id }'), 'fallback variants must not request version-gated PlayerRole ids');
    assert.ok(query.includes('participationStatus'), 'queries ask GRID for the explicit participation enum');
  }
  assert.ok(GRID_SERIES_STATE_NO_ROLES_QUERY.includes('draftActions { sequenceNumber type drafter { id type } draftable { id name } }'), 'the no-roles fallback still carries exact ban order');
});

test('series recorded before API version 3.43 succeed via the no-roles fallback without losing draft actions', async () => {
  const queries = [];
  const state = await fetchGridSeriesState('series-old', {
    apiKey: 'key',
    fetchImpl: async (_url, options) => {
      const { query } = JSON.parse(options.body);
      queries.push(query);
      if (queries.length === 1) {
        return Response.json({ errors: [{ message: 'Requested field is only available from version 3.43' }] });
      }
      return Response.json({ data: { seriesState: {
        id: 'series-old',
        games: [{ id: 'game-1', draftActions: [{ sequenceNumber: '1', type: 'ban', drafter: { id: 'team-1', type: 'team' }, draftable: { id: 'uuid-1', name: 'Varus' } }] }],
      } } });
    },
  });
  assert.equal(queries.length, 2);
  assert.ok(queries[0].includes('roles { id }'));
  assert.ok(!queries[1].includes('roles { id }'), 'the gated series must be retried without PlayerRole ids');
  assert.equal(state.games[0].draftActions[0].draftable.name, 'Varus');
});

test('coverage summary distinguishes populated fields from omitted or null telemetry', () => {
  const summary = summarizeSeriesStateCoverage({
    id: 'series-1',
    started: true,
    games: [{
      id: 'game-1',
      clock: { currentSeconds: 100 },
      teams: [{ id: 'team-1', netWorth: null, players: [{ id: 'player-1', kills: 2, position: { x: 1, y: 2 } }] }],
    }],
  }, 'full');

  assert.deepEqual(summary.series.present, ['started', 'games']);
  assert.deepEqual(summary.series.missing, ['startedAt', 'finished', 'teams']);
  assert.deepEqual(summary.games[0].fields.present, ['clock', 'teams']);
  assert.equal(summary.games[0].optionalValues.teamNetWorth, 0);
  assert.equal(summary.games[0].optionalValues.playerKills, 1);
  assert.equal(summary.games[0].optionalValues.playerPosition, 1);
  assert.equal(summary.games[0].optionalValues.playerRole, 0, 'a player with neither role nor roles carries no explicit lane evidence');
  assert.equal(summary.games[0].optionalValues.playerParticipationStatus, 0);

  const withRoles = summarizeSeriesStateCoverage({
    id: 'series-1',
    games: [{
      id: 'game-1',
      teams: [{ id: 'team-1', players: [
        { id: 'player-1', roles: [{ id: 'top' }], participationStatus: 'active' },
        { id: 'player-2', roles: [], participationStatus: 'inactive' },
        { id: 'player-3', role: 'Jungle' },
      ] }],
    }],
  }, 'full');
  assert.equal(withRoles.games[0].optionalValues.playerRole, 2, 'non-empty roles lists and role strings both count as explicit role evidence');
  assert.equal(withRoles.games[0].optionalValues.playerParticipationStatus, 2);
});