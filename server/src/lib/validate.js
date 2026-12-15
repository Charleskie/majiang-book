'use strict';

const { ApiError } = require('./errors');

/**
 * 可选/必填字符串：trim 后校验长度（方案 5.1 Q14）。
 * 空字符串视为未提供（返回 null），必填时 400。
 */
function str(value, field, { max = 200, required = false } = {}) {
  if (value === undefined || value === null) {
    if (required) throw new ApiError(400, `${field}不能为空`);
    return null;
  }
  if (typeof value !== 'string') throw new ApiError(400, `${field}必须是字符串`);
  const s = value.trim();
  if (!s) {
    if (required) throw new ApiError(400, `${field}不能为空`);
    return null;
  }
  if (s.length > max) throw new ApiError(400, `${field}最多 ${max} 个字符`);
  return s;
}

module.exports = { str };
