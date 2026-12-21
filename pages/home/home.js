const fmt = require('../../utils/format')
const api = require('../../utils/api')
const share = require('../../utils/share')

function summary(report) {
  return {
    net: fmt.signed(report.net),
    tone: fmt.tone(report.net),
    count: report.count,
    rate: report.count ? fmt.pct(report.winRate) : '—'
  }
}

Page({
  onShareAppMessage: share.onShareAppMessage,
  onShareTimeline: share.onShareTimeline,

  data: {
    loading: true,
    error: '',
    masked: false,
    week: null,
    month: null,
    recent: []
  },

  onLoad() {
    this.setData({ masked: !!wx.getStorageSync('homeMask') })
  },

  onShow() {
    return this.load()
  },

  async onPullDownRefresh() {
    await this.load()
    wx.stopPullDownRefresh()
  },

  async load() {
    const request = this._request = (this._request || 0) + 1
    this.setData({ loading: true, error: '' })
    try {
      await getApp().ensureLogin()
      const today = fmt.todayStr()
      const [week, month, games] = await Promise.all([
        api.get('/reports?period=week&date=' + today),
        api.get('/reports?period=month&date=' + today),
        api.get('/games?recent=5')
      ])
      if (request !== this._request) return
      // /games 保持按时间升序，兼容尚未支持 recent 的服务端。
      const recent = games.slice(-5).reverse().map(g => fmt.gameRow(g, today))
      const last = games[games.length - 1]
      this._last = last && last.players.length <= 3 && last.players.every(p => !p.deleted)
        ? last.players.map(p => p.friendId).join(',') : ''
      this.setData({ loading: false, week: summary(week), month: summary(month), recent })
    } catch (err) {
      if (request !== this._request) return
      this.setData({ loading: false, error: err.message || '加载失败', week: null, month: null, recent: [] })
    }
  },

  toggleMask() {
    const masked = !this.data.masked
    this.setData({ masked })
    wx.setStorageSync('homeMask', masked)
  },

  goRecord() {
    const last = this.data.month && this._last
    wx.navigateTo({ url: '/pages/record/record' + (last ? '?last=' + last : '') })
  },
  goScore() {
    wx.navigateTo({ url: '/pages/score-list/score-list' })
  },
  goCalendar() {
    wx.switchTab({ url: '/pages/calendar/calendar' })
  },
  goReport(e) {
    getApp().globalData.reportPeriod = e.currentTarget.dataset.period
    wx.switchTab({ url: '/pages/report/report' })
  },
  goGame(e) {
    wx.navigateTo({ url: '/pages/game/game?id=' + e.currentTarget.dataset.id })
  }
})
