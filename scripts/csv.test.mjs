import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCsvLine, parseCsvRows } from '../src/core/csv.ts';

test('parses quoted commas, escaped quotes, CRLF and missing final values', () => {
  assert.deepEqual(parseCsvRows('\uFEFFname,note,empty\r\n"Team, One","said ""yes""",\r\n'), [
    { name: 'Team, One', note: 'said "yes"', empty: '' },
  ]);
});

test('preserves cell whitespace by default and supports the legacy trimmed index format', () => {
  assert.deepEqual(parseCsvLine(' id , " team, one "'), [' id ', '  team, one ']);
  assert.deepEqual(parseCsvRows(' id , name \n 1 , Team One ', { stripBom: false, trimCells: true }), [
    { id: '1', name: 'Team One' },
  ]);
  assert.deepEqual(parseCsvRows('\uFEFFid,name\n1,Team One', { stripBom: false }), [
    { '\uFEFFid': '1', name: 'Team One' },
  ]);
});

test('returns no rows for an empty or header-only feed', () => {
  assert.deepEqual(parseCsvRows(''), []);
  assert.deepEqual(parseCsvRows('id,name\r\n'), []);
});