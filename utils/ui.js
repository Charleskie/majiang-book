// 界面反馈工具：把「提示 + 稍后返回」封装成 Promise，避免各页面散落硬编码的 setTimeout 延迟。
const DEFAULT_DURATION = 700
const EXTRA_DELAY = 100

/**
 * 显示 toast，等待其展示时间后执行 action，返回 Promise 便于 async/await。
 * @param {string} title 提示文案
 * @param {Function} [action] toast 结束后执行（通常是 navigateBack）
 * @param {{icon?: string, duration?: number}} [opts]
 */
function afterToast(title, action, opts) {
  const o = opts || {}
  const duration = o.duration || DEFAULT_DURATION
  wx.showToast({
    title,
    icon: o.icon === undefined ? 'success' : o.icon,
    duration
  })
  return new Promise(function (resolve) {
    setTimeout(function () {
      if (typeof action === 'function') action()
      resolve()
    }, duration + EXTRA_DELAY)
  })
}

/** 标准的「保存/删除成功后返回上一页」；可选 delta 与返回失败时回首页。 */
function backAfterToast(title, opts) {
  const o = opts || {}
  return afterToast(title, function () {
    wx.navigateBack({
      delta: o.delta || 1,
      fail: function () {
        wx.switchTab({ url: '/pages/home/home' })
      }
    })
  }, o)
}

module.exports = { afterToast, backAfterToast }
