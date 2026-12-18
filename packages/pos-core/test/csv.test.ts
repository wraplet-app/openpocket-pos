import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toCsv, parseCsv } from '../src/csv.ts';

test('toCsv escapes commas, quotes and newlines', () => {
  const csv = toCsv(['name', 'note'], [
    ['Cola', 'plain'],
    ['Rice, 1kg', 'has "quotes"'],
    ['Multi\nline', null],
  ]);
  assert.equal(
    csv,
    'name,note\nCola,plain\n"Rice, 1kg","has ""quotes"""\n"Multi\nline",',
  );
});

test('parseCsv round-trips quoted fields', () => {
  const csv = toCsv(['name', 'price'], [['Rice, 1kg', '150'], ['Say "hi"', '10']]);
  const rows = parseCsv(csv);
  assert.deepEqual(rows, [
    ['name', 'price'],
    ['Rice, 1kg', '150'],
    ['Say "hi"', '10'],
  ]);
});

test('parseCsv handles CRLF and trailing newline', () => {
  const rows = parseCsv('a,b\r\n1,2\r\n');
  assert.deepEqual(rows, [['a', 'b'], ['1', '2']]);
});

test('parseCsv keeps empty cells', () => {
  assert.deepEqual(parseCsv('a,,c'), [['a', '', 'c']]);
});

test('toCsv neutralises spreadsheet formulas but keeps negative numbers', () => {
  const csv = toCsv(['name', 'stock'], [['=HYPERLINK("http://x")', '-3'], ['@SUM(A1)', '-1.50'], ['+cmd', '7']]);
  assert.equal(csv, 'name,stock\n"\'=HYPERLINK(""http://x"")",-3\n\'@SUM(A1),-1.50\n\'+cmd,7');
});

test('parseCsv strips the formula guard so exports re-import unchanged', () => {
  const rows = [['=1+1', '@x', '-2', 'plain']];
  assert.deepEqual(parseCsv(toCsv(['a', 'b', 'c', 'd'], rows)).slice(1), rows);
});
