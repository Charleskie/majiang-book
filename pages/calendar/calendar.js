const fmt = require('../../utils/format')
const api = require('../../utils/api')
const share = require('../../utils/share')
const money = require('../../utils/amount')

// 单元格只省略无意义的 0，超长金额留到当天详情完整展示。
function label(net) {
  const value = fmt.signed(net).replace(/\.?0{1,2}$/, '')
  if (value.length <= 7) return value
  return net > 0 ? '净赢' : '净输'
}

Page({
  onShareAppMessage: share.onShareAppMessage,
  data: {
    month: '', monthTitle: '', current: true, cells: [], monthCount: 0, dayCount: 0,
    monthNetText: '', monthTone: '', loading: true, error: ''
  },

  onLoad() {
    this.setData({ month: fmt.todayStr().slice(0, 7) })
  },

  onShow() {
    return this.load()
  },

  async load() {
    const request = this._request = (this._request || 0) + 1
    const month = this.data.month
    this.setData({
      loading: true, error: '', monthTitle: fmt.monthCN(month),
      current: month === fmt.todayStr().slice(0, 7)
    })
    try {
      await getApp().ensureLogin()
      const list = await api.get('/calendar?month=' + month)
      if (request !== this._request) return
      const net = list.reduce((sum, d) => sum + money.cents(d.net), 0) / 100
      this.setData({
        loading: false,
        cells: this.buildCells(month, list),
        dayCount: list.length,
        monthCount: list.reduce((sum, d) => sum + d.count, 0),
        monthNetText: fmt.signed(net),
        monthTone: fmt.tone(net)
      })
    } catch (err) {
      if (request === this._request) this.setData({ loading: false, error: err.message || '加载失败' })
    }
  },

  buildCells(month, list) {
    const [y, m] = month.split('-').map(Number)
    const offset = (new Date(y, m - 1, 1).getDay() + 6) % 7
    const days = new Date(y, m, 0).getDate()
    const map = {}
    list.forEach(d => { map[d.date] = d })
    const today = fmt.todayStr()
    const cells = []
    for (let i = 0; i < offset; i++) cells.push({ empty: true, key: 'e' + i })
    for (let day = 1; day <= days; day++) {
      const date = month + '-' + fmt.pad2(day)
      const hit = map[date]
      cells.push({
        key: date, date, day, has: !!hit, today: date === today,
        netText: hit ? label(hit.net) : '',
        tone: hit ? fmt.tone(hit.net) : ''
      })
    }
    while (cells.length % 7) cells.push({ empty: true, key: 'end' + cells.length })
    return cells
  },

  setMonth(month) {
    if (month === this.data.month || month < '1970-01' || month > '2200-12') return
    this.setData({ month })
    return this.load()
  },

  shift(step) {
    return this.setMonth(fmt.shiftPeriod('month', this.data.month + '-01', step).slice(0, 7))
  },
  prevMonth() { return this.shift(-1) },
  nextMonth() { return this.shift(1) },
  thisMonth() { return this.setMonth(fmt.todayStr().slice(0, 7)) },
  pickMonth(e) { return this.setMonth(e.detail.value.slice(0, 7)) },

  tapDay(e) {
    const { date } = e.currentTarget.dataset
    const cell = this.data.cells.find(item => item.date === date)
    if (!date || !cell) return
    wx.navigateTo({ url: (cell.has ? '/pages/day/day' : '/pages/record/record') + '?date=' + date })
  }
})
