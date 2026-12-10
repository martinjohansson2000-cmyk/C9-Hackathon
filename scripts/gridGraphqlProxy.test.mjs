import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';
import { createGridGraphqlProxyMiddleware, GRID_OPEN_ACCESS_GRAPHQL_ENDPOINT } from './gridGraphqlProxy.ts';

function createRequest(body, { method = 'POST', url = '/api/grid/graphql', headers = {} } = {}) {
  const request = Readable.from(body === undefined ? [] : [typeof body === 'string' ? body : JSON.stringify(body)]);
  request.method = method;
  request.url = url;
  request.headers = { 'content-type': 'application/json', ...headers };
  return request;
}

function createResponse() {
  return {
    headers: {},
    statusCode: 0,
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    end(body) { this.body = body; },
  };
}

test('proxies GraphQL POSTs to Open Access with the server-side GRID_API_KEY header', async () => {
  const previousKey = process.env.GRID_API_KEY;
  process.env.GRID_API_KEY = 'test-grid-key';
  let requestUrl;
  let requestOptions;
  try {
    const middleware = createGridGraphqlProxyMiddleware({
      fetchImpl: async (url, options) => {
        requestUrl = url;
        requestOptions = options;
        return new Response(JSON.stringify({ data: { __typename: 'Query' } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    });
    const response = createResponse();
    await middleware(createRequest({ query: '{ __typename }', variables: {} }), response, () => assert.fail('request was not handled'));

    assert.equal(requestUrl, GRID_OPEN_ACCESS_GRAPHQL_ENDPOINT);
    assert.equal(requestOptions.method, 'POST');
    assert.equal(requestOptions.headers['x-api-key'], 'test-grid-key');
    assert.deepEqual(JSON.parse(requestOptions.body), { query: '{ __typename }', variables: {} });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(JSON.parse(response.body), { data: { __typename: 'Query' } });
    assert.equal(response.headers['cache-control'], 'no-store');
  } finally {
    if (previousKey === undefined) delete process.env.GRID_API_KEY;
    else process.env.GRID_API_KEY = previousKey;
  }
});

test('does not make an upstream request when GRID_API_KEY is missing', async () => {
  const previousKey = process.env.GRID_API_KEY;
  delete process.env.GRID_API_KEY;
  let fetchCalled = false;
  try {
    const middleware = createGridGraphqlProxyMiddleware({ fetchImpl: async () => { fetchCalled = true; } });
    const response = createResponse();
    await middleware(createRequest({ query: '{ __typename }' }), response, () => assert.fail('request was not handled'));

    assert.equal(fetchCalled, false);
    assert.equal(response.statusCode, 503);
  } finally {
    if (previousKey !== undefined) process.env.GRID_API_KEY = previousKey;
  }
});

test('validates GraphQL payloads and blocks cross-origin requests', async () => {
  const previousKey = process.env.GRID_API_KEY;
  process.env.GRID_API_KEY = 'test-grid-key';
  let fetchCalled = false;
  try {
    const middleware = createGridGraphqlProxyMiddleware({ fetchImpl: async () => { fetchCalled = true; } });

    const invalidResponse = createResponse();
    await middleware(createRequest({ variables: {} }), invalidResponse, () => assert.fail('request was not handled'));
    assert.equal(invalidResponse.statusCode, 400);

    const originResponse = createResponse();
    await middleware(createRequest({ query: '{ __typename }' }, {
      headers: { origin: 'https://attacker.example', host: 'localhost:5173' },
    }), originResponse, () => assert.fail('request was not handled'));
    assert.equal(originResponse.statusCode, 403);
    assert.equal(fetchCalled, false);
  } finally {
    if (previousKey === undefined) delete process.env.GRID_API_KEY;
    else process.env.GRID_API_KEY = previousKey;
  }
});

test('passes unrelated routes through to Vite', async () => {
  const middleware = createGridGraphqlProxyMiddleware();
  const response = createResponse();
  let passedThrough = false;
  await middleware(createRequest(undefined, { url: '/grid-data/draft-policy.json' }), response, () => { passedThrough = true; });
  assert.equal(passedThrough, true);
});