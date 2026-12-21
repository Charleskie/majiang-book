const fmt = require('./format')

function totals(data) {
  const count = data.count || 0
  const percent = n => count ? (n || 0) * 100 / count : 0
  return {
    count,
    netText: fmt.signed(data.net),
    netTone: fmt.tone(data.net),
    winRate: count ? fmt.pct(data.winRate) : '—',
    win: data.win || 0,
    lose: data.lose || 0,
    draw: data.draw || 0,
    winPct: percent(data.win),
    losePct: percent(data.lose),
    drawPct: percent(data.draw)
  }
}

function metrics(data) {
  return Object.assign(totals(data), {
    maxWinText: data.maxWin ? fmt.signed(data.maxWin) : '—',
    maxLoseText: data.maxLose ? fmt.signed(data.maxLose) : '—',
    dailyAvgText: fmt.signed(data.dailyAvg),
    dailyAvgTone: fmt.tone(data.dailyAvg),
    days: data.days || 1
  })
}

function chart(series) {
  const max = Math.max(...series.map(t => Math.abs(t.net)), 0.01)
  const trend = series.map((t, i) => {
    // 月报仅保留间隔刻度。选中后仍在图上方展示完整日期、金额和场数。
    let axis = t.label
    if (series.length > 12) {
      const tick = i === 0 || ((i + 1) % 5 === 0 && series.length - i > 3) || i === series.length - 1
      axis = tick ? String(i + 1) : ''
    } else if (series.length === 12) {
      axis = String(i + 1)
    }
    return {
      key: i, label: t.label, axis, net: t.net, netText: fmt.signed(t.net),
      count: t.count, tone: fmt.tone(t.net),
      h: t.net === 0 ? 0 : Math.max(3, Math.round(Math.abs(t.net) / max * 48))
    }
  })
  let point = trend.length - 1
  while (point > 0 && !trend[point].net && !trend[point].count) point--
  return { trend, point }
}

function selectPoint(e) {
  this.setData({ point: Number(e.currentTarget.dataset.index) })
}

function rankings(friends) {
  const rankCount = friends.map((f, key) => ({
    key,
    name: f.name,
    initial: Array.from(f.name || '?')[0],
    count: f.count,
    myNet: f.myNet,
    myNetText: fmt.signed(f.myNet),
    tone: fmt.tone(f.myNet)
  }))
  const rankWin = rankCount.filter(f => f.myNet > 0).sort((a, b) => b.myNet - a.myNet)
  return { rankCount, rankWin, byWin: false }
}

function toggleRank(e) {
  this.setData({ byWin: String(e.currentTarget.dataset.win) === '1' })
}

// 分享链接和麻友授权页使用同一组字段。仅单日视图展示逐场内容。
function sharedPeriod(data, period) {
  const showGames = period === 'day'
  const games = showGames ? (data.games || []).map((g, key) => {
    const playersText = (g.players || [])
      .map(p => p.name + (p.amount == null ? '' : ' ' + fmt.signed(p.amount)))
      .join(' · ')
    return {
      key, time: fmt.splitPlayedAt(g.playedAt).time,
      location: g.location || '', remark: g.remark || '',
      myText: fmt.signed(g.myAmount), myTone: fmt.tone(g.myAmount),
      playersText: playersText || '未记录参与麻友'
    }
  }) : []
  const series = chart(data.trend || [])
  return Object.assign({
    summary: metrics(data.summary || {}), games, showGames,
    showTrend: !showGames && series.trend.length > 0
  }, series, rankings(data.friends || []))
}

module.exports = { totals, metrics, chart, selectPoint, rankings, toggleRank, sharedPeriod }
