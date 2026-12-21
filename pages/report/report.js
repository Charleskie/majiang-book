const fmt = require('../../utils/format')
const api = require('../../utils/api')
const share = require('../../utils/share')
const summary = require('../../utils/summary')

Page({
  onShareAppMessage: share.onShareAppMessage,
  selectPoint: summary.selectPoint,
  toggleRank: summary.toggleRank,

  data: {
    period: 'week', anchor: '', periodLabel: '', current: true,
    trendTitle: '', stats: {}, trend: [], rankCount: [], rankWin: [],
    loading: true, error: ''
  },

  onLoad() {
    this.setData({ anchor: fmt.todayStr() })
  },

  onShow() {
    const global = getApp().globalData
    if (global.reportPeriod) {
      this.setData({ period: global.reportPeriod, anchor: fmt.todayStr() })
      delete global.reportPeriod
    }
    return this.load()
  },

  async load() {
    const request = this._request = (this._request || 0) + 1
    const { period, anchor } = this.data
    const range = fmt.periodRange(period, anchor)
    this.setData({
      loading: true, error: '', periodLabel: fmt.periodLabel(period, range),
      current: range.from === fmt.periodRange(period, fmt.todayStr()).from
    })
    try {
      await getApp().ensureLogin()
      const r = await api.get('/reports?period=' + period + '&date=' + anchor)
      if (request !== this._request) return
      const days = Math.round((fmt.parseDate(r.range.to) - fmt.parseDate(r.range.from)) / 86400000) + 1
      this.setData(Object.assign({
        loading: false, trendTitle: period === 'year' ? '每月净输赢' : '每日净输赢',
        stats: summary.metrics(Object.assign({}, r, { days }))
      }, summary.chart(r.trend), summary.rankings(r.friends)))
    } catch (err) {
      if (request === this._request) this.setData({ loading: false, error: err.message || '加载失败' })
    }
  },

  switchPeriod(e) {
    const period = e.currentTarget.dataset.v
    if (period === this.data.period) return
    this.setData({ period, anchor: this.data.current ? fmt.todayStr() : this.data.anchor })
    return this.load()
  },

  jump(anchor) {
    if (anchor < '1970-01-01' || anchor > '2200-12-31') return
    this.setData({ anchor })
    return this.load()
  },
  prev() { return this.jump(fmt.shiftPeriod(this.data.period, this.data.anchor, -1)) },
  next() { return this.jump(fmt.shiftPeriod(this.data.period, this.data.anchor, 1)) },
  reset() { return this.jump(fmt.todayStr()) },
  pickDate(e) { return this.jump(e.detail.value) }
})
