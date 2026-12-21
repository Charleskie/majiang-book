const fmt = require('../../utils/format')
const api = require('../../utils/api')
const share = require('../../utils/share')
const avatarUtil = require('../../utils/avatar')

const view = require('../../utils/summary')

const PERIOD_NAMES = { day: '单日', week: '单周', month: '单月' }

function periodName(period) {
  return PERIOD_NAMES[period] || '单日'
}

function normalizePeriod(p) {
  return PERIOD_NAMES[p] ? p : 'day'
}

Page({
  onShareAppMessage: share.onShareAppMessage,
  selectPoint: view.selectPoint,
  toggleRank: view.toggleRank,

  data: {
    friendId: 0,
    loading: true,
    error: '',
    period: 'day',
    date: fmt.todayStr(),
    periodName: '单日',
    rangeLabel: '',
    trendTitle: '每日净输赢',
    ownerName: '麻友',
    avatarUrl: '',
    avatarText: '🀄',
    avatarBg: '',
    summary: {},
    trend: [],
    rankCount: [],
    rankWin: [],
    games: [],
    showGames: true,
    showTrend: false,
    note: ''
  },

  async onLoad(query) {
    const q = query || {}
    const fid = Number(q.fid || q.friendId || 0)
    const period = normalizePeriod(q.p || q.period)
    const rawDate = String(q.d || q.date || '')
    const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : fmt.todayStr()
    const range = fmt.periodRange(period, date)
    this.setData({
      friendId: Number.isInteger(fid) && fid > 0 ? fid : 0,
      period,
      date,
      periodName: periodName(period),
      rangeLabel: fmt.periodLabel(period, range)
    })
    await this.load()
  },

  onShow() {
    // 首次 onLoad 已加载；从其他页面返回时刷新，确保对方关闭共享后立即体现
    if (this._loadedOnce) this.load()
  },

  async load() {
    const request = this._request = (this._request || 0) + 1
    if (!this.data.friendId) {
      this.setData({ loading: false, error: '麻友不存在' })
      return
    }
    this.setData({ loading: true, error: '' })
    try {
      await getApp().ensureLogin()
      const p = this.data.period
      const date = this.data.date
      const d = await api.get(
        '/friend-share/friends/' +
          this.data.friendId +
          '/records?period=' +
          encodeURIComponent(p) +
          '&date=' +
          encodeURIComponent(date)
      )
      if (request !== this._request) return
      this.apply(d)
      this._loadedOnce = true
    } catch (err) {
      if (request !== this._request) return
      this.setData({ loading: false, error: err.message || '加载失败' })
    }
  },

  apply(d) {
    const data = d || {}
    const owner = data.owner || {}
    const av = avatarUtil.avatarOf(owner.avatar, '🀄')
    if (!av.avatarText && !av.avatarUrl) av.avatarText = String(owner.nickname || '?').slice(0, 1)

    const period = normalizePeriod(data.period || this.data.period)
    const range =
      data.range && data.range.from && data.range.to
        ? data.range
        : fmt.periodRange(period, data.anchorDate || this.data.date)
    const pName = periodName(period)
    this.setData(Object.assign(view.sharedPeriod(data, period), {
      loading: false,
      error: '',
      period,
      date: data.anchorDate || this.data.date,
      periodName: pName,
      rangeLabel: fmt.periodLabel(period, range),
      trendTitle: '每日净输赢',
      ownerName: String(owner.nickname || '').trim() || '微信用户',
      avatarUrl: av.avatarUrl,
      avatarText: av.avatarText,
      avatarBg: av.avatarBg,
      note: '这是对方共享的' + pName + '战绩，对方随时可关闭共享'
    }))
  },

  async pickPeriod(e) {
    const period = normalizePeriod(e.currentTarget.dataset.v)
    if (period === this.data.period) return
    const date = this.data.date || fmt.todayStr()
    const range = fmt.periodRange(period, date)
    this.setData({
      period,
      periodName: periodName(period),
      rangeLabel: fmt.periodLabel(period, range),
      error: ''
    })
    await this.load()
  },

  async shiftDate(step) {
    const s = this.data
    const date = fmt.shiftPeriod(s.period, s.date || fmt.todayStr(), step)
    const range = fmt.periodRange(s.period, date)
    this.setData({
      date,
      rangeLabel: fmt.periodLabel(s.period, range),
      error: ''
    })
    await this.load()
  },

  prev() {
    return this.shiftDate(-1)
  },

  next() {
    return this.shiftDate(1)
  },

  goBack() {
    const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : []
    if (pages && pages.length > 1 && typeof wx.navigateBack === 'function') {
      wx.navigateBack({ delta: 1 })
      return
    }
    wx.switchTab({ url: '/pages/stats/stats' })
  }
})
