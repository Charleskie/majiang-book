const fmt = require('../../utils/format')
const api = require('../../utils/api')
const share = require('../../utils/share')
const avatarUtil = require('../../utils/avatar')
const money = require('../../utils/amount')
const ui = require('../../utils/ui')

const MAX_PLAYERS = 3
const EMOJI = ['🐯', '🌸', '🎩', '🐱', '🐼', '🦊', '🐰', '🐸']

function player(friend, amount) {
  const avatar = friend.avatar || ''
  const face = avatarUtil.avatarOf(avatar, Array.from(friend.name)[0])
  return Object.assign({
    friendId: friend.id, name: friend.name, avatar, deleted: !!friend.deleted,
    abs: amount == null ? '' : String(Math.abs(amount)),
    sign: amount < 0 ? -1 : 1
  }, face)
}

Page({
  onShareAppMessage: share.onShareAppMessage,

  data: {
    id: 0, loading: true, saving: false, error: '',
    date: '', time: '', location: '', remark: '',
    myAbs: '', mySign: 1, draw: false, scoreSessionId: 0,
    players: [], chipList: [], canRepeat: false, search: '', searchable: false,
    hint: { cls: 'idle', text: '' }, suggestion: null,
    sheetShow: false, sheetName: '', sheetAvatar: '🐼', emojiList: EMOJI, savingFriend: false
  },

  onLoad(query) {
    const id = Number(query.id || 0)
    const date = /^\d{4}-\d{2}-\d{2}$/.test(query.date) ? query.date : fmt.todayStr()
    this._last = (query.last || '').split(',').map(Number).filter(Boolean)
    this.setData({ id, date, time: fmt.nowTime() })
    if (id) wx.setNavigationBarTitle({ title: '编辑场次' })
    return this.load()
  },

  async load() {
    const id = this.data.id
    this.setData({ loading: true, error: '' })
    try {
      await getApp().ensureLogin()
      const [friends, game] = await Promise.all([api.get('/friends'), id ? api.get('/games/' + id) : null])
      this._friends = friends.slice()
      if (game) {
        this._playedAt = game.playedAt
        const players = game.players.map(p => {
          let f = friends.find(item => item.id === p.friendId)
          if (!f) {
            f = { id: p.friendId, name: p.name, deleted: true }
            this._friends.push(f)
          }
          return player(f, p.amount)
        })
        // 多人计分局可超过三位麻友，输赢由计分局统一维护。
        this.setData(Object.assign(fmt.splitPlayedAt(game.playedAt), {
          location: game.location || '', remark: game.remark || '',
          myAbs: String(Math.abs(game.myAmount)), mySign: game.myAmount < 0 ? -1 : 1,
          scoreSessionId: game.scoreSessionId || 0, players
        }))
      }
      const last = this._last
      const canRepeat = !id && last.length > 0 && last.length <= MAX_PLAYERS &&
        last.every((key, i) => last.indexOf(key) === i && friends.some(f => f.id === key))
      this.setData({ canRepeat, loading: false })
      this.rebuildChips()
    } catch (err) {
      this.setData({ loading: false, error: err.message || '加载失败' })
    }
  },

  rebuildChips() {
    const query = this.data.search.trim().toLowerCase()
    const chipList = this._friends.filter(f => f.name.toLowerCase().includes(query))
      .map(f => Object.assign(player(f), { selected: this.data.players.some(p => p.friendId === f.id) }))
    this.setData({ chipList, searchable: this._friends.length > 8 })
    this.refreshHint()
  },

  onSearch(e) {
    this.setData({ search: e.detail.value })
    this.rebuildChips()
  },

  repeatPlayers() {
    if (!this.data.canRepeat || this.data.players.length) return
    this.setData({ search: '', players: this._last.map(id => player(this._friends.find(f => f.id === id))) })
    this.rebuildChips()
  },

  refreshHint() {
    const { players, myAbs, mySign } = this.data
    let suggestion = null
    let hint = { cls: 'idle', text: '' }
    if (players.some(p => p.abs && !money.valid(p.abs)) || (myAbs && !money.valid(myAbs))) {
      hint = { cls: 'warn', text: '请输入有效金额，最多两位小数' }
    } else if (players.length && myAbs !== '') {
      const others = players.map(p => p.abs === '' ? null : p.sign * Number(p.abs))
      if (others.includes(null)) {
        const fill = money.remainder(players.concat([{ abs: myAbs, sign: mySign }]))
        if (fill && fill.abs.length <= 10) suggestion = fill
      } else {
        hint = money.checkTotal([mySign * Number(myAbs)].concat(others))
      }
    }
    this.setData({ hint, suggestion, draw: money.valid(myAbs) && Number(myAbs) === 0 })
  },

  fillLast() {
    const fill = this.data.suggestion
    if (!fill) return
    const players = this.data.players.slice()
    players[fill.index] = Object.assign({}, players[fill.index], { abs: fill.abs, sign: fill.sign })
    this.setData({ players })
    this.refreshHint()
  },

  onDate(e) { this.setData({ date: e.detail.value }) },
  onTime(e) { this.setData({ time: e.detail.value }) },
  onLocation(e) { this.setData({ location: e.detail.value }) },
  onRemark(e) { this.setData({ remark: e.detail.value }) },
  onMyInput(e) {
    this.setData({ myAbs: e.detail.value })
    this.refreshHint()
  },
  setMySign(e) {
    this.setData({ mySign: Number(e.currentTarget.dataset.sign), myAbs: this.data.draw ? '' : this.data.myAbs })
    this.refreshHint()
  },
  quick(e) {
    const delta = Number(e.currentTarget.dataset.v)
    const raw = this.data.myAbs
    if (delta && raw && !money.valid(raw)) return wx.showToast({ title: '请先检查金额', icon: 'none' })
    const next = delta ? String((money.cents(raw) + delta * 100) / 100) : '0'
    if (next.length > 10) return wx.showToast({ title: '金额过大', icon: 'none' })
    this.setData({ myAbs: next, mySign: delta ? this.data.mySign : 1 })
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
      if (picked.length >= MAX_PLAYERS) return wx.showToast({ title: '最多选 3 位麻友', icon: 'none' })
      const f = this._friends.find(x => x.id === id)
      if (!f) return
      picked.push(player(f))
    }
    this.setData({ players: picked, search: '' })
    this.rebuildChips()
  },

  onPlayerAmount(e) {
    const index = Number(e.currentTarget.dataset.index)
    this.setData({ ['players[' + index + '].abs']: e.detail.value })
    this.refreshHint()
  },
  setPlayerSign(e) {
    const { index, sign } = e.currentTarget.dataset
    this.setData({ ['players[' + index + '].sign']: Number(sign) })
    this.refreshHint()
  },

  async save() {
    const d = this.data
    if (d.saving || d.loading || d.error) return
    const payload = { location: d.location, remark: d.remark }
    const playedAt = fmt.toPlayedAt(d.date, d.time)
    if (!d.id || this._playedAt.slice(0, 16) !== playedAt.slice(0, 16)) payload.playedAt = playedAt
    if (!d.scoreSessionId && d.players.length <= MAX_PLAYERS) {
      if (d.myAbs === '') return wx.showToast({ title: '请填我的输赢，平局填 0', icon: 'none' })
      if (!money.valid(d.myAbs) || d.players.some(p => p.abs !== '' && !money.valid(p.abs))) {
        return wx.showToast({ title: '请检查金额，最多两位小数', icon: 'none' })
      }
      if (!d.players.length) return wx.showToast({ title: '至少选 1 位麻友', icon: 'none' })
      payload.myAmount = d.mySign * Number(d.myAbs)
      payload.players = d.players.map(p => ({ friendId: p.friendId, amount: p.abs === '' ? null : p.sign * Number(p.abs) }))
    }
    this.setData({ saving: true })
    try {
      if (d.id) await api.put('/games/' + d.id, payload)
      else await api.post('/games', payload)
      await ui.backAfterToast('已保存')
    } catch (err) {
      this.setData({ saving: false })
      wx.showToast({ title: err.message || '保存失败', icon: 'none' })
    }
  },

  openFriendSheet() {
    this.setData({ sheetShow: true, sheetName: this.data.search.trim(), sheetAvatar: '🐼' })
  },
  closeFriendSheet() {
    if (!this.data.savingFriend) this.setData({ sheetShow: false })
  },
  noop() {},
  onSheetName(e) { this.setData({ sheetName: e.detail.value }) },
  pickEmoji(e) { this.setData({ sheetAvatar: e.currentTarget.dataset.v }) },
  async saveFriend() {
    if (this.data.savingFriend || this.data.players.length >= MAX_PLAYERS) return
    const name = this.data.sheetName.trim()
    if (!name || fmt.charLen(name) > 20) return wx.showToast({ title: '昵称需 1~20 个字符', icon: 'none' })
    this.setData({ savingFriend: true })
    try {
      const f = await api.post('/friends', { name, avatar: this.data.sheetAvatar })
      this._friends.push(f)
      const players = this.data.players.concat(player(f))
      this.setData({ players, search: '', sheetShow: false })
      this.rebuildChips()
    } catch (err) {
      wx.showToast({ title: err.message || '添加失败', icon: 'none' })
    } finally {
      this.setData({ savingFriend: false })
    }
  }
})
