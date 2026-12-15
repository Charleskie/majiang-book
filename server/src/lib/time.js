'use strict';

const { ApiError } = require('./errors');

const SHANGHAI_TZ = 'Asia/Shanghai';

const DT_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: SHANGHAI_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

const NAIVE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?$/;
const OFFSET_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:\d{2})$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_RE = /^(\d{4})-(\d{2})$/;

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** 当前时刻在 Asia/Shanghai 的日期时间分量。 */
function shanghaiParts(date = new Date()) {
  const parts = {};
  for (const part of DT_FMT.formatToParts(date)) {
    if (part.type !== 'literal') parts[part.type] = part.value;
  }
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
  };
}

function isoFromParts(p) {
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}T${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}`;
}

/** 当前上海本地时间 ISO（不含时区偏移）：YYYY-MM-DDTHH:mm:ss */
function nowLocalIso() {
  return isoFromParts(shanghaiParts(new Date()));
}

/** 今天的上海日期：YYYY-MM-DD */
function todayLocal() {
  return nowLocalIso().slice(0, 10);
}

function isValidYmd(year, month, day) {
  if (year < 1970 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

/** 解析 YYYY-MM-DD，非法返回 null。 */
function parseDate(value) {
  if (typeof value !== 'string') return null;
  const m = DATE_RE.exec(value.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!isValidYmd(year, month, day)) return null;
  return { year, month, day, ts: Date.UTC(year, month - 1, day) };
}

/** 解析 YYYY-MM，非法返回 null。 */
function parseMonth(value) {
  if (typeof value !== 'string') return null;
  const m = MONTH_RE.exec(value.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (year < 1970 || year > 2200 || month < 1 || month > 12) return null;
  return { year, month };
}

/**
 * 把客户端传入的 playedAt 归一化为上海本地时间 ISO（无偏移）。
 * 支持：YYYY-MM-DD / YYYY-MM-DDTHH:mm[:ss] / 带 Z 或 +08:00 的 ISO。
 * 缺省时返回当前时间（未来时间允许，方案 5.1）。
 */
function normalizePlayedAt(value, { defaultNow = true } = {}) {
  if (value === undefined || value === null || value === '') {
    if (defaultNow) return nowLocalIso();
    throw new ApiError(400, 'playedAt 不能为空');
  }
  if (typeof value !== 'string') throw new ApiError(400, 'playedAt 格式不正确');
  const s = value.trim();

  const naive = NAIVE_RE.exec(s);
  if (naive) {
    const year = Number(naive[1]);
    const month = Number(naive[2]);
    const day = Number(naive[3]);
    const hour = naive[4] === undefined ? 0 : Number(naive[4]);
    const minute = naive[5] === undefined ? 0 : Number(naive[5]);
    const second = naive[6] === undefined ? 0 : Number(naive[6]);
    if (!isValidYmd(year, month, day) || hour > 23 || minute > 59 || second > 59) {
      throw new ApiError(400, 'playedAt 格式不正确');
    }
    // 不带偏移的本地时间：直接按上海时间使用，不做任何时区换算
    return `${year}-${pad2(month)}-${pad2(day)}T${pad2(hour)}:${pad2(minute)}:${pad2(second)}`;
  }

  const offset = OFFSET_RE.exec(s);
  if (offset) {
    const year = Number(offset[1]);
    const month = Number(offset[2]);
    const day = Number(offset[3]);
    const hour = Number(offset[4]);
    const minute = Number(offset[5]);
    const second = offset[6] === undefined ? 0 : Number(offset[6]);
    const offsetMs = parseOffsetMs(offset[7]);
    if (
      !isValidYmd(year, month, day) ||
      hour > 23 ||
      minute > 59 ||
      second > 59 ||
      offsetMs === null
    ) {
      throw new ApiError(400, 'playedAt 格式不正确');
    }
    // 先算 UTC 时刻（纯整数运算），再换算成上海时间，不依赖进程时区
    const utcMs = Date.UTC(year, month - 1, day, hour, minute, second) - offsetMs;
    return isoFromParts(shanghaiParts(new Date(utcMs)));
  }

  throw new ApiError(
    400,
    'playedAt 格式不正确，只支持 YYYY-MM-DD、YYYY-MM-DDTHH:mm(:ss)、带 Z 或 ±HH:MM 偏移的 ISO'
  );
}

/** 时区偏移 → 毫秒；非法返回 null。支持 Z 与 ±HH:MM。 */
function parseOffsetMs(zone) {
  if (zone === 'Z') return 0;
  const m = /^([+-])(\d{2}):(\d{2})$/.exec(zone);
  if (!m) return null;
  const hours = Number(m[2]);
  const minutes = Number(m[3]);
  if (hours > 23 || minutes > 59) return null;
  const sign = m[1] === '+' ? 1 : -1;
  return sign * (hours * 3600000 + minutes * 60000);
}

function addDays(ts, days) {
  return ts + days * 86400000;
}

function formatTs(ts) {
  const d = new Date(ts);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

/**
 * 报表周期范围：自然周（周一~周日）、自然月、自然年，Asia/Shanghai 日期口径。
 * @param {'week'|'month'|'year'} period
 * @param {string} [anchorDate] YYYY-MM-DD，默认今天
 * @returns {{ from: string, to: string, days: number }}
 */
function reportRange(period, anchorDate) {
  const anchor = parseDate(anchorDate || todayLocal());
  if (!anchor) throw new ApiError(400, 'date 格式应为 YYYY-MM-DD');

  if (period === 'week') {
    const dow = new Date(anchor.ts).getUTCDay(); // 0=周日
    const offset = (dow + 6) % 7; // 距离本周一的天数
    const start = addDays(anchor.ts, -offset);
    return { from: formatTs(start), to: formatTs(addDays(start, 6)), days: 7 };
  }
  if (period === 'month') {
    const days = new Date(Date.UTC(anchor.year, anchor.month, 0)).getUTCDate();
    return {
      from: `${anchor.year}-${pad2(anchor.month)}-01`,
      to: `${anchor.year}-${pad2(anchor.month)}-${pad2(days)}`,
      days,
    };
  }
  if (period === 'year') {
    const leap = anchor.year % 4 === 0 && (anchor.year % 100 !== 0 || anchor.year % 400 === 0);
    return { from: `${anchor.year}-01-01`, to: `${anchor.year}-12-31`, days: leap ? 366 : 365 };
  }
  throw new ApiError(400, 'period 只能是 week、month 或 year');
}

/** 上海时区某天的起止（用于 played_at 字符串区间比较）。 */
function dayRange(date) {
  return { start: `${date}T00:00:00`, end: `${date}T23:59:59` };
}

module.exports = {
  SHANGHAI_TZ,
  shanghaiParts,
  nowLocalIso,
  todayLocal,
  parseDate,
  parseMonth,
  isValidYmd,
  normalizePlayedAt,
  reportRange,
  dayRange,
  addDays,
  formatTs,
  pad2,
};
