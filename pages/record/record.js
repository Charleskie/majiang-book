const fmt = require('../../utils/format')
const api = require('../../utils/api')
const share = require('../../utils/share')
const avatarUtil = require('../../utils/avatar')
const money = require('../../utils/amount')
const ui = require('../../utils/ui')

const MAX_PLAYERS = 3
const MAX_ABS = 9999999
const EMOJI = ['🐯', '🌸', '🎩', '🐱', '🐼', '🦊', '🐰', '🐸']

let roundSeq = 0

function player(friend, amount) {
  const avatar = friend.avatar || ''
  const face = avatarUtil.avatarOf(avatar, Array.from(friend.name)[0])
  return Object.assign({
    friendId: friend.id, name: friend.name, avatar, deleted: !!friend.deleted,
    abs: amount == null ? '' : String(Math.abs(amount)),
    sign: amount < 0 ? -1 : 1
  }, face)
}

function centsOf(v) {
  return Math.round(Number(v || 0) * 100)
}

function yuanOf(cents) {
  return Number((cents / 100).toFixed(2))
}

function sanitizeAbs(raw) {
  let v = String(raw || '').replace(/[^\d.]/g, '')
  const dot = v.indexOf('.')
  if (dot >= 0) v = v.slice(0, dot + 1) + v.slice(dot + 1).replace(/\./g, '').slice(0, 2)
  return v.slice(0, 9)
}

function validAbs(raw) {
  return money.valid(raw) && Number(raw) <= MAX_ABS
}

Page({
  onShareAppMessage: share.onShareAppMessage,

  data: {
    id: 0, loading: true, saving: false, error: '',
    date: '', time: '', location: '', remark: '',
    myAbs: '', mySign: 1, draw: false, scoreSessionId: 0,
    players: [], chipList: [], canRepeat: false, search: '', searchable: false,
    hint: { cls: 'idle', text: '' }, suggestion: null,
    mode: 'total',
    // 逐小局：每轮独立记录麻友，默认沿用上一轮
    rounds: [], roundViews: [], roundTotals: [], totalHint: { cls: 'idle', text: '' },
    roundFriends: [], roundChipList: [], roundSearch: '', roundSearchable: false,
    roundInputs: [], roundDraft: false,
    roundHint: { cls: 'idle', text: '' }, roundSuggestion: null,
    editingRoundIndex: -1, viewRoundTotals: false,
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
      this._friends = (friends || []).slice()
      this._dir = {}
      this._friends.forEach(f => { this._dir[f.id] = f })
      if (game) {
        this._playedAt = game.playedAt
        ;(game.players || []).forEach(p => {
          if (!this._dir[p.friendId]) {
            const f = { id: p.friendId, name: p.name, avatar: p.avatar || '', deleted: true }
            this._friends.push(f)
            this._dir[f.id] = f
          }
        })
        const gamePlayers = (game.players || []).map(p => player(this._dir[p.friendId], p.amount))
        const rounds = this.serverRoundsToLocal(game.rounds || [])
        const roundsMode = rounds.length > 0
        const roundFriends = roundsMode
          ? this.friendListOfRound(rounds[rounds.length - 1])
          : gamePlayers.map(p => this.friendOf(p.friendId))
        this.setData(Object.assign(fmt.splitPlayedAt(game.playedAt), {
          location: game.location || '', remark: game.remark || '',
          myAbs: roundsMode ? '' : String(Math.abs(game.myAmount)),
          mySign: roundsMode ? 1 : (game.myAmount < 0 ? -1 : 1),
          scoreSessionId: game.scoreSessionId || 0,
          players: roundsMode ? gamePlayers.map(p => Object.assign({}, p, { abs: '', sign: 1 })) : gamePlayers,
          mode: roundsMode ? 'rounds' : 'total',
          rounds,
          roundFriends,
          editingRoundIndex: -1,
          viewRoundTotals: false
        }))
      } else {
        this.setData({
          players: [], rounds: [], roundFriends: [],
          mode: 'total', editingRoundIndex: -1, viewRoundTotals: false
        })
      }
      const last = this._last
      const canRepeat = !id && last.length > 0 && last.length <= MAX_PLAYERS &&
        last.every((key, i) => last.indexOf(key) === i && (this._friends || []).some(f => f.id === key))
      this.setData({ canRepeat, loading: false })
      this.rebuildChips()
      this.rebuildRoundChips()
      if (this.data.mode === 'rounds') this.refreshRoundState(false)
    } catch (err) {
      this.setData({ loading: false, error: err.message || '加载失败' })
    }
  },

  // 麻友结构：兼容已删除/被计分局带入的麻友
  friendOf(friendId) {
    const fid = Number(friendId) || 0
    if (!fid) return { friendId: 0, name: '我', isMe: true, avatar: '', avatarUrl: '', avatarText: '', avatarBg: '' }
    const f = this._dir && this._dir[fid]
    if (!f) return { friendId: fid, name: '麻友', deleted: true, avatar: '', avatarUrl: '', avatarText: '麻', avatarBg: '' }
    const p = player(f)
    return {
      friendId: p.friendId, name: p.name, deleted: p.deleted, avatar: p.avatar,
      avatarUrl: p.avatarUrl, avatarText: p.avatarText, avatarBg: p.avatarBg
    }
  },

  friendListOfRound(round) {
    return ((round && round.items) || [])
      .filter(it => it.friendId !== 0)
      .map(it => this.friendOf(it.friendId))
  },

  // 服务端小局明细 → 本地结构（每轮只保存本轮参与者：本人在前，其余按服务端顺序）
  serverRoundsToLocal(serverRounds) {
    const list = Array.isArray(serverRounds) ? serverRounds.slice() : []
    list.sort((a, b) => (Number(a.roundNo) || 0) - (Number(b.roundNo) || 0))
    return list.map(r => ({
      key: ++roundSeq,
      items: (r.items || []).map(it => ({ friendId: Number(it.friendId), amount: centsOf(it.amount) }))
    }))
  },

  defaultRoundFriends() {
    if (this.data.players.length) return this.data.players.map(p => this.friendOf(p.friendId))
    if (this.data.roundFriends.length && !this.data.rounds.length) return this.data.roundFriends.slice()
    return (this._last || [])
      .filter(id => this._dir && this._dir[id])
      .map(id => this.friendOf(id))
  },

  rebuildChips() {
    const query = String(this.data.search || '').trim().toLowerCase()
    const chipList = (this._friends || []).filter(f => String(f.name || '').toLowerCase().includes(query))
      .map(f => Object.assign(player(f), { selected: this.data.players.some(p => p.friendId === f.id) }))
    this.setData({ chipList, searchable: (this._friends || []).length > 8 })
    this.refreshHint()
  },

  rebuildRoundChips() {
    const list = this._friends || []
    const query = String(this.data.roundSearch || '').trim().toLowerCase()
    const selected = {}
    ;(this.data.roundFriends || []).forEach(p => { selected[p.friendId] = true })
    const roundChipList = list.filter(f => String(f.name || '').toLowerCase().includes(query))
      .map(f => Object.assign(player(f), { selected: !!selected[f.id] }))
    this.setData({ roundChipList, roundSearchable: list.length > 8 })
  },

  setPlayers(picked) {
    this.setData({ players: picked })
    this.rebuildChips()
  },

  onSearch(e) {
    this.setData({ search: e.detail.value })
    this.rebuildChips()
  },

  repeatPlayers() {
    if (this.data.mode !== 'total' || !this.data.canRepeat || this.data.players.length) return
    this.setData({ search: '' })
    this.setPlayers(this._last.map(id => player(this._dir[id])))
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

  // ---------- 模式切换：本场结果 / 逐小局记录 ----------
  setMode(e) {
    const mode = String(e.currentTarget.dataset.mode || '')
    if (this.data.saving || this.data.loading) return
    if (mode !== 'total' && mode !== 'rounds') return
    if (mode === this.data.mode) return
    if (mode === 'total') {
      if (this.data.rounds.length) return wx.showToast({ title: '已有小局，不能切回本场结果', icon: 'none' })
      this.applyMode('total')
      return
    }
    const hasTotal = this.data.myAbs !== '' || this.data.players.some(p => p.abs !== '')
    if (!hasTotal) {
      this.applyMode('rounds')
      return
    }
    wx.showModal({
      title: '切换为逐小局记录？',
      content: '本场结果里填写的金额不会带入，每轮可单独调整麻友，保存时会按各小局累计写入本场总输赢。',
      confirmText: '切换',
      success: res => { if (res.confirm) this.applyMode('rounds') }
    })
  },

  applyMode(mode) {
    const oldPlayers = this.data.players.map(p => Object.assign({}, p, { abs: '', sign: 1 }))
    if (mode === 'rounds') {
      const roundFriends = this.data.players.length
        ? this.data.players.map(p => this.friendOf(p.friendId))
        : this.defaultRoundFriends()
      this.setData({
        mode: 'rounds', players: oldPlayers, myAbs: '', mySign: 1, draw: false,
        hint: { cls: 'idle', text: '' }, suggestion: null,
        rounds: [], roundViews: [], roundTotals: [], totalHint: { cls: 'idle', text: '' },
        roundFriends, roundInputs: [], roundDraft: false,
        roundHint: { cls: 'idle', text: '' }, roundSuggestion: null,
        editingRoundIndex: -1, viewRoundTotals: false
      })
      this.rebuildChips()
      this.rebuildRoundChips()
      this.refreshRoundState(false)
      return
    }
    const players = this.data.players.length
      ? oldPlayers
      : (this.data.roundFriends || []).map(p => Object.assign({}, this.friendOf(p.friendId), { abs: '', sign: 1 }))
    this.setData({
      mode: 'total', players, editingRoundIndex: -1, viewRoundTotals: false,
      rounds: [], roundViews: [], roundTotals: [], roundInputs: [],
      roundFriends: [], roundChipList: [],
      roundDraft: false, roundHint: { cls: 'idle', text: '' }, roundSuggestion: null,
      totalHint: { cls: 'idle', text: '' }
    })
    this.rebuildChips()
    this.refreshHint()
  },

  // ---------- 逐小局记录 ----------
  refreshRoundState(keepDraft, values) {
    const rounds = this.data.rounds || []
    const roundFriends = this.data.roundFriends || []
    const prev = keepDraft ? (this.data.roundInputs || []) : null

    // 已记录小局的累计与胜负统计
    const totals = { 0: 0 }
    const stats = {}
    const seen = {}
    rounds.forEach(r => r.items.forEach(it => {
      seen[it.friendId] = true
      totals[it.friendId] = (totals[it.friendId] || 0) + it.amount
      const st = stats[it.friendId] || (stats[it.friendId] = { win: 0, lose: 0 })
      if (it.amount > 0) st.win += 1
      else if (it.amount < 0) st.lose += 1
    }))
    // 累计视图按麻友列表顺序稳定展示（本人最前），编辑轮次时不跳序
    const order = [0]
    ;(this._friends || []).forEach(f => { if (seen[f.id] && f.id !== 0) order.push(f.id) })
    Object.keys(seen).forEach(key => {
      const fid = Number(key)
      if (order.indexOf(fid) < 0) order.push(fid)
    })

    // 本轮录入行：我 + 本轮选中的麻友
    const rows = [{ friendId: 0, isMe: true }].concat(
      roundFriends.map(f => ({ friendId: f.friendId, isMe: false, friend: f }))
    )
    const roundInputs = rows.map(row => {
      let abs = ''
      let sign = 1
      if (values && Object.prototype.hasOwnProperty.call(values, row.friendId)) {
        const cents = Number(values[row.friendId]) || 0
        abs = String(Math.abs(cents) / 100)
        sign = cents < 0 ? -1 : 1
      } else if (prev) {
        const old = prev.find(it => it.friendId === row.friendId)
        if (old) { abs = old.abs; sign = old.sign }
      }
      const subtotal = totals[row.friendId] || 0
      const v = row.isMe ? this.friendOf(0) : (row.friend || this.friendOf(row.friendId))
      return {
        friendId: row.friendId,
        name: row.isMe ? '我' : (v.name || '麻友'),
        isMe: row.isMe,
        avatarUrl: v.avatarUrl || '',
        avatarText: v.avatarText || '',
        avatarBg: v.avatarBg || '',
        abs, sign,
        subtotal,
        subtotalText: fmt.signed(subtotal / 100),
        subtotalTone: fmt.tone(subtotal / 100)
      }
    })

    // 本场累计：按已记录轮次的参与者并集
    const roundTotals = order.map(fid => {
      const cents = totals[fid] || 0
      const v = this.friendOf(fid)
      const st = stats[fid] || { win: 0, lose: 0 }
      const decided = st.win + st.lose
      const statsText = rounds.length
        ? st.win + '胜 ' + st.lose + '负 · 胜率 ' + (decided ? Math.round((st.win / decided) * 100) + '%' : '—')
        : '暂无对局'
      return {
        friendId: fid,
        name: v.name,
        isMe: fid === 0,
        avatarUrl: v.avatarUrl || '',
        avatarText: v.avatarText || '',
        avatarBg: v.avatarBg || '',
        amount: cents,
        totalText: fmt.signed(cents / 100),
        totalTone: fmt.tone(cents / 100),
        statsText
      }
    })

    const editingRoundIndex = this.data.editingRoundIndex
    const roundViews = rounds.map((r, index) => ({
      key: r.key,
      index,
      roundNo: index + 1,
      isEditing: editingRoundIndex === index,
      items: r.items.map(it => {
        const v = this.friendOf(it.friendId)
        return {
          friendId: it.friendId,
          name: v.name,
          isMe: it.friendId === 0,
          amount: it.amount,
          amountText: fmt.signed(it.amount / 100),
          tone: fmt.tone(it.amount / 100)
        }
      })
    })).reverse()

    const totalHint = rounds.length
      ? money.checkTotal(roundTotals.map(t => t.amount / 100))
      : { cls: 'idle', text: '' }

    this.setData({ roundTotals, roundViews, totalHint })
    this.setRoundInputs(roundInputs)
  },

  setRoundInputs(inputs) {
    const invalid = inputs.some(it => it.abs && !validAbs(it.abs))
    const draft = inputs.some(it => it.abs !== '')
    let roundHint = { cls: 'idle', text: '' }
    let roundSuggestion = null
    if (invalid) {
      roundHint = { cls: 'warn', text: '请检查金额，最多两位小数' }
    } else if (draft) {
      const sum = inputs.reduce((n, it) => n + it.sign * money.cents(it.abs || 0), 0)
      roundHint = {
        cls: sum === 0 ? 'ok' : 'warn',
        text: '本轮合计 ' + fmt.signed(sum / 100) + (sum ? '，未平账也可记录' : '，已平账')
      }
      const fill = sum ? money.remainder(inputs) : null
      if (fill && fill.abs.length <= 9 && Number(fill.abs) <= MAX_ABS) roundSuggestion = fill
    }
    this.setData({ roundInputs: inputs, roundDraft: draft, roundHint, roundSuggestion })
  },

  toggleRoundTotals() {
    if (this.data.editingRoundIndex >= 0) return
    this.setData({ viewRoundTotals: !this.data.viewRoundTotals })
  },

  onRoundSearch(e) {
    this.setData({ roundSearch: e.detail.value })
    this.rebuildRoundChips()
  },

  toggleRoundFriend(e) {
    if (this.data.saving || this.data.mode !== 'rounds') return
    const id = Number(e.currentTarget.dataset.id)
    const list = (this.data.roundFriends || []).slice()
    const idx = list.findIndex(p => p.friendId === id)
    if (idx >= 0) {
      if (list.length <= 1) return wx.showToast({ title: '每轮至少保留 1 位麻友', icon: 'none' })
      list.splice(idx, 1)
    } else {
      if (list.length >= MAX_PLAYERS) return wx.showToast({ title: '每轮最多 3 位麻友', icon: 'none' })
      if (!this._dir || !this._dir[id]) return
      list.push(this.friendOf(id))
    }
    this.setData({ roundFriends: list, roundSearch: '' })
    this.rebuildRoundChips()
    this.refreshRoundState(true)
  },

  onRoundInput(e) {
    const idx = Number(e.currentTarget.dataset.idx)
    const inputs = this.data.roundInputs.slice()
    if (!inputs[idx]) return ''
    const value = sanitizeAbs(e.detail && e.detail.value)
    inputs[idx] = Object.assign({}, inputs[idx], { abs: value })
    this.setRoundInputs(inputs)
    return value
  },

  toggleRoundSign(e) {
    if (this.data.saving) return
    const idx = Number(e.currentTarget.dataset.idx)
    const inputs = this.data.roundInputs.slice()
    if (!inputs[idx]) return
    const sign = Number(e.currentTarget.dataset.sign) || -inputs[idx].sign
    inputs[idx] = Object.assign({}, inputs[idx], { sign })
    this.setRoundInputs(inputs)
  },

  fillRoundLast() {
    const fill = this.data.roundSuggestion
    if (!fill || this.data.saving) return
    const inputs = this.data.roundInputs.slice()
    inputs[fill.index] = Object.assign({}, inputs[fill.index], { abs: fill.abs, sign: fill.sign })
    this.setRoundInputs(inputs)
  },

  clearRoundInputs() {
    const inputs = this.data.roundInputs.map(it => Object.assign({}, it, { abs: '', sign: 1 }))
    this.setRoundInputs(inputs)
  },

  parseRoundInputs() {
    const inputs = this.data.roundInputs || []
    if (!inputs.length) return null
    const items = []
    let any = false
    for (const it of inputs) {
      const raw = String(it.abs || '').trim()
      let val = 0
      if (raw !== '') {
        if (!money.valid(raw)) {
          wx.showToast({ title: it.name + ' 的金额最多两位小数', icon: 'none' })
          return null
        }
        val = Number(raw)
        if (val > MAX_ABS) {
          wx.showToast({ title: it.name + ' 的金额太大了', icon: 'none' })
          return null
        }
        if (val > 0) any = true
      }
      items.push({ friendId: it.friendId, amount: it.sign * money.cents(val) })
    }
    if (!any) {
      wx.showToast({ title: '请填写至少一位的输赢金额', icon: 'none' })
      return null
    }
    return items
  },

  submitRoundLocal() {
    if (this.data.saving) return
    if (!this.data.roundFriends.length) return wx.showToast({ title: '先为本轮选择至少 1 位麻友', icon: 'none' })
    const items = this.parseRoundInputs()
    if (!items) return
    const { editingRoundIndex } = this.data
    const rounds = this.data.rounds.slice()
    if (editingRoundIndex >= 0 && rounds[editingRoundIndex]) {
      const no = editingRoundIndex + 1
      rounds[editingRoundIndex] = { key: rounds[editingRoundIndex].key, items }
      // 下一次新增轮次仍默认沿用最新一轮的麻友
      const roundFriends = this.friendListOfRound(rounds[rounds.length - 1])
      this.setData({ rounds, editingRoundIndex: -1, viewRoundTotals: false, roundFriends })
      this.rebuildRoundChips()
      this.refreshRoundState(false)
      wx.showToast({ title: '已修改第 ' + no + ' 轮', icon: 'success' })
      return
    }
    rounds.push({ key: ++roundSeq, items })
    const no = rounds.length
    this.setData({ rounds, viewRoundTotals: false })
    this.refreshRoundState(false)
    wx.showToast({ title: '已记录第 ' + no + ' 轮', icon: 'success' })
  },

  editRound(e) {
    if (this.data.saving) return
    if (this.data.roundDraft) return wx.showToast({ title: '请先记录本轮或清空输入', icon: 'none' })
    const index = Number(e.currentTarget.dataset.index)
    const round = this.data.rounds[index]
    if (!round) return
    const values = {}
    round.items.forEach(it => { values[it.friendId] = it.amount })
    const roundFriends = round.items.filter(it => it.friendId !== 0).map(it => this.friendOf(it.friendId))
    this.setData({ editingRoundIndex: index, viewRoundTotals: false, roundFriends })
    this.rebuildRoundChips()
    this.refreshRoundState(false, values)
    if (wx.pageScrollTo) wx.pageScrollTo({ scrollTop: 0, duration: 200 })
  },

  cancelEditRound() {
    const rounds = this.data.rounds || []
    const roundFriends = rounds.length
      ? this.friendListOfRound(rounds[rounds.length - 1])
      : (this.data.roundFriends || [])
    this.setData({ editingRoundIndex: -1, viewRoundTotals: false, roundFriends })
    this.rebuildRoundChips()
    this.refreshRoundState(false)
  },

  deleteRound(e) {
    if (this.data.saving) return
    if (this.data.editingRoundIndex >= 0) return wx.showToast({ title: '请先保存或取消本轮修改', icon: 'none' })
    if (this.data.roundDraft) return wx.showToast({ title: '请先记录本轮或清空输入', icon: 'none' })
    const index = Number(e.currentTarget.dataset.index)
    if (!this.data.rounds[index]) return
    const no = index + 1
    wx.showModal({
      title: '删除第 ' + no + ' 轮？',
      content: '删除后本场累计和小局编号会重新计算，保存本场后生效。',
      confirmText: '删除',
      confirmColor: '#C4453B',
      success: res => {
        if (!res.confirm) return
        const rounds = this.data.rounds.slice()
        if (!rounds[index]) return
        rounds.splice(index, 1)
        // 下一轮默认沿用剩余的最后一场麻友
        const roundFriends = rounds.length
          ? this.friendListOfRound(rounds[rounds.length - 1])
          : (this.data.roundFriends || [])
        this.setData({ rounds, roundFriends, viewRoundTotals: rounds.length ? this.data.viewRoundTotals : false })
        this.rebuildRoundChips()
        this.refreshRoundState(false)
        wx.showToast({ title: '已删除第 ' + no + ' 轮', icon: 'none' })
      }
    })
  },

  toggleFriend(e) {
    if (this.data.saving) return
    if (this.data.mode !== 'total') return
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
    this.setData({ search: '' })
    this.setPlayers(picked)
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
    if (!d.scoreSessionId) {
      if (d.mode === 'rounds') {
        if (d.editingRoundIndex >= 0) return wx.showToast({ title: '请先保存或取消本轮修改', icon: 'none' })
        if (d.roundDraft) return wx.showToast({ title: '请先记录本轮或清空输入', icon: 'none' })
        if (!d.rounds.length) return wx.showToast({ title: '请先记录至少一轮小局', icon: 'none' })
        payload.rounds = d.rounds.map(r => ({
          items: r.items.map(it => ({ friendId: it.friendId, amount: yuanOf(it.amount) }))
        }))
      } else if (d.players.length <= MAX_PLAYERS) {
        if (d.myAbs === '') return wx.showToast({ title: '请填我的输赢，平局填 0', icon: 'none' })
        if (!money.valid(d.myAbs) || d.players.some(p => p.abs !== '' && !money.valid(p.abs))) {
          return wx.showToast({ title: '请检查金额，最多两位小数', icon: 'none' })
        }
        if (!d.players.length) return wx.showToast({ title: '至少选 1 位麻友', icon: 'none' })
        payload.myAmount = d.mySign * Number(d.myAbs)
        payload.players = d.players.map(p => ({ friendId: p.friendId, amount: p.abs === '' ? null : p.sign * Number(p.abs) }))
      }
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
    if (this.data.saving) return
    const search = this.data.mode === 'rounds' ? this.data.roundSearch : this.data.search
    this.setData({ sheetShow: true, sheetName: String(search || '').trim(), sheetAvatar: '🐼' })
  },
  closeFriendSheet() {
    if (!this.data.savingFriend) this.setData({ sheetShow: false })
  },
  noop() {},
  onSheetName(e) { this.setData({ sheetName: e.detail.value }) },
  pickEmoji(e) { this.setData({ sheetAvatar: e.currentTarget.dataset.v }) },
  async saveFriend() {
    if (this.data.savingFriend) return
    const roundsMode = this.data.mode === 'rounds'
    const count = roundsMode ? (this.data.roundFriends || []).length : this.data.players.length
    if (count >= MAX_PLAYERS) return wx.showToast({ title: '最多选 3 位麻友', icon: 'none' })
    const name = this.data.sheetName.trim()
    if (!name || fmt.charLen(name) > 20) return wx.showToast({ title: '昵称需 1~20 个字符', icon: 'none' })
    this.setData({ savingFriend: true })
    try {
      const f = await api.post('/friends', { name, avatar: this.data.sheetAvatar })
      if (!this._friends) this._friends = []
      if (!this._dir) this._dir = {}
      this._friends.push(f)
      this._dir[f.id] = f
      if (roundsMode) {
        const roundFriends = (this.data.roundFriends || []).concat(this.friendOf(f.id))
        this.setData({ roundFriends, roundSearch: '', sheetShow: false })
        this.rebuildRoundChips()
        this.refreshRoundState(true)
      } else {
        this.setData({ players: this.data.players.concat(player(f)), search: '', sheetShow: false })
        this.rebuildChips()
      }
    } catch (err) {
      wx.showToast({ title: err.message || '添加失败', icon: 'none' })
    } finally {
      this.setData({ savingFriend: false })
    }
  }
})
