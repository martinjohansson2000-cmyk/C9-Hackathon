import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { DuckDBInstance } from '@duckdb/node-api';

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

function quoteSqlString(value) {
  return `'${value.replaceAll("'", "''")}'`;
}

export function buildParquetAggregateSql(dimensions, parquetPath) {
  if (!dimensions.length || dimensions.some((dimension) => !IDENTIFIER.test(dimension))) {
    throw new TypeError('DuckDB aggregation requires safe, non-empty dimension names');
  }
  const parquet = resolve(parquetPath).replaceAll('\\', '/');
  const columns = dimensions.map((dimension) => `"${dimension}"`).join(', ');
  return `SELECT ${columns}, count(*) AS sample_count, sum(value) AS total_value, sum(value * value) AS squared_total, avg(value) AS mean_value, var_samp(value) AS sample_variance, sum(weight) AS weighted_total FROM read_parquet(${quoteSqlString(parquet)}) GROUP BY ${columns} ORDER BY ${columns}`;
}

export async function aggregateNumericRows(rows, dimensions, parquetPath) {
  if (!Array.isArray(dimensions) || !dimensions.length || dimensions.some((dimension) => typeof dimension !== 'string' || !IDENTIFIER.test(dimension))) {
    throw new TypeError('DuckDB aggregation requires safe, non-empty dimension names');
  }
  if (!Array.isArray(rows) || rows.some((row) => !row || dimensions.some((dimension) => row[dimension] === undefined)
    || !Number.isFinite(row.value) || !Number.isFinite(row.weight ?? 1))) {
    throw new TypeError('DuckDB analytics rows must have every dimension and finite value/weight fields');
  }
  if (!rows.length) return [];

  const outputPath = resolve(parquetPath);
  await mkdir(dirname(outputPath), { recursive: true });
  const instance = await DuckDBInstance.create(':memory:', { threads: '2' });
  const connection = await instance.connect();
  try {
    const table = 'analytics_input';
    const dimensionDefinitions = dimensions.map((dimension) => {
      if (!IDENTIFIER.test(dimension)) throw new TypeError(`Invalid DuckDB dimension name: ${dimension}`);
      return `"${dimension}" VARCHAR`;
    });
    await connection.run(`CREATE TABLE ${table} (${[...dimensionDefinitions, 'value DOUBLE', 'weight DOUBLE'].join(', ')})`);
    const appender = await connection.createAppender(table, 'main');
    try {
      for (const row of rows) {
        for (const dimension of dimensions) appender.appendVarchar(String(row[dimension]));
        appender.appendDouble(row.value);
        appender.appendDouble(row.weight ?? 1);
        appender.endRow();
      }
      appender.flushSync();
    } finally {
      appender.closeSync();
    }
    const parquetPathSql = quoteSqlString(outputPath.replaceAll('\\', '/'));
    await connection.run(`COPY (SELECT * FROM ${table}) TO ${parquetPathSql} (FORMAT PARQUET)`);
    const result = await connection.runAndReadAll(buildParquetAggregateSql(dimensions, outputPath));
    return result.getRows().map((row) => ({
      ...Object.fromEntries(dimensions.map((dimension, index) => [dimension, row[index]])),
      sampleCount: Number(row[dimensions.length]),
      totalValue: Number(row[dimensions.length + 1]),
      squaredTotal: Number(row[dimensions.length + 2]),
      meanValue: Number(row[dimensions.length + 3]),
      sampleVariance: row[dimensions.length + 4] === null ? 0 : Number(row[dimensions.length + 4]),
      weightedTotal: Number(row[dimensions.length + 5]),
    }));
  } finally {
    connection.closeSync();
    instance.closeSync();
  }
}