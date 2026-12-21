'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createApp } = require('../src/app');
const { createMemoryDb } = require('../src/db');
const { issueToken } = require('../src/lib/token');

async function fixture(t) {
  const db = createMemoryDb();
  const server = createApp({ db }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    db.close();
  });
  const url = 'http://127.0.0.1:' + server.address().port + '/api';
  function account(name) {
    const id = db.prepare("INSERT INTO user (openid, nickname, created_at) VALUES (?, ?, '2026-01-01T08:00:00')")
      .run('test-' + name, name).lastInsertRowid;
    const token = issueToken(id);
    return async (path, body, method = body ? 'POST' : 'GET', status = 200) => {
      const res = await fetch(url + path, {
        method,
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
        body: JSON.stringify(body),
      });
      const result = await res.json();
      assert.equal(res.status, status, method + ' ' + path + ' ' + result.msg);
      return result.data;
    };
  }
  const user = account('owner');
  const other = account('other');
  const friend = await user('/friends', { name: '阿文' });
  return { user, other, friend };
}

test('最近记录按时间与 ID 取末尾，保留原有升序、日期过滤与账号隔离', async (t) => {
  const { user, other, friend } = await fixture(t);
  const created = [];
  for (const day of ['04', '01', '02', '02', '03']) {
    created.push(await user('/games', {
      playedAt: '2026-06-' + day + 'T12:00:00', myAmount: 1, players: [{ friendId: friend.id }],
    }));
  }
  await user('/games/' + created[0].id, undefined, 'DELETE');
  const ids = (rows) => rows.map(row => row.id);
  assert.deepEqual(ids(await user('/games')), [2, 3, 4, 5]);
  assert.deepEqual(ids(await user('/games?recent=2')), [4, 5]);
  assert.deepEqual(ids(await user('/games?date=2026-06-02&recent=1')), [4]);
  assert.deepEqual(await other('/games?recent=5'), []);
  for (const invalid of ['0', '-1', '101', '1.2', '1&recent=2']) {
    await user('/games?recent=' + invalid, undefined, 'GET', 400);
  }
});

test('计分局生成的记录可回到原局，单独编辑备注保留多人金额', async (t) => {
  const { user, other, friend } = await fixture(t);
  const friends = [friend];
  for (const name of ['小李', '阿林', '小赵']) friends.push(await user('/friends', { name }));
  const session = await user('/score-sessions', { friendIds: friends.map(f => f.id) });
  const path = '/score-sessions/' + session.id;
  await user(path + '/rounds', {
    items: session.members.map((m, i) => ({ memberId: m.id, amount: i === 0 ? 4 : -1 })),
  });
  await user(path + '/save', {});
  const [game] = await user('/games?recent=1');
  const detail = '/games/' + game.id;
  await user(detail, { remark: '周末' }, 'PUT');
  const edited = await user(detail);
  assert.equal(edited.remark, '周末');
  assert.equal(edited.scoreSessionId, session.id);
  assert.equal(edited.myAmount, 4);
  assert.deepEqual(edited.players.map(p => p.amount), [-1, -1, -1, -1]);
  await other(detail, undefined, 'GET', 404);
});

test('逐小局新建：按轮累计生成本场总输赢，详情返回明细，列表不返回', async (t) => {
  const { user, other, friend } = await fixture(t);
  const friend2 = await user('/friends', { name: '小李' });
  const body = {
    playedAt: '2026-06-10T20:00:00',
    location: '茶馆',
    remark: '周五',
    rounds: [
      { items: [{ friendId: 0, amount: 12.5 }, { friendId: friend.id, amount: -5 }, { friendId: friend2.id, amount: -7.5 }] },
      { items: [{ friendId: friend2.id, amount: 8 }, { friendId: 0, amount: -2.25 }, { friendId: friend.id, amount: -5.75 }] },
      { items: [{ friendId: 0, amount: 3 }, { friendId: friend.id, amount: -1 }, { friendId: friend2.id, amount: -2 }] },
    ],
  };
  const created = await user('/games', body);
  assert.equal(created.myAmount, 13.25);
  assert.deepEqual(created.players, [
    { friendId: friend.id, name: '阿文', deleted: false, amount: -11.75 },
    { friendId: friend2.id, name: '小李', deleted: false, amount: -1.5 },
  ]);
  assert.equal(created.rounds.length, 3);
  assert.deepEqual(created.rounds[1], {
    roundNo: 2,
    items: [
      { friendId: 0, amount: -2.25 },
      { friendId: friend.id, amount: -5.75 },
      { friendId: friend2.id, amount: 8 },
    ],
  });

  const detail = await user('/games/' + created.id);
  assert.equal(detail.myAmount, 13.25);
  assert.equal(detail.location, '茶馆');
  assert.deepEqual(detail.rounds.map((r) => r.roundNo), [1, 2, 3]);

  const list = await user('/games?recent=1');
  assert.equal(list.length, 1);
  assert.equal(list[0].id, created.id);
  assert.equal('rounds' in list[0], false);

  const total = await user('/games', {
    playedAt: '2026-06-11T20:00:00',
    myAmount: 6,
    players: [{ friendId: friend.id, amount: -6 }],
  });
  assert.deepEqual(total.rounds, []);
  await other('/games/' + created.id, undefined, 'GET', 404);
});

test('逐小局修改：整体替换并重算累计，仅改备注保留小局，清空需提供本场结果', async (t) => {
  const { user, friend } = await fixture(t);
  const created = await user('/games', {
    playedAt: '2026-06-10T20:00:00',
    rounds: [
      { items: [{ friendId: 0, amount: 10 }, { friendId: friend.id, amount: -10 }] },
      { items: [{ friendId: 0, amount: -4 }, { friendId: friend.id, amount: 4 }] },
    ],
  });
  assert.equal(created.myAmount, 6);

  // 修改第 2 轮并新增第 3 轮：整体替换
  const updated = await user('/games/' + created.id, {
    rounds: [
      { items: [{ friendId: 0, amount: 10 }, { friendId: friend.id, amount: -10 }] },
      { items: [{ friendId: 0, amount: 5 }, { friendId: friend.id, amount: -5 }] },
      { items: [{ friendId: 0, amount: 2.5 }, { friendId: friend.id, amount: -2.5 }] },
    ],
  }, 'PUT');
  assert.equal(updated.myAmount, 17.5);
  assert.deepEqual(updated.players.map((p) => p.amount), [-17.5]);
  assert.deepEqual(updated.rounds.map((r) => r.roundNo), [1, 2, 3]);

  // 只改备注/地点：保留原有小局和金额
  const metaOnly = await user('/games/' + created.id, { remark: '改备注', location: '新地点' }, 'PUT');
  assert.equal(metaOnly.remark, '改备注');
  assert.equal(metaOnly.myAmount, 17.5);
  assert.equal(metaOnly.rounds.length, 3);

  // 不传 rounds 却改本场金额或麻友：拒绝，避免与累计不一致
  await user('/games/' + created.id, { myAmount: 1 }, 'PUT', 400);
  await user('/games/' + created.id, { players: [{ friendId: friend.id, amount: -1 }] }, 'PUT', 400);

  // 清空小局必须同时给出本场结果
  await user('/games/' + created.id, { rounds: [] }, 'PUT', 400);
  const cleared = await user('/games/' + created.id, {
    rounds: [],
    myAmount: -20,
    players: [{ friendId: friend.id, amount: 20 }],
  }, 'PUT');
  assert.equal(cleared.myAmount, -20);
  assert.deepEqual(cleared.players.map((p) => p.amount), [20]);
  assert.deepEqual(cleared.rounds, []);

  // 本场结果的场次也可改为逐小局
  const switched = await user('/games/' + created.id, {
    rounds: [{ items: [{ friendId: 0, amount: 8 }, { friendId: friend.id, amount: -8 }] }],
  }, 'PUT');
  assert.equal(switched.myAmount, 8);
  assert.equal(switched.rounds.length, 1);
});

test('逐小局校验：轮次、参与者、金额与麻友归属', async (t) => {
  const { user, other, friend } = await fixture(t);
  const f2 = await user('/friends', { name: '小李' });
  const f3 = await user('/friends', { name: '小赵' });
  const f4 = await user('/friends', { name: '小王' });
  const deleted = await user('/friends', { name: '已删麻友' });
  await user('/friends/' + deleted.id, undefined, 'DELETE');
  const otherFriend = await other('/friends', { name: '别人的麻友' });
  const base = { playedAt: '2026-06-10T20:00:00' };
  const round = (items) => ({ ...base, rounds: [{ items }] });

  const invalid = [
    ['不是数组', { ...base, rounds: {} }],
    ['空数组', { ...base, rounds: [] }],
    ['缺少本人', round([{ friendId: friend.id, amount: -5 }, { friendId: f2.id, amount: 5 }])],
    ['重复参与者', round([{ friendId: 0, amount: 5 }, { friendId: friend.id, amount: -5 }, { friendId: friend.id, amount: 0 }])],
    ['全员为 0', round([{ friendId: 0, amount: 0 }, { friendId: friend.id, amount: 0 }])],
    ['金额为字符串', round([{ friendId: 0, amount: '5' }, { friendId: friend.id, amount: -5 }])],
    ['超过两位小数', round([{ friendId: 0, amount: 1.234 }, { friendId: friend.id, amount: -1.234 }])],
    ['没有麻友', round([{ friendId: 0, amount: 5 }])],
    ['麻友超过 3 人', round([{ friendId: 0, amount: 0 }, { friendId: friend.id, amount: 1 }, { friendId: f2.id, amount: -1 }, { friendId: f3.id, amount: 0 }, { friendId: f4.id, amount: 0 }])],
    ['麻友不存在', round([{ friendId: 0, amount: 5 }, { friendId: 999999, amount: -5 }])],
    ['选了别人的麻友', round([{ friendId: 0, amount: 5 }, { friendId: otherFriend.id, amount: -5 }])],
    ['不能新增已删麻友', round([{ friendId: 0, amount: 5 }, { friendId: deleted.id, amount: -5 }])],
    ['某轮缺少麻友', { ...base, rounds: [
      { items: [{ friendId: 0, amount: 5 }, { friendId: friend.id, amount: -5 }] },
      { items: [{ friendId: 0, amount: 5 }] },
    ] }],
    ['某轮缺少本人', { ...base, rounds: [
      { items: [{ friendId: 0, amount: 5 }, { friendId: friend.id, amount: -5 }] },
      { items: [{ friendId: friend.id, amount: 5 }, { friendId: f2.id, amount: -5 }] },
    ] }],
    ['缺少某一轮明细', { ...base, rounds: [{ items: [{ friendId: 0, amount: 5 }, { friendId: friend.id, amount: -5 }] }, { items: [] }] }],
    ['超过 200 轮', { ...base, rounds: Array.from({ length: 201 }, () => ({ items: [{ friendId: 0, amount: 1 }, { friendId: friend.id, amount: -1 }] })) }],
  ];
  for (const [name, body] of invalid) {
    await user('/games', body, 'POST', 400);
  }
  assert.deepEqual(await user('/games'), []);

  // 已参与本场的麻友之后被删除：修改小局时仍可保留
  const created = await user('/games', {
    playedAt: '2026-06-10T20:00:00',
    rounds: [{ items: [{ friendId: 0, amount: 5 }, { friendId: f2.id, amount: -5 }] }],
  });
  await user('/friends/' + f2.id, undefined, 'DELETE');
  const edited = await user('/games/' + created.id, {
    rounds: [{ items: [{ friendId: 0, amount: 9 }, { friendId: f2.id, amount: -9 }] }],
  }, 'PUT');
  assert.equal(edited.myAmount, 9);
  assert.equal(edited.players[0].deleted, true);
});

test('逐小局每轮可换麻友：按轮独立记录，累计取参与者并集，修改后移除未再出现的麻友', async (t) => {
  const { user, friend } = await fixture(t);
  const f2 = await user('/friends', { name: '小李' });
  const f3 = await user('/friends', { name: '小赵' });
  const created = await user('/games', {
    playedAt: '2026-06-10T20:00:00',
    rounds: [
      // 第 1 轮：我 + 阿文 + 小李
      { items: [{ friendId: 0, amount: 10 }, { friendId: friend.id, amount: -4 }, { friendId: f2.id, amount: -6 }] },
      // 第 2 轮：换成 我 + 小李 + 小赵
      { items: [{ friendId: f3.id, amount: 7 }, { friendId: 0, amount: -2 }, { friendId: f2.id, amount: -5 }] },
      // 第 3 轮：只和 我 + 阿文
      { items: [{ friendId: friend.id, amount: 3 }, { friendId: 0, amount: -3 }] },
    ],
  });
  assert.equal(created.myAmount, 5);
  // 麻友按首次出现顺序：阿文、小李、小赵；未参与的轮次金额按 0
  assert.deepEqual(created.players, [
    { friendId: friend.id, name: '阿文', deleted: false, amount: -1 },
    { friendId: f2.id, name: '小李', deleted: false, amount: -11 },
    { friendId: f3.id, name: '小赵', deleted: false, amount: 7 },
  ]);
  assert.deepEqual(created.rounds.map((r) => r.items.map((it) => it.friendId)), [
    [0, friend.id, f2.id],
    [0, f2.id, f3.id],
    [0, friend.id],
  ]);

  const detail = await user('/games/' + created.id);
  assert.deepEqual(detail.rounds[1].items, [
    { friendId: 0, amount: -2 },
    { friendId: f2.id, amount: -5 },
    { friendId: f3.id, amount: 7 },
  ]);

  // 整体替换：去掉小赵，阿文换成只出现在第 1、2 轮
  const updated = await user('/games/' + created.id, {
    rounds: [
      { items: [{ friendId: 0, amount: 4 }, { friendId: friend.id, amount: -4 }] },
      { items: [{ friendId: 0, amount: 6 }, { friendId: friend.id, amount: -2 }, { friendId: f2.id, amount: -4 }] },
    ],
  }, 'PUT');
  assert.equal(updated.myAmount, 10);
  assert.deepEqual(updated.players, [
    { friendId: friend.id, name: '阿文', deleted: false, amount: -6 },
    { friendId: f2.id, name: '小李', deleted: false, amount: -4 },
  ]);
  assert.deepEqual(updated.rounds[1].items, [
    { friendId: 0, amount: 6 },
    { friendId: friend.id, amount: -2 },
    { friendId: f2.id, amount: -4 },
  ]);

  // 每轮最多 3 位麻友
  const f4 = await user('/friends', { name: '小王' });
  await user('/games', {
    playedAt: '2026-06-11T20:00:00',
    rounds: [
      { items: [{ friendId: 0, amount: 0 }, { friendId: friend.id, amount: 1 }, { friendId: f2.id, amount: -1 }] },
      { items: [{ friendId: 0, amount: 0 }, { friendId: friend.id, amount: 1 }, { friendId: f2.id, amount: 1 }, { friendId: f3.id, amount: 1 }, { friendId: f4.id, amount: -3 }] },
    ],
  }, 'POST', 400);
});
