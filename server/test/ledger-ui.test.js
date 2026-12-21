'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const money = require('../../utils/amount');
const summary = require('../../utils/summary');
const fmt = require('../../utils/format');

test('区分空金额和零，方向独立，金额最多两位小数', () => {
  for (const value of ['.25', '0', '20.00', '20.']) assert.ok(money.valid(value));
  for (const value of ['', '.', '0.001', '1e3', '-20', '2..0', ' ']) assert.ok(!money.valid(value));
  assert.equal(money.checkTotal([0.1, 0.2, -0.3]).cls, 'ok');
  assert.match(money.checkTotal([3, -1]).text, /^2 人合计 \+2\.00/);
  assert.equal(money.checkTotal([0, null]).cls, 'idle');
  assert.equal(money.checkTotal([0, 0]).cls, 'ok');
});

test('补差仅适用于一人未填，建议不改变原始输入', () => {
  const entries = [{ abs: '0.10', sign: 1 }, { abs: '', sign: 1 }, { abs: '0.3', sign: -1 }];
  assert.deepEqual(money.remainder(entries), { index: 1, abs: '0.2', sign: 1, text: '+0.20' });
  assert.equal(entries[1].abs, '');
  entries[2].sign = 1;
  assert.equal(money.remainder(entries).text, '-0.40');
  entries[0].abs = '.';
  assert.equal(money.remainder(entries), null);
  entries[0].abs = '';
  assert.equal(money.remainder(entries), null);
});

test('按实际天数保留柱和准确的金额，短月与长月都限制刻度数量', () => {
  for (const length of [28, 29, 30, 31]) {
    const data = Array.from({ length }, (_, i) => ({ label: (i + 1) + '日', count: 0, net: 0 }));
    data[12] = { label: '13日', count: 2, net: -0.01 };
    const { trend, point } = summary.chart(data);
    assert.equal(point, 12);
    assert.equal(trend.length, length);
    assert.equal(trend[12].netText, '-0.01');
    assert.equal(trend[12].h, 48);
    assert.equal(trend[length - 1].axis, String(length));
    assert.ok(trend.filter(t => t.axis).length <= 7);
  }
});

test('同场净赢按数字排序，胜负平的比例不因四舍五入生成虚假平局', () => {
  const friends = [9, -3, 20].map(myNet => ({ myNet, name: '同桌', count: 1 }));
  const { rankCount, rankWin } = summary.rankings(friends);
  assert.equal(rankCount.length, 3);
  assert.deepEqual(rankWin.map(f => f.myNet), [20, 9]);
  const result = summary.totals({ count: 8, win: 5, draw: 0, lose: 3 });
  assert.equal(result.drawPct, 0);
  assert.equal(result.winPct + result.losePct, 100);
  assert.equal(summary.totals({ count: 0 }).winRate, '—');
});

test('跨年记录标明年份且保留两位小数', () => {
  const row = fmt.gameRow({ playedAt: '2025-12-31T20:30:00', players: [{ name: '阿文' }], myAmount: 30 }, '2026-01-01');
  assert.match(row.sub, /2025年/);
  assert.equal(row.amtText, '+30.00');
});

test('跨年周报标明两个年份，月末翻月不会跳过二月', () => {
  const week = fmt.weekRange('2027-01-01');
  assert.equal(fmt.periodLabel('week', week), '2026.12.28 – 2027.01.03');
  assert.equal(fmt.shiftPeriod('month', '2028-01-31', 1), '2028-02-01');
  assert.equal(fmt.monthRange('2028-02-01').to, '2028-02-29');
});

test('单日分享区分未填金额和平局，单周及单月不展示逐场备注', () => {
  const shared = {
    summary: { count: 1, net: 5 },
    games: [{
      playedAt: '2026-12-21T19:10:00', remark: '晚场', myAmount: 5,
      players: [{ name: '小李', amount: 0 }, { name: '老王', amount: null }],
    }],
  };
  const day = summary.sharedPeriod(shared, 'day');
  assert.equal(day.games[0].playersText, '小李 0.00 · 老王');
  assert.equal(day.games[0].remark, '晚场');
  for (const period of ['week', 'month']) {
    const aggregate = summary.sharedPeriod(shared, period);
    assert.deepEqual(aggregate.games, []);
    assert.equal(aggregate.showGames, false);
    assert.equal(aggregate.summary.netText, '+5.00');
  }
});
