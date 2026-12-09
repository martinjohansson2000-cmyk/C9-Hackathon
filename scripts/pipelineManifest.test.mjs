import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createPipelineManifest, describeArtifact, sanitizeArguments } from './pipelineManifest.mjs';

const signalRegistry = JSON.parse(await readFile(new URL('./signalRegistry.json', import.meta.url), 'utf8'));

test('describes a small project input with a content hash and repository-relative path', () => {
  const packagePath = fileURLToPath(new URL('../package.json', import.meta.url));
  const artifact = describeArtifact({ name: 'Package manifest', path: packagePath });

  assert.equal(artifact.path, 'package.json');
  assert.equal(artifact.kind, 'file');
  assert.match(artifact.sha256, /^[a-f0-9]{64}$/);
  assert.equal('absolutePath' in artifact, false);
});

test('creates a provenance record with runtime, revision, inputs, and outputs', () => {
  const manifest = createPipelineManifest({
    pipeline: 'test-pipeline',
    startedAt: '2026-01-01T00:00:00.000Z',
    generatedAt: '2026-01-01T00:00:01.000Z',
    command: 'npm run test-pipeline',
    arguments: ['--sample'],
    status: 'success',
    git: { commit: 'abc123', worktreeDirty: true, changedPathCount: 2 },
    inputs: [{ name: 'Source data', exists: true }],
    sources: [{ name: 'Source file', exists: true }],
    outputs: [{ name: 'Report', exists: true }],
  });

  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.pipeline, 'test-pipeline');
  assert.equal(manifest.runtime.node, process.version);
  assert.equal(manifest.git.commit, 'abc123');
  assert.deepEqual(manifest.arguments, ['--sample']);
  assert.equal(manifest.inputs[0].name, 'Source data');
  assert.equal(manifest.outputs[0].name, 'Report');
  assert.match(manifest.fingerprintPolicy.directories, /contents are not read/);
});

test('redacts absolute data and fixture paths from recorded command arguments', () => {
  const sanitized = sanitizeArguments([
    '--data-dir', 'C:\\licensed\\grid-archive',
    '--limit-series', '40',
    '--fixture=fixtures\\scout.json',
  ]);

  assert.deepEqual(sanitized, [
    '--data-dir=external/grid-archive',
    '--limit-series', '40',
    '--fixture=fixtures/scout.json',
  ]);
  assert.equal(sanitized.some(argument => argument.includes('licensed')), false);
});

test('signal registry entries have unique IDs and evidence-aligned keep statuses', () => {
  const ids = signalRegistry.signals.map(signal => signal.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const signal of signalRegistry.signals) {
    assert.ok(Object.hasOwn(signalRegistry.statusDefinitions, signal.status));
    if (signal.status === 'keep') assert.ok(signal.top3Interval95PercentagePoints[0] > 0);
  }

  const allyPairs = signalRegistry.signals.find(signal => signal.id === 'ally-pair-frequency');
  assert.equal(allyPairs.status, 'investigate');
  assert.ok(allyPairs.top3Interval95PercentagePoints[0] < 0);
  assert.ok(allyPairs.top5Interval95PercentagePoints[0] > 0);
});