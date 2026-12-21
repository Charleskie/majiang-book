// 金额 / 日期 / 周期 格式化工具。界面只负责展示，所有格式化都放在这里。

const WEEKDAY = ['日', '一', '二', '三', '四', '五', '六']

function pad2(n) {
  return n < 10 ? '0' + n : '' + n
}

function dateStr(d) {
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate())
}

function parseDate(s) {
  const p = String(s || '').slice(0, 10).split('-').map(Number)
  return new Date(p[0], p[1] - 1, p[2])
}

function todayStr() {
  return dateStr(new Date())
}

function nowTime() {
  const d = new Date()
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes())
}

// playedAt 后端返回上海本地时间 "YYYY-MM-DDTHH:mm:ss"，直接截取，不做时区换算
function splitPlayedAt(s) {
  const v = String(s || '')
  return { date: v.slice(0, 10), time: v.slice(11, 16) }
}

function toPlayedAt(date, time) {
  return date + 'T' + (time || '00:00') + ':00'
}

// 金额：对外都是元，统一两位小数
function money(n) {
  const v = Number(n) || 0
  return Math.abs(v).toFixed(2)
}

function signed(n) {
  const v = Number(n) || 0
  if (v > 0) return '+' + money(v)
  if (v < 0) return '-' + money(v)
  return '0.00'
}

function tone(n) {
  const v = Number(n) || 0
  return v > 0 ? 'pos' : v < 0 ? 'neg' : 'zero'
}

// winRate 后端给 0~1 四位小数，界面显示百分比
function pct(rate) {
  return Math.round((Number(rate) || 0) * 100) + '%'
}

function mdCN(dateStrValue) {
  const d = parseDate(dateStrValue)
  return (d.getMonth() + 1) + '月' + d.getDate() + '日'
}

function weekdayCN(dateStrValue) {
  return '周' + WEEKDAY[parseDate(dateStrValue).getDay()]
}

function mdwCN(dateStrValue) {
  return mdCN(dateStrValue) + ' ' + weekdayCN(dateStrValue)
}

function monthCN(month) {
  const p = String(month || '').split('-')
  return p[0] + '年' + Number(p[1]) + '月'
}

function todayCN() {
  return mdCN(todayStr()) + ' ' + weekdayCN(todayStr())
}

// 周：周一到周日
function weekRange(dateStrValue) {
  const d = parseDate(dateStrValue)
  const offset = (d.getDay() + 6) % 7
  const from = new Date(d.getFullYear(), d.getMonth(), d.getDate() - offset)
  const to = new Date(from.getFullYear(), from.getMonth(), from.getDate() + 6)
  return { from: dateStr(from), to: dateStr(to) }
}

function monthRange(dateStrValue) {
  const d = parseDate(dateStrValue)
  const from = new Date(d.getFullYear(), d.getMonth(), 1)
  const to = new Date(d.getFullYear(), d.getMonth() + 1, 0)
  return { from: dateStr(from), to: dateStr(to) }
}

function yearRange(dateStrValue) {
  const y = parseDate(dateStrValue).getFullYear()
  return { from: y + '-01-01', to: y + '-12-31' }
}

function periodRange(period, dateStrValue) {
  if (period === 'day') return { from: dateStrValue, to: dateStrValue }
  if (period === 'month') return monthRange(dateStrValue)
  if (period === 'year') return yearRange(dateStrValue)
  return weekRange(dateStrValue)
}

// 报表 / 分享翻上一期 / 下一期
function shiftPeriod(period, dateStrValue, step) {
  const d = parseDate(dateStrValue)
  if (period === 'day') return dateStr(new Date(d.getFullYear(), d.getMonth(), d.getDate() + step))
  if (period === 'week') return dateStr(new Date(d.getFullYear(), d.getMonth(), d.getDate() + step * 7))
  if (period === 'month') return dateStr(new Date(d.getFullYear(), d.getMonth() + step, 1))
  return dateStr(new Date(d.getFullYear() + step, 0, 1))
}

function periodLabel(period, range) {
  if (period === 'month') return monthCN(range.from)
  if (period === 'year') return parseDate(range.from).getFullYear() + '年'
  const year = range.from.slice(0, 4)
  const prefix = year === todayStr().slice(0, 4) ? '' : year + '年'
  if (period === 'day') return prefix + mdwCN(range.from)
  if (year !== range.to.slice(0, 4)) return range.from.replace(/-/g, '.') + ' – ' + range.to.replace(/-/g, '.')
  return prefix + mdCN(range.from) + ' - ' + mdCN(range.to)
}

// 金额最多两位小数
function decCount(v) {
  const s = String(v == null ? '' : v)
  const i = s.indexOf('.')
  return i < 0 ? 0 : s.length - i - 1
}

// 昵称按字符数算（emoji 算 1 个）
function charLen(s) {
  return Array.from(String(s || '')).length
}

function weekdayShort(dateStrValue) {
  return WEEKDAY[parseDate(dateStrValue).getDay()]
}

function gameRow(game, today) {
  const { date, time } = splitPlayedAt(game.playedAt)
  const isToday = date === today
  const year = date.slice(0, 4) !== today.slice(0, 4) ? date.slice(0, 4) + '年 · ' : ''
  return {
    id: game.id,
    day: date.slice(-2),
    monthLabel: isToday ? '今天' : Number(date.slice(5, 7)) + '月',
    title: game.players.map(p => p.name).join('、') || game.location || '计分局',
    sub: year + weekdayCN(date) + ' ' + time + (game.location ? ' · ' + game.location : ''),
    amtText: signed(game.myAmount),
    tone: tone(game.myAmount)
  }
}

module.exports = {
  gameRow,
  pad2,
  dateStr,
  parseDate,
  todayStr,
  nowTime,
  splitPlayedAt,
  toPlayedAt,
  money,
  signed,
  tone,
  pct,
  mdCN,
  weekdayCN,
  mdwCN,
  monthCN,
  todayCN,
  weekRange,
  monthRange,
  yearRange,
  periodRange,
  shiftPeriod,
  periodLabel,
  decCount,
  charLen,
  weekdayShort
}
