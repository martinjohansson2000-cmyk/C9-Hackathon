import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { aggregateNumericRows, buildParquetAggregateSql } from './duckdbAnalytics.mjs';

const testParquet = resolve('.analytics-test-output', 'aggregate.parquet');

test('builds a grouped query over Parquet with safe dimensions and escaped paths', () => {
  const sql = buildParquetAggregateSql(['team_id', 'metric'], "C:\\draft\\coach's.parquet");
  assert.match(sql, /FROM read_parquet\('C:\/draft\/coach''s\.parquet'\)/);
  assert.throws(() => buildParquetAggregateSql(['metric; DROP TABLE x'], 'valid.parquet'), /safe/);
});

test('DuckDB aggregates typed rows, writes Parquet, and returns deterministic grouped statistics', async () => {
  try {
    const rows = await aggregateNumericRows([
      { team: 'Blue', metric: 'gold', value: 10, weight: 0.5 },
      { team: 'Blue', metric: 'gold', value: 20, weight: 1 },
      { team: 'Red', metric: 'gold', value: -5, weight: 1 },
    ], ['team', 'metric'], testParquet);
    assert.deepEqual(rows, [
      { team: 'Blue', metric: 'gold', sampleCount: 2, totalValue: 30, squaredTotal: 500, meanValue: 15, sampleVariance: 50, weightedTotal: 1.5 },
      { team: 'Red', metric: 'gold', sampleCount: 1, totalValue: -5, squaredTotal: 25, meanValue: -5, sampleVariance: 0, weightedTotal: 1 },
    ]);
  } finally {
    await rm(resolve('.analytics-test-output'), { recursive: true, force: true });
  }
});

test('rejects malformed rows rather than dropping invalid analytics observations', async () => {
  await assert.rejects(aggregateNumericRows([{ team: 'Blue', value: Number.NaN }], ['team'], testParquet), /finite value/);
});