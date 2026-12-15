'use strict';

const { ApiError } = require('./errors');

/** 统一成功返回：{ code: 0, data, msg } */
function ok(res, data) {
  return res.json({ code: 0, data: data === undefined ? null : data, msg: 'ok' });
}

/** 包装 async 路由，把异常交给 Express 错误处理。 */
function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

/** 解析路径参数中的正整数 id。 */
function parseId(raw, field = 'id') {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new ApiError(400, `${field} 无效`);
  return n;
}

module.exports = { ok, asyncHandler, parseId };
