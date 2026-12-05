import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyPreviewFile,
  formatFileSize,
  formatJsonSafely,
  parseDelimitedTable,
} from '../src/utils/filePreview.ts';

test('classifyPreviewFile detects image, pdf, markdown, csv, json, code, text, and binary accurately', () => {
  assert.equal(classifyPreviewFile('arch.png', 'image/png'), 'image');
  assert.equal(classifyPreviewFile('spec.PDF', 'application/pdf'), 'pdf');
  assert.equal(classifyPreviewFile('第五阶段.md', 'application/octet-stream'), 'markdown');
  assert.equal(classifyPreviewFile('report.csv', 'text/csv'), 'csv');
  assert.equal(classifyPreviewFile('package.json', ''), 'json');
  assert.equal(classifyPreviewFile('src/app.tsx', ''), 'code');
  assert.equal(classifyPreviewFile('server.log', ''), 'text');
  assert.equal(classifyPreviewFile('archive.zip', 'application/zip'), 'binary');
  assert.equal(classifyPreviewFile('logo.svg', 'image/svg+xml'), 'code');
});

test('parseDelimitedTable handles quoted commas, escaped quotes, and TSV', () => {
  const csv = [
    '编号,标题,状态',
    'CORE-22,"[告警] 支付回调, P99 延迟",To Do',
    'CORE-24,"Pipeline ""#418"" 失败",In Progress',
  ].join('\n');

  const parsed = parseDelimitedTable(csv, ',');
  assert.deepEqual(parsed.headers, ['编号', '标题', '状态']);
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0][1], '[告警] 支付回调, P99 延迟');
  assert.equal(parsed.rows[1][1], 'Pipeline "#418" 失败');

  const tsv = 'colA\tcolB\n1\t2';
  const parsedTsv = parseDelimitedTable(tsv, '\t');
  assert.deepEqual(parsedTsv.headers, ['colA', 'colB']);
  assert.deepEqual(parsedTsv.rows, [['1', '2']]);
});

test('formatJsonSafely pretty-prints valid JSON and falls back cleanly on broken JSON', () => {
  const ok = formatJsonSafely('{"service":"hxim","ok":true}');
  assert.equal(ok.valid, true);
  assert.match(ok.formatted, /\n {2}"service": "hxim"/);

  const bad = formatJsonSafely('{broken');
  assert.equal(bad.valid, false);
  assert.equal(bad.formatted, '{broken');
});

test('formatFileSize renders human readable B, KB, and MB sizes', () => {
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(4096), '4 KB');
  assert.equal(formatFileSize(2 * 1024 * 1024), '2.0 MB');
});
