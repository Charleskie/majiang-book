'use strict';

const { toYuan, roundTo } = require('./money');
const { joinLinkedUser, displayNameSql } = require('./friendDisplay');
const { parseDate, addDays, formatTs, pad2 } = require('./time');
const { toGame } = require('./serialize');

const WEEK_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

function rangeBounds(range) {
  return [`${range.from}T00:00:00`, `${range.to}T23:59:59`];
}

/** 趋势图空桶：周报 7 天、月报按当月天数、年报 12 个月。 */
function buildBuckets(period, range) {
  if (period === 'week') {
    const startTs = parseDate(range.from).ts;
    return WEEK_LABELS.map((label, i) => ({
      key: formatTs(addDays(startTs, i)),
      label,
      netCents: 0,
      count: 0,
    }));
  }
  if (period === 'month') {
    const month = range.from.slice(0, 7);
    return Array.from({ length: range.days }, (_, i) => ({
      key: `${month}-${pad2(i + 1)}`,
      label: `${i + 1}日`,
      netCents: 0,
      count: 0,
    }));
  }
  const year = range.from.slice(0, 4);
  return Array.from({ length: 12 }, (_, i) => ({
    key: `${year}-${pad2(i + 1)}`,
    label: `${i + 1}月`,
    netCents: 0,
    count: 0,
  }));
}

/** 某段日期范围内当前用户的麻友排行（按同场次数）。 */
function friendsInRange(db, userId, start, end) {
  return db
    .prepare(
      `SELECT gp.friend_id AS friendId, ${displayNameSql('f', 'lu')} AS name,
              COUNT(DISTINCT g.id) AS cnt, SUM(g.my_amount) AS myNet
         FROM game g
         JOIN game_player gp ON gp.game_id = g.id
         JOIN friend f ON f.id = gp.friend_id
         ${joinLinkedUser('f', 'lu')}
        WHERE g.user_id = ? AND g.deleted = 0 AND g.played_at >= ? AND g.played_at <= ?
        GROUP BY gp.friend_id
        ORDER BY cnt DESC, gp.friend_id ASC`
    )
    .all(userId, start, end)
    .map((r) => ({ friendId: r.friendId, name: r.name, count: r.cnt, myNet: toYuan(r.myNet) }));
}

/**
 * 周报 / 月报 / 年报统计（与 /api/reports 返回结构一致）。
 * @param {import('better-sqlite3').Database} db
 * @param {number} userId
 * @param {'week'|'month'|'year'} period
 * @param {{ from: string, to: string, days: number }} range
 */
function buildReportData(db, userId, period, range) {
  const [start, end] = rangeBounds(range);

  const rows = db
    .prepare(
      `SELECT played_at, my_amount
         FROM game
        WHERE user_id = ? AND deleted = 0 AND played_at >= ? AND played_at <= ?
        ORDER BY played_at ASC, id ASC`
    )
    .all(userId, start, end);

  let netCents = 0;
  let win = 0;
  let lose = 0;
  let draw = 0;
  let maxWinCents = 0;
  let maxLoseCents = 0;
  const buckets = buildBuckets(period, range);
  const bucketMap = new Map(buckets.map((b) => [b.key, b]));

  for (const row of rows) {
    netCents += row.my_amount;
    if (row.my_amount > 0) {
      win += 1;
      if (row.my_amount > maxWinCents) maxWinCents = row.my_amount;
    } else if (row.my_amount < 0) {
      lose += 1;
      if (row.my_amount < maxLoseCents) maxLoseCents = row.my_amount;
    } else {
      draw += 1;
    }
    const key = period === 'year' ? row.played_at.slice(0, 7) : row.played_at.slice(0, 10);
    const bucket = bucketMap.get(key);
    if (bucket) {
      bucket.netCents += row.my_amount;
      bucket.count += 1;
    }
  }

  const count = rows.length;
  const friends = friendsInRange(db, userId, start, end);

  return {
    range: { from: range.from, to: range.to },
    count,
    net: toYuan(netCents),
    win,
    lose,
    draw,
    winRate: count ? roundTo(win / count, 4) : 0,
    maxWin: toYuan(maxWinCents),
    maxLose: toYuan(maxLoseCents),
    dailyAvg: roundTo(toYuan(netCents) / range.days, 2),
    trend: buckets.map((b) => ({ label: b.label, net: toYuan(b.netCents), count: b.count })),
    friends,
  };
}

/**
 * 单日战绩（用于分享快照）：汇总 + 当天场次明细（含参与麻友与金额）+ 麻友排行。
 * @param {import('better-sqlite3').Database} db
 * @param {number} userId
 * @param {{ from: string, to: string, days: number }} range 单日时 from=to
 */
function buildDayData(db, userId, range) {
  const [start, end] = rangeBounds(range);
  const rows = db
    .prepare(
      `SELECT id, played_at, location, my_amount, remark
         FROM game
        WHERE user_id = ? AND deleted = 0 AND played_at >= ? AND played_at <= ?
        ORDER BY played_at ASC, id ASC`
    )
    .all(userId, start, end);

  let netCents = 0;
  let win = 0;
  let lose = 0;
  let draw = 0;
  let maxWinCents = 0;
  let maxLoseCents = 0;

  for (const row of rows) {
    netCents += row.my_amount;
    if (row.my_amount > 0) {
      win += 1;
      if (row.my_amount > maxWinCents) maxWinCents = row.my_amount;
    } else if (row.my_amount < 0) {
      lose += 1;
      if (row.my_amount < maxLoseCents) maxLoseCents = row.my_amount;
    } else {
      draw += 1;
    }
  }

  const count = rows.length;
  const friends = friendsInRange(db, userId, start, end);
  const games = rows.map((row) => {
    const g = toGame(db, row);
    return {
      playedAt: g.playedAt,
      location: g.location,
      myAmount: g.myAmount,
      remark: g.remark,
      players: (g.players || []).map((p) => ({ name: p.name, amount: p.amount })),
    };
  });

  return {
    range: { from: range.from, to: range.to },
    count,
    net: toYuan(netCents),
    win,
    lose,
    draw,
    winRate: count ? roundTo(win / count, 4) : 0,
    maxWin: toYuan(maxWinCents),
    maxLose: toYuan(maxLoseCents),
    dailyAvg: roundTo(toYuan(netCents) / range.days, 2),
    trend: [],
    friends,
    games,
  };
}

module.exports = { buildReportData, buildDayData };
