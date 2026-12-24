const api = require('../../utils/api')
const fmt = require('../../utils/format')
const money = require('../../utils/amount')
const share = require('../../utils/share')
const subscribe = require('../../utils/subscribe')
const avatarUtil = require('../../utils/avatar')

const EMOJI = ['🐯', '🌸', '🎩', '🐱', '🐼', '🦊', '🐰', '🐸']

function avatarFields(avatar, fallback) {
  const a = avatarUtil.avatarOf(avatar, fallback || '🐼')
  return {
    avatarUrl: a.avatarUrl,
    avatarText: a.avatarText,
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
    viewTotals: false,
    draft: false,
    suggestion: null,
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
    savingFriend: false,
    share: {
      show: false,
      loading: false,
      error: '',
      path: '',
      title: '',
      expiresAt: ''
    },
    sharePreview: { title: '', metaText: '', members: [] },
    notify: {
      enabled: false,
      loading: false,
      active: false,
      remain: 0,
      items: []
    }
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
    this.loadNotify()
    return this.load(!this._loaded)
  },

  async onPullDownRefresh() {
    await this.load(false)
    if (wx.stopPullDownRefresh) wx.stopPullDownRefresh()
  },

  // 微信修改提醒：配置了订阅消息模板才显示入口；拉取失败保持原状态，不影响计分
  async loadNotify() {
    try {
      await getApp().ensureLogin()
      const n = await subscribe.fetchStatus()
      this.setData({
        'notify.enabled': n.enabled,
        'notify.items': n.items,
        'notify.remain': n.remain,
        'notify.active': n.remain > 0
      })
    } catch (err) {}
  },

  // 点击开启 / 续 1 条：必须在点击回调里同步请求授权，再上报已同意的模板
  async enableNotify() {
    const nt = this.data.notify
    if (!nt.enabled || nt.loading) return
    const res = await subscribe.requestTemplates(nt.items)
    if (!res.ok) {
      wx.showToast({ title: subscribe.failureText(res), icon: 'none' })
      return
    }
    if (!res.accepted.length) {
      wx.showToast({ title: '未开启提醒', icon: 'none' })
      return
    }
    this.setData({ 'notify.loading': true })
    try {
      const n = await subscribe.grant(res.accepted)
      this.setData({
        'notify.enabled': n.enabled,
        'notify.items': n.items,
        'notify.remain': n.remain,
        'notify.active': n.remain > 0,
        'notify.loading': false
      })
      wx.showToast({ title: '已开启提醒', icon: 'success' })
    } catch (err) {
      this.setData({ 'notify.loading': false })
      wx.showToast({ title: (err && err.message) || '开启失败', icon: 'none' })
    }
  },

  async load(first) {
    if (this.data.saving) return
    const request = this._request = (this._request || 0) + 1
    this.setData({ loading: first && !this._loaded, error: '' })
    try {
      await getApp().ensureLogin()
      const s = await api.get('/score-sessions/' + this.data.id)
      if (request !== this._request || this.data.saving) return
      this.applySession(s, true)
      this._loaded = true
      if (first && this._autoInvite) {
        this._autoInvite = false
        if (this.data.status === 'open') this.openInvite()
      }
    } catch (err) {
      if (request === this._request) this.setData({ loading: false, error: err.message || '加载失败' })
    }
  },

  applySession(s, keepDraft = false) {
    // 主动提交成功后，忽略更早发出的刷新响应。
    this._request = (this._request || 0) + 1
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
    if (wx.setNavigationBarTitle) wx.setNavigationBarTitle({ title: navTitle || '多人计分' })

    const previous = this.data
    const editing = keepDraft && rounds.find(r => r.id === previous.editingRoundId)
    const inputs = buildInputs(members, null)
    // 邀请返回或下拉刷新可能增减成员，必须按成员 ID 保留本轮输入。
    if (keepDraft && (!previous.editingRoundId || editing)) {
      inputs.forEach(item => {
        const old = previous.inputs.find(it => it.memberId === item.memberId)
        if (old) Object.assign(item, { abs: old.abs, sign: old.sign })
      })
    } else if (keepDraft && previous.editingRoundId) {
      wx.showToast({ title: '正在修改的轮次已被删除', icon: 'none' })
    }
    const draft = inputs.some(it => it.abs !== '')
    const viewTotals = keepDraft && this._loaded && previous.status === status
      ? previous.viewTotals : status === 'saved' && !draft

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
      pendingEdit: pendingRequests.length > 0,
      canAddLocal: !!session.isOwner && status === 'open' && rounds.length === 0 && members.length < 8,
      viewTotals,
      editingRoundId: editing ? editing.id : 0,
      editingRoundNo: editing ? editing.roundNo : 0
    })
    this.setInputs(inputs)
    this.updateSubmitLabel()
  },

  setInputs(inputs) {
    const draft = inputs.some(it => it.abs !== '')
    const invalid = inputs.some(it => it.abs && !money.valid(it.abs))
    const sum = invalid ? 0 : inputs.reduce((n, it) => n + it.sign * money.cents(it.abs), 0)
    const fill = sum ? money.remainder(inputs) : null
    let sumCls = 'idle'
    let sumText = ''
    if (invalid) {
      sumCls = 'warn'
      sumText = '请检查输入金额'
    } else if (draft) {
      sumCls = sum === 0 ? 'ok' : 'warn'
      sumText = '本轮合计 ' + fmt.signed(sum / 100) + (sum ? '，未平账也可记录' : '，收支平衡')
    }
    const suggestion = fill && fill.abs.length <= 9 && Number(fill.abs) <= 9999999 ? fill : null
    this.setData({ inputs, sumText, sumCls, suggestion, draft })
  },

  fillLast() {
    const fill = this.data.suggestion
    if (!fill || this.data.saving) return
    const inputs = this.data.inputs.slice()
    inputs[fill.index] = Object.assign({}, inputs[fill.index], { sign: fill.sign, abs: fill.abs })
    this.setInputs(inputs)
  },

  toggleTotals() {
    this.setData({ viewTotals: !this.data.viewTotals })
  },

  clearRound() {
    this.setInputs(buildInputs(this.data.members, null))
  },

  hasDraft() {
    if (!this.data.draft && !this.data.editingRoundId) return false
    wx.showToast({ title: this.data.editingRoundId ? '请先提交或取消修改' : '请先提交或清空本轮输入', icon: 'none' })
    this.setData({ viewTotals: false })
    if (wx.pageScrollTo) wx.pageScrollTo({ scrollTop: 0, duration: 200 })
    return true
  },

  updateSubmitLabel() {
    const d = this.data
    let label = ''
    if (d.pendingEdit) {
      label = '等待麻友同意中…'
    } else if (d.status === 'saved') {
      label = d.editingRoundId ? '申请修改第 ' + d.editingRoundNo + ' 轮' : '申请新增一轮'
    } else if (d.editingRoundId) {
      label = '申请修改第 ' + d.editingRoundNo + ' 轮'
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
    if (this.data.saving) return
    const idx = Number(e.currentTarget.dataset.idx)
    const inputs = this.data.inputs.slice()
    if (!inputs[idx]) return
    const sign = Number(e.currentTarget.dataset.sign) || -inputs[idx].sign
    inputs[idx] = Object.assign({}, inputs[idx], { sign })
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
      if (raw !== '') {
        if (!money.valid(raw)) {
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
    if (this.data.pendingEdit) {
      wx.showToast({ title: '已有待同意的申请，先处理或撤销', icon: 'none' })
      return
    }
    if (this.data.members.length < 2) return wx.showToast({ title: '请先邀请麻友加入', icon: 'none' })
    const items = this.parseInputs()
    if (!items) return
    const id = this.data.id
    const savedMode = this.data.status === 'saved'
    const editingRoundId = this.data.editingRoundId
    const nextNo = this.data.rounds.length + 1
    this.setData({ saving: true })
    try {
      // 计分中新增一轮直接记录；修改任何已记录的轮次（计分中/已保存）都走修改申请
      if (!savedMode && !editingRoundId) {
        const s = await api.post('/score-sessions/' + id + '/rounds', { items })
        this.applySession(s)
        this.setData({ saving: false })
        wx.showToast({ title: '已记录第 ' + nextNo + ' 轮', icon: 'success' })
        return
      }
      const body = { action: editingRoundId ? 'update_round' : 'add_round', items }
      if (editingRoundId) body.roundId = editingRoundId
      const s = await api.post('/score-sessions/' + id + '/edit-requests', body)
      this.applySession(s)
      this.setData({ saving: false })
      const pending = (s && s.pendingRequests && s.pendingRequests.length) || 0
      let title = '已提交申请，等待麻友同意'
      if (!pending) title = editingRoundId ? '修改已生效' : '已新增一轮'
      wx.showToast({ title, icon: 'success' })
    } catch (err) {
      this.setData({ saving: false })
      wx.showToast({ title: err.message || '操作失败', icon: 'none' })
    }
  },

  editRound(e) {
    const rid = Number(e.currentTarget.dataset.id)
    const round = (this.data.rounds || []).find(r => r.id === rid)
    if (!round) return
    if (this.data.pendingEdit) {
      wx.showToast({ title: '已有待同意的申请，先处理或撤销', icon: 'none' })
      return
    }
    if (this.data.saving || this.hasDraft()) return
    const values = {}
    round.items.forEach(it => { values[it.memberId] = it.amount })
    this.setData({ editingRoundId: round.id, editingRoundNo: round.roundNo, viewTotals: false })
    this.setInputs(buildInputs(this.data.members, values))
    this.updateSubmitLabel()
    if (wx.pageScrollTo) wx.pageScrollTo({ scrollTop: 0, duration: 0 })
  },

  cancelEdit() {
    this.setData({ editingRoundId: 0, editingRoundNo: 0, viewTotals: this.data.status === 'saved' })
    this.setInputs(buildInputs(this.data.members, null))
    this.updateSubmitLabel()
  },

  async deleteRound(e) {
    const rid = Number(e.currentTarget.dataset.id)
    const round = (this.data.rounds || []).find(r => r.id === rid)
    if (!round) return
    if (this.data.pendingEdit) {
      wx.showToast({ title: '已有待同意的申请，先处理或撤销', icon: 'none' })
      return
    }
    if (this.data.saving || this.hasDraft()) return
    const id = this.data.id
    const savedMode = this.data.status === 'saved'
    const ok = await confirmModal({
      title: '申请删除第 ' + round.roundNo + ' 轮？',
      content:
        '需要除你之外的所有在线麻友同意后才会生效，后面的轮次会自动重新编号。' +
        (savedMode ? '生效后各人战绩会自动同步。' : '只有本地麻友时会立即生效。'),
      confirmText: '申请删除',
      confirmColor: '#C4453B'
    })
    if (!ok) return
    try {
      const s = await api.post('/score-sessions/' + id + '/edit-requests', { action: 'delete_round', roundId: rid })
      this.applySession(s)
      const pending = (s && s.pendingRequests && s.pendingRequests.length) || 0
      wx.showToast({
        title: pending ? '已提交申请，等待麻友同意' : '已删除第 ' + round.roundNo + ' 轮',
        icon: 'success'
      })
    } catch (err) {
      wx.showToast({ title: err.message || '操作失败', icon: 'none' })
    }
  },

  async saveSession() {
    if (this.data.saving) return
    if (this.data.pendingEdit) {
      wx.showToast({ title: '有修改申请待麻友同意，处理后再保存', icon: 'none' })
      return
    }
    if (this.hasDraft()) return
    if (!this.data.rounds.length) return wx.showToast({ title: '请先记录一轮', icon: 'none' })
    const onlineCount = (this.data.members || []).filter(m => m.userId).length || 1
    const ok = await confirmModal({
      title: '保存本局？',
      content: '共 ' + this.data.rounds.length + ' 轮，将为 ' + onlineCount + ' 位有账号的参与者各写一条战绩。' +
        (onlineCount > 1 ? '之后修改需其他参与账号同意。' : ''),
      confirmText: '保存'
    })
    if (!ok) return
    this.setData({ saving: true })
    try {
      const s = await api.post('/score-sessions/' + this.data.id + '/save', {})
      this.applySession(s)
      // 保存成功直接弹战报分享钩子，弹层头部即保存成功提示
      this.setData({ saving: false, 'share.path': '', 'share.error': '', 'share.loading': false })
      this.openShareSheet()
    } catch (err) {
      this.setData({ saving: false })
      wx.showToast({ title: err.message || '保存失败', icon: 'none' })
    }
  },

  // ---------- 本局战报分享（保存后钩子 + 已保存状态入口） ----------
  sharePreview() {
    const d = this.data
    const members = (d.members || [])
      .slice()
      .sort((a, b) => (Number(b.total) || 0) - (Number(a.total) || 0))
      .map((m, i) => ({
        id: m.id,
        name: m.name,
        isMe: m.isMe,
        totalText: m.totalText,
        totalTone: m.totalTone,
        rank: i + 1,
        top: i === 0 && (Number(m.total) || 0) > 0
      }))
    return {
      title: String(d.title || '').trim() || '多人计分局',
      metaText: d.members.length + ' 人 · ' + d.rounds.length + ' 轮',
      members
    }
  },

  shareTitle() {
    const d = this.data
    const name = String(d.title || '').trim()
    const me = (d.members || []).find(m => m.isMe)
    const head = name ? '「' + name + '」战报' : '多人计分战报'
    const parts = []
    if (me) parts.push('我 ' + me.totalText)
    parts.push(d.members.length + ' 人 ' + d.rounds.length + ' 轮')
    return head + '：' + parts.join('，')
  },

  async prepareShare() {
    const sh = this.data.share
    if (this.data.status !== 'saved' || sh.loading || sh.path) return
    this.setData({ 'share.loading': true, 'share.error': '' })
    try {
      const d = await api.post('/score-reports', { sessionId: this.data.id })
      const path = (d && d.path) || (d && d.token ? '/pages/score-report/score-report?t=' + d.token : '')
      if (!path) throw new Error('生成战报链接失败')
      this.setData({
        'share.loading': false,
        'share.error': '',
        'share.path': path,
        'share.expiresAt': (d && d.expiresAt) || ''
      })
    } catch (err) {
      this.setData({ 'share.loading': false, 'share.error': err.message || '生成战报失败' })
    }
  },

  openShareSheet() {
    if (this.data.status !== 'saved') {
      wx.showToast({ title: '先记几轮并保存本局', icon: 'none' })
      return
    }
    this.setData({
      'share.show': true,
      'share.error': '',
      'share.title': this.shareTitle(),
      sharePreview: this.sharePreview()
    })
    return this.prepareShare()
  },

  closeShareSheet() {
    this.setData({ 'share.show': false })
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
      this.applySession(s, true)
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
      this.applySession(s, true)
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
      this.applySession(s, true)
      this.setData({ savingFriend: false, sheetShow: false })
      wx.showToast({ title: '已添加麻友', icon: 'success' })
    } catch (err) {
      this.setData({ savingFriend: false })
      wx.showToast({ title: err.message || '添加失败', icon: 'none' })
    }
  }
})
