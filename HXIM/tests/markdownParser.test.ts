import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseInlineTokens,
  parseMarkdownBlocks,
  sanitizeMarkdownHref,
} from '../src/utils/markdownParser.ts';

test('parseMarkdownBlocks parses headings, GFM pipe tables, and nested lists from DeepSeek output', () => {
  const sample = [
    '已实时拉取 CORE 项目工单，清单如下：',
    '',
    '## 一、HIGHEST（最高优）',
    '',
    '| 单号 | 类型 | 标题 | 状态 | 经办人 |',
    '|---|---|---|---|---|',
    '| CORE-22 | BUG | `[告警]` 支付网关 P99 延迟 | To Do | Arale |',
    '| CORE-5 | BUG | 回调超时重试失败 | In Progress | 林知行 |',
    '',
    '### 核心风险评估',
    '1. **网关延迟风险**',
    '   - 影响核心交易链路',
    '   - 需立即排查 `query_jira_issues` 结果',
    '2. **跟进动作**',
  ].join('\n');

  const blocks = parseMarkdownBlocks(sample);
  assert.equal(blocks[0].type, 'paragraph');
  assert.deepEqual(blocks[1], {
    type: 'heading',
    level: 2,
    content: '一、HIGHEST（最高优）',
  });
  assert.equal(blocks[2].type, 'table');
  if (blocks[2].type === 'table') {
    assert.deepEqual(blocks[2].headers, ['单号', '类型', '标题', '状态', '经办人']);
    assert.equal(blocks[2].rows.length, 2);
    assert.equal(blocks[2].rows[0][0], 'CORE-22');
  }
  assert.deepEqual(blocks[3], {
    type: 'heading',
    level: 3,
    content: '核心风险评估',
  });
  assert.equal(blocks[4].type, 'list');
  if (blocks[4].type === 'list') {
    assert.equal(blocks[4].ordered, true);
    assert.equal(blocks[4].items.length, 2);
    assert.equal(blocks[4].items[0].children?.[0].type, 'list');
  }
});

test('parseMarkdownBlocks handles fenced code blocks including unclosed streaming fences and blockquotes', () => {
  const sample = [
    '> ⚠️ **高优提醒**',
    '> 请确认日志级别',
    '',
    '```ts',
    'const ok = true;',
    '```',
    '',
    '```json',
    '{"streaming": true',
  ].join('\n');

  const blocks = parseMarkdownBlocks(sample);
  assert.equal(blocks[0].type, 'blockquote');
  assert.equal(blocks[1].type, 'code');
  if (blocks[1].type === 'code') {
    assert.equal(blocks[1].language, 'ts');
    assert.equal(blocks[1].closed, true);
    assert.equal(blocks[1].code, 'const ok = true;');
  }
  assert.equal(blocks[2].type, 'code');
  if (blocks[2].type === 'code') {
    assert.equal(blocks[2].language, 'json');
    assert.equal(blocks[2].closed, false);
  }
});

test('parseInlineTokens renders @mentions, links, and code without breaking snake_case or emails', () => {
  const tokens = parseInlineTokens(
    '收到 @Arale，请调用 `query_jira_issues` 或查看 query_jira_issues，联系 dev@example.com 与 [Jira](http://localhost:3000/browse/CORE-22)。'
  );
  assert.ok(tokens.some((t) => t.type === 'mention' && t.value === '@Arale'));
  assert.ok(tokens.some((t) => t.type === 'code' && t.value === 'query_jira_issues'));
  assert.ok(tokens.some((t) => t.type === 'link' && t.href === 'http://localhost:3000/browse/CORE-22'));
  assert.ok(
    tokens.some((t) => t.type === 'text' && t.value.includes('query_jira_issues')),
    'snake_case identifiers outside code spans must not be italicized'
  );
  assert.ok(
    tokens.some((t) => t.type === 'text' && t.value.includes('dev@example.com')),
    'email addresses must not trigger @mention highlighting'
  );
});

test('sanitizeMarkdownHref blocks unsafe protocols', () => {
  assert.equal(sanitizeMarkdownHref('javascript:alert(1)'), null);
  assert.equal(sanitizeMarkdownHref('data:text/html,<script>'), null);
  assert.equal(sanitizeMarkdownHref('https://deepseek.com'), 'https://deepseek.com');
  assert.equal(sanitizeMarkdownHref('/projects/CORE/board'), '/projects/CORE/board');
});
