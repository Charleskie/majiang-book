'use strict';

const crypto = require('crypto');
const express = require('express');
const { asyncHandler, ok } = require('../lib/http');
const { badRequest, notFound } = require('../lib/errors');
const { authRequired } = require('../middleware/auth');
const { nowLocalIso, todayLocal, parseDate, reportRange } = require('../lib/time');
const { toYuan } = require('../lib/money');
const { joinLinkedUser, displayNameSql } = require('../lib/friendDisplay');
const { buildReportData, buildDayData } = require('../lib/reportData');

const router = express.Router();

const TOKEN_RE = /^[a-f0-9]{32}$/;
const SHARE_TTL_DAYS = 30;
const PERIODS = ['day', 'week', 'month'];
const DEFAULT_NICKNAME = '微信用户';

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** 本地时间字符串（YYYY-MM-DDTHH:mm:ss，上海口径）加 N 天；上海无夏令时，直接按 UTC 分量加减。 */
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

function parsePeriod(raw) {
  const period = raw === undefined || raw === null ? '' : String(raw).trim();
  if (!PERIODS.includes(period)) throw badRequest('period 只能是 day、week 或 month');
  return period;
}

function parseAnchorDate(raw) {
  const s = raw === undefined || raw === null || raw === '' ? todayLocal() : String(raw).trim();
  if (!parseDate(s)) throw badRequest('date 格式应为 YYYY-MM-DD');
  return s;
}

function rangeOf(period, date) {
  if (period === 'day') return { from: date, to: date, days: 1 };
  return reportRange(period, date);
}

function daysOfRange(fromDate, toDate) {
  const from = parseDate(fromDate);
  const to = parseDate(toDate);
  if (!from || !to) return 1;
  return Math.round((to.ts - from.ts) / 86400000) + 1;
}

function loadShareByToken(db, token) {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) throw notFound('分享不存在或已失效');
  const row = db.prepare('SELECT * FROM share WHERE token = ?').get(token);
  if (!row) throw notFound('分享不存在或已失效');
  return row;
}

function isInactive(row, now) {
  return !!row.revoked_at || row.expires_at <= now;
}

function sharePath(token) {
  return '/pages/share/share?t=' + token;
}

// POST /api/shares { period: day|week|month, date?: YYYY-MM-DD, friendIds?: number[] }
// 生成（或复用同一周期未过期的）战绩分享；friendIds 为要发到小程序内的已绑定麻友。
router.post(
  '/',
  authRequired,
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const body = req.body || {};
    const period = parsePeriod(body.period);
    const date = parseAnchorDate(body.date);
    const range = rangeOf(period, date);
    const now = nowLocalIso();

    let friendIds = [];
    if (body.friendIds !== undefined && body.friendIds !== null) {
      if (!Array.isArray(body.friendIds)) throw badRequest('friendIds 必须是数组');
      const seen = new Set();
      for (const raw of body.friendIds) {
        const id = Number(raw);
        if (!Number.isInteger(id) || id <= 0) throw badRequest('friendId 无效');
        if (!seen.has(id)) {
          seen.add(id);
          friendIds.push(id);
        }
      }
      if (friendIds.length > 100) throw badRequest('一次最多分享给 100 位麻友');
    }

    const findFriend = db.prepare(
      `SELECT f.id, f.link_user_id AS linkUserId, ${displayNameSql('f', 'lu')} AS name
         FROM friend f ${joinLinkedUser('f', 'lu')}
        WHERE f.id = ? AND f.user_id = ? AND f.deleted = 0`
    );
    const delivered = [];
    const skipped = [];
    for (const friendId of friendIds) {
      const f = findFriend.get(friendId, req.user.id);
      if (!f) throw badRequest(`麻友 ${friendId} 不存在`);
      if (!f.linkUserId) {
        skipped.push({ friendId, name: f.name, reason: 'unlinked' });
      } else if (f.linkUserId === req.user.id) {
        skipped.push({ friendId, name: f.name, reason: 'self' });
      } else {
        delivered.push({ friendId, name: f.name, toUserId: f.linkUserId });
      }
    }

    let row = db
      .prepare(
        `SELECT * FROM share
          WHERE owner_user_id = ? AND period = ? AND range_from = ? AND range_to = ?
            AND revoked_at IS NULL AND expires_at > ?
          ORDER BY id DESC LIMIT 1`
      )
      .get(req.user.id, period, range.from, range.to, now);

    if (!row) {
      const token = crypto.randomBytes(16).toString('hex');
      const expiresAt = addDaysIso(now, SHARE_TTL_DAYS);
      const info = db
        .prepare(
          `INSERT INTO share (token, owner_user_id, period, anchor_date, range_from, range_to, view_count, created_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
        )
        .run(token, req.user.id, period, date, range.from, range.to, now, expiresAt);
      row = db.prepare('SELECT * FROM share WHERE id = ?').get(Number(info.lastInsertRowid));
    }

    if (delivered.length) {
      const ins = db.prepare(
        'INSERT OR IGNORE INTO share_recipient (share_id, to_user_id, to_friend_id, created_at) VALUES (?, ?, ?, ?)'
      );
      const tx = db.transaction(() => {
        for (const t of delivered) ins.run(row.id, t.toUserId, t.friendId, now);
      });
      tx();
    }

    ok(res, {
      id: row.id,
      token: row.token,
      path: sharePath(row.token),
      period: row.period,
      anchorDate: row.anchor_date,
      range: { from: row.range_from, to: row.range_to },
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      delivered: delivered.map((t) => ({ friendId: t.friendId, name: t.name })),
      skipped,
    });
  })
);

// GET /api/shares/mine —— 我发出的分享（有效/已过期；已取消的不再列出）
router.get(
  '/mine',
  authRequired,
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const now = nowLocalIso();
    const rows = db
      .prepare(
        `SELECT * FROM share
          WHERE owner_user_id = ? AND revoked_at IS NULL
          ORDER BY created_at DESC, id DESC
          LIMIT 100`
      )
      .all(req.user.id);
    const recStmt = db.prepare(
      `SELECT sr.to_friend_id AS friendId, sr.read_at AS readAt,
              CASE WHEN lu.id IS NOT NULL AND TRIM(COALESCE(lu.nickname, '')) NOT IN ('', '微信用户')
                   THEN lu.nickname ELSE f.name END AS name
         FROM share_recipient sr
         LEFT JOIN friend f ON f.id = sr.to_friend_id
         LEFT JOIN user lu ON lu.id = sr.to_user_id
        WHERE sr.share_id = ?
        ORDER BY sr.id ASC`
    );
    const items = rows.map((r) => {
      const expired = r.expires_at <= now;
      return {
        id: r.id,
        token: r.token,
        path: sharePath(r.token),
        period: r.period,
        anchorDate: r.anchor_date,
        range: { from: r.range_from, to: r.range_to },
        createdAt: r.created_at,
        expiresAt: r.expires_at,
        expired,
        active: !expired,
        viewCount: r.view_count,
        recipients: recStmt.all(r.id).map((x) => ({
          friendId: x.friendId,
          name: x.name || '麻友',
          readAt: x.readAt || null,
          read: !!x.readAt,
        })),
      };
    });
    ok(res, { items });
  })
);

// GET /api/shares/received —— 我收到的战绩分享（仅有效未取消）
router.get(
  '/received',
  authRequired,
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const now = nowLocalIso();
    const rows = db
      .prepare(
        `SELECT s.*, sr.read_at AS read_at, sr.created_at AS received_at,
                u.nickname AS owner_nickname, u.avatar AS owner_avatar
           FROM share_recipient sr
           JOIN share s ON s.id = sr.share_id
           JOIN user u ON u.id = s.owner_user_id
          WHERE sr.to_user_id = ? AND s.revoked_at IS NULL AND s.expires_at > ?
          ORDER BY s.created_at DESC, s.id DESC
          LIMIT 100`
      )
      .all(req.user.id, now);
    const aggStmt = db.prepare(
      `SELECT COUNT(*) AS cnt, COALESCE(SUM(my_amount), 0) AS net
         FROM game
        WHERE user_id = ? AND deleted = 0 AND played_at >= ? AND played_at <= ?`
    );
    const items = rows.map((r) => {
      const agg = aggStmt.get(r.owner_user_id, `${r.range_from}T00:00:00`, `${r.range_to}T23:59:59`);
      return {
        token: r.token,
        path: sharePath(r.token),
        period: r.period,
        anchorDate: r.anchor_date,
        range: { from: r.range_from, to: r.range_to },
        createdAt: r.created_at,
        receivedAt: r.received_at,
        expiresAt: r.expires_at,
        owner: { nickname: displayNickname(r.owner_nickname), avatar: r.owner_avatar || '' },
        summary: { count: agg.cnt, net: toYuan(agg.net) },
        readAt: r.read_at || null,
        unread: !r.read_at,
      };
    });
    ok(res, { unread: items.filter((i) => i.unread).length, items });
  })
);

// POST /api/shares/:token/read —— 收到的分享标记已读
router.post(
  '/:token/read',
  authRequired,
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const row = loadShareByToken(db, req.params.token);
    const now = nowLocalIso();
    if (isInactive(row, now)) throw notFound('分享不存在或已失效');
    const info = db
      .prepare('UPDATE share_recipient SET read_at = ? WHERE share_id = ? AND to_user_id = ? AND read_at IS NULL')
      .run(now, row.id, req.user.id);
    ok(res, { marked: info.changes > 0 });
  })
);

// DELETE /api/shares/:id —— 取消自己发出的分享（立即失效）
router.delete(
  '/:id',
  authRequired,
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw badRequest('分享 id 无效');
    const row = db.prepare('SELECT id, owner_user_id, revoked_at FROM share WHERE id = ?').get(id);
    if (!row || row.owner_user_id !== req.user.id) throw notFound('分享不存在');
    if (!row.revoked_at) db.prepare('UPDATE share SET revoked_at = ? WHERE id = ?').run(nowLocalIso(), id);
    ok(res, { id });
  })
);

// GET /api/shares/:token —— 公开只读快照（唯一准入凭证是未取消、未过期的专属 token）
// 只返回创建分享时选定的单天/单周/单月范围，未分享的记录不在快照里。
router.get(
  '/:token',
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const now = nowLocalIso();
    const row = loadShareByToken(db, req.params.token);
    if (isInactive(row, now)) throw notFound('分享不存在或已失效');
    const owner = db.prepare('SELECT id, nickname, avatar FROM user WHERE id = ?').get(row.owner_user_id);
    if (!owner) throw notFound('分享不存在或已失效');

    db.prepare('UPDATE share SET view_count = view_count + 1 WHERE id = ?').run(row.id);

    const range = { from: row.range_from, to: row.range_to, days: daysOfRange(row.range_from, row.range_to) };
    const r =
      row.period === 'day'
        ? buildDayData(db, row.owner_user_id, range)
        : buildReportData(db, row.owner_user_id, row.period, range);

    const data = {
      token: row.token,
      period: row.period,
      anchorDate: row.anchor_date,
      range: { from: row.range_from, to: row.range_to },
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      owner: { nickname: displayNickname(owner.nickname), avatar: owner.avatar || '' },
      summary: {
        count: r.count,
        net: r.net,
        win: r.win,
        lose: r.lose,
        draw: r.draw,
        winRate: r.winRate,
        maxWin: r.maxWin,
        maxLose: r.maxLose,
        dailyAvg: r.dailyAvg,
        days: range.days,
      },
      trend: (r.trend || []).map((t) => ({ label: t.label, net: t.net, count: t.count })),
      friends: (r.friends || []).map((f) => ({ name: f.name, count: f.count, myNet: f.myNet })),
    };
    if (row.period === 'day') {
      data.games = (r.games || []).map((g) => ({
        playedAt: g.playedAt,
        location: g.location,
        myAmount: g.myAmount,
        remark: g.remark,
        players: (g.players || []).map((p) => ({ name: p.name, amount: p.amount })),
      }));
    }
    ok(res, data);
  })
);

module.exports = router;
