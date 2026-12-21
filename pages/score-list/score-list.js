const api = require('../../utils/api')
const fmt = require('../../utils/format')
const avatarUtil = require('../../utils/avatar')

function timeShort(iso) {
  const v = String(iso || '')
  if (v.length < 16) return v
  return v.slice(5, 10) + ' ' + v.slice(11, 16)
}

Page({
  data: {
    loading: true,
    error: '',
    list: [], visible: [], filter: 'all',
    pendingTotal: 0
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
    this.setData({ loading: !this.data.list.length, error: '' })
    try {
      await getApp().ensureLogin()
      const raw = await api.get('/score-sessions')
      if (request !== this._request) return
      const list = (raw || []).map(s => {
        const members = (s.members || []).map(m => {
          const av = avatarUtil.avatarOf(m.avatar, '🐼')
          return {
            id: m.id,
            name: m.name,
            isMe: !!m.isMe,
            avatarUrl: av.avatarUrl,
            avatarText: av.avatarText,
            avatarBg: av.avatarBg
          }
        })
        return {
          id: s.id,
          title: s.title || '未命名牌局',
          status: s.status,
          statusText: s.status === 'saved' ? '已保存' : '计分中',
          memberCount: s.memberCount,
          roundCount: s.roundCount,
          members: members.slice(0, 5),
          moreCount: Math.max(0, members.length - 5),
          myTotalText: fmt.signed(s.myTotal || 0),
          myTotalTone: fmt.tone(s.myTotal || 0),
          timeText: timeShort(s.updatedAt || s.createdAt),
          pendingApprovalCount: s.pendingApprovalCount || 0,
          pendingRequestCount: s.pendingRequestCount || 0
        }
      })
      const pendingTotal = list.reduce((sum, it) => sum + (it.pendingApprovalCount || 0), 0)
      this.setData({ loading: false, list, pendingTotal })
      this.showList(this.data.filter)
    } catch (err) {
      if (request !== this._request) return
      this.setData({ loading: false, error: err.message || '加载失败' })
    }
  },

  filterBy(e) { this.showList(e.currentTarget.dataset.filter) },

  showList(filter) {
    const priority = s => s.pendingApprovalCount ? 2 : s.status === 'open' ? 1 : 0
    const visible = this.data.list.filter(s => filter === 'all' || s.status === filter)
    visible.sort((a, b) => priority(b) - priority(a))
    this.setData({ filter, visible })
  },

  retry() {
    this.load()
  },

  goSetup() {
    wx.navigateTo({ url: '/pages/score-setup/score-setup' })
  },

  open(e) {
    const id = Number(e.currentTarget.dataset.id)
    if (!id) return
    wx.navigateTo({ url: '/pages/score/score?id=' + id })
  }
})
