'use strict';

const { ApiError } = require('./errors');

/**
 * 元 → 分。
 * 规则：只接受 JSON number（字符串 400，5.2）；最多两位小数，超出直接 400，不做四舍五入（Q1）。
 * @param {number|null|undefined} value
 * @param {{ required?: boolean, field?: string }} options
 * @returns {number|null}
 */
function toCents(value, { required = false, field = '金额' } = {}) {
  if (value === undefined || value === null) {
    if (required) throw new ApiError(400, `${field}不能为空`);
    return null;
  }
  if (typeof value !== 'number') throw new ApiError(400, `${field}必须是数字`);
  if (!Number.isFinite(value)) throw new ApiError(400, `${field}格式不正确`);

  const scaled = value * 100;
  const cents = Math.round(scaled);
  if (Math.abs(scaled - cents) > 1e-6) throw new ApiError(400, `${field}最多两位小数`);
  if (!Number.isSafeInteger(cents)) throw new ApiError(400, `${field}超出范围`);
  return cents === 0 ? 0 : cents;
}

/**
 * 分 → 元（JSON 数字）。
 * @param {number|null|undefined} cents
 * @returns {number|null}
 */
function toYuan(cents) {
  if (cents === null || cents === undefined) return null;
  const value = Math.round(cents) / 100;
  return value === 0 ? 0 : value;
}

/** 四舍五入到指定小数位。 */
function roundTo(value, digits) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

module.exports = { toCents, toYuan, roundTo };
