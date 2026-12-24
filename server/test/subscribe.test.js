'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createApp } = require('../src/app');
const { createMemoryDb } = require('../src/db');
const { issueToken } = require('../src/lib/token');
const wechat = require('../src/lib/wechat');
const subscribe = require('../src/lib/subscribe');

const TPL_REQ = 'TMPL_EDIT_REQ_001';
const TPL_RES = 'TMPL_EDIT_RES_002';

function templatesEnv(reqId = TPL_REQ, resId = TPL_RES) {
  return JSON.stringify({
    editRequest: {
      id: reqId,
      page: 'pages/score/score?id={sessionId}',
      data: { thing1: '{title}', thing2: '{summary}', time3: '{time}' },
    },
    editResult: {
      id: resId,
      data: { thing1: '{summary}', thing2: '{actor}', time3: '{time}' },
    },
  });
}

test('订阅消息：模板状态、授权配额、修改申请待同意/审批结果通知与异常降级', async (t) => {
  const db = createMemoryDb();
  const server = createApp({ db }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const originalEnv = process.env.WX_SUBSCRIBE_TEMPLATES;
  const originalSend = wechat.sendSubscribeMessage;
  t.after(() => {
    server.close();
    db.close();
    if (originalEnv === undefined) delete process.env.WX_SUBSCRIBE_TEMPLATES;
    else process.env.WX_SUBSCRIBE_TEMPLATES = originalEnv;
    if (originalSend === undefined) delete wechat.sendSubscribeMessage;
    else wechat.sendSubscribeMessage = originalSend;
  });

  const url = 'http://127.0.0.1:' + server.address().port + '/api';
  function account(tag, nickname) {
    const id = db
      .prepare("INSERT INTO user (openid, nickname, created_at) VALUES (?, ?, '2026-01-01T08:00:00')")
      .run('oid-' + tag, nickname).lastInsertRowid;
    const token = issueToken(id);
    return async (path, body, method = body ? 'POST' : 'GET', status = 200) => {
      const res = await fetch(url + path, {
        method,
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
        body: body === undefined || method === 'GET' || method === 'DELETE' ? undefined : JSON.stringify(body),
      });
      const result = await res.json();
      assert.equal(res.status, status, method + ' ' + path + ' ' + result.msg);
      return result.data;
    };
  }

  const A = account('A', '甲');
  const B = account('B', '乙');
  const friend = await A('/friends', { name: '老王' });
  const s = await A('/score-sessions', { friendIds: [friend.id], title: '周五夜战' });
  const sid = s.id;
  const inv = await A('/score-sessions/' + sid + '/invites', {});
  await B('/score-invites/' + inv.token + '/accept', {});

  let detail = await A('/score-sessions/' + sid);
  const roundItems = detail.members.map((m, i) => ({ memberId: m.id, amount: i === 0 ? 20 : -10 }));
  detail = await A('/score-sessions/' + sid + '/rounds', { items: roundItems });
  const roundId = detail.rounds[0].id;
  const nextItems = detail.members.map((m, i) => ({ memberId: m.id, amount: i === 0 ? 30 : -15 }));

  // ---------- 未配置模板：整体关闭 ----------
  delete process.env.WX_SUBSCRIBE_TEMPLATES;
  assert.deepEqual(await A('/subscribe/status'), {
    enabled: false,
    templates: {},
    quotas: {},
    remain: 0,
  });
  await A('/subscribe/grant', { keys: ['editRequest'] }, 'POST', 400);

  // ---------- 配置模板与授权 ----------
  process.env.WX_SUBSCRIBE_TEMPLATES = templatesEnv();
  const status0 = await B('/subscribe/status');
  assert.deepEqual(status0, {
    enabled: true,
    templates: { editRequest: TPL_REQ, editResult: TPL_RES },
    quotas: { editRequest: 0, editResult: 0 },
    remain: 0,
  });
  await B('/subscribe/grant', { keys: ['unknown'] }, 'POST', 400);
  await B('/subscribe/grant', {}, 'POST', 400);

  const sent = [];
  let reply = { errcode: 0, errmsg: 'ok' };
  wechat.sendSubscribeMessage = async (payload) => {
    sent.push(payload);
    return Object.assign({}, reply);
  };

  const gB = await B('/subscribe/grant', { keys: ['editRequest', 'editResult'] });
  assert.deepEqual(gB.quotas, { editRequest: 1, editResult: 1 });
  assert.equal(gB.remain, 2);
  const gA = await A('/subscribe/grant', { keys: ['editResult'] });
  assert.deepEqual(gA.quotas, { editRequest: 0, editResult: 1 });
  assert.equal(gA.remain, 1);

  // ---------- 修改申请：通知待同意的麻友 B ----------
  const req1 = await A('/score-sessions/' + sid + '/edit-requests', {
    action: 'update_round',
    roundId,
    items: nextItems,
  });
  assert.equal(req1.pendingRequests.length, 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].openid, 'oid-B');
  assert.equal(sent[0].templateId, TPL_REQ);
  assert.equal(sent[0].page, 'pages/score/score?id=' + sid);
  assert.deepEqual(sent[0].data.thing1, { value: '周五夜战' });
  assert.deepEqual(sent[0].data.thing2, { value: '修改第1轮，待你同意' });
  assert.match(sent[0].data.time3.value, /^\d{4}年\d{1,2}月\d{1,2}日 \d{2}:\d{2}$/);
  const bAfterReq = await B('/subscribe/status');
  assert.equal(bAfterReq.quotas.editRequest, 0);
  assert.equal(bAfterReq.quotas.editResult, 1);
  assert.equal((await A('/subscribe/status')).remain, 1);

  // ---------- B 同意（唯一审批人）→ 通知申请人 A 结果 ----------
  await B('/score-sessions/' + sid + '/edit-requests/' + req1.pendingRequests[0].id + '/respond', { approve: true });
  assert.equal(sent.length, 2);
  assert.equal(sent[1].openid, 'oid-A');
  assert.equal(sent[1].templateId, TPL_RES);
  assert.equal(sent[1].page, 'pages/score/score?id=' + sid);
  assert.deepEqual(sent[1].data.thing1, { value: '修改第1轮已通过' });
  assert.deepEqual(sent[1].data.thing2, { value: '乙' });
  assert.equal((await A('/subscribe/status')).remain, 0);

  // ---------- 拒绝：通知申请人被拒绝 ----------
  await B('/subscribe/grant', { keys: ['editRequest'] });
  await A('/subscribe/grant', { keys: ['editResult'] });
  const req2 = await A('/score-sessions/' + sid + '/edit-requests', {
    action: 'update_round',
    roundId,
    items: roundItems,
  });
  assert.equal(sent.length, 3);
  assert.deepEqual(sent[2].data.thing2, { value: '修改第1轮，待你同意' });
  await B('/score-sessions/' + sid + '/edit-requests/' + req2.pendingRequests[0].id + '/respond', { approve: false });
  assert.equal(sent.length, 4);
  assert.equal(sent[3].openid, 'oid-A');
  assert.equal(sent[3].templateId, TPL_RES);
  assert.deepEqual(sent[3].data.thing1, { value: '修改第1轮被拒绝' });
  assert.deepEqual(sent[3].data.thing2, { value: '乙' });

  // ---------- 没有授权配额：不发送，但不影响申请 ----------
  const req3 = await A('/score-sessions/' + sid + '/edit-requests', {
    action: 'update_round',
    roundId,
    items: nextItems,
  });
  assert.equal(req3.pendingRequests.length, 1);
  assert.equal(sent.length, 4);
  await A('/score-sessions/' + sid + '/edit-requests/' + req3.pendingRequests[0].id + '/cancel', {});

  // ---------- 微信返回 43101：配额清零，业务仍成功 ----------
  await B('/subscribe/grant', { keys: ['editRequest'] });
  reply = { errcode: 43101, errmsg: 'user refuse to accept the msg' };
  const req4 = await A('/score-sessions/' + sid + '/edit-requests', {
    action: 'update_round',
    roundId,
    items: nextItems,
  });
  assert.equal(sent.length, 5);
  assert.equal(sent[4].openid, 'oid-B');
  assert.equal((await B('/subscribe/status')).quotas.editRequest, 0);
  reply = { errcode: 0, errmsg: 'ok' };
  await A('/score-sessions/' + sid + '/edit-requests/' + req4.pendingRequests[0].id + '/cancel', {});

  // ---------- 发送失败（参数错误）：保留配额，业务仍成功 ----------
  await B('/subscribe/grant', { keys: ['editRequest'] });
  reply = { errcode: 47003, errmsg: 'argument invalid!' };
  const req5 = await A('/score-sessions/' + sid + '/edit-requests', {
    action: 'update_round',
    roundId,
    items: nextItems,
  });
  assert.equal(sent.length, 6);
  assert.equal((await B('/subscribe/status')).quotas.editRequest, 1);
  reply = { errcode: 0, errmsg: 'ok' };
  assert.equal(req5.pendingRequests.length, 1);
  await B('/score-sessions/' + sid + '/edit-requests/' + req5.pendingRequests[0].id + '/respond', { approve: true });
  assert.equal(sent.length, 6, '申请人无剩余配额时不发送结果通知');

  // ---------- 配额上限 5 ----------
  for (let i = 0; i < 6; i += 1) await B('/subscribe/grant', { keys: ['editRequest'] });
  assert.equal((await B('/subscribe/status')).quotas.editRequest, subscribe.MAX_QUOTA);

  // ---------- 更换模板 ID 后旧配额不再生效 ----------
  process.env.WX_SUBSCRIBE_TEMPLATES = templatesEnv('TMPL_EDIT_REQ_NEW');
  const switched = await B('/subscribe/status');
  assert.equal(switched.templates.editRequest, 'TMPL_EDIT_REQ_NEW');
  assert.equal(switched.quotas.editRequest, 0);
  process.env.WX_SUBSCRIBE_TEMPLATES = templatesEnv();

  // ---------- 字段超长截断 ----------
  const clipped = subscribe.renderData(
    { thing1: '{title}', name2: '{actor}' },
    { title: '一二三四五六七八九十一二三四五六七八九十甲乙', actor: '很长的昵称超过十个字吗' }
  );
  assert.equal(clipped.thing1.value.length, 20);
  assert.equal(clipped.name2.value.length, 10);
});
