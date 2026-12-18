const fmt = require('../../utils/format')
const api = require('../../utils/api')
const share = require('../../utils/share')

Page({
  onShareAppMessage: share.onShareAppMessage,
  onShareTimeline: share.onShareTimeline,

  data: {
    loading: true,
    error: '',
    nickname: '',
    greet: '晚上好',
    todayCN: '',
    week: { count: 0, netText: '0.00', tone: 'zero', winRate: '0%' },
    month: { count: 0, netText: '0.00', tone: 'zero' },
    recent: []
  },

  onLoad() {
    const h = new Date().getHours()
    this.setData({
      greet: h < 12 ? '早上好' : h < 18 ? '下午好' : '晚上好',
      todayCN: fmt.todayCN()
    })
  },

  onShow() {
    this.load()
  },

  async load() {
    this.setData({ loading: true, error: '' })
    try {
      await getApp().ensureLogin()
      const today = fmt.todayStr()
      const [week, month, games] = await Promise.all([
        api.get('/reports?period=week&date=' + today),
        api.get('/reports?period=month&date=' + today),
        api.get('/games')
      ])
      const user = getApp().globalData.user
      const recent = games
        .slice()
        .sort((a, b) => (a.playedAt === b.playedAt ? a.id - b.id : a.playedAt < b.playedAt ? -1 : 1))
        .reverse()
        .slice(0, 5)
        .map(g => {
          const d = fmt.splitPlayedAt(g.playedAt)
          const names = g.players.map(p => p.name).join('、')
          const today2 = d.date === today
          return {
            id: g.id,
            day: String(fmt.parseDate(d.date).getDate()),
            monthLabel: today2 ? '今天' : (fmt.parseDate(d.date).getMonth() + 1) + '月',
            title: '和 ' + names,
            sub: (today2 ? '今天' : fmt.mdCN(d.date)) + ' ' + d.time + (g.location ? ' · ' + g.location : ''),
            amtText: fmt.signed(g.myAmount),
            tone: fmt.tone(g.myAmount)
          }
        })
      this.setData({
        loading: false,
        nickname: (user && user.nickname) || '我',
        week: {
          count: week.count,
          netText: fmt.signed(week.net),
          tone: fmt.tone(week.net),
          winRate: fmt.pct(week.winRate)
        },
        month: {
          count: month.count,
          netText: fmt.signed(month.net),
          tone: fmt.tone(month.net)
        },
        recent
      })
    } catch (err) {
      this.setData({ loading: false, error: err.message || '加载失败' })
    }
  },

  goRecord() {
    wx.navigateTo({ url: '/pages/record/record' })
  },
  goScore() {
    wx.navigateTo({ url: '/pages/score-list/score-list' })
  },
  goCalendar() {
    wx.switchTab({ url: '/pages/calendar/calendar' })
  },
  goGame(e) {
    wx.navigateTo({ url: '/pages/game/game?id=' + e.currentTarget.dataset.id })
  }
})
