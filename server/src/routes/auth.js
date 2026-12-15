'use strict';

const { asyncHandler, ok } = require('../lib/http');
const { ApiError, badRequest } = require('../lib/errors');
const { issueToken } = require('../lib/token');
const { nowLocalIso } = require('../lib/time');
const { str } = require('../lib/validate');

const DEV_PREFIX = 'dev-';

/**
 * 是否允许 dev- 测试登录：仅当 ALLOW_DEV_LOGIN=1 时开启。
 * 生产环境不要设置该变量，避免任意 dev- code 直接登录。
 */
function isDevLoginEnabled() {
  return process.env.ALLOW_DEV_LOGIN === '1';
}

/**
 * 调微信 jscode2session 换 openid。
 * 未配置 WX_APPID/WX_SECRET 时无法登录非 dev- code。
 */
async function wechatOpenid(code) {
  const appid = process.env.WX_APPID;
  const secret = process.env.WX_SECRET;
  if (!appid || !secret) {
    throw new ApiError(500, '未配置 WX_APPID/WX_SECRET，非 dev- 开头的 code 无法登录');
  }
  const url =
    'https://api.weixin.qq.com/sns/jscode2session' +
    `?appid=${encodeURIComponent(appid)}` +
    `&secret=${encodeURIComponent(secret)}` +
    `&js_code=${encodeURIComponent(code)}` +
    '&grant_type=authorization_code';

  let data;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) throw new ApiError(502, '微信登录服务不可用');
      data = await res.json();
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(502, '微信登录服务不可用');
  }
  if (data.errcode || !data.openid) {
    throw badRequest(`微信登录失败：${data.errmsg || '未返回 openid'}`);
  }
  return data.openid;
}

/**
 * POST /api/login { code }
 * 开发环境：code 以 dev- 开头直接登录（openid = "dev:" + 后缀）。
 */
const login = asyncHandler(async (req, res) => {
  const body = req.body || {};
  const code = str(body.code, 'code', { required: true, max: 512 });

  let openid;
  let nickname;
  if (code.startsWith(DEV_PREFIX)) {
    if (!isDevLoginEnabled()) {
      throw badRequest('dev- 测试登录未启用（需设置 ALLOW_DEV_LOGIN=1）');
    }
    const tag = code.slice(DEV_PREFIX.length);
    if (!tag) throw badRequest('dev- 开头的 code 需要带标识，例如 dev-demo');
    openid = `dev:${tag}`;
    nickname = '开发用户';
  } else {
    openid = await wechatOpenid(code);
    nickname = '微信用户';
  }

  const db = req.app.locals.db;
  let user = db.prepare('SELECT id, openid, nickname, avatar FROM user WHERE openid = ?').get(openid);
  if (!user) {
    const info = db
      .prepare('INSERT INTO user (openid, nickname, created_at) VALUES (?, ?, ?)')
      .run(openid, nickname, nowLocalIso());
    user = { id: Number(info.lastInsertRowid), openid, nickname, avatar: '' };
  }

  ok(res, { token: issueToken(user.id), user });
});

module.exports = { login, isDevLoginEnabled };
