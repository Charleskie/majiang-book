const fmt = require('../../utils/format')
const api = require('../../utils/api')
const share = require('../../utils/share')
const avatarUtil = require('../../utils/avatar')
const ui = require('../../utils/ui')

const MAX_PLAYERS = 3
const EMOJI = ['🐯', '🌸', '🎩', '🐱', '🐼', '🦊', '🐰', '🐸']

Page({
  onShareAppMessage: share.onShareAppMessage,

  data: {
    id: 0,
    loading: true,
    saving: false,
    error: '',
    date: '',
    time: '',
    location: '',
    remark: '',
    myAbs: '',
    mySign: 1,
    friends: [],
    players: [],
    chipList: [],
    hint: { cls: 'idle', text: '' },
    // 新增麻友弹层
    sheetShow: false,
    sheetName: '',
    sheetAvatar: '🐼',
    emojiList: EMOJI
  },

  async onLoad(query) {
    this._query = query || {}
    const id = Number(query.id || 0)
    // 从日历/当日页进来会带 date，用它作默认日期；时间默认当前时刻
    const presetDate = query.date && /^\d{4}-\d{2}-\d{2}$/.test(query.date) ? query.date : fmt.todayStr()
    this.setData({ id, date: presetDate, time: fmt.nowTime() })
    try {
      await getApp().ensureLogin()
      const rawFriends = await api.get('/friends')
      const friends = rawFriends.map(f => Object.assign({}, f, { avatarUrl: avatarUtil.urlOf(f.avatar) }))
      this.setData({ friends, loading: false })
      if (id) await this.loadGame(id)
      else this.rebuildChips()
    } catch (err) {
      this.setData({ loading: false, error: err.message || '加载失败' })
    }
  },

  retry() {
    this.setData({ error: '' })
    this.onLoad(this._query || {})
  },

  async loadGame(id) {
    const g = await api.get('/games/' + id)
    const d = fmt.splitPlayedAt(g.playedAt)
    const players = g.players.map(p => {
      const f = this.data.friends.find(x => x.id === p.friendId)
      return {
        friendId: p.friendId,
        name: p.name,
        avatar: f ? f.avatar : '❓',
        avatarUrl: f ? (f.avatarUrl || avatarUtil.urlOf(f.avatar)) : '',
        deleted: !!p.deleted,
        abs: p.amount == null ? '' : String(Math.abs(p.amount)),
        sign: p.amount != null && p.amount < 0 ? -1 : 1
      }
    })
    this.setData({
      date: d.date,
      time: d.time,
      location: g.location || '',
      remark: g.remark || '',
      myAbs: String(Math.abs(g.myAmount)),
      mySign: g.myAmount < 0 ? -1 : 1,
      players
    })
    this.rebuildChips()
  },

  // chips = 未删麻友 + 本场已删麻友
  rebuildChips() {
    const picked = this.data.players.map(p => p.friendId)
    const list = this.data.friends.map(f => ({
      friendId: f.id,
      name: f.name,
      avatar: f.avatar,
      avatarUrl: f.avatarUrl || avatarUtil.urlOf(f.avatar),
      deleted: false,
      selected: picked.indexOf(f.id) >= 0
    }))
    this.data.players.forEach(p => {
      if (p.deleted) {
        list.push({ friendId: p.friendId, name: p.name, avatar: p.avatar, avatarUrl: p.avatarUrl || avatarUtil.urlOf(p.avatar), deleted: true, selected: true })
      }
    })
    this.setData({ chipList: list })
    this.refreshHint()
  },

  refreshHint() {
    const players = this.data.players
    const my = this.data.myAbs === '' ? null : this.data.mySign * Number(this.data.myAbs)
    const filled = players.filter(p => p.abs !== '')
    const allFilled = players.length > 0 && filled.length === players.length && my !== null
    let hint
    if (!players.length) {
      hint = { cls: 'idle', text: '先选 1~3 位麻友，填完四家金额可以自动核对合计是否为 0。' }
    } else if (!allFilled) {
      hint = { cls: 'idle', text: '已选 ' + players.length + ' 位麻友。麻友金额可不填（不填就不参与校验）。' }
    } else {
      const sum = my + players.reduce((a, p) => a + p.sign * Number(p.abs), 0)
      if (sum === 0) hint = { cls: 'ok', text: '✓ 四家合计 0 元，账对上了。' }
      else hint = { cls: 'warn', text: '⚠ 四家合计 ' + fmt.signed(sum) + ' 元，应为 0（仅提示，不拦截保存）。' }
    }
    this.setData({ hint })
  },

  onDate(e) { this.setData({ date: e.detail.value }) },
  onTime(e) { this.setData({ time: e.detail.value }) },
  onLocation(e) { this.setData({ location: e.detail.value }) },
  onRemark(e) { this.setData({ remark: e.detail.value }) },
  onMyInput(e) {
    this.setData({ myAbs: e.detail.value })
    this.refreshHint()
  },
  toggleMySign() {
    this.setData({ mySign: this.data.mySign < 0 ? 1 : -1 })
    this.refreshHint()
  },
  quick(e) {
    const raw = this.data.myAbs === '' ? 0 : Number(this.data.myAbs) * this.data.mySign
    const next = Number(e.currentTarget.dataset.v)
    let val
    if (next === 0) val = 0
    else val = raw + next
    this.setData({ myAbs: val === 0 ? '' : String(Math.abs(val)), mySign: val < 0 ? -1 : 1 })
    this.refreshHint()
  },
  quickClear() {
    this.setData({ myAbs: '', mySign: 1 })
    this.refreshHint()
  },

  toggleFriend(e) {
    const id = Number(e.currentTarget.dataset.id)
    const picked = this.data.players.slice()
    const idx = picked.findIndex(p => p.friendId === id)
    if (idx >= 0) {
      picked.splice(idx, 1)
    } else {
      if (picked.length >= MAX_PLAYERS) {
        wx.showToast({ title: '最多 3 位麻友', icon: 'none' })
        return
      }
      const f = this.data.friends.find(x => x.id === id)
      if (!f) return
      picked.push({ friendId: f.id, name: f.name, avatar: f.avatar, avatarUrl: f.avatarUrl || avatarUtil.urlOf(f.avatar), deleted: false, abs: '', sign: 1 })
    }
    this.setData({ players: picked })
    this.rebuildChips()
  },

  onPlayerAmount(e) {
    const index = Number(e.currentTarget.dataset.index)
    this.setData({ ['players[' + index + '].abs']: e.detail.value })
    this.refreshHint()
  },
  togglePlayerSign(e) {
    const index = Number(e.currentTarget.dataset.index)
    const sign = this.data.players[index].sign < 0 ? 1 : -1
    this.setData({ ['players[' + index + '].sign']: sign })
    this.refreshHint()
  },

  validate() {
    if (this.data.myAbs === '' || isNaN(Number(this.data.myAbs))) {
      wx.showToast({ title: '先填「我的输赢」', icon: 'none' })
      return false
    }
    if (fmt.decCount(this.data.myAbs) > 2) {
      wx.showToast({ title: '金额最多两位小数', icon: 'none' })
      return false
    }
    if (!this.data.players.length) {
      wx.showToast({ title: '至少选 1 位麻友', icon: 'none' })
      return false
    }
    for (let i = 0; i < this.data.players.length; i++) {
      const p = this.data.players[i]
      if (p.abs !== '' && fmt.decCount(p.abs) > 2) {
        wx.showToast({ title: '麻友金额最多两位小数', icon: 'none' })
        return false
      }
    }
    return true
  },

  async save() {
    if (!this.validate() || this.data.saving) return
    this.setData({ saving: true })
    const payload = {
      playedAt: this.data.date + 'T' + this.data.time + ':00',
      location: this.data.location,
      remark: this.data.remark,
      myAmount: this.data.mySign * Number(this.data.myAbs),
      players: this.data.players.map(p => ({
        friendId: p.friendId,
        amount: p.abs === '' ? null : p.sign * Number(p.abs)
      }))
    }
    try {
      if (this.data.id) await api.put('/games/' + this.data.id, payload)
      else await api.post('/games', payload)
      await ui.backAfterToast('已保存')
    } catch (err) {
      this.setData({ saving: false })
      wx.showToast({ title: err.message || '保存失败', icon: 'none' })
    }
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
          await ui.backAfterToast('已删除', { delta: 2 })
        } catch (err) {
          wx.showToast({ title: err.message || '删除失败', icon: 'none' })
        }
      }
    })
  },

  // ---------- 新增麻友弹层 ----------
  openFriendSheet() {
    this.setData({ sheetShow: true, sheetName: '', sheetAvatar: '🐼' })
  },
  closeFriendSheet() {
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
    const name = String(this.data.sheetName || '').trim()
    if (fmt.charLen(name) < 1 || fmt.charLen(name) > 20) {
      wx.showToast({ title: '昵称需 1~20 个字符', icon: 'none' })
      return
    }
    try {
      const f = await api.post('/friends', { name, avatar: this.data.sheetAvatar })
      const friends = this.data.friends.concat([f])
      // 新增后直接把他加入本场参与麻友（未满 3 人时自动选中）
      const players = this.data.players.slice()
      const already = players.some(p => p.friendId === f.id)
      let autoPicked = false
      if (!already && players.length < MAX_PLAYERS) {
        players.push({ friendId: f.id, name: f.name, avatar: f.avatar, avatarUrl: avatarUtil.urlOf(f.avatar), deleted: false, abs: '', sign: 1 })
        autoPicked = true
      }
      this.setData({ friends, players, sheetShow: false })
      this.rebuildChips()
      if (autoPicked) {
        wx.showToast({ title: '已添加并选中', icon: 'success' })
      } else if (!already) {
        wx.showToast({ title: '已添加，本场最多 3 位麻友', icon: 'none' })
      } else {
        wx.showToast({ title: '已添加', icon: 'success' })
      }
    } catch (err) {
      wx.showToast({ title: err.message || '添加失败', icon: 'none' })
    }
  }
})
