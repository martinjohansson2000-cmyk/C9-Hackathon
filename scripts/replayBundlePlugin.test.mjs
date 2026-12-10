import assert from 'node:assert/strict';
import test from 'node:test';
import { createReplayBundlePlugin } from '../vite.config.ts';

function responseCapture() {
  let resolve;
  const completed = new Promise((done) => { resolve = done; });
  return {
    completed,
    response: {
      statusCode: 200,
      headers: {},
      body: undefined,
      setHeader(name, value) { this.headers[name] = value; },
      end(body) { this.body = body; resolve(this); },
    },
  };
}

function mount(plugin, hook = 'configureServer') {
  let middleware;
  plugin[hook]({
    middlewares: { use(handler) { middleware = handler; } },
    config: { root: 'C:\\project', build: { outDir: 'dist' } },
  });
  return middleware;
}

async function request(middleware, url) {
  const { response, completed } = responseCapture();
  let nextCalled = false;
  middleware({ method: 'GET', url }, response, () => { nextCalled = true; });
  return { result: await completed, nextCalled };
}

test('dev and preview replay routes prefer public bundles, then fall back to the local private all-games cache', async () => {
  const reads = [];
  const plugin = createReplayBundlePlugin({
    root: 'C:\\project',
    readFileImpl: async (filename) => {
      reads.push(filename);
      if (!filename.includes('.draft-lab')) {
        const error = new Error('not found');
        error.code = 'ENOENT';
        throw error;
      }
      return Buffer.from('private bundle');
    },
  });

  for (const hook of ['configureServer', 'configurePreviewServer']) {
    const middleware = mount(plugin, hook);
    const result = await request(middleware, '/grid-data/replays/game-1.json?cache=off');
    assert.equal(result.result.statusCode, 200);
    assert.equal(result.result.body.toString(), 'private bundle');
    assert.equal(result.result.headers['Content-Type'], 'application/json; charset=utf-8');
    assert.equal(result.nextCalled, false);
  }
  assert.ok(reads.some((filename) => filename.includes('grid-data')));
  assert.ok(reads.some((filename) => filename.includes('.draft-lab')));
});

test('public replay bundles win over private copies and missing bundles return a clear 404 without SPA fallback', async () => {
  const plugin = createReplayBundlePlugin({ readFileImpl: async () => Buffer.from('public bundle') });
  const middleware = mount(plugin);
  const result = await request(middleware, '/grid-data/replays/game-2.json');
  assert.equal(result.result.statusCode, 200);
  assert.equal(result.result.body.toString(), 'public bundle');

  const missingPlugin = createReplayBundlePlugin({ readFileImpl: async () => {
    const error = new Error('not found');
    error.code = 'ENOENT';
    throw error;
  } });
  const missing = await request(mount(missingPlugin), '/grid-data/replays/game-missing.json');
  assert.equal(missing.result.statusCode, 404);
  assert.match(missing.result.body, /Replay bundle unavailable/);
  assert.equal(missing.nextCalled, false);
});

test('rejects encoded traversal in replay bundle paths', async () => {
  const plugin = createReplayBundlePlugin({ readFileImpl: async () => assert.fail('must not read outside replay directory') });
  const result = await request(mount(plugin), '/grid-data/replays/%252e%252e%252fsecret.json');
  assert.equal(result.result.statusCode, 400);
});