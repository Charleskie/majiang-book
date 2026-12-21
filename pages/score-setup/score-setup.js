const api = require('../../utils/api')
const fmt = require('../../utils/format')
const avatarUtil = require('../../utils/avatar')

const EMOJI = ['🐯', '🌸', '🎩', '🐱', '🐼', '🦊', '🐰', '🐸']
const MAX_MEMBERS = 8

Page({
  data: {
    loading: true,
    error: '',
    title: '',
    friends: [], visible: [], search: '',
    selectedCount: 0,
    creating: false,
    sheetShow: false,
    sheetName: '',
    sheetAvatar: '🐼',
    emojiList: EMOJI,
    savingFriend: false
  },

  onLoad() {
    this._selected = {}
  },

  onShow() {
    return this.load()
  },

  async load() {
    this.setData({ loading: true, error: '' })
    try {
      await getApp().ensureLogin()
      const raw = await api.get('/friends')
      this._rawFriends = raw || []
      this.setData({ loading: false })
      this.refreshFriends()
    } catch (err) {
      this.setData({ loading: false, error: err.message || '加载失败' })
    }
  },

  refreshFriends() {
    const sel = this._selected || {}
    const friends = (this._rawFriends || []).map(f => {
      const av = avatarUtil.avatarOf(f.avatar, '🐼')
      return {
        id: f.id,
        name: f.name,
        linked: !!f.linked,
        selected: !!sel[f.id],
        avatarUrl: av.avatarUrl,
        avatarText: av.avatarText,
        avatarBg: av.avatarBg
      }
    })
    this.setData({ friends, selectedCount: friends.filter(f => f.selected).length, visible: friends, search: '' })
  },

  onSearch(e) {
    const search = e.detail.value
    this.setData({ search, visible: this.data.friends.filter(f => f.name.toLowerCase().includes(search.trim().toLowerCase())) })
  },

  onTitle(e) {
    this.setData({ title: e.detail.value })
  },

  toggle(e) {
    const id = Number(e.currentTarget.dataset.id)
    if (!id) return
    const sel = this._selected || {}
    if (sel[id]) {
      delete sel[id]
    } else {
      if (Object.keys(sel).length >= MAX_MEMBERS - 1) {
        wx.showToast({ title: '最多 ' + MAX_MEMBERS + ' 人（含自己）', icon: 'none' })
        return
      }
      sel[id] = true
    }
    this._selected = sel
    this.refreshFriends()
  },

  selectedIds() {
    const sel = this._selected || {}
    return (this._rawFriends || []).filter(f => sel[f.id]).map(f => f.id)
  },

  start() {
    return this.create(false)
  },

  inviteAndCreate() {
    return this.create(true)
  },

  async create(withInvite) {
    if (this.data.creating || this.data.loading || this.data.error) return
    const title = String(this.data.title || '').trim()
    if (fmt.charLen(title) > 60) {
      wx.showToast({ title: '牌局名称最多 60 个字符', icon: 'none' })
      return
    }
    this.setData({ creating: true })
    try {
      await getApp().ensureLogin()
      const s = await api.post('/score-sessions', { friendIds: this.selectedIds(), title })
      const url = '/pages/score/score?id=' + s.id + (withInvite ? '&invite=1' : '')
      this.setData({ creating: false })
      wx.redirectTo({
        url,
        fail: () => wx.showToast({ title: '进入计分页失败，请重试', icon: 'none' })
      })
    } catch (err) {
      this.setData({ creating: false })
      wx.showToast({ title: err.message || '创建失败', icon: 'none' })
    }
  },

  openAddSheet() {
    this.setData({ sheetShow: true, sheetName: this.data.search.trim(), sheetAvatar: '🐼' })
  },

  closeSheet() {
    this.setData({ sheetShow: false })
  },

  noop() {},

  onSheetName(e) {
    this.setData({ sheetName: e.detail.value })
  },

  pickEmoji(e) {
    this.setData({ sheetAvatar: e.currentTarget.dataset.v })
  },

  async saveFriend() {
    if (this.data.savingFriend) return
    const name = String(this.data.sheetName || '').trim()
    if (fmt.charLen(name) < 1 || fmt.charLen(name) > 20) {
      wx.showToast({ title: '昵称需 1~20 个字符', icon: 'none' })
      return
    }
    this.setData({ savingFriend: true })
    try {
      await getApp().ensureLogin()
      const f = await api.post('/friends', { name, avatar: this.data.sheetAvatar })
      const list = (this._rawFriends || []).concat([f])
      if (Object.keys(this._selected || {}).length >= MAX_MEMBERS - 1) {
        this._rawFriends = list
        this.setData({ savingFriend: false, sheetShow: false })
        wx.showToast({ title: '已添加麻友', icon: 'success' })
        this.refreshFriends()
        return
      }
      this._selected = Object.assign({}, this._selected || {})
      this._selected[f.id] = true
      this._rawFriends = list
      this.setData({ savingFriend: false, sheetShow: false })
      this.refreshFriends()
      wx.showToast({ title: '已添加并选中', icon: 'success' })
    } catch (err) {
      this.setData({ savingFriend: false })
      wx.showToast({ title: err.message || '添加失败', icon: 'none' })
    }
  }
})
