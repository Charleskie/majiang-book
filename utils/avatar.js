// 头像展示工具：兼容 emoji、#色值（纯色块）、服务器相对路径（/uploads/...）与完整 URL。
const config = require('../config')

const AVATAR_BASE = String(config.baseUrl || '').replace(/\/api\/?$/, '')

/** 把头像值转成可直接给 <image> 用的 URL；不是图片地址时返回 ''。 */
function urlOf(avatar) {
  const v = String(avatar || '')
  if (!v) return ''
  if (/^https?:\/\//i.test(v)) return v
  if (v.charAt(0) === '/') return AVATAR_BASE + v
  return ''
}

/**
 * 头像展示数据：图片返回 avatarUrl；纯色块返回 avatarBg；其余按 emoji/文字显示。
 * @param {string} avatar 后端存的原始值
 * @param {string} [fallback] emoji/文字缺省值（如 '🐼'）
 */
function avatarOf(avatar, fallback) {
  const url = urlOf(avatar)
  if (url) return { avatarText: '', avatarBg: '', avatarUrl: url, isImage: true }
  const v = String(avatar || '')
  if (v.charAt(0) === '#') return { avatarText: '', avatarBg: 'background:' + v, avatarUrl: '', isImage: false }
  return { avatarText: v || fallback || '', avatarBg: '', avatarUrl: '', isImage: false }
}

module.exports = { AVATAR_BASE, urlOf, avatarOf }
