'use strict';

const crypto = require('crypto');

const DEFAULT_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 天（方案 5.1 Q12）

function getSecret() {
  return process.env.TOKEN_SECRET || 'dev-token-secret-change-me';
}

function sign(body) {
  return crypto.createHmac('sha256', getSecret()).update(body).digest('base64url');
}

/**
 * 签发 token：base64url(payload).hmac
 * @param {number} userId
 * @param {number} [ttlMs] 有效期，默认 30 天
 */
function issueToken(userId, ttlMs = DEFAULT_TTL_MS) {
  const now = Date.now();
  const payload = { uid: userId, iat: now, exp: now + ttlMs };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${body}.${sign(body)}`;
}

/**
 * 校验 token，成功返回 userId，失败返回 null（签名不对 / 结构不对 / 过期）。
 */
function verifyToken(token) {
  if (typeof token !== 'string') return null;
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = sign(body);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!payload || !Number.isInteger(payload.uid) || payload.uid <= 0) return null;
  if (typeof payload.exp !== 'number' || payload.exp <= Date.now()) return null;
  return payload.uid;
}

module.exports = { issueToken, verifyToken, DEFAULT_TTL_MS };
