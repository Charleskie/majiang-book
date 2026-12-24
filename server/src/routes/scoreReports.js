'use strict';

/**
 * 计分战报分享：
 * - POST /api/score-reports { sessionId }：已保存计分局的成员生成（或复用未过期的）只读战报 token；
 * - GET  /api/score-reports/:token：凭 token 公开只读，返回本局排名与每轮明细，供转发到麻友群后查看。
 */

const crypto = require('crypto');
const express = require('express');
const { asyncHandler, ok, parseId } = require('../lib/http');
const { badRequest, notFound } = require('../lib/errors');
const { authRequired } = require('../middleware/auth');
const { toYuan } = require('../lib/money');
const { nowLocalIso } = require('../lib/time');

const router = express.Router();

const TOKEN_RE = /^[a-f0-9]{32}$/;
const SHARE_TTL_DAYS = 30;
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

function reportPath(token) {
  return '/pages/score-report/score-report?t=' + token;
}

function loadShareRow(db, token) {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) throw notFound('战报不存在或已过期');
  const row = db.prepare('SELECT * FROM score_report_share WHERE token = ?').get(token);
  if (!row) throw notFound('战报不存在或已过期');
  if (row.expires_at <= nowLocalIso()) throw notFound('战报已过期');
  return row;
}

/** 组装公开战报：成员（最新昵称/头像 + 累计输赢）与每轮明细（按轮次升序）。 */
function buildReport(db, session, shareRow) {
  const memberRows = db.prepare('SELECT * FROM score_member WHERE session_id = ? ORDER BY id ASC').all(session.id);
  const userIds = Array.from(new Set(memberRows.map((m) => m.user_id).filter((x) => Number.isInteger(x) && x > 0)));
  const uMap = new Map();
  if (userIds.length) {
    const q = userIds.map(() => '?').join(',');
    for (const u of db.prepare(`SELECT id, nickname, avatar FROM user WHERE id IN (${q})`).all(...userIds)) {
      uMap.set(u.id, u);
    }
  }
  const totals = new Map();
  const totalRows = db
    .prepare(
      `SELECT ri.member_id AS memberId, SUM(ri.amount) AS total
         FROM score_round_item ri
         JOIN score_round r ON r.id = ri.round_id
        WHERE r.session_id = ?
        GROUP BY ri.member_id`
    )
    .all(session.id);
  for (const r of totalRows) totals.set(r.memberId, Number(r.total) || 0);

  const members = memberRows.map((m) => {
    const u = m.user_id != null ? uMap.get(m.user_id) : null;
    const live = u ? String(u.nickname || '').trim() : '';
    const stored = String(m.name || '').trim();
    const name = (live && live !== DEFAULT_NICKNAME ? live : '') || stored || DEFAULT_NICKNAME;
    return {
      id: m.id,
      name,
      avatar: (u && u.avatar) || m.avatar || '🐼',
      total: toYuan(totals.get(m.id) || 0),
    };
  });

  const roundRows = db
    .prepare('SELECT id, round_no FROM score_round WHERE session_id = ? ORDER BY round_no ASC, id ASC')
    .all(session.id);
  const itemsByRound = new Map();
  const itemRows = db
    .prepare(
      `SELECT ri.round_id AS roundId, ri.member_id AS memberId, ri.amount AS amount
         FROM score_round_item ri
         JOIN score_round r ON r.id = ri.round_id
        WHERE r.session_id = ?`
    )
    .all(session.id);
  for (const it of itemRows) {
    if (!itemsByRound.has(it.roundId)) itemsByRound.set(it.roundId, []);
    itemsByRound.get(it.roundId).push({ memberId: it.memberId, amount: toYuan(it.amount) });
  }
  const rounds = roundRows.map((r) => ({
    roundNo: r.round_no,
    items: itemsByRound.get(r.id) || [],
  }));

  return {
    sessionId: session.id,
    title: session.title || '',
    savedAt: session.saved_at || null,
    createdAt: session.created_at,
    expiresAt: shareRow.expires_at,
    memberCount: members.length,
    roundCount: rounds.length,
    members,
    rounds,
  };
}

// POST /api/score-reports { sessionId } —— 生成或复用战报分享
router.post(
  '/',
  authRequired,
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const sessionId = parseId((req.body || {}).sessionId, 'sessionId');
    const session = db.prepare('SELECT * FROM score_session WHERE id = ?').get(sessionId);
    if (!session) throw notFound('计分局不存在');
    const member = db.prepare('SELECT id FROM score_member WHERE session_id = ? AND user_id = ?').get(sessionId, req.user.id);
    if (!member) throw notFound('计分局不存在');
    if (session.status !== 'saved') throw badRequest('本局保存后才能生成战报');

    const now = nowLocalIso();
    let row = db
      .prepare('SELECT * FROM score_report_share WHERE session_id = ? AND expires_at > ? ORDER BY id DESC LIMIT 1')
      .get(sessionId, now);
    if (!row) {
      const token = crypto.randomBytes(16).toString('hex');
      const expiresAt = addDaysIso(now, SHARE_TTL_DAYS);
      db.prepare(
        `INSERT INTO score_report_share (token, session_id, created_by_user_id, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?)`
      ).run(token, sessionId, req.user.id, now, expiresAt);
      row = db.prepare('SELECT * FROM score_report_share WHERE token = ?').get(token);
    }
    ok(res, { token: row.token, path: reportPath(row.token), expiresAt: row.expires_at });
  })
);

// GET /api/score-reports/:token —— 公开只读战报
router.get(
  '/:token',
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const shareRow = loadShareRow(db, req.params.token);
    const session = db.prepare('SELECT * FROM score_session WHERE id = ?').get(shareRow.session_id);
    if (!session || session.status !== 'saved') throw notFound('战报不存在或已过期');
    ok(res, buildReport(db, session, shareRow));
  })
);

router.buildReport = buildReport;
router.displayNickname = displayNickname;

module.exports = router;
