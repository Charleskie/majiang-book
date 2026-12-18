const api = require('../../utils/api')
const fmt = require('../../utils/format')
const share = require('../../utils/share')
const avatarUtil = require('../../utils/avatar')

const EMOJI = ['🐯', '🌸', '🎩', '🐱', '🐼', '🦊', '🐰', '🐸']

function avatarFields(avatar, fallback) {
  const a = avatarUtil.avatarOf(avatar, fallback || '🐼')
  return {
    avatarUrl: a.avatarUrl,
    avatarText: a.avatarText || fallback || '🐼',
    avatarBg: a.avatarBg
  }
}

function timeShort(iso) {
  const v = String(iso || '')
  if (v.length < 16) return v
  return v.slice(5, 10) + ' ' + v.slice(11, 16)
}

function actionText(r) {
  if (r.action === 'add_round') return '新增一轮'
  if (r.action === 'update_round') return r.roundNo ? '修改第' + r.roundNo + '轮' : '修改一轮'
  if (r.action === 'delete_round') return r.roundNo ? '删除第' + r.roundNo + '轮' : '删除一轮'
  return '修改'
}

function decReq(r, byId) {
  const items = (r.items || []).map(it => {
    const m = byId[it.memberId] || {}
    return {
      memberId: it.memberId,
      name: m.name || '成员',
      amountText: fmt.signed(it.amount),
      tone: fmt.tone(it.amount)
    }
  })
  const approvals = (r.approvals || []).map(a => ({
    userId: a.userId,
    name: a.name,
    status: a.status,
    statusText: a.status === 'approved' ? '已同意' : a.status === 'rejected' ? '已拒绝' : '待同意'
  }))
  const pendingNames = approvals.filter(a => a.status === 'pending').map(a => a.name)
  return {
    id: r.id,
    action: r.action,
    roundId: r.roundId || 0,
    roundNo: r.roundNo || 0,
    title: (r.requestedByName || '麻友') + ' 申请' + actionText(r),
    items,
    approvals,
    status: r.status,
    statusText:
      r.status === 'approved' ? '已通过' : r.status === 'rejected' ? '已驳回' : r.status === 'cancelled' ? '已撤销' : '待同意',
    timeText: timeShort(r.decidedAt || r.createdAt),
    canRespond: r.status === 'pending' && r.myApproval === 'pending',
    canCancel: !!r.canCancel,
    waitText: r.status === 'pending' && pendingNames.length ? '待 ' + pendingNames.join('、') + ' 同意' : ''
  }
}

function buildInputs(members, values) {
  return (members || []).map(m => {
    const v = values && Object.prototype.hasOwnProperty.call(values, m.id) ? Number(values[m.id]) || 0 : null
    return {
      memberId: m.id,
      name: m.name,
      avatarUrl: m.avatarUrl,
      avatarText: m.avatarText,
      avatarBg: m.avatarBg,
      abs: v == null ? '' : String(Math.abs(v)),
      sign: v != null && v < 0 ? -1 : 1
    }
  })
}

function myNickname() {
  const app = getApp()
  const u = (app && app.globalData && app.globalData.user) || {}
  const n = String(u.nickname || '').trim()
  return n && n !== '微信用户' ? n : ''
}

function confirmModal(opts) {
  return new Promise(resolve => {
    wx.showModal({
      title: opts.title || '提示',
      content: opts.content || '',
      confirmText: opts.confirmText || '确定',
      confirmColor: opts.confirmColor || '#0E6B45',
      success: res => resolve(!!(res && res.confirm)),
      fail: () => resolve(false)
    })
  })
}

Page({
  onShareAppMessage: share.onShareAppMessage,

  data: {
    id: 0,
    loading: true,
    error: '',
    title: '',
    status: 'open',
    isOwner: false,
    members: [],
    rounds: [],
    pendingRequests: [],
    recentRequests: [],
    pendingEdit: false,
    canAddLocal: false,
    inputs: [],
    editingRoundId: 0,
    editingRoundNo: 0,
    sumText: '',
    sumCls: 'idle',
    submitLabel: '',
    saving: false,
    invite: {
      show: false,
      loading: false,
      error: '',
      token: '',
      path: '',
      shareTitle: '',
      qrUrl: '',
      qrLoading: false,
      qrError: ''
    },
    sheetShow: false,
    sheetName: '',
    sheetAvatar: '🐼',
    emojiList: EMOJI,
    savingFriend: false
  },

  onLoad(query) {
    const id = Number((query && query.id) || 0)
    this._autoInvite = String((query && query.invite) || '') === '1'
    this.setData({ id })
  },

  onShow() {
    if (!this.data.id) {
      this.setData({ loading: false, error: '计分局不存在' })
      return
    }
    return this.load(!this._loaded)
  },

  async onPullDownRefresh() {
    await this.load(false)
    if (wx.stopPullDownRefresh) wx.stopPullDownRefresh()
  },

  async load(first) {
    this.setData({ loading: first && !this._loaded, error: '' })
    try {
      await getApp().ensureLogin()
      const s = await api.get('/score-sessions/' + this.data.id)
      this.applySession(s)
      this._loaded = true
      if (first && this._autoInvite) {
        this._autoInvite = false
        if (this.data.status === 'open') this.openInvite()
      }
    } catch (err) {
      this.setData({ loading: false, error: err.message || '加载失败' })
    }
  },

  applySession(s) {
    const session = s || {}
    const rawRounds = session.rounds || []
    // 个人战绩：按本局已记录的轮次统计赢/输次数与胜率（金额为 0 的轮次不计入胜率分母）
    const statMap = {}
    rawRounds.forEach(r => {
      (r.items || []).forEach(it => {
        const st = statMap[it.memberId] || (statMap[it.memberId] = { win: 0, lose: 0 })
        if (it.amount > 0) st.win += 1
        else if (it.amount < 0) st.lose += 1
      })
    })
    const members = (session.members || []).map(m => {
      const af = avatarFields(m.avatar, '🐼')
      const st = statMap[m.id] || { win: 0, lose: 0 }
      const decided = st.win + st.lose
      let statsText = '暂无对局'
      if (rawRounds.length) {
        statsText = st.win + '胜 ' + st.lose + '负 · 胜率 ' + (decided ? Math.round((st.win / decided) * 100) + '%' : '—')
      }
      return {
        id: m.id,
        role: m.role,
        userId: m.userId || null,
        friendId: m.friendId || null,
        name: m.name,
        total: m.total,
        totalText: fmt.signed(m.total),
        totalTone: fmt.tone(m.total),
        statsText,
        isMe: !!m.isMe,
        avatarUrl: af.avatarUrl,
        avatarText: af.avatarText,
        avatarBg: af.avatarBg
      }
    })
    const byId = {}
    members.forEach(m => { byId[m.id] = m })

    // 记录按时间倒序展示：最新一轮排在最前面
    const rounds = rawRounds
      .map(r => ({
        id: r.id,
        roundNo: r.roundNo,
        items: (r.items || []).map(it => {
          const m = byId[it.memberId] || {}
          return {
            memberId: it.memberId,
            name: m.name || '成员',
            amount: it.amount,
            amountText: fmt.signed(it.amount),
            tone: fmt.tone(it.amount)
          }
        })
      }))
      .sort((a, b) => (b.roundNo - a.roundNo) || (b.id - a.id))

    const pendingRequests = (session.pendingRequests || []).map(r => decReq(r, byId))
    const recentRequests = (session.recentRequests || []).map(r => decReq(r, byId))
    const status = session.status || 'open'
    const navTitle = String(session.title || '').trim()
    if (wx.setNavigationBarTitle) wx.setNavigationBarTitle({ title: navTitle || '计分' })

    this.setData({
      loading: false,
      error: '',
      title: session.title || '',
      status,
      isOwner: !!session.isOwner,
      members,
      rounds,
      pendingRequests,
      recentRequests,
      pendingEdit: status === 'saved' && pendingRequests.length > 0,
      canAddLocal: !!session.isOwner && status === 'open' && rounds.length === 0,
      editingRoundId: 0,
      editingRoundNo: 0
    })
    this.setInputs(buildInputs(members, null))
    this.updateSubmitLabel()
  },

  setInputs(inputs) {
    let sum = 0
    let has = false
    inputs.forEach(it => {
      const v = parseFloat(it.abs)
      if (!isNaN(v) && v !== 0) {
        has = true
        sum += it.sign * v
      }
    })
    let sumText = ''
    let sumCls = 'idle'
    if (has) {
      const balanced = Math.abs(sum) < 0.005
      sumText = '本轮合计 ' + fmt.signed(sum) + (balanced ? '，收支平衡' : '，未平账（可直接保存）')
      sumCls = balanced ? 'ok' : 'warn'
    }
    this.setData({ inputs, sumText, sumCls })
  },

  updateSubmitLabel() {
    const d = this.data
    let label = ''
    if (d.status === 'saved') {
      if (d.pendingEdit) label = '等待麻友同意中…'
      else if (d.editingRoundId) label = '申请修改第 ' + d.editingRoundNo + ' 轮'
      else label = '申请新增一轮'
    } else if (d.editingRoundId) {
      label = '保存第 ' + d.editingRoundNo + ' 轮修改'
    } else {
      label = '记为第 ' + (d.rounds.length + 1) + ' 轮'
    }
    this.setData({ submitLabel: label })
  },

  retry() {
    this.load(!this._loaded)
  },

  onAbsInput(e) {
    const idx = Number(e.currentTarget.dataset.idx)
    const inputs = this.data.inputs.slice()
    if (!inputs[idx]) return ''
    let v = String((e.detail && e.detail.value) || '')
    v = v.replace(/[^\d.]/g, '')
    const dot = v.indexOf('.')
    if (dot >= 0) v = v.slice(0, dot + 1) + v.slice(dot + 1).replace(/\./g, '').slice(0, 2)
    v = v.slice(0, 9)
    inputs[idx] = Object.assign({}, inputs[idx], { abs: v })
    this.setInputs(inputs)
    return v
  },

  toggleSign(e) {
    const idx = Number(e.currentTarget.dataset.idx)
    const inputs = this.data.inputs.slice()
    if (!inputs[idx]) return
    inputs[idx] = Object.assign({}, inputs[idx], { sign: inputs[idx].sign < 0 ? 1 : -1 })
    this.setInputs(inputs)
  },

  parseInputs() {
    const inputs = this.data.inputs || []
    if (!inputs.length) {
      wx.showToast({ title: '本局还没有参与者', icon: 'none' })
      return null
    }
    const items = []
    let any = false
    for (let i = 0; i < inputs.length; i += 1) {
      const raw = String(inputs[i].abs || '').trim()
      let val = 0
      if (raw !== '' && raw !== '.') {
        if (!/^\d+(\.\d{1,2})?$/.test(raw)) {
          wx.showToast({ title: inputs[i].name + ' 的金额最多两位小数', icon: 'none' })
          return null
        }
        val = Number(raw)
        if (val > 9999999) {
          wx.showToast({ title: inputs[i].name + ' 的金额太大了', icon: 'none' })
          return null
        }
        if (val > 0) any = true
      }
      items.push({ memberId: inputs[i].memberId, amount: Number((inputs[i].sign * val).toFixed(2)) })
    }
    if (!any) {
      wx.showToast({ title: '请填写至少一位的输赢金额', icon: 'none' })
      return null
    }
    return items
  },

  async submitRound() {
    if (this.data.saving) return
    if (this.data.status === 'saved' && this.data.pendingEdit) {
      wx.showToast({ title: '已有待同意的申请，先处理或撤销', icon: 'none' })
      return
    }
    const items = this.parseInputs()
    if (!items) return
    const id = this.data.id
    const savedMode = this.data.status === 'saved'
    const editingRoundId = this.data.editingRoundId
    const editingRoundNo = this.data.editingRoundNo
    const nextNo = this.data.rounds.length + 1
    this.setData({ saving: true })
    try {
      if (!savedMode) {
        let s
        if (editingRoundId) {
          s = await api.put('/score-sessions/' + id + '/rounds/' + editingRoundId, { items })
        } else {
          s = await api.post('/score-sessions/' + id + '/rounds', { items })
        }
        this.applySession(s)
        this.setData({ saving: false })
        wx.showToast({ title: editingRoundId ? '已保存第 ' + editingRoundNo + ' 轮修改' : '已记录第 ' + nextNo + ' 轮', icon: 'success' })
        return
      }
      const body = { action: editingRoundId ? 'update_round' : 'add_round', items }
      if (editingRoundId) body.roundId = editingRoundId
      const s = await api.post('/score-sessions/' + id + '/edit-requests', body)
      this.applySession(s)
      this.setData({ saving: false })
      const pending = (s && s.pendingRequests && s.pendingRequests.length) || 0
      wx.showToast({ title: pending ? '已提交申请，等待麻友同意' : '修改已生效', icon: 'success' })
    } catch (err) {
      this.setData({ saving: false })
      wx.showToast({ title: err.message || '操作失败', icon: 'none' })
    }
  },

  editRound(e) {
    const rid = Number(e.currentTarget.dataset.id)
    const round = (this.data.rounds || []).find(r => r.id === rid)
    if (!round) return
    if (this.data.status === 'saved' && this.data.pendingEdit) {
      wx.showToast({ title: '已有待同意的申请，先处理或撤销', icon: 'none' })
      return
    }
    const values = {}
    round.items.forEach(it => { values[it.memberId] = it.amount })
    this.setData({ editingRoundId: round.id, editingRoundNo: round.roundNo })
    this.setInputs(buildInputs(this.data.members, values))
    this.updateSubmitLabel()
    if (wx.pageScrollTo) wx.pageScrollTo({ scrollTop: 0, duration: 0 })
  },

  cancelEdit() {
    this.setData({ editingRoundId: 0, editingRoundNo: 0 })
    this.setInputs(buildInputs(this.data.members, null))
    this.updateSubmitLabel()
  },

  async deleteRound(e) {
    const rid = Number(e.currentTarget.dataset.id)
    const round = (this.data.rounds || []).find(r => r.id === rid)
    if (!round) return
    if (this.data.status === 'saved' && this.data.pendingEdit) {
      wx.showToast({ title: '已有待同意的申请，先处理或撤销', icon: 'none' })
      return
    }
    const id = this.data.id
    const savedMode = this.data.status === 'saved'
    const ok = await confirmModal({
      title: savedMode ? '申请删除第 ' + round.roundNo + ' 轮？' : '删除第 ' + round.roundNo + ' 轮？',
      content: savedMode ? '需要除你之外的所有在线麻友同意后才会生效，生效后战绩会自动同步。' : '删除后后面的轮次会自动重新编号，总分也会同步更新。',
      confirmText: savedMode ? '申请删除' : '删除',
      confirmColor: '#C4453B'
    })
    if (!ok) return
    try {
      let s
      if (!savedMode) {
        s = await api.del('/score-sessions/' + id + '/rounds/' + rid)
        this.applySession(s)
        wx.showToast({ title: '已删除第 ' + round.roundNo + ' 轮', icon: 'success' })
        return
      }
      s = await api.post('/score-sessions/' + id + '/edit-requests', { action: 'delete_round', roundId: rid })
      this.applySession(s)
      const pending = (s && s.pendingRequests && s.pendingRequests.length) || 0
      wx.showToast({ title: pending ? '已提交申请，等待麻友同意' : '修改已生效', icon: 'success' })
    } catch (err) {
      wx.showToast({ title: err.message || '操作失败', icon: 'none' })
    }
  },

  async saveSession() {
    if (this.data.saving) return
    const onlineCount = (this.data.members || []).filter(m => m.userId).length || 1
    const ok = await confirmModal({
      title: '保存本局？',
      content: '保存后会为 ' + onlineCount + ' 位有账号的参与者各写一条战绩。保存后的修改需要其他麻友同意才会生效。',
      confirmText: '保存'
    })
    if (!ok) return
    this.setData({ saving: true })
    try {
      const s = await api.post('/score-sessions/' + this.data.id + '/save', {})
      this.applySession(s)
      this.setData({ saving: false })
      wx.showToast({ title: '已保存，战绩已写入', icon: 'success' })
    } catch (err) {
      this.setData({ saving: false })
      wx.showToast({ title: err.message || '保存失败', icon: 'none' })
    }
  },

  async respond(e) {
    const reqId = Number(e.currentTarget.dataset.id)
    const approve = String(e.currentTarget.dataset.approve) === '1'
    if (!reqId) return
    if (!approve) {
      const ok = await confirmModal({
        title: '拒绝这条修改申请？',
        content: '拒绝后本次修改不会生效。',
        confirmText: '拒绝',
        confirmColor: '#C4453B'
      })
      if (!ok) return
    }
    try {
      const s = await api.post('/score-sessions/' + this.data.id + '/edit-requests/' + reqId + '/respond', { approve })
      this.applySession(s)
      const pending = (s && s.pendingRequests && s.pendingRequests.length) || 0
      let msg = approve ? (pending ? '已同意，等待其他麻友' : '已同意，修改已生效') : '已拒绝，本次修改不生效'
      wx.showToast({ title: msg, icon: 'success' })
    } catch (err) {
      wx.showToast({ title: err.message || '操作失败', icon: 'none' })
      this.load(false)
    }
  },

  async cancelRequest(e) {
    const reqId = Number(e.currentTarget.dataset.id)
    if (!reqId) return
    const ok = await confirmModal({ title: '撤销这条修改申请？', content: '撤销后不会生效，可以重新发起。', confirmText: '撤销' })
    if (!ok) return
    try {
      const s = await api.post('/score-sessions/' + this.data.id + '/edit-requests/' + reqId + '/cancel', {})
      this.applySession(s)
      wx.showToast({ title: '已撤销申请', icon: 'success' })
    } catch (err) {
      wx.showToast({ title: err.message || '操作失败', icon: 'none' })
    }
  },

  // ---------- 邀请麻友（转发卡片 / 小程序码 / 添加自己的麻友） ----------
  openInvite() {
    const inv = this.data.invite
    const patch = { 'invite.show': true, 'invite.error': '' }
    if (inv.token && inv.path) {
      this.setData(patch)
      return
    }
    this.setData(patch)
    this.loadInvite()
  },

  closeInvite() {
    this.setData({ 'invite.show': false })
  },

  async loadInvite() {
    if (this.data.invite.loading) return
    this.setData({ 'invite.loading': true, 'invite.error': '' })
    try {
      await getApp().ensureLogin()
      const d = await api.post('/score-sessions/' + this.data.id + '/invites', {})
      const t = String(this.data.title || '').trim()
      const name = myNickname()
      const shareTitle = (name ? '「' + name + '」' : '') + (t ? '邀你加入「' + t + '」一起计分' : '邀你一起计分')
      this.setData({
        'invite.loading': false,
        'invite.error': '',
        'invite.token': d.token,
        'invite.path': d.path,
        'invite.shareTitle': shareTitle
      })
    } catch (err) {
      this.setData({ 'invite.loading': false, 'invite.error': err.message || '生成邀请失败' })
    }
  },

  async loadQr() {
    if (this.data.invite.qrLoading) return
    this.setData({ 'invite.qrLoading': true, 'invite.qrError': '' })
    try {
      const d = await api.get('/score-sessions/' + this.data.id + '/invites/qrcode')
      this.setData({ 'invite.qrLoading': false, 'invite.qrUrl': avatarUtil.urlOf(d && d.url) })
    } catch (err) {
      this.setData({ 'invite.qrLoading': false, 'invite.qrError': err.message || '生成小程序码失败' })
    }
  },

  openAddSheet() {
    this.setData({ sheetShow: true, sheetName: '', sheetAvatar: '🐼' })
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

  async saveLocalFriend() {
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
      const friendIds = (this.data.members || []).filter(m => m.friendId).map(m => m.friendId)
      friendIds.push(f.id)
      const s = await api.put('/score-sessions/' + this.data.id + '/members', { friendIds })
      this.applySession(s)
      this.setData({ savingFriend: false, sheetShow: false })
      wx.showToast({ title: '已添加麻友', icon: 'success' })
    } catch (err) {
      this.setData({ savingFriend: false })
      wx.showToast({ title: err.message || '添加失败', icon: 'none' })
    }
  }
})
