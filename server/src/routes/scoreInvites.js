'use strict';

const express = require('express');
const { asyncHandler, ok } = require('../lib/http');
const { badRequest, notFound } = require('../lib/errors');
const { nowLocalIso } = require('../lib/time');

const router = express.Router();

const TOKEN_RE = /^[a-f0-9]{32}$/;
const MAX_MEMBERS = 8;
const DEFAULT_NICKNAME = '微信用户';

function displayNickname(nickname) {
  const n = String(nickname == null ? '' : nickname).trim();
  return n && n !== DEFAULT_NICKNAME ? n : DEFAULT_NICKNAME;
}

function loadInvite(db, token) {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) throw notFound('邀请不存在或已失效');
  const inv = db.prepare('SELECT * FROM score_invite WHERE token = ?').get(token);
  if (!inv) throw notFound('邀请不存在或已失效');
  const session = db.prepare('SELECT * FROM score_session WHERE id = ?').get(inv.session_id);
  if (!session) throw notFound('邀请不存在或已失效');
  return { inv, session };
}

function memberRows(db, sessionId) {
  return db.prepare('SELECT * FROM score_member WHERE session_id = ? ORDER BY id ASC').all(sessionId);
}

function memberView(db, rows) {
  const ids = Array.from(new Set(rows.map((m) => m.user_id).filter((x) => Number.isInteger(x) && x > 0)));
  const uMap = new Map();
  if (ids.length) {
    const q = ids.map(() => '?').join(',');
    for (const u of db.prepare(`SELECT id, nickname, avatar FROM user WHERE id IN (${q})`).all(...ids)) {
      uMap.set(u.id, u);
    }
  }
  return rows.map((m) => {
    const u = m.user_id != null ? uMap.get(m.user_id) : null;
    const live = u ? String(u.nickname || '').trim() : '';
    const name = (live && live !== DEFAULT_NICKNAME ? live : '') || String(m.name || '').trim() || DEFAULT_NICKNAME;
    const avatar = (u && u.avatar) || m.avatar || '🐼';
    return { id: m.id, name, avatar, role: m.role, isMe: false };
  });
}

function buildView(db, inv, session, viewerId) {
  const now = nowLocalIso();
  const rows = memberRows(db, session.id);
  const owner = db.prepare('SELECT id, nickname, avatar FROM user WHERE id = ?').get(session.owner_user_id);
  const joined = rows.some((m) => m.user_id === viewerId);
  const expired = inv.expires_at <= now;
  const full = rows.length >= MAX_MEMBERS;
  const roundCount = db.prepare('SELECT COUNT(*) AS c FROM score_round WHERE session_id = ?').get(session.id).c;
  let state = 'joinable';
  if (joined) state = 'joined';
  else if (session.status === 'saved') state = 'saved';
  else if (expired) state = 'expired';
  else if (full) state = 'full';
  return {
    token: inv.token,
    state,
    sessionId: session.id,
    title: session.title || '',
    sessionStatus: session.status,
    roundCount,
    memberCount: rows.length,
    maxMembers: MAX_MEMBERS,
    members: memberView(db, rows).map((m) => Object.assign(m, { isMe: false })),
    inviter: owner
      ? { id: owner.id, name: displayNickname(owner.nickname), avatar: owner.avatar || '🐼' }
      : { id: 0, name: DEFAULT_NICKNAME, avatar: '🐼' },
    expiresAt: inv.expires_at,
    expired,
    isOwner: session.owner_user_id === viewerId,
  };
}

// GET /api/score-invites/:token —— 邀请落地页信息
router.get(
  '/:token',
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const { inv, session } = loadInvite(db, req.params.token);
    ok(res, buildView(db, inv, session, req.user.id));
  })
);

// POST /api/score-invites/:token/accept —— 接受邀请加入计分局
router.post(
  '/:token/accept',
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const { inv, session } = loadInvite(db, req.params.token);
    const existing = db
      .prepare('SELECT * FROM score_member WHERE session_id = ? AND user_id = ?')
      .get(session.id, req.user.id);
    if (existing) {
      return ok(res, { sessionId: session.id, joined: true, alreadyJoined: true, alreadyMember: true });
    }
    if (session.status !== 'open') throw badRequest('本局已保存，无法加入');
    const now = nowLocalIso();
    if (inv.expires_at <= now) throw badRequest('邀请已过期，请让发起人重新生成');
    const count = db.prepare('SELECT COUNT(*) AS c FROM score_member WHERE session_id = ?').get(session.id).c;
    if (count >= MAX_MEMBERS) throw badRequest(`本局参与人数已达上限（${MAX_MEMBERS} 人）`);
    db.prepare(
      `INSERT INTO score_member (session_id, user_id, friend_id, role, name, avatar, joined_at)
       VALUES (?, ?, NULL, 'member', ?, ?, ?)`
    ).run(session.id, req.user.id, displayNickname(req.user.nickname), req.user.avatar || '🐼', now);
    db.prepare('UPDATE score_session SET updated_at = ? WHERE id = ?').run(now, session.id);
    ok(res, { sessionId: session.id, joined: true, alreadyJoined: false });
  })
);

module.exports = router;
