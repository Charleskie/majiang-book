const fmt = require('../../utils/format')
const api = require('../../utils/api')
const share = require('../../utils/share')
const avatarUtil = require('../../utils/avatar')

const EMOJI = ['🐯', '🌸', '🎩', '🐱', '🐼', '🦊', '🐰', '🐸']

function displayName(nickname) {
  const n = String(nickname || '').trim()
  return (!n || n === '微信用户') ? '设置昵称' : n
}

function saveUser(user) {
  const app = getApp()
  if (app && app.globalData) app.globalData.user = user
  try { wx.setStorageSync('user', user) } catch (e) {}
}

function inviteShareTitle() {
  const raw = String(((getApp().globalData || {}).user || {}).nickname || '').trim()
  const myName = raw && raw !== '微信用户' ? raw : ''
  return (myName ? '「' + myName + '」邀请' : '邀请') + '你成为来一局麻的麻友'
}

Page({
  onShareAppMessage: share.onShareAppMessage,

  data: {
    error: '',
    nickname: '设置昵称',
    userAvatar: '',
    me: { count: 0, netText: '0.00', netTone: 'zero', winRate: '0%' },
    friendShareOn: false,
    friends: [], visibleFriends: [], search: '', savingSheet: false,
    emojiList: EMOJI,
    profileShow: false,
    profileName: '',
    savingProfile: false,
    sheet: { show: false, mode: 'add', id: 0, name: '', avatar: '🐼', remark: '', avatarChanged: false, linked: false },
    // 添加微信好友为麻友弹层：direct=直接邀请新麻友；bind=绑定已有手动麻友
    invite: {
      show: false,
      mode: 'direct',
      loading: false,
      error: '',
      target: 0,
      friendOptions: [],
      token: '',
      path: '',
      shareTitle: ''
    }
  },

  onShow() {
    return this.load()
  },

  async load() {
    try {
      this.setData({ error: '' })
      await getApp().ensureLogin()
      const [profile, me, friends, fsOverview] = await Promise.all([
        api.get('/me'),
        api.get('/stats/me'),
        api.get('/friends'),
        api.get('/friend-share')
      ])
      saveUser(profile)
      this.applyProfile(profile)
      this.setData({
        friendShareOn: !!(fsOverview && fsOverview.sharedCount > 0),
        me: {
          count: me.count,
          netText: fmt.signed(me.net),
          netTone: fmt.tone(me.net),
          winRate: me.count ? fmt.pct(me.winRate) : '—'
        },
        friends: friends.map(f => {
          const av = avatarUtil.avatarOf(f.avatar, Array.from(f.name)[0])
          return {
            id: f.id,
            name: f.name,
            sub: f.remark || '',
            avatar: f.avatar || '',      // 原始值，编辑时回填
            avatarText: av.avatarText,
            avatarBg: av.avatarBg,
            avatarUrl: av.avatarUrl,
            linked: !!f.linked
          }
        })
      })
      this.filterFriends(this.data.friends.length > 8 ? this.data.search : '')
    } catch (err) {
      this.setData({ error: err.message || '加载失败' })
    }
  },

  applyProfile(profile) {
    const p = profile || {}
    this.setData({
      nickname: displayName(p.nickname),
      userAvatar: avatarUtil.urlOf(p.avatar)
    })
  },

  retry() {
    this.load()
  },

  onSearch(e) { this.filterFriends(e.detail.value) },

  filterFriends(search) {
    const query = search.trim().toLowerCase()
    this.setData({ search, visibleFriends: this.data.friends.filter(f => (f.name + ' ' + f.sub).toLowerCase().includes(query)) })
  },

  goStats() {
    getApp().globalData.statsTab = 'me'
    wx.switchTab({ url: '/pages/stats/stats' })
  },

  openFriendShare() {
    wx.navigateTo({ url: '/pages/friend-share/friend-share' })
  },

  goScore() {
    wx.navigateTo({ url: '/pages/score-list/score-list' })
  },

  about() {
    wx.showModal({
      title: '来一局麻',
      content: '可以单人记账，也可以和麻友逐轮计分。账本默认仅自己可见，你可以在战绩页管理分享和共享。',
      showCancel: false, confirmText: '知道了'
    })
  },

  openPrivacy() {
    wx.navigateTo({ url: '/pages/privacy/privacy' })
  },

  // ---------- 我的资料（微信头像 / 昵称） ----------
  openProfile() {
    const user = getApp().globalData.user || {}
    const raw = String(user.nickname || '').trim()
    this.setData({
      profileShow: true,
      profileName: raw === '微信用户' ? '' : raw
    })
  },

  closeProfile() {
    this.setData({ profileShow: false })
  },

  onProfileName(e) {
    this.setData({ profileName: e.detail.value })
  },

  // 微信 chooseAvatar 回调：临时文件读成 base64 传给后端长期保存
  onChooseAvatar(e) {
    const tempPath = e && e.detail && e.detail.avatarUrl
    if (!tempPath || this._uploadingAvatar) return
    this._uploadingAvatar = true
    wx.showLoading({ title: '上传中', mask: true })
    wx.getFileSystemManager().readFile({
      filePath: tempPath,
      encoding: 'base64',
      success: async r => {
        const m = /\.(\w+)(?:\?.*)?$/.exec(tempPath)
        let ext = (m && m[1] ? m[1] : 'jpg').toLowerCase()
        if (ext === 'jpeg') ext = 'jpg'
        try {
          const user = await api.post('/me/avatar', { data: r.data, ext })
          saveUser(user)
          this.applyProfile(user)
          const raw = String(user.nickname || '').trim()
          this.setData({ profileName: raw === '微信用户' ? '' : raw })
          wx.hideLoading()
          wx.showToast({ title: '头像已更新', icon: 'success' })
        } catch (err) {
          wx.hideLoading()
          wx.showToast({ title: err.message || '头像上传失败', icon: 'none' })
        } finally {
          this._uploadingAvatar = false
        }
      },
      fail: () => {
        this._uploadingAvatar = false
        wx.hideLoading()
        wx.showToast({ title: '读取头像失败', icon: 'none' })
      }
    })
  },

  async saveProfile() {
    if (this.data.savingProfile) return
    const name = String(this.data.profileName || '').trim()
    if (fmt.charLen(name) < 1 || fmt.charLen(name) > 20) {
      wx.showToast({ title: '昵称需 1~20 个字符', icon: 'none' })
      return
    }
    this.setData({ savingProfile: true })
    try {
      const user = await api.put('/me', { nickname: name })
      saveUser(user)
      this.applyProfile(user)
      this.setData({ savingProfile: false, profileShow: false })
      wx.showToast({ title: '已保存', icon: 'success' })
    } catch (err) {
      this.setData({ savingProfile: false })
      wx.showToast({ title: err.message || '保存失败', icon: 'none' })
    }
  },

  openAdd() {
    this.setData({ sheet: { show: true, mode: 'add', id: 0, name: '', avatar: '🐼', remark: '', avatarChanged: false, linked: false } })
  },

  openEdit(e) {
    const id = Number(e.currentTarget.dataset.id)
    const f = this.data.friends.find(x => x.id === id)
    if (!f) return
    // 回填原始 avatar（可能是 emoji，也可能是 #色值），不要用展示用的 avatarText
    this.setData({
      sheet: {
        show: true,
        mode: 'edit',
        id,
        name: f.name,
        avatar: f.avatar || f.avatarText || '🐼',
        remark: f.sub,
        avatarChanged: false,
        linked: !!f.linked
      }
    })
  },

  closeSheet() {
    this.setData({ ['sheet.show']: false })
  },

  noop() {},

  onSheetField(e) {
    this.setData({ ['sheet.' + e.currentTarget.dataset.field]: e.detail.value })
  },

  pickEmoji(e) {
    this.setData({ ['sheet.avatar']: e.currentTarget.dataset.v, ['sheet.avatarChanged']: true })
  },

  async saveSheet() {
    if (this.data.savingSheet) return
    this.setData({ savingSheet: true })
    try {
      await this.submitFriend()
    } finally {
      this.setData({ savingSheet: false })
    }
  },

  async submitFriend() {
    const s = this.data.sheet
    // 已绑定微信的麻友：昵称头像跟随对方微信资料，这里只保存备注
    if (s.mode === 'edit' && s.linked) {
      if (fmt.charLen(s.remark || '') > 200) {
        wx.showToast({ title: '备注最多 200 个字符', icon: 'none' })
        return
      }
      try {
        await api.put('/friends/' + s.id, { remark: s.remark })
        wx.showToast({ title: '已保存', icon: 'success' })
        this.closeSheet()
        this.load()
      } catch (err) {
        wx.showToast({ title: err.message || '保存失败', icon: 'none' })
      }
      return
    }
    const name = String(s.name || '').trim()
    if (fmt.charLen(name) < 1 || fmt.charLen(name) > 20) {
      wx.showToast({ title: '昵称需 1~20 个字符', icon: 'none' })
      return
    }
    if (fmt.charLen(s.remark || '') > 200) {
      wx.showToast({ title: '备注最多 200 个字符', icon: 'none' })
      return
    }
    try {
      // 编辑时只有用户真的换了头像才提交 avatar，避免把色值头像覆盖成默认 emoji
      const payload = { name, remark: s.remark }
      if (s.mode === 'add' || s.avatarChanged) payload.avatar = s.avatar
      if (s.mode === 'add') await api.post('/friends', payload)
      else await api.put('/friends/' + s.id, payload)
      wx.showToast({ title: '已保存', icon: 'success' })
      this.closeSheet()
      this.load()
    } catch (err) {
      wx.showToast({ title: err.message || '保存失败', icon: 'none' })
    }
  },

  // ---------- 添加微信好友为麻友（直接邀请；也可选择绑定已有手动麻友） ----------
  openInvite() {
    const friendOptions = this.data.friends
      .filter(f => !f.linked)
      .map(f => ({ id: f.id, name: f.name }))
    this.setData({
      invite: {
        show: true,
        mode: 'direct',
        loading: true,
        error: '',
        target: 0,
        friendOptions,
        token: '',
        path: '',
        shareTitle: ''
      }
    })
    this.createDirectInvite()
  },

  closeInvite() {
    this.setData({ ['invite.show']: false })
  },

  openBindInvite() {
    if (!this.data.invite.friendOptions.length) {
      wx.showToast({ title: '还没有手动添加的麻友', icon: 'none' })
      return
    }
    this.setData({
      'invite.mode': 'bind',
      'invite.loading': false,
      'invite.error': '',
      'invite.target': 0,
      'invite.token': '',
      'invite.path': '',
      'invite.shareTitle': ''
    })
  },

  openDirectInvite() {
    if (this.data.invite.mode === 'direct') return
    this.setData({
      'invite.mode': 'direct',
      'invite.loading': true,
      'invite.error': '',
      'invite.target': 0,
      'invite.token': '',
      'invite.path': '',
      'invite.shareTitle': ''
    })
    this.createDirectInvite()
  },

  // 直接添加微信好友：不需要先预设麻友，打开弹层就自动准备邀请卡
  async createDirectInvite() {
    if (!this.data.invite.show) return
    this.setData({
      'invite.loading': true,
      'invite.error': '',
      'invite.token': '',
      'invite.path': '',
      'invite.shareTitle': ''
    })
    try {
      const d = await api.post('/invites', {})
      if (!this.data.invite.show || this.data.invite.mode !== 'direct') return
      this.setData({
        'invite.loading': false,
        'invite.token': d.token,
        'invite.path': d.path,
        'invite.shareTitle': inviteShareTitle()
      })
    } catch (err) {
      if (!this.data.invite.show || this.data.invite.mode !== 'direct') return
      this.setData({ 'invite.loading': false, 'invite.error': err.message || '生成邀请失败' })
    }
  },

  pickInviteTarget(e) {
    const target = Number(e.currentTarget.dataset.v)
    if (this.data.invite.loading || !target || target === this.data.invite.target) return
    // token 绑定目标，换目标必须重新生成
    this.setData({
      'invite.target': target,
      'invite.token': '',
      'invite.path': '',
      'invite.shareTitle': ''
    })
  },

  // 绑定已有手动麻友：把 TA 的微信资料同步到该麻友
  async createInvite() {
    const inv = this.data.invite
    if (inv.loading) return
    if (!inv.target) {
      wx.showToast({ title: '请选择要绑定的麻友', icon: 'none' })
      return
    }
    this.setData({ 'invite.loading': true })
    try {
      const d = await api.post('/invites', { friendId: inv.target })
      if (!this.data.invite.show || this.data.invite.mode !== 'bind') return
      this.setData({
        'invite.loading': false,
        'invite.token': d.token,
        'invite.path': d.path,
        'invite.shareTitle': inviteShareTitle()
      })
    } catch (err) {
      if (!this.data.invite.show || this.data.invite.mode !== 'bind') return
      this.setData({ 'invite.loading': false })
      wx.showToast({ title: err.message || '生成邀请失败', icon: 'none' })
    }
  },

  removeSheet() {
    const id = this.data.sheet.id
    wx.showModal({
      title: '删除麻友？',
      content: '历史场次仍显示原名，新建场次里不再出现。',
      confirmColor: '#C4453B',
      success: async res => {
        if (!res.confirm) return
        try {
          await api.del('/friends/' + id)
          wx.showToast({ title: '已删除', icon: 'success' })
          this.closeSheet()
          this.load()
        } catch (err) {
          wx.showToast({ title: err.message || '删除失败', icon: 'none' })
        }
      }
    })
  }
})
