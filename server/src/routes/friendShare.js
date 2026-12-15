'use strict';

/**
 * 麻友战绩共享（按指定麻友单独授权）：
 * - 每条已绑定的麻友关系独立保存授权（friend.share_enabled），默认关闭。
 * - 我开启某位麻友的授权后，这位麻友可以查看我的单天/单周/单月战绩；关闭后立即失效。
 * - 我能否查看某位麻友，取决于对方是否对他那条麻友关系开启了授权。
 * - 仅双向绑定的微信麻友有效；任一方删除麻友或解除关系后立即失效；不做快照、无公开入口。
 */

const express = require('express');
const { asyncHandler, ok, parseId } = require('../lib/http');
const { badRequest, forbidden, notFound } = require('../lib/errors');
const { nowLocalIso, todayLocal, parseDate, reportRange } = require('../lib/time');
const { buildReportData, buildDayData } = require('../lib/reportData');
const { joinLinkedUser, displayNameSql, displayAvatarSql } = require('../lib/friendDisplay');

const router = express.Router();

const PERIODS = ['day', 'week', 'month'];
const DEFAULT_NICKNAME = '微信用户';

function displayNickname(nickname) {
  const n = String(nickname == null ? '' : nickname).trim();
  return n && n !== DEFAULT_NICKNAME ? n : DEFAULT_NICKNAME;
}

function parsePeriod(raw) {
  const period = raw === undefined || raw === null || raw === '' ? 'day' : String(raw).trim();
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

function requireEnabled(body) {
  const b = body || {};
  if (typeof b.enabled !== 'boolean') throw badRequest('enabled 必须是布尔值');
  return b.enabled;
}

/** 共享概览：当前双向绑定的麻友 + 我对 TA 的授权 + TA 对我的授权。 */
function overviewOf(db, userId) {
  const rows = db
    .prepare(
      `SELECT f.id AS friendId,
              ${displayNameSql('f', 'lu')} AS name,
              ${displayAvatarSql('f', 'lu')} AS avatar,
              f.share_enabled AS shareToFriend,
              rf.share_enabled AS friendSharesToMe
         FROM friend f
         ${joinLinkedUser('f', 'lu')}
         JOIN friend rf
           ON rf.user_id = f.link_user_id AND rf.link_user_id = f.user_id AND rf.deleted = 0
        WHERE f.user_id = ? AND f.deleted = 0 AND f.link_user_id IS NOT NULL AND lu.id IS NOT NULL
        ORDER BY f.share_enabled DESC, rf.share_enabled DESC, f.id ASC`
    )
    .all(userId);
  const friends = rows.map((r) => ({
    friendId: r.friendId,
    name: r.name || '麻友',
    avatar: r.avatar || '',
    shareToFriend: !!r.shareToFriend,
    friendSharesToMe: !!r.friendSharesToMe,
  }));
  return {
    sharedCount: friends.filter((f) => f.shareToFriend).length,
    friends,
  };
}

// GET /api/friend-share —— 我的共享概览：已向多少位麻友开启 + 麻友列表（双向开关状态）
router.get(
  '/',
  asyncHandler((req, res) => {
    ok(res, overviewOf(req.app.locals.db, req.user.id));
  })
);

// PUT /api/friend-share { enabled: boolean } —— 批量操作：false=全部关闭；true=向全部当前双向麻友开启
router.put(
  '/',
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const enabled = requireEnabled(req.body);
    const now = nowLocalIso();
    if (!enabled) {
      db.prepare('UPDATE friend SET share_enabled = 0, updated_at = ? WHERE user_id = ? AND share_enabled <> 0').run(
        now,
        req.user.id
      );
    } else {
      db.prepare(
        `UPDATE friend SET share_enabled = 1, updated_at = ?
          WHERE user_id = ? AND deleted = 0 AND link_user_id IS NOT NULL
            AND EXISTS (
              SELECT 1 FROM friend rf
               WHERE rf.user_id = friend.link_user_id AND rf.link_user_id = friend.user_id AND rf.deleted = 0
            )
            AND EXISTS (SELECT 1 FROM user lu WHERE lu.id = friend.link_user_id)`
      ).run(now, req.user.id);
    }
    ok(res, overviewOf(db, req.user.id));
  })
);

// PUT /api/friend-share/friends/:friendId { enabled: boolean } —— 对指定麻友开启/关闭我的战绩共享
router.put(
  '/friends/:friendId',
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const friendId = parseId(req.params.friendId, 'friendId');
    const enabled = requireEnabled(req.body);

    const target = db
      .prepare(
        `SELECT f.id, f.link_user_id AS targetUserId
           FROM friend f
           JOIN user lu ON lu.id = f.link_user_id
           JOIN friend rf
             ON rf.user_id = f.link_user_id AND rf.link_user_id = f.user_id AND rf.deleted = 0
          WHERE f.id = ? AND f.user_id = ? AND f.deleted = 0 AND f.link_user_id IS NOT NULL`
      )
      .get(friendId, req.user.id);
    if (!target) throw notFound('麻友不存在或已解除绑定');
    if (target.targetUserId === req.user.id) throw badRequest('不能对自己开启麻友共享');

    db.prepare('UPDATE friend SET share_enabled = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(
      enabled ? 1 : 0,
      nowLocalIso(),
      friendId,
      req.user.id
    );
    ok(res, overviewOf(db, req.user.id));
  })
);

// GET /api/friend-share/friends/:friendId/records?period=day|week|month&date=YYYY-MM-DD
// 只读查看某位麻友的战绩：必须双向绑定，且对方已针对我开启共享（对方那条 friend.share_enabled=1）。
// 仅返回所选时段，不暴露任何内部 id / openid。
router.get(
  '/friends/:friendId/records',
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const friendId = parseId(req.params.friendId, 'friendId');

    const friend = db
      .prepare(
        `SELECT f.id AS friendId, f.link_user_id AS targetUserId,
                lu.id AS targetExists, lu.nickname AS targetNickname, lu.avatar AS targetAvatar,
                rf.id AS reciprocalId, rf.share_enabled AS friendAllowsMe
           FROM friend f
           LEFT JOIN user lu ON lu.id = f.link_user_id
           LEFT JOIN friend rf
             ON rf.user_id = f.link_user_id AND rf.link_user_id = f.user_id AND rf.deleted = 0
          WHERE f.id = ? AND f.user_id = ? AND f.deleted = 0 AND f.link_user_id IS NOT NULL`
      )
      .get(friendId, req.user.id);
    if (!friend || !friend.targetExists) throw notFound('麻友不存在或未绑定微信');
    if (friend.targetUserId === req.user.id) throw badRequest('不能通过麻友共享查看自己的战绩');
    if (!friend.reciprocalId) throw notFound('麻友关系不存在或已解除');
    if (!friend.friendAllowsMe) throw forbidden('对方未向你开启麻友战绩共享');

    const period = parsePeriod(req.query.period);
    const date = parseAnchorDate(req.query.date);
    const range = rangeOf(period, date);
    const r =
      period === 'day'
        ? buildDayData(db, friend.targetUserId, range)
        : buildReportData(db, friend.targetUserId, period, range);

    const data = {
      friendId: friend.friendId,
      owner: {
        nickname: displayNickname(friend.targetNickname),
        avatar: friend.targetAvatar || '',
      },
      period,
      anchorDate: date,
      range: { from: range.from, to: range.to },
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
    if (period === 'day') {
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
module.exports.overviewOf = overviewOf;
