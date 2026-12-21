const fmt = require('../../utils/format')
const money = require('../../utils/amount')
const api = require('../../utils/api')
const share = require('../../utils/share')

Page({
  onShareAppMessage: share.onShareAppMessage,

  data: {
    date: '',
    dateText: '',
    weekdayText: '',
    netText: '0.00',
    netTone: 'zero',
    games: [],
    loading: true,
    error: ''
  },

  onLoad(query) {
    this.setData({ date: query.date || fmt.todayStr() })
  },

  onShow() {
    // 从记一场 / 场次详情返回都会重新拉，保证数据最新
    this.load()
  },

  async load() {
    this.setData({ loading: true, error: '' })
    try {
      await getApp().ensureLogin()
      const list = await api.get('/games?date=' + this.data.date)
      const sorted = list
        .slice()
        .sort((a, b) => (a.playedAt === b.playedAt ? a.id - b.id : a.playedAt < b.playedAt ? -1 : 1))
        .reverse()
      let net = 0
      const games = sorted.map((g, i) => {
        net += money.cents(g.myAmount)
        const d = fmt.splitPlayedAt(g.playedAt)
        return {
          id: g.id,
          idx: sorted.length - i,
          time: d.time,
          location: g.location || '',
          players: g.players.map(p => p.name + (p.deleted ? '(已删)' : '')).join(' · '),
          amtText: fmt.signed(g.myAmount),
          tone: fmt.tone(g.myAmount)
        }
      })
      this.setData({
        loading: false,
        dateText: this.data.date.slice(0, 4) + '年' + fmt.mdCN(this.data.date),
        weekdayText: fmt.weekdayCN(this.data.date),
        games,
        netText: fmt.signed(net / 100),
        netTone: fmt.tone(net)
      })
    } catch (err) {
      this.setData({ loading: false, error: err.message || '加载失败' })
    }
  },

  goGame(e) {
    wx.navigateTo({ url: '/pages/game/game?id=' + e.currentTarget.dataset.id })
  },

  addGame() {
    wx.navigateTo({ url: '/pages/record/record?date=' + this.data.date })
  }
})
