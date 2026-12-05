import assert from 'node:assert/strict';
import test from 'node:test';
import {
  detectProjectKey,
  getTicketPriorityMeta,
  sanitizeChannelNotice,
  stripProjectPrefix,
  stripTicketKeyPrefix,
} from '../src/lib/ticketUtils.ts';

test('getTicketPriorityMeta maps priorities to red, warning yellow, blue, and green', () => {
  const highest = getTicketPriorityMeta('HIGHEST');
  const high = getTicketPriorityMeta('HIGH');
  const medium = getTicketPriorityMeta('MEDIUM');
  const low = getTicketPriorityMeta('LOW');
  const lowest = getTicketPriorityMeta('LOWEST');

  assert.equal(highest.tier, 'highest');
  assert.match(highest.textClass, /#d83931/);
  assert.match(highest.dotClass, /#f54a45/);

  assert.equal(high.tier, 'high');
  assert.match(high.textClass, /#c26e00/);
  assert.match(high.dotClass, /#f59e0b/);

  assert.equal(medium.tier, 'medium');
  assert.match(medium.textClass, /#245bdb/);
  assert.match(medium.dotClass, /#3370ff/);

  assert.equal(low.tier, 'low');
  assert.equal(lowest.tier, 'low');
  assert.match(low.textClass, /#00875a/);
  assert.match(low.dotClass, /#00a870/);
});

test('stripTicketKeyPrefix removes leading key prefixes for clean title alignment', () => {
  assert.equal(
    stripTicketKeyPrefix('HXIM-11 · 有问题', 'HXIM-11'),
    '有问题'
  );
  assert.equal(
    stripTicketKeyPrefix('CORE-5 · 修复快速创建弹窗', 'CORE-5'),
    '修复快速创建弹窗'
  );
  assert.equal(
    stripTicketKeyPrefix('火星产品群', null),
    '火星产品群'
  );
});

test('sanitizeChannelNotice hides auto-generated temporary boilerplate notices', () => {
  assert.equal(
    sanitizeChannelNotice({
      category: 'temporary_ticket',
      notice: '临时工单会话 · 绑定任务 HXIM-5（In Progress · HIGHEST）',
    }),
    null
  );
  assert.equal(
    sanitizeChannelNotice({
      category: 'temporary_ticket',
      notice: '请在今天内完成联调回归',
    }),
    '请在今天内完成联调回归'
  );
  assert.equal(
    sanitizeChannelNotice({
      category: 'permanent',
      notice: '产研日常需求决策群',
    }),
    '产研日常需求决策群'
  );
});

test('detectProjectKey prefers loaded HXIM keys and strips prefixes cleanly', () => {
  assert.equal(detectProjectKey([{ key: 'HXIM-12' }]), 'HXIM');
  assert.equal(detectProjectKey([]), 'HXIM');
  assert.equal(stripProjectPrefix('HXIM Sprint 24'), 'Sprint 24');
  assert.equal(stripProjectPrefix('CORE Sprint 14'), 'Sprint 14');
});
