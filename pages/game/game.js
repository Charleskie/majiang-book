const fmt = require('../../utils/format')
const api = require('../../utils/api')
const share = require('../../utils/share')
const money = require('../../utils/amount')
const ui = require('../../utils/ui')

Page({
  onShareAppMessage: share.onShareAppMessage,

  data: {
    id: 0,
    loading: true,
    error: '',
    amtText: '',
    tone: 'zero',
    scoreSessionId: 0,
    timeText: '',
    location: '',
    remark: '',
    players: [],
    rounds: [],
    sumHint: { cls: '', text: '' }
  },

  onLoad(query) {
    this.setData({ id: Number(query.id || 0) })
  },

  onShow() {
    this.load()
  },

  async load() {
    if (!this.data.id) {
      this.setData({ loading: false, error: '场次不存在' })
      return
    }
    this.setData({ loading: true, error: '' })
    try {
      await getApp().ensureLogin()
      const g = await api.get('/games/' + this.data.id)
      const d = fmt.splitPlayedAt(g.playedAt)
      const players = g.players.map(p => ({
        friendId: p.friendId,
        name: p.name,
        initial: Array.from(p.name || '?')[0],
        deleted: !!p.deleted,
        hasAmount: p.amount != null,
        amtText: p.amount == null ? '' : fmt.signed(p.amount),
        tone: p.amount == null ? '' : fmt.tone(p.amount),
        amount: p.amount
      }))
      const nameById = {}
      g.players.forEach(p => { nameById[p.friendId] = p.name })
      const rounds = (g.rounds || []).slice()
        .sort((a, b) => (Number(b.roundNo) || 0) - (Number(a.roundNo) || 0))
        .map(r => ({
          roundNo: r.roundNo,
          items: (r.items || []).map(it => ({
            friendId: it.friendId,
            name: it.friendId === 0 ? '我' : (nameById[it.friendId] || '麻友'),
            amountText: fmt.signed(it.amount),
            tone: fmt.tone(it.amount)
          }))
        }))
      const sumHint = money.checkTotal([g.myAmount].concat(players.map(p => p.amount)))
      this.setData({
        loading: false,
        amtText: fmt.signed(g.myAmount),
        tone: fmt.tone(g.myAmount),
        scoreSessionId: g.scoreSessionId || 0,
        timeText: d.date.slice(0, 4) + '年' + fmt.mdwCN(d.date) + ' ' + d.time,
        location: g.location || '',
        remark: g.remark || '',
        players,
        rounds,
        sumHint
      })
    } catch (err) {
      this.setData({ loading: false, error: err.message || '加载失败' })
    }
  },

  openScore() {
    wx.navigateTo({ url: '/pages/score/score?id=' + this.data.scoreSessionId })
  },

  edit() {
    wx.navigateTo({ url: '/pages/record/record?id=' + this.data.id })
  },

  remove() {
    wx.showModal({
      title: '删除这一场？',
      content: this.data.scoreSessionId ? '只移除你账本里的记录，原计分局和其他人的战绩会保留。' : '删除后无法恢复，相关统计也会更新。',
      confirmText: '删除',
      confirmColor: '#C4453B',
      success: async res => {
        if (!res.confirm) return
        try {
          await api.del('/games/' + this.data.id)
          await ui.backAfterToast('已删除')
        } catch (err) {
          wx.showToast({ title: err.message || '删除失败', icon: 'none' })
        }
      }
    })
  }
})
