const api = require('../../utils/api')
const share = require('../../utils/share')
const avatarUtil = require('../../utils/avatar')
const ui = require('../../utils/ui')

Page({
  onShareAppMessage: share.onShareAppMessage,

  data: {
    loading: true,
    error: '',
    status: '',
    isSelf: false,
    acceptedByMe: false,
    rejectedByMe: false,
    inviterNickname: '微信用户',
    avatarUrl: '',
    avatarText: '🀄',
    avatarBg: '',
    responding: false
  },

  async onLoad(query) {
    this._token = String((query && query.t) || '')
    await this.load()
  },

  async load() {
    if (!this._token) {
      this.setData({ loading: false, error: '邀请链接无效，请让好友重新分享一张给你' })
      return
    }
    this.setData({ loading: true, error: '' })
    try {
      await getApp().ensureLogin()
      const d = await api.get('/invites/' + this._token)
      this.apply(d)
    } catch (err) {
      this.setData({ loading: false, error: err.message || '邀请不存在或已失效' })
    }
  },

  apply(d) {
    const data = d || {}
    const inviter = data.inviter || {}
    const av = avatarUtil.avatarOf(inviter.avatar, '🀄')
    this.setData({
      loading: false,
      error: '',
      status: data.status || '',
      isSelf: !!data.isSelf,
      acceptedByMe: !!data.acceptedByMe,
      rejectedByMe: !!data.rejectedByMe,
      inviterNickname: String(inviter.nickname || '').trim() || '微信用户',
      avatarUrl: av.avatarUrl,
      avatarText: av.avatarText || '🀄',
      avatarBg: av.avatarBg
    })
  },

  async accept() {
    if (this.data.responding) return
    this.setData({ responding: true })
    try {
      const d = await api.post('/invites/' + this._token + '/respond', { accept: true })
      this.apply(d)
      this.setData({ responding: false })
      // 接受成功后自动跳到「我的」页，方便立刻看到新添加的麻友
      await ui.afterToast('已添加为麻友', function () {
        wx.switchTab({ url: '/pages/mine/mine' })
      })
    } catch (err) {
      this.setData({ responding: false })
      wx.showToast({ title: err.message || '操作失败', icon: 'none' })
      // 状态可能已变化（被其他好友接受 / 已过期），重新拉一次让页面显示正确状态
      this.load()
    }
  },

  decline() {
    if (this.data.responding) return
    wx.showModal({
      title: '忽略邀请？',
      content: '忽略后这张邀请会失效，需要对方重新邀请。',
      confirmText: '忽略',
      confirmColor: '#C4453B',
      success: res => {
        if (res.confirm) this.doDecline()
      }
    })
  },

  async doDecline() {
    if (this.data.responding) return
    this.setData({ responding: true })
    try {
      const d = await api.post('/invites/' + this._token + '/respond', { accept: false })
      this.apply(d)
      this.setData({ responding: false })
      wx.showToast({ title: '已忽略', icon: 'none' })
    } catch (err) {
      this.setData({ responding: false })
      wx.showToast({ title: err.message || '操作失败', icon: 'none' })
      this.load()
    }
  },

  goHome() {
    wx.switchTab({ url: '/pages/home/home' })
  },

  goMine() {
    wx.switchTab({ url: '/pages/mine/mine' })
  },

  // 转化入口：成为麻友后直接引导发起一局计分
  goSetup() {
    wx.navigateTo({ url: '/pages/score-setup/score-setup' })
  }
})
