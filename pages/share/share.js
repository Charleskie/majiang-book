const fmt = require('../../utils/format')
const api = require('../../utils/api')
const share = require('../../utils/share')
const avatarUtil = require('../../utils/avatar')

const view = require('../../utils/summary')

const PERIOD_NAMES = { day: '单日', week: '单周', month: '单月' }

function periodName(period) {
  return PERIOD_NAMES[period] || '战绩'
}

Page({
  onShareAppMessage: share.onShareAppMessage,
  selectPoint: view.selectPoint,
  toggleRank: view.toggleRank,

  data: {
    loading: true,
    error: '',
    periodName: '战绩',
    rangeLabel: '',
    trendTitle: '每日净输赢',
    ownerName: '微信用户',
    avatarUrl: '',
    avatarText: '🀄',
    avatarBg: '',
    summary: {},
    trend: [],
    rankCount: [],
    rankWin: [],
    games: [],
    showGames: false,
    showTrend: false,
    note: '',
    expireText: ''
  },

  async onLoad(query) {
    this._token = String((query && query.t) || '')
    await this.load()
  },

  async load() {
    if (!this._token) {
      this.setData({ loading: false, error: '分享链接无效' })
      return
    }
    this.setData({ loading: true, error: '' })
    try {
      // 公开只读接口不依赖登录；登录失败也允许继续查看分享
      try {
        await getApp().ensureLogin()
      } catch (e) {}
      const d = await api.get('/shares/' + this._token)
      this.apply(d)
      // 收到的分享：通知后端标记已读（非接收人调用也无副作用）
      api.post('/shares/' + this._token + '/read', {}).catch(() => {})
    } catch (err) {
      this.setData({ loading: false, error: err.message || '分享不存在或已失效' })
    }
  },

  apply(d) {
    const data = d || {}
    const owner = data.owner || {}
    const av = avatarUtil.avatarOf(owner.avatar, '🀄')
    if (!av.avatarText && !av.avatarUrl) av.avatarText = String(owner.nickname || '?').slice(0, 1)

    const period = data.period || 'day'
    const range = data.range || {}
    const pName = periodName(period)
    const expireDate = String(data.expiresAt || '').slice(0, 10)
    this.setData(Object.assign(view.sharedPeriod(data, period), {
      loading: false,
      error: '',
      periodName: pName,
      rangeLabel: fmt.periodLabel(period, range),
      trendTitle: '每日净输赢',
      ownerName: String(owner.nickname || '').trim() || '微信用户',
      avatarUrl: av.avatarUrl,
      avatarText: av.avatarText,
      avatarBg: av.avatarBg,
      note: '仅展示对方分享的这段' + pName + '战绩，其余记录未公开',
      expireText: expireDate ? '分享有效期至 ' + fmt.mdCN(expireDate) : ''
    }))
  },

  goHome() {
    wx.switchTab({ url: '/pages/home/home' })
  }
})
