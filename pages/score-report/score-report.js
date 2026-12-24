const api = require('../../utils/api')
const fmt = require('../../utils/format')
const avatarUtil = require('../../utils/avatar')

const REPORT_COVER = '/assets/share/report-cover.png'
const DEFAULT_TITLE = '多人计分局'

function savedTextOf(iso) {
  const v = String(iso || '')
  if (v.length < 16) return ''
  return fmt.mdCN(v.slice(0, 10)) + ' ' + v.slice(11, 16)
}

/** 按每轮明细统计胜负次数（金额为 0 的轮次不计入胜率分母）。 */
function buildStats(rounds) {
  const stats = {}
  ;(rounds || []).forEach(r => {
    ;(r.items || []).forEach(it => {
      const st = stats[it.memberId] || (stats[it.memberId] = { win: 0, lose: 0 })
      if (it.amount > 0) st.win += 1
      else if (it.amount < 0) st.lose += 1
    })
  })
  return stats
}

Page({
  // 从战报页再次转发：继续分享当前战报
  onShareAppMessage() {
    // 战报未加载成功时不转发带 token 的失效链接，回退到首页
    const token = !this.data.error && this._token ? this._token : ''
    return {
      title: this.data.shareTitle || '来一局麻 · 多人计分战报',
      path: token ? '/pages/score-report/score-report?t=' + token : '/pages/home/home',
      imageUrl: REPORT_COVER
    }
  },

  data: {
    loading: true,
    error: '',
    title: DEFAULT_TITLE,
    memberCount: 0,
    roundCount: 0,
    savedText: '',
    expiryText: '',
    members: [],
    rounds: [],
    shareTitle: ''
  },

  async onLoad(query) {
    this._token = String((query && query.t) || '').trim()
    await this.load()
  },

  async load() {
    if (!this._token) {
      this.setData({ loading: false, error: '战报链接无效，请让分享人重新发送' })
      return
    }
    this.setData({ loading: true, error: '' })
    try {
      // 公开只读接口不依赖登录；登录失败也不影响查看战报
      try {
        await getApp().ensureLogin()
      } catch (e) {}
      const d = await api.get('/score-reports/' + this._token)
      this.apply(d)
    } catch (err) {
      this.setData({ loading: false, error: err.message || '战报不存在或已过期' })
    }
  },

  apply(d) {
    const data = d || {}
    const roundsAsc = (data.rounds || [])
      .slice()
      .sort((a, b) => (Number(a.roundNo) || 0) - (Number(b.roundNo) || 0))
    const stats = buildStats(roundsAsc)

    const rawMembers = (data.members || []).map(m => {
      const av = avatarUtil.avatarOf(m.avatar, '🐼')
      const st = stats[m.id] || { win: 0, lose: 0 }
      const decided = st.win + st.lose
      return {
        id: m.id,
        name: m.name || '麻友',
        total: Number(m.total) || 0,
        totalText: fmt.signed(m.total),
        totalTone: fmt.tone(m.total),
        statsText:
          st.win + '胜 ' + st.lose + '负 · 胜率 ' + (decided ? Math.round((st.win / decided) * 100) + '%' : '—'),
        avatarUrl: av.avatarUrl,
        avatarText: av.avatarText,
        avatarBg: av.avatarBg
      }
    })
    const members = rawMembers
      .slice()
      .sort((a, b) => b.total - a.total)
      .map((m, i) => Object.assign({}, m, { rank: i + 1, top: i === 0 && m.total > 0 }))

    const nameById = {}
    rawMembers.forEach(m => { nameById[m.id] = m.name })
    const rounds = roundsAsc
      .slice()
      .reverse()
      .map(r => ({
        roundNo: r.roundNo,
        items: (r.items || []).map(it => ({
          memberId: it.memberId,
          name: nameById[it.memberId] || '麻友',
          amountText: fmt.signed(it.amount),
          tone: fmt.tone(it.amount)
        }))
      }))

    const title = String(data.title || '').trim() || DEFAULT_TITLE
    const memberCount = Number(data.memberCount) || members.length
    const roundCount = Number(data.roundCount) || rounds.length
    const expiryDate = String(data.expiresAt || '').slice(0, 10)
    this.setData({
      loading: false,
      error: '',
      title,
      memberCount,
      roundCount,
      savedText: savedTextOf(data.savedAt || data.createdAt),
      expiryText: expiryDate ? '战报有效期至 ' + fmt.mdCN(expiryDate) : '',
      members,
      rounds,
      shareTitle: '「' + title + '」计分战报：' + memberCount + ' 人 ' + roundCount + ' 轮'
    })
  },

  goSetup() {
    wx.navigateTo({ url: '/pages/score-setup/score-setup' })
  },

  goHome() {
    wx.switchTab({ url: '/pages/home/home' })
  }
})
