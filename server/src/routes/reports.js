'use strict';

const { asyncHandler, ok } = require('../lib/http');
const { badRequest } = require('../lib/errors');
const { toYuan } = require('../lib/money');
const { todayLocal, reportRange, parseMonth, pad2 } = require('../lib/time');
const { buildReportData } = require('../lib/reportData');

// GET /api/calendar?month=YYYY-MM —— 只返回有记录的日期
const calendar = asyncHandler((req, res) => {
  const db = req.app.locals.db;
  const month = req.query.month === undefined ? todayLocal().slice(0, 7) : String(req.query.month).trim();
  const parsed = parseMonth(month);
  if (!parsed) throw badRequest('month 格式应为 YYYY-MM');

  const days = new Date(Date.UTC(parsed.year, parsed.month, 0)).getUTCDate();
  const start = `${month}-01`;
  const end = `${month}-${pad2(days)}`;

  const rows = db
    .prepare(
      `SELECT substr(played_at, 1, 10) AS date, COUNT(*) AS count, SUM(my_amount) AS net
         FROM game
        WHERE user_id = ? AND deleted = 0 AND played_at >= ? AND played_at <= ?
        GROUP BY date
        ORDER BY date ASC`
    )
    .all(req.user.id, `${start}T00:00:00`, `${end}T23:59:59`);

  ok(res, rows.map((r) => ({ date: r.date, count: r.count, net: toYuan(r.net) })));
});

// GET /api/reports?period=week|month|year&date=YYYY-MM-DD
const reports = asyncHandler((req, res) => {
  const db = req.app.locals.db;
  const period = req.query.period === undefined ? 'week' : String(req.query.period).trim();
  if (!['week', 'month', 'year'].includes(period)) {
    throw badRequest('period 只能是 week、month 或 year');
  }
  const range = reportRange(period, req.query.date === undefined ? undefined : String(req.query.date).trim());
  ok(res, buildReportData(db, req.user.id, period, range));
});

module.exports = { calendar, reports };
