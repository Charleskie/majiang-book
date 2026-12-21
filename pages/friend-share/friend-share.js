const api = require('../../utils/api')
const share = require('../../utils/share')
const avatarUtil = require('../../utils/avatar')

Page({
  onShareAppMessage: share.onShareAppMessage,

  data: {
    loading: true,
    error: '',
    sharedCount: 0,
    summaryText: '',
    savingFriendId: 0,
    closingAll: false,
    friends: []
  },

  onShow() {
    this.load()
  },

  async load() {
    this.setData({ loading: true, error: '' })
    try {
      await getApp().ensureLogin()
      const d = await api.get('/friend-share')
      this.apply(d)
    } catch (err) {
      this.setData({ loading: false, error: err.message || '加载失败' })
    }
  },

  apply(d) {
    const data = d || {}
    const friends = (data.friends || []).map(f => {
      const av = avatarUtil.avatarOf(f.avatar, '🐼')
      if (!av.avatarText && !av.avatarUrl) av.avatarText = String(f.name || '?').slice(0, 1)
      const mine = !!f.shareToFriend
      const theirs = !!f.friendSharesToMe
      return {
        friendId: f.friendId,
        name: f.name || '麻友',
        shareToFriend: mine,
        friendSharesToMe: theirs,
        friendStatusText: theirs ? 'TA 已向你开启共享' : 'TA 未向你开启共享',
        avatarUrl: av.avatarUrl,
        avatarText: av.avatarText,
        avatarBg: av.avatarBg
      }
    })
    const sharedCount =
      typeof data.sharedCount === 'number' ? data.sharedCount : friends.filter(x => x.shareToFriend).length
    this.setData({
      loading: false,
      error: '',
      sharedCount,
      summaryText: sharedCount > 0 ? '已对 ' + sharedCount + ' 位麻友开启共享' : '尚未对任何麻友开启共享',
      friends
    })
  },

  // 对指定麻友开启/关闭我的战绩共享；失败时把该麻友的 switch 拨回原状态
  async onFriendToggle(e) {
    const id = Number(e.currentTarget.dataset.id)
    const next = !!(e && e.detail && e.detail.value)
    if (this.data.savingFriendId || this.data.closingAll) return
    const f = this.data.friends.find(x => x.friendId === id)
    if (!f || next === f.shareToFriend) return
    const prev = f.shareToFriend
    const name = f.name
    this.setData({ savingFriendId: id })
    try {
      const d = await api.put('/friend-share/friends/' + id, { enabled: next })
      this.apply(d)
      this.setData({ savingFriendId: 0 })
      wx.showToast({
        title: next ? '已允许「' + name + '」查看你的战绩' : '已关闭对「' + name + '」的共享',
        icon: 'none'
      })
    } catch (err) {
      this.setData({ savingFriendId: 0 })
      const withVal = val =>
        this.data.friends.map(x => (x.friendId === id ? Object.assign({}, x, { shareToFriend: val }) : x))
      this.setData({ friends: withVal(next) }, () => {
        this.setData({ friends: withVal(prev) })
      })
      wx.showToast({ title: err.message || '操作失败', icon: 'none' })
    }
  },

  closeAll() {
    if (this.data.savingFriendId || this.data.closingAll || this.data.sharedCount <= 0) return
    wx.showModal({
      title: '全部关闭共享？',
      content: '所有麻友将无法通过共享入口查看你的战绩。已发出的分享链接需单独取消。',
      confirmText: '全部关闭',
      confirmColor: '#C4453B',
      success: res => {
        if (res.confirm) this.doCloseAll()
      }
    })
  },

  async doCloseAll() {
    if (this.data.closingAll) return
    this.setData({ closingAll: true })
    try {
      const d = await api.put('/friend-share', { enabled: false })
      this.apply(d)
      this.setData({ closingAll: false })
      wx.showToast({ title: '已关闭全部共享', icon: 'none' })
    } catch (err) {
      this.setData({ closingAll: false })
      wx.showToast({ title: err.message || '关闭失败', icon: 'none' })
    }
  },

  openFriend(e) {
    const id = Number(e.currentTarget.dataset.id)
    const f = this.data.friends.find(x => x.friendId === id)
    if (!f) return
    if (!f.friendSharesToMe) {
      wx.showToast({ title: '对方还没开启战绩共享', icon: 'none' })
      return
    }
    wx.navigateTo({ url: '/pages/friend-view/friend-view?fid=' + id })
  },

  goMine() {
    wx.switchTab({ url: '/pages/mine/mine' })
  }
})
