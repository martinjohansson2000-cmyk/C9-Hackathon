import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifestRoot = resolve(projectRoot, '.draft-lab', 'pipeline-manifests');
const maximumHashBytes = 8 * 1024 * 1024;
const maximumInventoryFiles = 100_000;
const pathArgumentOptions = new Set(['--data-dir', '--rules', '--patch-releases', '--fixture', '--out']);

function displayPath(path) {
  const absolute = resolve(path);
  const projectRelative = relative(projectRoot, absolute);
  if (projectRelative === '' || (projectRelative !== '..' && !projectRelative.startsWith(`..${sep}`))) {
    return projectRelative.split(sep).join('/') || '.';
  }
  return `external/${basename(absolute)}`;
}

function hashFile(path) {
  const stat = lstatSync(path);
  return stat.size <= maximumHashBytes
    ? createHash('sha256').update(readFileSync(path)).digest('hex')
    : undefined;
}

function directoryInventory(root) {
  const hash = createHash('sha256');
  let fileCount = 0;
  let totalBytes = 0;
  let complete = true;

  function visit(directory, prefix = '') {
    const entries = readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      if (fileCount >= maximumInventoryFiles) {
        complete = false;
        return;
      }
      const path = resolve(directory, entry.name);
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        visit(path, relativePath);
        if (!complete) return;
      } else if (entry.isFile()) {
        const stat = lstatSync(path);
        fileCount += 1;
        totalBytes += stat.size;
        hash.update(`${relativePath}\0${stat.size}\0${stat.mtimeMs}\n`);
      }
    }
  }

  visit(root);
  return { fileCount, totalBytes, complete, metadataSha256: hash.digest('hex') };
}

export function describeArtifact({ name, path, recursive = false }) {
  const absolute = resolve(path);
  const descriptor = { name, path: displayPath(absolute), exists: existsSync(absolute) };
  if (!descriptor.exists) return descriptor;

  const stat = lstatSync(absolute);
  if (stat.isDirectory()) {
    return {
      ...descriptor,
      kind: 'directory',
      modifiedAt: stat.mtime.toISOString(),
      ...(recursive ? directoryInventory(absolute) : {}),
    };
  }
  if (!stat.isFile()) return { ...descriptor, kind: 'other' };

  return {
    ...descriptor,
    kind: 'file',
    sizeBytes: stat.size,
    modifiedAt: stat.mtime.toISOString(),
    ...(stat.size <= maximumHashBytes
      ? { sha256: hashFile(absolute) }
      : { hashOmitted: `File exceeds ${maximumHashBytes} bytes` }),
  };
}

function gitMetadata() {
  try {
    const commit = execFileSync('git', ['-C', projectRoot, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const status = execFileSync('git', ['-C', projectRoot, 'status', '--porcelain'], { encoding: 'utf8' });
    return { commit, worktreeDirty: Boolean(status.trim()), changedPathCount: status.split(/\r?\n/).filter(Boolean).length };
  } catch {
    return { commit: null, worktreeDirty: null, changedPathCount: null };
  }
}

export function sanitizeArguments(args) {
  const sanitized = [];
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    const equalsIndex = argument.indexOf('=');
    const option = equalsIndex < 0 ? argument : argument.slice(0, equalsIndex);
    if (!pathArgumentOptions.has(option)) {
      sanitized.push(argument);
      continue;
    }
    const value = equalsIndex < 0 ? args[++index] : argument.slice(equalsIndex + 1);
    sanitized.push(`${option}=${value ? displayPath(value) : ''}`);
  }
  return sanitized;
}

export function createPipelineManifest({
  pipeline,
  startedAt,
  generatedAt,
  command,
  arguments: args = [],
  status,
  git,
  inputs,
  outputs,
  sources,
}) {
  return {
    schemaVersion: 1,
    pipeline,
    status,
    startedAt,
    generatedAt,
    command,
    arguments: args,
    runtime: { node: process.version, platform: process.platform, architecture: process.arch },
    git,
    inputs,
    sources,
    outputs,
    fingerprintPolicy: {
      files: `SHA-256 for files up to ${maximumHashBytes} bytes; larger files record size and modification time only`,
      directories: 'SHA-256 of sorted relative file paths, sizes, and modification times; file contents are not read',
      licensedData: 'Source feed contents are never copied into the manifest.',
    },
  };
}

export function registerPipelineManifest({ pipeline, inputs = [], outputs = [], sources = [], skipForNoWrite = true }) {
  if (skipForNoWrite && process.argv.slice(2).includes('--no-write')) return undefined;

  const startedAt = new Date();
  const scriptPath = process.argv[1] ? resolve(process.argv[1]) : undefined;
  const sourcePaths = [...new Set([
    resolve(projectRoot, 'package.json'),
    resolve(fileURLToPath(import.meta.url)),
    ...(scriptPath ? [scriptPath] : []),
    ...sources.map(path => resolve(path)),
  ])];
  const inputRecords = inputs.map(describeArtifact);
  const sourceRecords = sourcePaths.map(path => describeArtifact({ name: 'Source file', path }));
  const argumentsList = sanitizeArguments(process.argv.slice(2));
  const npmScript = process.env.npm_lifecycle_event;
  const command = npmScript
    ? `npm run ${npmScript}`
    : `node ${scriptPath ? displayPath(scriptPath) : '[unknown script]'}`;
  const manifestPath = resolve(manifestRoot, `${pipeline}-${startedAt.toISOString().replace(/[:.]/g, '-')}.json`);

  process.once('exit', () => {
    try {
      const generatedAt = new Date().toISOString();
      const outputRecords = outputs.map(describeArtifact);
      const manifest = createPipelineManifest({
        pipeline,
        startedAt: startedAt.toISOString(),
        generatedAt,
        command,
        arguments: argumentsList,
        status: process.exitCode === undefined || process.exitCode === 0 ? 'success' : 'failed',
        git: gitMetadata(),
        inputs: inputRecords,
        sources: sourceRecords,
        outputs: outputRecords,
      });
      mkdirSync(manifestRoot, { recursive: true });
      writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    } catch (error) {
      process.stderr.write(`Unable to write pipeline manifest for ${pipeline}: ${String(error.message ?? error)}\n`);
    }
  });

  return manifestPath;
}