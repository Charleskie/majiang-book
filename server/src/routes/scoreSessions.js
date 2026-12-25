'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const { asyncHandler, ok, parseId } = require('../lib/http');
const { badRequest, forbidden, notFound } = require('../lib/errors');
const { toCents, toYuan } = require('../lib/money');
const { str } = require('../lib/validate');
const { nowLocalIso } = require('../lib/time');
const wechat = require('../lib/wechat');
const subscribe = require('../lib/subscribe');

const router = express.Router();

const INVITE_TTL_DAYS = 7;
const MAX_MEMBERS = 8;
const UPLOAD_DIR = path.join(__dirname, '..', '..', 'data', 'uploads');
const QR_PAGE = 'pages/score-join/score-join';
const DEFAULT_NICKNAME = '微信用户';

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** 本地时间字符串（上海口径）加 N 天。 */
function addDaysIso(localIso, days) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(localIso);
  const ts =
    Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])) +
    days * 86400000;
  const d = new Date(ts);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}T${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`;
}

function displayNickname(nickname) {
  const n = String(nickname == null ? '' : nickname).trim();
  return n && n !== DEFAULT_NICKNAME ? n : DEFAULT_NICKNAME;
}

// ---------- 订阅消息提醒（微信订阅消息失败不影响计分与审批主流程） ----------
function notifyTitle(session) {
  const t = String((session && session.title) || '').trim();
  return t || '多人计分';
}

function notifyActionText(action, roundNo) {
  if (action === 'add_round') return '新增一轮';
  if (action === 'update_round') return roundNo ? `修改第${roundNo}轮` : '修改一轮';
  if (action === 'delete_round') return roundNo ? `删除第${roundNo}轮` : '删除一轮';
  return '修改';
}

async function safeNotify(db, key, userIds, vars) {
  try {
    await subscribe.notify(db, key, userIds, vars);
  } catch (err) {
    console.error('[subscribe] 通知流程异常:', (err && err.message) || err);
  }
}

function usersByIds(db, ids) {
  const map = new Map();
  const uniq = Array.from(new Set(ids.filter((x) => Number.isInteger(x) && x > 0)));
  if (!uniq.length) return map;
  const q = uniq.map(() => '?').join(',');
  const rows = db.prepare(`SELECT id, nickname, avatar FROM user WHERE id IN (${q})`).all(...uniq);
  for (const u of rows) map.set(u.id, u);
  return map;
}

/** 成员展示名/头像：绑定用户优先用最新微信资料，否则回退到成员快照。 */
function memberDisplay(member, uMap) {
  const u = member.user_id != null ? uMap.get(member.user_id) : null;
  const live = u ? String(u.nickname || '').trim() : '';
  const stored = String(member.name || '').trim();
  const name = (live && live !== DEFAULT_NICKNAME ? live : '') || stored || DEFAULT_NICKNAME;
  const avatar = (u && u.avatar) || member.avatar || '🐼';
  return { name, avatar };
}

function loadSessionRow(db, id) {
  const row = db.prepare('SELECT * FROM score_session WHERE id = ?').get(id);
  if (!row) throw notFound('计分局不存在');
  return row;
}

function requireMember(db, sessionId, userId) {
  const row = db.prepare('SELECT * FROM score_member WHERE session_id = ? AND user_id = ?').get(sessionId, userId);
  if (!row) throw notFound('计分局不存在');
  return row;
}

function memberTotals(db, sessionId) {
  const map = new Map();
  const rows = db
    .prepare(
      `SELECT ri.member_id AS memberId, SUM(ri.amount) AS total
         FROM score_round_item ri
         JOIN score_round r ON r.id = ri.round_id
        WHERE r.session_id = ?
        GROUP BY ri.member_id`
    )
    .all(sessionId);
  for (const r of rows) map.set(r.memberId, Number(r.total) || 0);
  return map;
}

function requestsOf(db, sessionId) {
  const pending = db
    .prepare("SELECT * FROM score_edit_request WHERE session_id = ? AND status = 'pending' ORDER BY id DESC")
    .all(sessionId);
  const recent = db
    .prepare("SELECT * FROM score_edit_request WHERE session_id = ? AND status <> 'pending' ORDER BY id DESC LIMIT 5")
    .all(sessionId);
  return { pending, recent };
}

function buildRequests(db, sessionId, viewerId, uMap, roundNoById) {
  const { pending, recent } = requestsOf(db, sessionId);
  const all = pending.concat(recent);
  if (!all.length) return { pending: [], recent: [] };
  const approvalRows = db
    .prepare(
      `SELECT a.request_id AS requestId, a.approver_user_id AS userId, a.status AS status, a.decided_at AS decidedAt
         FROM score_edit_approval a
         JOIN score_edit_request r ON r.id = a.request_id
        WHERE r.session_id = ?
        ORDER BY a.id ASC`
    )
    .all(sessionId);
  const byRequest = new Map();
  for (const a of approvalRows) {
    if (!byRequest.has(a.requestId)) byRequest.set(a.requestId, []);
    const u = uMap.get(a.userId);
    byRequest.get(a.requestId).push({
      userId: a.userId,
      name: u ? displayNickname(u.nickname) : DEFAULT_NICKNAME,
      status: a.status,
      decidedAt: a.decidedAt || null,
    });
  }
  const view = (r) => {
    const approvals = byRequest.get(r.id) || [];
    const meApproval = approvals.find((a) => a.userId === viewerId);
    let payload = {};
    try {
      payload = JSON.parse(r.payload || '{}');
    } catch (e) {
      payload = {};
    }
    const items = Array.isArray(payload.items)
      ? payload.items.map((it) => ({ memberId: Number(it.memberId), amount: toYuan(Number(it.amount)) }))
      : null;
    const reqUser = uMap.get(r.requested_by_user_id);
    return {
      id: r.id,
      action: r.action,
      roundId: r.round_id || null,
      roundNo: r.round_id ? roundNoById.get(r.round_id) || null : null,
      items,
      status: r.status,
      createdAt: r.created_at,
      decidedAt: r.decided_at || null,
      requestedByUserId: r.requested_by_user_id,
      requestedByName: reqUser ? displayNickname(reqUser.nickname) : DEFAULT_NICKNAME,
      approvals,
      myApproval: meApproval ? meApproval.status : null,
      canCancel: r.status === 'pending' && r.requested_by_user_id === viewerId,
    };
  };
  return { pending: pending.map(view), recent: recent.map(view) };
}

function buildSessionView(db, session, viewerId) {
  const memberRows = db
    .prepare(
      `SELECT * FROM score_member WHERE session_id = ?
        ORDER BY CASE role WHEN 'owner' THEN 0 ELSE 1 END, id ASC`
    )
    .all(session.id);
  const uMap = usersByIds(db, memberRows.map((m) => m.user_id));
  const totals = memberTotals(db, session.id);
  const myMember = memberRows.find((m) => m.user_id === viewerId);

  const members = memberRows.map((m) => {
    const disp = memberDisplay(m, uMap);
    return {
      id: m.id,
      role: m.role,
      userId: m.user_id || null,
      friendId: m.friend_id || null,
      name: disp.name,
      avatar: disp.avatar,
      total: toYuan(totals.get(m.id) || 0),
      isMe: m.user_id === viewerId,
    };
  });

  const roundRows = db
    .prepare('SELECT * FROM score_round WHERE session_id = ? ORDER BY round_no ASC, id ASC')
    .all(session.id);
  const roundNoById = new Map(roundRows.map((r) => [r.id, r.round_no]));
  const itemRows = db
    .prepare(
      `SELECT ri.round_id AS roundId, ri.member_id AS memberId, ri.amount AS amount
         FROM score_round_item ri
         JOIN score_round r ON r.id = ri.round_id
        WHERE r.session_id = ?`
    )
    .all(session.id);
  const itemsByRound = new Map();
  for (const it of itemRows) {
    if (!itemsByRound.has(it.roundId)) itemsByRound.set(it.roundId, []);
    itemsByRound.get(it.roundId).push({ memberId: it.memberId, amount: toYuan(it.amount) });
  }
  const rounds = roundRows.map((r) => ({
    id: r.id,
    roundNo: r.round_no,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    createdByUserId: r.created_by_user_id,
    items: itemsByRound.get(r.id) || [],
  }));

  const reqs = buildRequests(db, session.id, viewerId, uMap, roundNoById);

  return {
    id: session.id,
    title: session.title || '',
    status: session.status,
    createdAt: session.created_at,
    updatedAt: session.updated_at,
    savedAt: session.saved_at || null,
    isOwner: session.owner_user_id === viewerId,
    myMemberId: myMember ? myMember.id : null,
    members,
    rounds,
    pendingRequests: reqs.pending,
    recentRequests: reqs.recent,
  };
}

function summarize(db, session, viewerId) {
  const memberRows = db.prepare('SELECT * FROM score_member WHERE session_id = ? ORDER BY id ASC').all(session.id);
  const uMap = usersByIds(db, memberRows.map((m) => m.user_id));
  const members = memberRows.map((m) => {
    const disp = memberDisplay(m, uMap);
    return { id: m.id, name: disp.name, avatar: disp.avatar, role: m.role, isMe: m.user_id === viewerId };
  });
  const me = memberRows.find((m) => m.user_id === viewerId);
  const totals = memberTotals(db, session.id);
  const roundCount = db.prepare('SELECT COUNT(*) AS c FROM score_round WHERE session_id = ?').get(session.id).c;
  const pendingApprovalCount = db
    .prepare(
      `SELECT COUNT(*) AS c FROM score_edit_approval a
         JOIN score_edit_request r ON r.id = a.request_id
        WHERE r.session_id = ? AND r.status = 'pending' AND a.approver_user_id = ? AND a.status = 'pending'`
    )
    .get(session.id, viewerId).c;
  const pendingRequestCount = db
    .prepare("SELECT COUNT(*) AS c FROM score_edit_request WHERE session_id = ? AND status = 'pending'")
    .get(session.id).c;
  return {
    id: session.id,
    title: session.title || '',
    status: session.status,
    isOwner: session.owner_user_id === viewerId,
    createdAt: session.created_at,
    updatedAt: session.updated_at,
    savedAt: session.saved_at || null,
    memberCount: members.length,
    members,
    roundCount,
    myTotal: toYuan((me && totals.get(me.id)) || 0),
    pendingApprovalCount,
    pendingRequestCount,
  };
}

// ---------- 输入校验 ----------

function parseFriendIds(db, ownerId, raw) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw badRequest('friendIds 必须是数组');
  const out = [];
  for (const v of raw) {
    const id = Number(v);
    if (!Number.isInteger(id) || id <= 0) throw badRequest('friendId 无效');
    if (out.indexOf(id) >= 0) throw badRequest('friendIds 不能重复');
    const f = db.prepare('SELECT id FROM friend WHERE id = ? AND user_id = ? AND deleted = 0').get(id, ownerId);
    if (!f) throw badRequest(`麻友 ${id} 不存在`);
    out.push(id);
  }
  if (out.length > MAX_MEMBERS - 1) throw badRequest(`参与者最多 ${MAX_MEMBERS} 人`);
  return out;
}

function parseItems(db, sessionId, items) {
  if (!Array.isArray(items)) throw badRequest('items 必须是数组');
  const memberIds = db
    .prepare('SELECT id FROM score_member WHERE session_id = ?')
    .all(sessionId)
    .map((r) => r.id);
  if (!memberIds.length) throw badRequest('本局还没有参与者');
  const map = new Map();
  for (const item of items) {
    if (!item || typeof item !== 'object') throw badRequest('items 元素格式不正确');
    const memberId = Number(item.memberId);
    if (!Number.isInteger(memberId) || memberId <= 0) throw badRequest('memberId 无效');
    if (memberIds.indexOf(memberId) < 0) throw badRequest(`成员 ${memberId} 不属于本局`);
    if (map.has(memberId)) throw badRequest('items 中不能重复成员');
    const cents = toCents(item.amount, { required: true, field: '金额' });
    map.set(memberId, cents);
  }
  if (map.size !== memberIds.length) throw badRequest('需要填写全部参与者的金额');
  return memberIds.map((memberId) => ({ memberId, amount: map.get(memberId) }));
}

// ---------- 成员与战绩辅助 ----------

function insertLocalMembers(db, sessionId, ownerId, friendIds, now) {
  for (const fid of friendIds) {
    const f = db
      .prepare('SELECT id, name, avatar, link_user_id FROM friend WHERE id = ? AND user_id = ? AND deleted = 0')
      .get(fid, ownerId);
    if (!f) throw badRequest(`麻友 ${fid} 不存在`);
    const userId = f.link_user_id || null;
    if (userId) {
      const existing = db.prepare('SELECT * FROM score_member WHERE session_id = ? AND user_id = ?').get(sessionId, userId);
      if (existing) {
        if (!existing.friend_id) {
          db.prepare("UPDATE score_member SET friend_id = ?, role = 'member' WHERE id = ?").run(f.id, existing.id);
        }
        continue;
      }
      const count = db.prepare('SELECT COUNT(*) AS c FROM score_member WHERE session_id = ?').get(sessionId).c;
      if (count >= MAX_MEMBERS) throw badRequest(`本局参与人数已达上限（${MAX_MEMBERS} 人）`);
      db.prepare(
        `INSERT INTO score_member (session_id, user_id, friend_id, role, name, avatar, joined_at)
         VALUES (?, ?, ?, 'member', ?, ?, ?)`
      ).run(sessionId, userId, f.id, f.name || '', f.avatar || '🐼', now);
    } else {
      const existing = db.prepare('SELECT id FROM score_member WHERE session_id = ? AND friend_id = ?').get(sessionId, f.id);
      if (existing) continue;
      const count = db.prepare('SELECT COUNT(*) AS c FROM score_member WHERE session_id = ?').get(sessionId).c;
      if (count >= MAX_MEMBERS) throw badRequest(`本局参与人数已达上限（${MAX_MEMBERS} 人）`);
      db.prepare(
        `INSERT INTO score_member (session_id, user_id, friend_id, role, name, avatar, joined_at)
         VALUES (?, NULL, ?, 'local', ?, ?, ?)`
      ).run(sessionId, f.id, f.name || '', f.avatar || '🐼', now);
    }
  }
}

/** 给 memberUser（有 user_id 的成员）找/建 other 对应的麻友记录，用于 game_player。 */
function friendIdForPlayer(db, session, memberUser, other, uMap, now) {
  if (other.user_id != null) {
    if (other.user_id === memberUser.user_id) return null;
    let f = db
      .prepare('SELECT id FROM friend WHERE user_id = ? AND link_user_id = ? AND deleted = 0')
      .get(memberUser.user_id, other.user_id);
    if (!f) {
      const disp = memberDisplay(other, uMap);
      const info = db
        .prepare(
          `INSERT INTO friend (user_id, name, avatar, remark, deleted, link_user_id, created_at, updated_at)
           VALUES (?, ?, ?, '', 0, ?, ?, ?)`
        )
        .run(memberUser.user_id, disp.name, disp.avatar, other.user_id, now, now);
      f = { id: Number(info.lastInsertRowid) };
    }
    return f.id;
  }
  const disp = memberDisplay(other, uMap);
  // 本地麻友：发起人直接用自己名下的该麻友；其他参与者名下没有时按昵称建/复用一个本地麻友，保证战绩完整
  if (other.role === 'local' && other.friend_id && memberUser.user_id === session.owner_user_id) {
    return other.friend_id;
  }
  if (other.role === 'local') {
    let f = db
      .prepare("SELECT id FROM friend WHERE user_id = ? AND deleted = 0 AND link_user_id IS NULL AND name = ?")
      .get(memberUser.user_id, disp.name);
    if (f) return f.id;
    let name = disp.name;
    const clash = db
      .prepare('SELECT id FROM friend WHERE user_id = ? AND deleted = 0 AND name = ?')
      .get(memberUser.user_id, name);
    if (clash) name = (name + '·计分').slice(0, 20);
    const info = db
      .prepare(
        `INSERT INTO friend (user_id, name, avatar, remark, deleted, link_user_id, created_at, updated_at)
         VALUES (?, ?, ?, '', 0, NULL, ?, ?)`
      )
      .run(memberUser.user_id, name, disp.avatar, now, now);
    return Number(info.lastInsertRowid);
  }
  return null;
}

function insertGamePlayers(db, session, memberUser, memberRows, gameId, totals, uMap, now) {
  const ins = db.prepare('INSERT INTO game_player (game_id, friend_id, amount) VALUES (?, ?, ?)');
  for (const other of memberRows) {
    if (other.id === memberUser.id) continue;
    const fid = friendIdForPlayer(db, session, memberUser, other, uMap, now);
    if (fid) ins.run(gameId, fid, totals.get(other.id) || 0);
  }
}

function writeGames(db, session, now) {
  const memberRows = db.prepare('SELECT * FROM score_member WHERE session_id = ? ORDER BY id ASC').all(session.id);
  const uMap = usersByIds(db, memberRows.map((m) => m.user_id));
  const totals = memberTotals(db, session.id);
  for (const m of memberRows) {
    if (m.user_id == null) continue;
    const myAmount = totals.get(m.id) || 0;
    const info = db
      .prepare(
        `INSERT INTO game (user_id, played_at, location, my_amount, remark, deleted, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
      )
      .run(m.user_id, now, session.title || null, myAmount, '计分局', now, now);
    const gameId = Number(info.lastInsertRowid);
    insertGamePlayers(db, session, m, memberRows, gameId, totals, uMap, now);
    db.prepare('INSERT INTO score_session_game (session_id, user_id, game_id, created_at) VALUES (?, ?, ?, ?)').run(
      session.id,
      m.user_id,
      gameId,
      now
    );
  }
}

/** 已保存的计分被同意修改后，同步更新各参与者已生成的战绩。 */
function recalcSavedGames(db, sessionId, now) {
  const rows = db.prepare('SELECT * FROM score_session_game WHERE session_id = ?').all(sessionId);
  if (!rows.length) return;
  const session = db.prepare('SELECT * FROM score_session WHERE id = ?').get(sessionId);
  if (!session) return;
  const memberRows = db.prepare('SELECT * FROM score_member WHERE session_id = ? ORDER BY id ASC').all(sessionId);
  const uMap = usersByIds(db, memberRows.map((m) => m.user_id));
  const totals = memberTotals(db, sessionId);
  for (const row of rows) {
    const m = memberRows.find((x) => x.user_id === row.user_id);
    if (!m) continue;
    db.prepare('UPDATE game SET my_amount = ?, updated_at = ? WHERE id = ?').run(totals.get(m.id) || 0, now, row.game_id);
    db.prepare('DELETE FROM game_player WHERE game_id = ?').run(row.game_id);
    insertGamePlayers(db, session, m, memberRows, row.game_id, totals, uMap, now);
  }
}

function renumberRounds(db, sessionId) {
  const rows = db
    .prepare('SELECT id FROM score_round WHERE session_id = ? ORDER BY round_no ASC, id ASC')
    .all(sessionId);
  const upd = db.prepare('UPDATE score_round SET round_no = ? WHERE id = ?');
  rows.forEach((r, idx) => upd.run(idx + 1, r.id));
}

function getOrCreateInvite(db, session, inviterUserId, now) {
  const existing = db
    .prepare('SELECT * FROM score_invite WHERE session_id = ? AND expires_at > ? ORDER BY id DESC LIMIT 1')
    .get(session.id, now);
  if (existing) return existing;
  const token = crypto.randomBytes(16).toString('hex');
  const expiresAt = addDaysIso(now, INVITE_TTL_DAYS);
  db.prepare('INSERT INTO score_invite (token, session_id, inviter_user_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(
    token,
    session.id,
    inviterUserId,
    now,
    expiresAt
  );
  return db.prepare('SELECT * FROM score_invite WHERE token = ?').get(token);
}

function approversForEdit(db, session, requesterUserId) {
  return db
    .prepare(
      `SELECT user_id FROM score_member
        WHERE session_id = ? AND user_id IS NOT NULL AND user_id <> ?`
    )
    .all(session.id, requesterUserId)
    .map((r) => r.user_id);
}

function applyEdit(db, session, requestRow, now) {
  let payload = {};
  try {
    payload = JSON.parse(requestRow.payload || '{}');
  } catch (e) {
    throw badRequest('修改申请内容无效');
  }
  const items = Array.isArray(payload.items)
    ? payload.items.map((it) => ({ memberId: Number(it.memberId), amount: Number(it.amount) }))
    : null;

  if (requestRow.action === 'add_round') {
    if (!items) throw badRequest('修改申请内容无效');
    const max = db.prepare('SELECT COALESCE(MAX(round_no), 0) AS m FROM score_round WHERE session_id = ?').get(session.id).m;
    const info = db
      .prepare(
        'INSERT INTO score_round (session_id, round_no, created_by_user_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
      )
      .run(session.id, max + 1, requestRow.requested_by_user_id, now, now);
    const rid = Number(info.lastInsertRowid);
    const ins = db.prepare('INSERT INTO score_round_item (round_id, member_id, amount) VALUES (?, ?, ?)');
    for (const it of items) ins.run(rid, it.memberId, it.amount);
  } else if (requestRow.action === 'update_round') {
    const round = db.prepare('SELECT * FROM score_round WHERE id = ? AND session_id = ?').get(requestRow.round_id, session.id);
    if (!round) throw badRequest('要修改的这一轮已不存在');
    if (!items) throw badRequest('修改申请内容无效');
    db.prepare('DELETE FROM score_round_item WHERE round_id = ?').run(round.id);
    const ins = db.prepare('INSERT INTO score_round_item (round_id, member_id, amount) VALUES (?, ?, ?)');
    for (const it of items) ins.run(round.id, it.memberId, it.amount);
    db.prepare('UPDATE score_round SET updated_at = ? WHERE id = ?').run(now, round.id);
  } else if (requestRow.action === 'delete_round') {
    const round = db.prepare('SELECT id FROM score_round WHERE id = ? AND session_id = ?').get(requestRow.round_id, session.id);
    if (round) {
      db.prepare('DELETE FROM score_round WHERE id = ?').run(round.id);
      renumberRounds(db, session.id);
    }
  } else {
    throw badRequest('不支持的修改类型');
  }
  db.prepare('UPDATE score_session SET updated_at = ? WHERE id = ?').run(now, session.id);
  recalcSavedGames(db, session.id, now);
}

/** 创建修改申请：计分中和已保存状态修改/删除轮次都需要其他在线麻友同意；无其他在线麻友时立即生效。 */
function createEditRequest(db, session, requesterUserId, body) {
  const id = session.id;
  const pending = db.prepare("SELECT id FROM score_edit_request WHERE session_id = ? AND status = 'pending'").get(id);
  if (pending) throw badRequest('已有待同意的修改申请，请等待处理或先撤销');
  const action = (body || {}).action;
  if (['add_round', 'update_round', 'delete_round'].indexOf(action) < 0) throw badRequest('action 无效');
  if (session.status !== 'saved' && action === 'add_round') throw badRequest('计分中新增轮次可直接记录');

  let roundId = null;
  let roundNo = 0;
  let payload = {};
  if (action === 'update_round' || action === 'delete_round') {
    roundId = parseId(body.roundId, 'roundId');
    const round = db.prepare('SELECT id, round_no FROM score_round WHERE id = ? AND session_id = ?').get(roundId, id);
    if (!round) throw notFound('轮次不存在');
    roundNo = round.round_no;
    if (action === 'delete_round') {
      const cnt = db.prepare('SELECT COUNT(*) AS c FROM score_round WHERE session_id = ?').get(id).c;
      if (cnt <= 1) throw badRequest('至少保留一轮计分');
    }
  }
  if (action === 'add_round' || action === 'update_round') {
    payload = { items: parseItems(db, id, body.items) };
  }

  const now = nowLocalIso();
  const approvers = approversForEdit(db, session, requesterUserId);
  db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO score_edit_request (session_id, requested_by_user_id, action, round_id, payload, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, requesterUserId, action, roundId, JSON.stringify(payload), approvers.length ? 'pending' : 'approved', now);
    const rid = Number(info.lastInsertRowid);
    const insA = db.prepare("INSERT INTO score_edit_approval (request_id, approver_user_id, status) VALUES (?, ?, 'pending')");
    for (const uid of approvers) insA.run(rid, uid);
    if (!approvers.length) {
      db.prepare('UPDATE score_edit_request SET decided_at = ? WHERE id = ?').run(now, rid);
      applyEdit(db, session, db.prepare('SELECT * FROM score_edit_request WHERE id = ?').get(rid), now);
    }
  })();

  let pendingNotify = null;
  if (approvers.length) {
    const requester = db.prepare('SELECT nickname FROM user WHERE id = ?').get(requesterUserId);
    const memberCount = db.prepare('SELECT COUNT(*) AS c FROM score_member WHERE session_id = ?').get(id).c;
    const actionText = notifyActionText(action, roundNo);
    pendingNotify = {
      approvers,
      vars: {
        title: notifyTitle(session),
        requester: displayNickname(requester && requester.nickname),
        actor: '',
        action: actionText,
        roundNo: roundNo || '',
        result: '',
        summary: actionText + '，待你同意',
        memberCount,
        time: subscribe.cnTime(now),
        sessionId: id,
      },
    };
  }
  return { view: buildSessionView(db, loadSessionRow(db, id), requesterUserId), pendingNotify };
}

// ---------- 路由 ----------

// GET /api/score-sessions —— 我参与（发起或加入）的计分局列表
router.get(
  '/',
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const sessions = db
      .prepare(
        `SELECT s.* FROM score_session s
           JOIN score_member m ON m.session_id = s.id AND m.user_id = ?
          ORDER BY s.updated_at DESC, s.id DESC`
      )
      .all(req.user.id);
    ok(res, sessions.map((s) => summarize(db, s, req.user.id)));
  })
);

// POST /api/score-sessions { friendIds?, title? } —— 创建计分局（先选麻友）
router.post(
  '/',
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const body = req.body || {};
    const friendIds = parseFriendIds(db, req.user.id, body.friendIds);
    const title = str(body.title, '标题', { max: 60 }) || '';
    const now = nowLocalIso();
    const sid = db.transaction(() => {
      const info = db
        .prepare("INSERT INTO score_session (owner_user_id, title, status, created_at, updated_at) VALUES (?, ?, 'open', ?, ?)")
        .run(req.user.id, title, now, now);
      const id = Number(info.lastInsertRowid);
      db.prepare(
        `INSERT INTO score_member (session_id, user_id, friend_id, role, name, avatar, joined_at)
         VALUES (?, ?, NULL, 'owner', ?, ?, ?)`
      ).run(id, req.user.id, displayNickname(req.user.nickname), req.user.avatar || '🐼', now);
      insertLocalMembers(db, id, req.user.id, friendIds, now);
      return id;
    })();
    ok(res, buildSessionView(db, loadSessionRow(db, sid), req.user.id));
  })
);

// GET /api/score-sessions/:id
router.get(
  '/:id',
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const id = parseId(req.params.id);
    const session = loadSessionRow(db, id);
    requireMember(db, id, req.user.id);
    ok(res, buildSessionView(db, session, req.user.id));
  })
);

// PUT /api/score-sessions/:id/members { friendIds } —— 发起人在记第一轮前调整本地麻友
router.put(
  '/:id/members',
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const id = parseId(req.params.id);
    const session = loadSessionRow(db, id);
    requireMember(db, id, req.user.id);
    if (session.owner_user_id !== req.user.id) throw forbidden('只有发起人可以调整参与者');
    if (session.status !== 'open') throw badRequest('本局已保存，不能再调整参与者');
    const roundCount = db.prepare('SELECT COUNT(*) AS c FROM score_round WHERE session_id = ?').get(id).c;
    if (roundCount > 0) throw badRequest('已经开始计分，不能再调整本地麻友');
    const friendIds = parseFriendIds(db, req.user.id, (req.body || {}).friendIds);
    const now = nowLocalIso();
    db.transaction(() => {
      const rows = db
        .prepare("SELECT * FROM score_member WHERE session_id = ? AND friend_id IS NOT NULL AND role <> 'owner'")
        .all(id);
      for (const m of rows) {
        if (friendIds.indexOf(m.friend_id) < 0) db.prepare('DELETE FROM score_member WHERE id = ?').run(m.id);
      }
      insertLocalMembers(db, id, req.user.id, friendIds, now);
      db.prepare('UPDATE score_session SET updated_at = ? WHERE id = ?').run(now, id);
    })();
    ok(res, buildSessionView(db, loadSessionRow(db, id), req.user.id));
  })
);

// POST /api/score-sessions/:id/invites —— 生成（或复用未过期的）邀请加入本局 token
router.post(
  '/:id/invites',
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const id = parseId(req.params.id);
    const session = loadSessionRow(db, id);
    requireMember(db, id, req.user.id);
    if (session.status !== 'open') throw badRequest('本局已保存，不能再邀请');
    const now = nowLocalIso();
    const inv = getOrCreateInvite(db, session, req.user.id, now);
    ok(res, {
      token: inv.token,
      path: '/pages/score-join/score-join?t=' + inv.token,
      expiresAt: inv.expires_at,
    });
  })
);

// GET /api/score-sessions/:id/invites/qrcode —— 生成邀请用小程序码
router.get(
  '/:id/invites/qrcode',
  asyncHandler(async (req, res) => {
    const db = req.app.locals.db;
    const id = parseId(req.params.id);
    const session = loadSessionRow(db, id);
    requireMember(db, id, req.user.id);
    if (session.status !== 'open') throw badRequest('本局已保存，不能再邀请');
    const now = nowLocalIso();
    const inv = getOrCreateInvite(db, session, req.user.id, now);
    const filename = 'qr-score-' + inv.token + '.png';
    const filePath = path.join(UPLOAD_DIR, filename);
    if (!fs.existsSync(filePath)) {
      const buf = await wechat.getUnlimitedQrcode({ scene: inv.token, page: QR_PAGE });
      fs.mkdirSync(UPLOAD_DIR, { recursive: true });
      fs.writeFileSync(filePath, buf, { mode: 0o644 });
    }
    ok(res, { url: '/uploads/' + filename });
  })
);

// POST /api/score-sessions/:id/rounds { items } —— 计分中新增一轮
router.post(
  '/:id/rounds',
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const id = parseId(req.params.id);
    const session = loadSessionRow(db, id);
    requireMember(db, id, req.user.id);
    if (session.status !== 'open') throw badRequest('本局已保存，请发起修改申请');
    const pending = db.prepare("SELECT id FROM score_edit_request WHERE session_id = ? AND status = 'pending'").get(id);
    if (pending) throw badRequest('已有待同意的修改申请，处理后再继续记分');
    const items = parseItems(db, id, (req.body || {}).items);
    const now = nowLocalIso();
    db.transaction(() => {
      const max = db.prepare('SELECT COALESCE(MAX(round_no), 0) AS m FROM score_round WHERE session_id = ?').get(id).m;
      const info = db
        .prepare(
          'INSERT INTO score_round (session_id, round_no, created_by_user_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
        )
        .run(id, max + 1, req.user.id, now, now);
      const rid = Number(info.lastInsertRowid);
      const ins = db.prepare('INSERT INTO score_round_item (round_id, member_id, amount) VALUES (?, ?, ?)');
      for (const it of items) ins.run(rid, it.memberId, it.amount);
      db.prepare('UPDATE score_session SET updated_at = ? WHERE id = ?').run(now, id);
    })();
    ok(res, buildSessionView(db, loadSessionRow(db, id), req.user.id));
  })
);

// PUT /api/score-sessions/:id/rounds/:roundId { items } —— 修改某一轮（需其他在线麻友同意；无其他在线麻友时直接生效）
router.put(
  '/:id/rounds/:roundId',
  asyncHandler(async (req, res) => {
    const db = req.app.locals.db;
    const id = parseId(req.params.id);
    const roundId = parseId(req.params.roundId, 'roundId');
    const session = loadSessionRow(db, id);
    requireMember(db, id, req.user.id);
    const { view, pendingNotify } = createEditRequest(db, session, req.user.id, {
      action: 'update_round',
      roundId,
      items: (req.body || {}).items,
    });
    if (pendingNotify) await safeNotify(db, 'editRequest', pendingNotify.approvers, pendingNotify.vars);
    ok(res, view);
  })
);

// DELETE /api/score-sessions/:id/rounds/:roundId —— 删除某一轮（需其他在线麻友同意；无其他在线麻友时直接生效）
router.delete(
  '/:id/rounds/:roundId',
  asyncHandler(async (req, res) => {
    const db = req.app.locals.db;
    const id = parseId(req.params.id);
    const roundId = parseId(req.params.roundId, 'roundId');
    const session = loadSessionRow(db, id);
    requireMember(db, id, req.user.id);
    const { view, pendingNotify } = createEditRequest(db, session, req.user.id, { action: 'delete_round', roundId });
    if (pendingNotify) await safeNotify(db, 'editRequest', pendingNotify.approvers, pendingNotify.vars);
    ok(res, view);
  })
);

// POST /api/score-sessions/:id/save —— 保存本局，为所有有账号的参与者写战绩
router.post(
  '/:id/save',
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const id = parseId(req.params.id);
    const session = loadSessionRow(db, id);
    requireMember(db, id, req.user.id);
    if (session.status === 'saved') throw badRequest('本局已保存，请勿重复保存');
    const pendingEdit = db.prepare("SELECT id FROM score_edit_request WHERE session_id = ? AND status = 'pending'").get(id);
    if (pendingEdit) throw badRequest('有修改申请待其他麻友同意，处理后再保存');
    const memberCount = db.prepare('SELECT COUNT(*) AS c FROM score_member WHERE session_id = ?').get(id).c;
    if (memberCount < 2) throw badRequest('至少需要 2 位参与者');
    const roundCount = db.prepare('SELECT COUNT(*) AS c FROM score_round WHERE session_id = ?').get(id).c;
    if (roundCount < 1) throw badRequest('至少记录一轮才能保存');
    const now = nowLocalIso();
    db.transaction(() => {
      writeGames(db, session, now);
      db.prepare("UPDATE score_session SET status = 'saved', saved_at = ?, updated_at = ? WHERE id = ?").run(now, now, id);
    })();
    ok(res, buildSessionView(db, loadSessionRow(db, id), req.user.id));
  })
);

// POST /api/score-sessions/:id/edit-requests —— 修改/删除轮次申请（计分中、已保存都需要其他在线麻友全部同意）
router.post(
  '/:id/edit-requests',
  asyncHandler(async (req, res) => {
    const db = req.app.locals.db;
    const id = parseId(req.params.id);
    const session = loadSessionRow(db, id);
    requireMember(db, id, req.user.id);
    const { view, pendingNotify } = createEditRequest(db, session, req.user.id, req.body || {});
    if (pendingNotify) await safeNotify(db, 'editRequest', pendingNotify.approvers, pendingNotify.vars);
    ok(res, view);
  })
);

// POST /api/score-sessions/:id/edit-requests/:requestId/respond { approve }
router.post(
  '/:id/edit-requests/:requestId/respond',
  asyncHandler(async (req, res) => {
    const db = req.app.locals.db;
    const id = parseId(req.params.id);
    const rid = parseId(req.params.requestId, 'requestId');
    const session = loadSessionRow(db, id);
    requireMember(db, id, req.user.id);
    const requestRow = db.prepare('SELECT * FROM score_edit_request WHERE id = ? AND session_id = ?').get(rid, id);
    if (!requestRow) throw notFound('修改申请不存在');
    if (requestRow.status !== 'pending') throw badRequest('该修改申请已处理');
    const approval = db
      .prepare('SELECT * FROM score_edit_approval WHERE request_id = ? AND approver_user_id = ?')
      .get(rid, req.user.id);
    if (!approval) throw forbidden('只有被邀请的麻友可以处理这条修改申请');
    if (approval.status !== 'pending') throw badRequest('你已经处理过这条申请');
    const body = req.body || {};
    if (typeof body.approve !== 'boolean') throw badRequest('缺少 approve 参数');
    const roundRow = requestRow.round_id
      ? db.prepare('SELECT round_no FROM score_round WHERE id = ? AND session_id = ?').get(requestRow.round_id, id)
      : null;
    const now = nowLocalIso();
    let outcome = '';
    db.transaction(() => {
      if (!body.approve) {
        db.prepare("UPDATE score_edit_approval SET status = 'rejected', decided_at = ? WHERE id = ?").run(now, approval.id);
        db.prepare("UPDATE score_edit_request SET status = 'rejected', decided_at = ? WHERE id = ?").run(now, rid);
        outcome = 'rejected';
      } else {
        db.prepare("UPDATE score_edit_approval SET status = 'approved', decided_at = ? WHERE id = ?").run(now, approval.id);
        const remain = db
          .prepare("SELECT COUNT(*) AS c FROM score_edit_approval WHERE request_id = ? AND status = 'pending'")
          .get(rid).c;
        if (remain === 0) {
          db.prepare("UPDATE score_edit_request SET status = 'approved', decided_at = ? WHERE id = ?").run(now, rid);
          applyEdit(db, session, requestRow, now);
          outcome = 'approved';
        }
      }
    })();
    if (outcome && requestRow.requested_by_user_id !== req.user.id) {
      const actionText = notifyActionText(requestRow.action, roundRow ? roundRow.round_no : 0);
      const resultLabel = outcome === 'approved' ? '已通过' : '被拒绝';
      const memberCount = db.prepare('SELECT COUNT(*) AS c FROM score_member WHERE session_id = ?').get(id).c;
      await safeNotify(db, 'editResult', [requestRow.requested_by_user_id], {
        title: notifyTitle(session),
        requester: '',
        actor: displayNickname(req.user.nickname),
        action: actionText,
        roundNo: roundRow ? roundRow.round_no : '',
        result: resultLabel,
        summary: actionText + resultLabel,
        memberCount,
        time: subscribe.cnTime(now),
        sessionId: id,
      });
    }
    ok(res, buildSessionView(db, loadSessionRow(db, id), req.user.id));
  })
);

// POST /api/score-sessions/:id/edit-requests/:requestId/cancel —— 申请人撤销待处理的申请
router.post(
  '/:id/edit-requests/:requestId/cancel',
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const id = parseId(req.params.id);
    const rid = parseId(req.params.requestId, 'requestId');
    const session = loadSessionRow(db, id);
    requireMember(db, id, req.user.id);
    const requestRow = db.prepare('SELECT * FROM score_edit_request WHERE id = ? AND session_id = ?').get(rid, id);
    if (!requestRow) throw notFound('修改申请不存在');
    if (requestRow.status !== 'pending') throw badRequest('该修改申请已处理');
    if (requestRow.requested_by_user_id !== req.user.id) throw forbidden('只能撤销自己发起的修改申请');
    const now = nowLocalIso();
    db.prepare("UPDATE score_edit_request SET status = 'cancelled', decided_at = ? WHERE id = ?").run(now, rid);
    ok(res, buildSessionView(db, loadSessionRow(db, id), req.user.id));
  })
);

// 导出给 scoreInvites 复用
router.buildSessionView = buildSessionView;
router.loadSessionRow = loadSessionRow;
router.displayNickname = displayNickname;
router.DEFAULT_NICKNAME = DEFAULT_NICKNAME;
router.MAX_MEMBERS = MAX_MEMBERS;

module.exports = router;
