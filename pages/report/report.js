const fmt = require('../../utils/format')
const api = require('../../utils/api')
const share = require('../../utils/share')

Page({
  onShareAppMessage: share.onShareAppMessage,

  data: {
    period: 'week',
    anchor: '',
    periodLabel: '',
    trendTitle: '每日净输赢',
    stats: {},
    trend: [],
    rankCount: [],
    rankWin: [],
    loading: true,
    error: ''
  },

  onLoad() {
    this.setData({ anchor: fmt.todayStr() })
  },

  onShow() {
    this.load()
  },

  async load() {
    this.setData({ loading: true, error: '' })
    try {
      await getApp().ensureLogin()
      const period = this.data.period
      const r = await api.get('/reports?period=' + period + '&date=' + this.data.anchor)
      const from = r.range.from
      const to = r.range.to
      const days = Math.round((fmt.parseDate(to) - fmt.parseDate(from)) / 86400000) + 1
      const winPct = r.count ? Math.round((r.win / r.count) * 100) : 0
      const losePct = r.count ? Math.round((r.lose / r.count) * 100) : 0
      const drawPct = r.count ? Math.max(0, 100 - winPct - losePct) : 0

      const maxAbs = Math.max.apply(null, r.trend.map(t => Math.abs(t.net)).concat([1]))
      const trend = r.trend.map(t => ({
        label: t.label,
        net: t.net,
        tone: t.net > 0 ? 'pos' : 'neg',
        h: t.net === 0 ? 0 : Math.max(3, Math.round((Math.abs(t.net) / maxAbs) * 48))
      }))

      const rankCount = r.friends.map(f => ({
        friendId: f.friendId,
        name: f.name,
        initial: String(f.name || '?').slice(0, 1),
        count: f.count,
        myNetText: fmt.signed(f.myNet),
        tone: fmt.tone(f.myNet)
      }))
      const rankWin = rankCount
        .filter(f => f.myNetText.indexOf('+') === 0)
        .sort((a, b) => Number(b.myNetText.replace('+', '')) - Number(a.myNetText.replace('+', '')))

      this.setData({
        loading: false,
        periodLabel: fmt.periodLabel(period, r.range),
        trendTitle: period === 'year' ? '每月净输赢' : '每日净输赢',
        stats: {
          count: r.count,
          netText: fmt.signed(r.net),
          netTone: fmt.tone(r.net),
          winRate: fmt.pct(r.winRate),
          win: r.win,
          lose: r.lose,
          draw: r.draw,
          maxWinText: r.maxWin ? '+' + fmt.money(r.maxWin) : '—',
          maxLoseText: r.maxLose ? '-' + fmt.money(r.maxLose) : '—',
          dailyAvgText: fmt.signed(r.dailyAvg),
          dailyAvgTone: fmt.tone(r.dailyAvg),
          days,
          winPct,
          drawPct,
          losePct
        },
        trend,
        rankCount,
        rankWin
      })
    } catch (err) {
      this.setData({ loading: false, error: err.message || '加载失败' })
    }
  },

  switchPeriod(e) {
    this.setData({ period: e.currentTarget.dataset.v })
    this.load()
  },

  prev() {
    this.setData({ anchor: fmt.shiftPeriod(this.data.period, this.data.anchor, -1) })
    this.load()
  },

  next() {
    this.setData({ anchor: fmt.shiftPeriod(this.data.period, this.data.anchor, 1) })
    this.load()
  }
})
