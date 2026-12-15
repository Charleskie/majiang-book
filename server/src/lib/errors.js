'use strict';

/**
 * 业务错误：code 与 HTTP 状态码保持一致（400/401/404/500/502）。
 */
class ApiError extends Error {
  constructor(code, msg) {
    super(msg);
    this.name = 'ApiError';
    this.code = code;
  }
}

function badRequest(msg = '参数错误') {
  return new ApiError(400, msg);
}

function unauthorized(msg = '未登录或登录已失效') {
  return new ApiError(401, msg);
}

function notFound(msg = '资源不存在') {
  return new ApiError(404, msg);
}

function forbidden(msg = '无权访问') {
  return new ApiError(403, msg);
}

module.exports = { ApiError, badRequest, unauthorized, forbidden, notFound };
