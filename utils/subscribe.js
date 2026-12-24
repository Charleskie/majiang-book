// 微信订阅消息：查询可用模板/配额、拉起一次性订阅授权、上报授权结果。
// 所有失败都降级为不可用或提示，不影响计分与审批主流程。
const api = require('./api')

function normalize(d) {
  const templates = (d && d.templates) || {}
  const quotas = (d && d.quotas) || {}
  const items = []
  let remain = 0
  Object.keys(templates).forEach(key => {
    if (!templates[key]) return
    items.push({ key: key, id: templates[key] })
    remain += Math.max(0, Number(quotas[key]) || 0)
  })
  const enabled = !!(d && d.enabled && items.length)
  if (!enabled) remain = 0
  return { enabled: enabled, items: items, remain: remain }
}

function fetchStatus() {
  return api.get('/subscribe/status').then(normalize)
}

function failureText(r) {
  if (r && r.errCode === 20004) return '请在小程序右上角「设置」中开启订阅消息'
  if (r && r.errCode === 20001) return '订阅模板配置有误，请稍后再试'
  if (r && r.errCode === -1) return '当前微信版本不支持订阅提醒'
  return '未能开启提醒，请稍后再试'
}

// 必须在用户点击事件中同步调用（内部先同步调 wx.requestSubscribeMessage，再等待结果）。
function requestTemplates(items) {
  return new Promise(resolve => {
    if (!items || !items.length || typeof wx.requestSubscribeMessage !== 'function') {
      resolve({ ok: false, errCode: -1, errMsg: '', accepted: [] })
      return
    }
    const byId = {}
    items.forEach(it => {
      if (!byId[it.id]) byId[it.id] = []
      byId[it.id].push(it.key)
    })
    wx.requestSubscribeMessage({
      tmplIds: Object.keys(byId),
      success: res => {
        const accepted = []
        Object.keys(byId).forEach(id => {
          if (res && res[id] === 'accept') accepted.push.apply(accepted, byId[id])
        })
        resolve({ ok: true, errCode: 0, errMsg: '', accepted: accepted })
      },
      fail: err => resolve({
        ok: false,
        errCode: err && err.errCode,
        errMsg: (err && err.errMsg) || '',
        accepted: []
      })
    })
  })
}

function grant(keys) {
  return api.post('/subscribe/grant', { keys: keys }).then(normalize)
}

module.exports = {
  normalize: normalize,
  fetchStatus: fetchStatus,
  requestTemplates: requestTemplates,
  grant: grant,
  failureText: failureText
}
