import { createReadStream } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline';
import { createZstdDecompress } from 'node:zlib';
import { parseArgs } from 'node:util';
import { registerPipelineManifest } from './pipelineManifest.mjs';

const root = resolve(import.meta.dirname, '..');
const starter = 'stl-hackathon-2026-grid-starter-main';
const iso = value => Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;

function parseCsvRow(line) {
  const cells = [];
  let cell = '', quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const character = line[i];
    if (character === '"') {
      if (quoted && line[i + 1] === '"') { cell += '"'; i += 1; }
      else quoted = !quoted;
    } else if (character === ',' && !quoted) {
      cells.push(cell); cell = '';
    } else cell += character;
  }
  cells.push(cell);
  return cells;
}

async function readSeriesRows(dataRoot) {
  const content = await readFile(join(dataRoot, 'lol', 'series.csv'), 'utf8');
  const [headerLine, ...lines] = content.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  const headers = parseCsvRow(headerLine);
  return lines.filter(Boolean).map(line => Object.fromEntries(headers.map((key, index) => [key, parseCsvRow(line)[index] || ''])));
}

function collectFieldPaths(value, prefix, fields) {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) collectFieldPaths(item, `${prefix}[]`, fields);
    return;
  }
  for (const [key, nested] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    fields.add(path);
    collectFieldPaths(nested, path, fields);
  }
}

export function createEventInventory() {
  return { envelopes: 0, events: 0, types: new Map() };
}

export function addEnvelope(inventory, envelope) {
  inventory.envelopes += 1;
  const occurredAt = iso(envelope?.occurredAt);
  for (const event of envelope?.events || []) {
    inventory.events += 1;
    const type = typeof event?.type === 'string' && event.type ? event.type : '[missing type]';
    const record = inventory.types.get(type) ?? { count: 0, firstAppearance: null, lastAppearance: null, missingTimestamp: 0, fields: new Map() };
    record.count += 1;
    if (occurredAt) {
      if (!record.firstAppearance || occurredAt < record.firstAppearance) record.firstAppearance = occurredAt;
      if (!record.lastAppearance || occurredAt > record.lastAppearance) record.lastAppearance = occurredAt;
    } else record.missingTimestamp += 1;
    const present = new Set();
    collectFieldPaths(event, '', present);
    for (const path of present) record.fields.set(path, (record.fields.get(path) || 0) + 1);
    inventory.types.set(type, record);
  }
}

export function finalizeEventInventory(inventory, { scannedSeries = 0, missingFeeds = 0, limited = false } = {}) {
  const eventTypes = [...inventory.types.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([type, record]) => ({
    type,
    count: record.count,
    firstAppearance: record.firstAppearance,
    lastAppearance: record.lastAppearance,
    missingTimestamp: record.missingTimestamp,
    fields: [...record.fields.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([path, present]) => ({
      path,
      present,
      missing: record.count - present,
      coverage: present / record.count,
    })),
  }));
  return {
    version: 1,
    source: 'GRID League of Legends event feeds',
    scannedSeries,
    missingFeeds,
    limited,
    envelopes: inventory.envelopes,
    events: inventory.events,
    eventTypeCount: eventTypes.length,
    eventTypes,
  };
}

async function scanSeriesFile(path, inventory, seriesId) {
  const file = createReadStream(path);
  const input = path.endsWith('.zst') ? createZstdDecompress() : file;
  if (input !== file) file.on('error', error => input.destroy(error)).pipe(input);
  try {
    for await (const line of createInterface({ input, crlfDelay: Infinity })) {
      if (!line.trim()) continue;
      const envelope = JSON.parse(line);
      if (envelope.seriesId != null && String(envelope.seriesId) !== String(seriesId)) {
        throw Error(`Unexpected series in ${path}`);
      }
      addEnvelope(inventory, envelope);
    }
  } finally {
    input.destroy();
    file.destroy();
  }
}

export async function buildEventCatalog({ dataRoot = process.env.STL_DATA_DIR ?? join(root, 'src', starter, starter), limitSeries = Infinity } = {}) {
  if (limitSeries !== Infinity && (!Number.isSafeInteger(limitSeries) || limitSeries < 1)) {
    throw RangeError('limitSeries must be a positive integer');
  }
  const rows = await readSeriesRows(dataRoot);
  const selected = rows.slice(0, limitSeries);
  const inventory = createEventInventory();
  let scannedSeries = 0, missingFeeds = 0;
  for (const row of selected) {
    const relative = row.file || `lol/events_${row.series_id}_grid.jsonl.zst`;
    const path = resolve(dataRoot, relative.replaceAll('\\', '/'));
    try {
      await scanSeriesFile(path, inventory, row.series_id);
      scannedSeries += 1;
    } catch (error) {
      if (error.code === 'ENOENT') { missingFeeds += 1; continue; }
      throw error;
    }
  }
  return finalizeEventInventory(inventory, { scannedSeries, missingFeeds, limited: selected.length < rows.length });
}

async function main() {
  const { values } = parseArgs({ options: {
    'limit-series': { type: 'string' },
    'data-dir': { type: 'string' },
  } });
  const limitSeries = values['limit-series'] === undefined ? Infinity : Number(values['limit-series']);
  if (limitSeries !== Infinity && (!Number.isSafeInteger(limitSeries) || limitSeries < 1)) {
    throw RangeError('--limit-series must be a positive integer');
  }
  const dataRoot = resolve(values['data-dir'] ?? process.env.STL_DATA_DIR ?? join(root, 'src', starter, starter));
  const output = join(root, '.draft-lab', 'event_catalog.json');
  registerPipelineManifest({
    pipeline: 'data-event-catalog',
    inputs: [
      { name: 'GRID archive file inventory', path: dataRoot, recursive: true },
      { name: 'GRID series metadata', path: join(dataRoot, 'lol', 'series.csv') },
    ],
    outputs: [{ name: 'Event catalog', path: output }],
  });
  const catalog = await buildEventCatalog({ dataRoot, limitSeries });
  await mkdir(join(root, '.draft-lab'), { recursive: true });
  await writeFile(output, `${JSON.stringify(catalog, null, 2)}\n`);
  console.log(`Catalogued ${catalog.events.toLocaleString()} events across ${catalog.scannedSeries} series (${catalog.eventTypeCount} event types).`);
  console.log(`Private inventory: ${output}`);
  if (catalog.missingFeeds) console.log(`Missing feeds: ${catalog.missingFeeds}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();