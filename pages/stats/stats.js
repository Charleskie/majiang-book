const fmt = require('../../utils/format')
const api = require('../../utils/api')
const share = require('../../utils/share')
const avatarUtil = require('../../utils/avatar')

const summary = require('../../utils/summary')
const money = require('../../utils/amount')

const PERIOD_NAMES = { day: '单日', week: '单周', month: '单月' }

function periodName(period) {
  return PERIOD_NAMES[period] || '战绩'
}

function shareRangeLabel(period, date) {
  return fmt.periodLabel(period, fmt.periodRange(period, date))
}

function ownerNamePrefix() {
  const raw = String(((getApp().globalData || {}).user || {}).nickname || '').trim()
  return raw && raw !== '微信用户' ? raw + ' 的' : ''
}

function buildShareTitle(period, range) {
  return ownerNamePrefix() + periodName(period) + '战绩｜' + fmt.periodLabel(period, range)
}

function emptyShareSheet() {
  const today = fmt.todayStr()
  return {
    show: true,
    period: 'day',
    date: today,
    rangeLabel: shareRangeLabel('day', today),
    friendOptions: [],
    friendsLoading: false,
    friendsError: false,
    selectedCount: 0,
    loading: false,
    ready: false,
    token: '',
    path: '',
    shareTitle: '',
    deliveredText: '',
    skippedText: ''
  }
}

Page({
  onShareAppMessage: share.onShareAppMessage,
  selectPoint: summary.selectPoint,

  data: {
    tab: 'me',
    loading: true,
    error: '',
    me: {},
    trend: [],
    friends: [],
    shareUnread: 0,
    friendShareOn: false,
    shareData: { received: [], mine: [] },
    shareSheet: Object.assign(emptyShareSheet(), { show: false })
  },

  onShow() {
    const global = getApp().globalData
    if (global.statsTab) {
      this.setData({ tab: global.statsTab })
      delete global.statsTab
    }
    return this.load()
  },

  noop() {},

  switchTab(e) {
    const tab = e.currentTarget.dataset.v
    if (tab === this.data.tab) return
    this.setData({ tab })
    this.load()
  },

  async load() {
    const request = this._request = (this._request || 0) + 1
    this.setData({ loading: true, error: '' })
    try {
      await getApp().ensureLogin()
      if (request !== this._request) return
      if (this.data.tab === 'me') await this.loadMe(request)
      else if (this.data.tab === 'friends') await this.loadFriends(request)
      else await this.loadShareTab(request)
      if (request !== this._request) return
      this.setData({ loading: false })
      if (this.data.tab !== 'share') this.refreshUnread(request)
    } catch (err) {
      if (request !== this._request) return
      this.setData({ loading: false, error: err.message || '加载失败' })
    }
  },

  async refreshUnread(request) {
    try {
      const d = await api.get('/shares/received')
      if (request !== this._request) return
      this.setData({ shareUnread: (d && d.unread) || 0 })
    } catch (e) {}
  },

  async loadMe(request = this._request) {
    const base = fmt.parseDate(fmt.todayStr())
    const from = fmt.dateStr(new Date(base.getFullYear(), base.getMonth() - 5, 1))
    const to = fmt.monthRange(fmt.dateStr(base)).to
    const [me, fsOverview] = await Promise.all([
      api.get('/stats/me'), api.get('/friend-share')
    ])
    const games = me.count ? await api.get('/games?from=' + from + '&to=' + to) : []
    if (request !== this._request) return
    const months = []
    const byMonth = {}
    for (let i = 5; i >= 0; i--) {
      const d = new Date(base.getFullYear(), base.getMonth() - i, 1)
      const month = { label: (d.getMonth() + 1) + '月', net: 0, count: 0 }
      months.push(month)
      byMonth[fmt.dateStr(d).slice(0, 7)] = month
    }
    games.forEach(g => {
      const month = byMonth[g.playedAt.slice(0, 7)]
      if (!month) return
      month.count++
      month.net += money.cents(g.myAmount)
    })
    months.forEach(m => { m.net /= 100 })
    const best = me.bestMonth
    const worst = me.worstMonth
    this.setData(Object.assign({
      me: Object.assign(summary.totals(me), {
        winStreak: me.longestWinStreak,
        loseStreak: me.longestLoseStreak,
        bestText: best ? fmt.signed(best.net) : '—',
        bestTone: best ? fmt.tone(best.net) : '',
        bestLabel: best ? fmt.monthCN(best.month) : '',
        worstText: worst ? fmt.signed(worst.net) : '—',
        worstTone: worst ? fmt.tone(worst.net) : '',
        worstLabel: worst ? fmt.monthCN(worst.month) : ''
      }),
      friendShareOn: !!(fsOverview && fsOverview.sharedCount > 0)
    }, summary.chart(months)))
  },

  async loadFriends(request = this._request) {
    const [list, raw] = await Promise.all([api.get('/stats/friends'), api.get('/friends')])
    if (request !== this._request) return
    const avMap = {}
    raw.forEach(f => { avMap[f.id] = f.avatar })
    const friends = list.map(f => {
      const av = avatarUtil.avatarOf(avMap[f.friendId], '🐼')
      if (!av.avatarText && !av.avatarUrl) av.avatarText = String(f.name || '?').slice(0, 1)
      return {
        friendId: f.friendId,
        name: f.name,
        deleted: !!f.deleted,
        count: f.count,
        myWinRate: f.count ? fmt.pct(f.myWinRate) : '—',
        myNetText: fmt.signed(f.myNet),
        myNetTone: fmt.tone(f.myNet),
        friendNetText: f.friendNet == null ? '麻友输赢未记录' : '麻友 ' + fmt.signed(f.friendNet),
        avatarText: av.avatarText,
        avatarBg: av.avatarBg,
        avatarUrl: av.avatarUrl
      }
    })
    this.setData({ friends })
  },

  async loadShareTab(request = this._request) {
    const [recv, mineRes] = await Promise.all([api.get('/shares/received'), api.get('/shares/mine')])
    if (request !== this._request) return
    const recvData = recv || {}
    const received = (recvData.items || []).map(it => {
      const owner = it.owner || {}
      const av = avatarUtil.avatarOf(owner.avatar, '🀄')
      if (!av.avatarText && !av.avatarUrl) av.avatarText = String(owner.nickname || '?').slice(0, 1)
      const sum = it.summary || {}
      return {
        token: it.token,
        ownerName: String(owner.nickname || '').trim() || '微信用户',
        avatarText: av.avatarText,
        avatarBg: av.avatarBg,
        avatarUrl: av.avatarUrl,
        periodName: periodName(it.period),
        rangeLabel: fmt.periodLabel(it.period, it.range),
        summaryText: '净输赢 ' + fmt.signed(sum.net) + ' · ' + (sum.count || 0) + ' 场',
        unread: !!it.unread
      }
    })
    const mine = ((mineRes && mineRes.items) || []).map(it => {
      const recipients = it.recipients || []
      const recipientsText = recipients.length
        ? recipients.map(r => r.name + (r.read ? '（已看）' : '（未看）')).join('、')
        : ''
      return {
        id: it.id,
        token: it.token,
        path: it.path || ('/pages/share/share?t=' + it.token),
        periodName: periodName(it.period),
        rangeLabel: fmt.periodLabel(it.period, it.range),
        expired: !!it.expired,
        active: !!it.active,
        statusText: it.expired ? '已过期' : '有效中',
        viewCount: it.viewCount || 0,
        recipientsText,
        shareTitle: buildShareTitle(it.period, it.range)
      }
    })
    this.setData({
      shareData: { received, mine },
      shareUnread: recvData.unread || 0
    })
  },

  goMine() {
    wx.switchTab({ url: '/pages/mine/mine' })
  },

  goFriend(e) {
    wx.navigateTo({ url: '/pages/friend/friend?id=' + e.currentTarget.dataset.id })
  },

  openFriendShare() {
    wx.navigateTo({ url: '/pages/friend-share/friend-share' })
  },

  openReceived(e) {
    const token = e.currentTarget.dataset.token
    if (!token) return
    wx.navigateTo({ url: '/pages/share/share?t=' + token })
  },

  // ---------- 分享战绩弹层 ----------
  openShare() {
    this.setData({ shareSheet: emptyShareSheet() })
    this.loadShareFriends()
  },

  async loadShareFriends() {
    const request = this._friendsRequest = (this._friendsRequest || 0) + 1
    this.setData({ 'shareSheet.friendsLoading': true, 'shareSheet.friendsError': false })
    try {
      await getApp().ensureLogin()
      const list = await api.get('/friends')
      if (!this.data.shareSheet.show || request !== this._friendsRequest) return
      const friendOptions = (list || [])
        .filter(f => f.linked)
        .map(f => ({ id: f.id, name: f.name, checked: false }))
      this.setData({ 'shareSheet.friendOptions': friendOptions, 'shareSheet.friendsLoading': false })
    } catch (e) {
      if (!this.data.shareSheet.show || request !== this._friendsRequest) return
      this.setData({ 'shareSheet.friendsError': true, 'shareSheet.friendsLoading': false })
    }
  },

  closeShareSheet() {
    if (this.data.shareSheet.loading) return
    this.setData({ 'shareSheet.show': false })
    if (this.data.tab === 'share' && this._changed) this.load()
    this._changed = false
  },

  pickSharePeriod(e) {
    if (this.data.shareSheet.loading) return
    const period = e.currentTarget.dataset.v
    if (period === this.data.shareSheet.period) return
    const date = this.data.shareSheet.date || fmt.todayStr()
    this.setData({
      'shareSheet.period': period,
      'shareSheet.rangeLabel': shareRangeLabel(period, date),
      'shareSheet.ready': false,
      'shareSheet.token': '',
      'shareSheet.path': '',
      'shareSheet.shareTitle': '',
      'shareSheet.deliveredText': '',
      'shareSheet.skippedText': ''
    })
  },

  shiftShareDate(step) {
    if (this.data.shareSheet.loading) return
    const s = this.data.shareSheet
    const date = fmt.shiftPeriod(s.period, s.date || fmt.todayStr(), step)
    this.setData({
      'shareSheet.date': date,
      'shareSheet.rangeLabel': shareRangeLabel(s.period, date),
      'shareSheet.ready': false,
      'shareSheet.token': '',
      'shareSheet.path': '',
      'shareSheet.shareTitle': '',
      'shareSheet.deliveredText': '',
      'shareSheet.skippedText': ''
    })
  },

  sharePrev() {
    this.shiftShareDate(-1)
  },

  shareNext() {
    this.shiftShareDate(1)
  },

  toggleShareFriend(e) {
    if (this.data.shareSheet.loading) return
    const id = Number(e.currentTarget.dataset.id)
    const options = this.data.shareSheet.friendOptions.map(f =>
      f.id === id ? Object.assign({}, f, { checked: !f.checked }) : f
    )
    this.setData({
      'shareSheet.friendOptions': options,
      'shareSheet.selectedCount': options.filter(f => f.checked).length,
      'shareSheet.ready': false,
      'shareSheet.token': '',
      'shareSheet.path': '',
      'shareSheet.shareTitle': '',
      'shareSheet.deliveredText': '',
      'shareSheet.skippedText': ''
    })
  },

  async createShare() {
    const s = this.data.shareSheet
    if (s.loading) return
    this.setData({ 'shareSheet.loading': true })
    try {
      const friendIds = s.friendOptions.filter(f => f.checked).map(f => f.id)
      const d = await api.post('/shares', { period: s.period, date: s.date, friendIds })
      this._changed = true
      const delivered = d.delivered || []
      const skipped = d.skipped || []
      let deliveredText = ''
      if (delivered.length) {
        deliveredText = '已发送到 ' + delivered.map(x => x.name).join('、') + ' 的「战绩-分享」'
      }
      let skippedText = ''
      if (skipped.length) {
        skippedText = skipped.map(x => x.name).join('、') + ' 还没绑定微信小程序，未能在小程序内收到，可点下面按钮转发到微信'
      }
      this.setData({
        'shareSheet.loading': false,
        'shareSheet.ready': true,
        'shareSheet.token': d.token,
        'shareSheet.path': d.path || ('/pages/share/share?t=' + d.token),
        'shareSheet.shareTitle': buildShareTitle(s.period, d.range),
        'shareSheet.deliveredText': deliveredText,
        'shareSheet.skippedText': skippedText
      })
    } catch (err) {
      this.setData({ 'shareSheet.loading': false })
      wx.showToast({ title: err.message || '生成分享失败', icon: 'none' })
    }
  },

  revokeShare(e) {
    const id = Number(e.currentTarget.dataset.id)
    if (!id) return
    wx.showModal({
      title: '取消分享？',
      content: '取消后，拿到链接的麻友和微信好友都无法再查看这段战绩。',
      confirmText: '取消分享',
      confirmColor: '#C4453B',
      success: res => {
        if (!res.confirm) return
        this.doRevokeShare(id)
      }
    })
  },

  async doRevokeShare(id) {
    try {
      await api.del('/shares/' + id)
      wx.showToast({ title: '已取消分享', icon: 'success' })
      this.load()
    } catch (err) {
      wx.showToast({ title: err.message || '取消失败', icon: 'none' })
    }
  }
})
