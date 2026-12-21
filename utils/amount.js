// 输入框里的金额是绝对值，方向由独立的赢/输选项决定。合计和补差都用整数分。
const fmt = require('./format')

function valid(raw) {
  return /^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(String(raw))
}

function cents(value) {
  return Math.round(Number(value) * 100)
}

function checkTotal(amounts) {
  if (amounts.some(v => v == null)) return { cls: 'idle', text: '部分麻友未记金额，暂不核对合计' }
  const total = amounts.reduce((n, value) => n + cents(value), 0)
  const label = amounts.length + ' 人合计 '
  return total === 0
    ? { cls: 'ok', text: label + '0.00 元，已平账' }
    : { cls: 'warn', text: label + fmt.signed(total / 100) + ' 元，未平账也可保存' }
}

// 只在恰好有一人未填时提供建议，点击后才写入。
function remainder(entries) {
  let index = -1
  let sum = 0
  for (let i = 0; i < entries.length; i++) {
    const { abs, sign } = entries[i]
    if (abs === '') {
      if (index >= 0) return null
      index = i
    } else {
      if (!valid(abs)) return null
      sum += sign * cents(abs)
    }
  }
  if (index < 0) return null
  return { index, sign: sum > 0 ? -1 : 1, abs: String(Math.abs(sum) / 100), text: fmt.signed(-sum / 100) }
}

module.exports = { valid, cents, checkTotal, remainder }
