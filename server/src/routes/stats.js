'use strict';

const express = require('express');
const { asyncHandler, ok, parseId } = require('../lib/http');
const { notFound } = require('../lib/errors');
const { toYuan, roundTo } = require('../lib/money');
const { toGame } = require('../lib/serialize');
const { joinLinkedUser, displayNameSql, displayAvatarSql } = require('../lib/friendDisplay');

const router = express.Router();

// GET /api/stats/me —— 我的战绩
router.get(
  '/me',
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const rows = db
      .prepare('SELECT played_at, my_amount FROM game WHERE user_id = ? AND deleted = 0 ORDER BY played_at ASC, id ASC')
      .all(req.user.id);

    let netCents = 0;
    let win = 0;
    let lose = 0;
    let draw = 0;
    let currentWinStreak = 0;
    let currentLoseStreak = 0;
    let longestWinStreak = 0;
    let longestLoseStreak = 0;
    const monthNet = new Map();

    for (const row of rows) {
      netCents += row.my_amount;
      if (row.my_amount > 0) {
        win += 1;
        currentWinStreak += 1;
        currentLoseStreak = 0;
        if (currentWinStreak > longestWinStreak) longestWinStreak = currentWinStreak;
      } else if (row.my_amount < 0) {
        lose += 1;
        currentLoseStreak += 1;
        currentWinStreak = 0;
        if (currentLoseStreak > longestLoseStreak) longestLoseStreak = currentLoseStreak;
      } else {
        draw += 1;
        currentWinStreak = 0;
        currentLoseStreak = 0;
      }
      const month = row.played_at.slice(0, 7);
      monthNet.set(month, (monthNet.get(month) || 0) + row.my_amount);
    }

    let bestMonth = null;
    let worstMonth = null;
    // 月份升序，并列时先遇到者保留 => 取较早月份（5.1 Q8）
    for (const month of [...monthNet.keys()].sort()) {
      const net = monthNet.get(month);
      if (!bestMonth || net > bestMonth.netCents) bestMonth = { month, netCents: net };
      if (!worstMonth || net < worstMonth.netCents) worstMonth = { month, netCents: net };
    }

    const count = rows.length;
    ok(res, {
      count,
      net: toYuan(netCents),
      win,
      lose,
      draw,
      winRate: count ? roundTo(win / count, 4) : 0,
      longestWinStreak,
      longestLoseStreak,
      bestMonth: bestMonth ? { month: bestMonth.month, net: toYuan(bestMonth.netCents) } : null,
      worstMonth: worstMonth ? { month: worstMonth.month, net: toYuan(worstMonth.netCents) } : null,
    });
  })
);

// GET /api/stats/friends —— 麻友战绩列表
// 包含：全部未删麻友（含从未同场 count=0）+ 有历史场次的已删麻友；带 deleted 标记。
router.get(
  '/friends',
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const rows = db
      .prepare(
        `SELECT f.id AS friendId,
                ${displayNameSql('f', 'lu')} AS name,
                ${displayAvatarSql('f', 'lu')} AS avatar,
                f.link_user_id AS linkUserId,
                f.deleted AS deleted,
                COUNT(DISTINCT g.id) AS cnt,
                COALESCE(SUM(g.my_amount), 0) AS myNet,
                COALESCE(SUM(CASE WHEN g.my_amount > 0 THEN 1 ELSE 0 END), 0) AS wins,
                COALESCE(SUM(CASE WHEN g.id IS NOT NULL AND gp.amount IS NOT NULL THEN gp.amount ELSE 0 END), 0) AS friendNetSum,
                COALESCE(SUM(CASE WHEN g.id IS NOT NULL AND gp.amount IS NOT NULL THEN 1 ELSE 0 END), 0) AS amountCount
           FROM friend f
           ${joinLinkedUser('f', 'lu')}
           LEFT JOIN game_player gp ON gp.friend_id = f.id
           LEFT JOIN game g ON g.id = gp.game_id AND g.deleted = 0 AND g.user_id = f.user_id
          WHERE f.user_id = ?
          GROUP BY f.id
         HAVING f.deleted = 0 OR COUNT(DISTINCT g.id) > 0
          ORDER BY cnt DESC, f.id ASC`
      )
      .all(req.user.id);

    ok(
      res,
      rows.map((r) => ({
        friendId: r.friendId,
        name: r.name,
        avatar: r.avatar || '',
        linked: r.linkUserId != null,
        deleted: !!r.deleted,
        count: r.cnt,
        myNet: toYuan(r.myNet),
        myWinRate: r.cnt ? roundTo(r.wins / r.cnt, 4) : 0,
        friendNet: r.amountCount > 0 ? toYuan(r.friendNetSum) : null,
      }))
    );
  })
);

// GET /api/stats/friends/:id —— 单人麻友战绩 + 同场 games（含已删麻友历史）
router.get(
  '/friends/:id',
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const friendId = parseId(req.params.id);
    const friend = db
      .prepare(
        `SELECT f.id AS id, ${displayNameSql('f', 'lu')} AS name, ${displayAvatarSql('f', 'lu')} AS avatar,
                f.link_user_id AS linkUserId, f.deleted AS deleted
           FROM friend f ${joinLinkedUser('f', 'lu')}
          WHERE f.id = ? AND f.user_id = ?`
      )
      .get(friendId, req.user.id);
    if (!friend) throw notFound('麻友不存在');

    const agg = db
      .prepare(
        `SELECT COUNT(DISTINCT g.id) AS cnt,
                COALESCE(SUM(g.my_amount), 0) AS myNet,
                COALESCE(SUM(CASE WHEN g.my_amount > 0 THEN 1 ELSE 0 END), 0) AS wins,
                COALESCE(SUM(CASE WHEN gp.amount IS NOT NULL THEN gp.amount ELSE 0 END), 0) AS friendNetSum,
                COALESCE(SUM(CASE WHEN gp.amount IS NOT NULL THEN 1 ELSE 0 END), 0) AS amountCount
           FROM game g
           JOIN game_player gp ON gp.game_id = g.id
          WHERE g.user_id = ? AND g.deleted = 0 AND gp.friend_id = ?`
      )
      .get(req.user.id, friendId);

    const games = db
      .prepare(
        `SELECT g.id, g.played_at, g.location, g.my_amount, g.remark
           FROM game g
           JOIN game_player gp ON gp.game_id = g.id
          WHERE g.user_id = ? AND g.deleted = 0 AND gp.friend_id = ?
          ORDER BY g.played_at ASC, g.id ASC`
      )
      .all(req.user.id, friendId)
      .map((row) => toGame(db, row));

    ok(res, {
      friendId: friend.id,
      name: friend.name,
      avatar: friend.avatar || '',
      linked: friend.linkUserId != null,
      deleted: !!friend.deleted,
      count: agg.cnt,
      myNet: toYuan(agg.myNet),
      myWinRate: agg.cnt ? roundTo(agg.wins / agg.cnt, 4) : 0,
      friendNet: agg.amountCount > 0 ? toYuan(agg.friendNetSum) : null,
      games,
    });
  })
);

module.exports = router;
