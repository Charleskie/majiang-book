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
