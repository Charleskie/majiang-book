'use strict';

const { nowLocalIso } = require('./time');

const RETENTION_DAYS = 30;
const CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 小时

// 兼容旧变量名
const INVITE_RETENTION_DAYS = RETENTION_DAYS;

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** 本地时间 ISO（YYYY-MM-DDTHH:mm:ss）加减天数，返回同格式字符串。上海无夏令时，按 UTC 分量加减即可。 */
function addDaysIso(localIso, days) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(localIso);
  const ts =
    Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])) +
    days * 86400000;
  const d = new Date(ts);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}T${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`;
}

/**
 * 清理创建时间早于保留期的邀请记录（token 有效期仅 7 天，30 天前的记录已无任何业务价值）。
 * 按 created_at 判断，不区分状态——pending（含已过期）、accepted、rejected 一律清理。
 * @returns {number} 实际删除的条数
 */
function cleanupOldInvites(db, retentionDays = RETENTION_DAYS, now = nowLocalIso()) {
  const cutoff = addDaysIso(now, -retentionDays);
  return db.prepare('DELETE FROM invite WHERE created_at < ?').run(cutoff).changes;
}

/**
 * 清理创建时间早于保留期的战绩分享记录（分享 token 有效期 30 天，过期即无业务价值）。
 * share_recipient 通过外键 ON DELETE CASCADE 随 share 一并清理。
 * @returns {number} 实际删除的 share 条数
 */
function cleanupOldShares(db, retentionDays = RETENTION_DAYS, now = nowLocalIso()) {
  const cutoff = addDaysIso(now, -retentionDays);
  return db.prepare('DELETE FROM share WHERE created_at < ?').run(cutoff).changes;
}

/**
 * 启动定时清理：启动时立即执行一次，之后每 24 小时执行一次。
 * 同时清理邀请表和战绩分享表。用 unref 避免定时器阻止进程退出。
 * @returns {{ stop: () => void, runNow: () => {invites: number, shares: number} }}
 */
function startCleanup(db) {
  const runNow = () => {
    const result = { invites: 0, shares: 0 };
    try {
      result.invites = cleanupOldInvites(db);
      if (result.invites > 0) console.log(`[mahjong-ledger] 邀请记录清理：删除 ${result.invites} 条 ${RETENTION_DAYS} 天前的记录`);
    } catch (e) {
      console.error('[mahjong-ledger] 邀请记录清理失败:', e);
    }
    try {
      result.shares = cleanupOldShares(db);
      if (result.shares > 0) console.log(`[mahjong-ledger] 战绩分享清理：删除 ${result.shares} 条 ${RETENTION_DAYS} 天前的记录`);
    } catch (e) {
      console.error('[mahjong-ledger] 战绩分享清理失败:', e);
    }
    return result;
  };

  runNow();
  const timer = setInterval(runNow, CLEANUP_INTERVAL_MS);
  if (typeof timer.unref === 'function') timer.unref();

  return {
    stop: () => clearInterval(timer),
    runNow,
  };
}

// 兼容旧调用名
const startInviteCleanup = startCleanup;

module.exports = {
  cleanupOldInvites,
  cleanupOldShares,
  startCleanup,
  startInviteCleanup,
  addDaysIso,
  RETENTION_DAYS,
  INVITE_RETENTION_DAYS,
  CLEANUP_INTERVAL_MS,
};
