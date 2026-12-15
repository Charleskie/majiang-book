const fmt = require('../../utils/format')
const api = require('../../utils/api')
const share = require('../../utils/share')
const avatarUtil = require('../../utils/avatar')

const PERIOD_NAMES = { day: '单日', week: '单周', month: '单月' }

function periodName(period) {
  return PERIOD_NAMES[period] || '战绩'
}

function rangeLabelOf(period, range) {
  const r = range || {}
  if (period === 'day') return fmt.mdwCN(r.from)
  if (period === 'week') return fmt.mdCN(r.from) + ' - ' + fmt.mdCN(r.to)
  return fmt.monthCN(String(r.from || '').slice(0, 7))
}

Page({
  onShareAppMessage: share.onShareAppMessage,

  data: {
    loading: true,
    error: '',
    periodName: '战绩',
    rangeLabel: '',
    trendTitle: '每日净输赢',
    ownerName: '微信用户',
    avatarUrl: '',
    avatarText: '🀄',
    avatarBg: '',
    summary: {},
    trend: [],
    rankCount: [],
    rankWin: [],
    games: [],
    showGames: false,
    showTrend: false,
    note: '',
    expireText: ''
  },

  async onLoad(query) {
    this._token = String((query && query.t) || '')
    await this.load()
  },

  async load() {
    if (!this._token) {
      this.setData({ loading: false, error: '分享链接无效' })
      return
    }
    this.setData({ loading: true, error: '' })
    try {
      // 公开只读接口不依赖登录；登录失败也允许继续查看分享
      try {
        await getApp().ensureLogin()
      } catch (e) {}
      const d = await api.get('/shares/' + this._token)
      this.apply(d)
      // 收到的分享：通知后端标记已读（非接收人调用也无副作用）
      api.post('/shares/' + this._token + '/read', {}).catch(() => {})
    } catch (err) {
      this.setData({ loading: false, error: err.message || '分享不存在或已失效' })
    }
  },

  apply(d) {
    const data = d || {}
    const owner = data.owner || {}
    const av = avatarUtil.avatarOf(owner.avatar, '🀄')
    if (!av.avatarText && !av.avatarUrl) av.avatarText = String(owner.nickname || '?').slice(0, 1)

    const period = data.period || 'day'
    const range = data.range || {}
    const pName = periodName(period)
    const s = data.summary || {}

    const rawTrend = data.trend || []
    const maxAbs = Math.max.apply(null, rawTrend.map(t => Math.abs(t.net)).concat([1]))
    const trend = rawTrend.map(t => ({
      label: t.label,
      net: t.net,
      tone: t.net > 0 ? 'pos' : 'neg',
      h: t.net === 0 ? 0 : Math.max(3, Math.round((Math.abs(t.net) / maxAbs) * 48))
    }))

    const rankCount = (data.friends || []).map(f => ({
      name: f.name,
      initial: String(f.name || '?').slice(0, 1),
      count: f.count,
      myNetText: fmt.signed(f.myNet),
      tone: fmt.tone(f.myNet)
    }))
    const rankWin = rankCount
      .filter(f => f.myNetText.indexOf('+') === 0)
      .sort((a, b) => Number(b.myNetText.replace('+', '')) - Number(a.myNetText.replace('+', '')))

    const games = (data.games || []).map((g, idx) => {
      const t = fmt.splitPlayedAt(g.playedAt)
      const playersText = (g.players || [])
        .map(p => p.name + (p.amount == null ? '' : ' ' + fmt.signed(p.amount)))
        .join(' · ')
      return {
        key: idx,
        time: t.time,
        dateLabel: fmt.mdwCN(t.date),
        location: g.location || '',
        remark: g.remark || '',
        myText: fmt.signed(g.myAmount),
        myTone: fmt.tone(g.myAmount),
        playersText: playersText || '未记录参与麻友'
      }
    })

    const expireDate = String(data.expiresAt || '').slice(0, 10)
    this.setData({
      loading: false,
      error: '',
      periodName: pName,
      rangeLabel: rangeLabelOf(period, range),
      trendTitle: '每日净输赢',
      ownerName: String(owner.nickname || '').trim() || '微信用户',
      avatarUrl: av.avatarUrl,
      avatarText: av.avatarText || '🀄',
      avatarBg: av.avatarBg,
      summary: {
        netText: fmt.signed(s.net),
        netTone: fmt.tone(s.net),
        count: s.count || 0,
        winRate: fmt.pct(s.winRate),
        win: s.win || 0,
        lose: s.lose || 0,
        draw: s.draw || 0,
        maxWinText: s.maxWin ? '+' + fmt.money(s.maxWin) : '—',
        maxLoseText: s.maxLose ? '-' + fmt.money(s.maxLose) : '—',
        dailyAvgText: fmt.signed(s.dailyAvg),
        dailyAvgTone: fmt.tone(s.dailyAvg),
        days: s.days || 1
      },
      trend,
      rankCount,
      rankWin,
      games,
      showGames: period === 'day',
      showTrend: period !== 'day' && trend.length > 0,
      note: '🔒 仅展示 TA 主动分享的这段' + pName + '战绩，其余记录未公开',
      expireText: expireDate ? '分享有效期至 ' + fmt.mdCN(expireDate) : ''
    })
  },

  goHome() {
    wx.switchTab({ url: '/pages/home/home' })
  }
})
