const fmt = require('../../utils/format')
const api = require('../../utils/api')
const share = require('../../utils/share')

Page({
  onShareAppMessage: share.onShareAppMessage,

  data: {
    month: '',
    monthTitle: '',
    cells: [],
    monthCount: 0,
    monthNetText: '0.00',
    monthTone: 'zero',
    loading: true,
    error: ''
  },

  onLoad() {
    this.setData({ month: fmt.todayStr().slice(0, 7) })
  },

  onShow() {
    this.load()
  },

  async load() {
    this.setData({ loading: true, error: '' })
    try {
      await getApp().ensureLogin()
      const month = this.data.month
      const list = await api.get('/calendar?month=' + month)
      this.buildCells(month, list)
      let net = 0
      let count = 0
      list.forEach(d => { net += d.net; count += d.count })
      this.setData({
        loading: false,
        monthCount: count,
        monthNetText: fmt.signed(net),
        monthTone: fmt.tone(net)
      })
    } catch (err) {
      this.setData({ loading: false, error: err.message || '加载失败' })
    }
  },

  buildCells(month, list) {
    const [y, m] = month.split('-').map(Number)
    const first = new Date(y, m - 1, 1)
    const days = new Date(y, m, 0).getDate()
    const offset = (first.getDay() + 6) % 7
    const map = {}
    list.forEach(d => { map[d.date] = d })
    const today = fmt.todayStr()
    const cells = []

    for (let i = 0; i < offset; i++) cells.push({ empty: true, key: 'e' + i })
    for (let d = 1; d <= days; d++) {
      const ds = y + '-' + fmt.pad2(m) + '-' + fmt.pad2(d)
      const hit = map[ds]
      cells.push({
        empty: false,
        date: ds,
        day: d,
        has: !!hit,
        netText: hit ? fmt.signed(hit.net) : '',
        tone: hit ? fmt.tone(hit.net) : '',
        today: ds === today
      })
    }
    while (cells.length % 7 !== 0) cells.push({ empty: true, key: 't' + cells.length })

    this.setData({ cells, monthTitle: fmt.monthCN(month) })
  },

  shift(step) {
    const [y, m] = this.data.month.split('-').map(Number)
    const d = new Date(y, m - 1 + step, 1)
    this.setData({ month: d.getFullYear() + '-' + fmt.pad2(d.getMonth() + 1) })
    this.load()
  },

  prevMonth() { this.shift(-1) },
  nextMonth() { this.shift(1) },

  tapDay(e) {
    const date = e.currentTarget.dataset.date
    if (!date) return
    wx.navigateTo({ url: '/pages/day/day?date=' + date })
  }
})
