'use strict';

const { ApiError } = require('./errors');

/**
 * 微信服务端接口（access_token + 小程序码）。
 * 仅用于生成计分邀请的小程序码；调用失败时给出明确错误，前端可回退到转发邀请卡。
 */

let tokenCache = { token: '', expiresAt: 0 };

function clearTokenCache() {
  tokenCache = { token: '', expiresAt: 0 };
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, Object.assign({}, options, { signal: controller.signal }));
  } finally {
    clearTimeout(timer);
  }
}

async function getAccessToken() {
  const appid = process.env.WX_APPID;
  const secret = process.env.WX_SECRET;
  if (!appid || !secret) {
    throw new ApiError(500, '未配置 WX_APPID/WX_SECRET，无法生成小程序码');
  }
  if (tokenCache.token && Date.now() < tokenCache.expiresAt) return tokenCache.token;

  const url =
    'https://api.weixin.qq.com/cgi-bin/token' +
    `?grant_type=client_credential&appid=${encodeURIComponent(appid)}&secret=${encodeURIComponent(secret)}`;

  let data;
  try {
    const res = await fetchWithTimeout(url);
    if (!res.ok) throw new ApiError(502, '获取微信 access_token 失败');
    data = await res.json();
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(502, '获取微信 access_token 失败');
  }
  if (!data || data.errcode || !data.access_token) {
    throw new ApiError(502, `获取微信 access_token 失败：${(data && data.errmsg) || '未返回 access_token'}`);
  }
  const ttl = Math.max(60, Number(data.expires_in) || 7200) - 300;
  tokenCache = { token: data.access_token, expiresAt: Date.now() + ttl * 1000 };
  return tokenCache.token;
}

/**
 * 生成不限制数量的小程序码（getwxacodeunlimit）。
 * @param {{scene: string, page: string, width?: number}} opts
 * @returns {Promise<Buffer>} PNG 图片二进制
 */
async function getUnlimitedQrcode({ scene, page, width = 430 }) {
  if (!scene || !page) throw new ApiError(400, '缺少小程序码参数');
  if (String(scene).length > 32) throw new ApiError(400, 'scene 最长 32 个字符');
  const token = await getAccessToken();
  const url = 'https://api.weixin.qq.com/wxa/getwxacodeunlimit?access_token=' + encodeURIComponent(token);

  let res;
  try {
    res = await fetchWithTimeout(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        scene: String(scene),
        page: String(page),
        width: Number(width) || 430,
        check_path: false,
        env_version: 'release',
      }),
    });
  } catch (err) {
    throw new ApiError(502, '调用微信小程序码接口失败');
  }
  if (!res.ok) throw new ApiError(502, '调用微信小程序码接口失败');

  const contentType = String(res.headers.get('content-type') || '');
  const buf = Buffer.from(await res.arrayBuffer());
  if (contentType.indexOf('application/json') >= 0) {
    let data = null;
    try {
      data = JSON.parse(buf.toString('utf8'));
    } catch (e) {
      data = null;
    }
    const errcode = data && data.errcode;
    const errmsg = (data && data.errmsg) || '未知错误';
    if (errcode === 40001 || errcode === 42001) clearTokenCache();
    // 41030 invalid page：小程序页面尚未发布时微信会拒绝生成，需新版本发布后重试
    if (errcode === 41030) {
      throw new ApiError(502, '生成小程序码失败：新页面尚未发布，请先发布新版本后再试');
    }
    throw new ApiError(502, `生成小程序码失败：${errmsg}`);
  }
  if (!buf.length) throw new ApiError(502, '生成小程序码失败：返回内容为空');
  return buf;
}

module.exports = { getAccessToken, getUnlimitedQrcode, clearTokenCache };
