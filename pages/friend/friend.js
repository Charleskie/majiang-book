const fmt = require('../../utils/format')
const api = require('../../utils/api')
const share = require('../../utils/share')
const avatarUtil = require('../../utils/avatar')

Page({
  onShareAppMessage: share.onShareAppMessage,

  data: {
    id: 0,
    loading: true,
    error: '',
    name: '',
    deleted: false,
    count: 0,
    myWinRate: '',
    myNetText: '',
    myNetTone: '',
    friendNetText: '',
    friendNetTone: '',
    avatarText: '',
    avatarBg: '',
    avatarUrl: '',
    games: []
  },

  onLoad(query) {
    this.setData({ id: Number(query.id || 0) })
  },

  onShow() {
    this.load()
  },

  async load() {
    if (!this.data.id) {
      this.setData({ loading: false, error: '麻友不存在' })
      return
    }
    this.setData({ loading: true, error: '' })
    try {
      await getApp().ensureLogin()
      const [one, raw] = await Promise.all([
        api.get('/stats/friends/' + this.data.id),
        api.get('/friends')
      ])
      const self = raw.find(f => f.id === this.data.id)
      const av = avatarUtil.avatarOf(self ? self.avatar : '', '')
      if (!av.avatarText && !av.avatarUrl) av.avatarText = Array.from(one.name || '?')[0]

      const today = fmt.todayStr()
      const games = (one.games || []).slice().reverse().map(g => fmt.gameRow(g, today))

      this.setData({
        loading: false,
        name: one.name,
        deleted: !!one.deleted,
        count: one.count,
        myWinRate: one.count ? fmt.pct(one.myWinRate) : '—',
        myNetText: fmt.signed(one.myNet),
        myNetTone: fmt.tone(one.myNet),
        friendNetText: one.friendNet == null ? '未记' : fmt.signed(one.friendNet),
        friendNetTone: one.friendNet == null ? '' : fmt.tone(one.friendNet),
        avatarText: av.avatarText,
        avatarBg: av.avatarBg,
        avatarUrl: av.avatarUrl,
        games
      })
    } catch (err) {
      this.setData({ loading: false, error: err.message || '加载失败' })
    }
  },

  goGame(e) {
    wx.navigateTo({ url: '/pages/game/game?id=' + e.currentTarget.dataset.id })
  }
})
