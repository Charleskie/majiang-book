const fmt = require('../../utils/format')
const api = require('../../utils/api')
const share = require('../../utils/share')
const ui = require('../../utils/ui')

Page({
  onShareAppMessage: share.onShareAppMessage,

  data: {
    id: 0,
    loading: true,
    error: '',
    amtText: '',
    tone: 'zero',
    tag: '',
    timeText: '',
    location: '',
    remark: '',
    players: [],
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
        initial: String(p.name || '?').slice(0, 1),
        deleted: !!p.deleted,
        hasAmount: p.amount != null,
        amtText: p.amount == null ? '' : fmt.signed(p.amount),
        tone: p.amount == null ? '' : fmt.tone(p.amount),
        amount: p.amount
      }))
      const filled = players.length > 0 && players.every(p => p.hasAmount)
      const sum = g.myAmount + players.reduce((a, p) => a + (p.amount || 0), 0)
      let sumHint = { cls: '', text: '' }
      if (filled && sum === 0) sumHint = { cls: 'ok', text: '✓ 四家合计 0 元，账对上了' }
      else if (filled) sumHint = { cls: 'warn', text: '⚠ 四家合计 ' + fmt.signed(sum) + ' 元，应为 0' }
      else sumHint = { cls: 'idle', text: '麻友金额没记全，不参与合计校验' }

      this.setData({
        loading: false,
        amtText: fmt.signed(g.myAmount),
        tone: fmt.tone(g.myAmount),
        tag: (g.myAmount > 0 ? '胜' : g.myAmount < 0 ? '负' : '平') + ' · ' + fmt.mdwCN(d.date) + ' ' + d.time,
        timeText: fmt.mdwCN(d.date) + ' ' + d.time,
        location: g.location || '',
        remark: g.remark || '',
        players,
        sumHint
      })
    } catch (err) {
      this.setData({ loading: false, error: err.message || '加载失败' })
    }
  },

  back() {
    wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/home/home' }) })
  },

  edit() {
    wx.navigateTo({ url: '/pages/record/record?id=' + this.data.id })
  },

  remove() {
    wx.showModal({
      title: '删除这一场？',
      content: '删除后不计入任何统计。',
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
