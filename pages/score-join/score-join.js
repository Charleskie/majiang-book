const api = require('../../utils/api')
const share = require('../../utils/share')
const avatarUtil = require('../../utils/avatar')
const ui = require('../../utils/ui')

function parseToken(query) {
  const q = query || {}
  let t = String(q.t || '').trim()
  if (t) return t
  let scene = String(q.scene || '')
  if (scene) {
    try {
      scene = decodeURIComponent(scene)
    } catch (e) {}
    const m = /(?:^|[?&])t=([a-f0-9]{32})/.exec(scene)
    if (m) return m[1]
    if (/^[a-f0-9]{32}$/.test(scene)) return scene
  }
  return ''
}

Page({
  onShareAppMessage: share.onShareAppMessage,

  data: {
    loading: true,
    error: '',
    responding: false,
    state: '',
    sessionId: 0,
    title: '',
    inviterName: '微信用户',
    inviterAvatarUrl: '',
    inviterAvatarText: '🀄',
    inviterAvatarBg: '',
    members: [],
    memberCount: 0,
    maxMembers: 8
  },

  async onLoad(query) {
    this._token = parseToken(query)
    await this.load()
  },

  async load() {
    if (!this._token) {
      this.setData({ loading: false, error: '邀请链接无效，请让好友重新分享给你' })
      return
    }
    this.setData({ loading: true, error: '' })
    try {
      await getApp().ensureLogin()
      const d = await api.get('/score-invites/' + this._token)
      this.apply(d)
    } catch (err) {
      this.setData({ loading: false, error: err.message || '邀请不存在或已失效' })
    }
  },

  apply(d) {
    const info = d || {}
    const inviter = info.inviter || {}
    const av = avatarUtil.avatarOf(inviter.avatar, '🀄')
    const members = (info.members || []).map(m => {
      const a = avatarUtil.avatarOf(m.avatar, '🐼')
      return {
        id: m.id,
        name: m.name,
        isMe: !!m.isMe,
        avatarUrl: a.avatarUrl,
        avatarText: a.avatarText || '🐼',
        avatarBg: a.avatarBg
      }
    })
    this.setData({
      loading: false,
      error: '',
      state: info.state || '',
      sessionId: info.sessionId || 0,
      title: info.title || '',
      inviterName: String(inviter.name || '').trim() || '微信用户',
      inviterAvatarUrl: av.avatarUrl,
      inviterAvatarText: av.avatarText || '🀄',
      inviterAvatarBg: av.avatarBg,
      members,
      memberCount: info.memberCount || members.length,
      maxMembers: info.maxMembers || 8
    })
  },

  async accept() {
    if (this.data.responding) return
    this.setData({ responding: true })
    try {
      const d = await api.post('/score-invites/' + this._token + '/accept', {})
      const sid = Number((d && d.sessionId) || this.data.sessionId || 0)
      this.setData({ responding: false })
      await ui.afterToast('已加入计分局', function () {
        wx.redirectTo({ url: '/pages/score/score?id=' + sid })
      })
    } catch (err) {
      this.setData({ responding: false })
      wx.showToast({ title: err.message || '加入失败', icon: 'none' })
      this.load()
    }
  },

  enter() {
    const sid = this.data.sessionId
    if (!sid) {
      this.goList()
      return
    }
    wx.redirectTo({ url: '/pages/score/score?id=' + sid })
  },

  goList() {
    wx.redirectTo({ url: '/pages/score-list/score-list' })
  },

  goHome() {
    wx.switchTab({ url: '/pages/home/home' })
  }
})
