// 请求层：token、错误码；401 自动静默重登并重试一次
const config = require('../config')

function token() {
  return wx.getStorageSync('token') || ''
}

// ---------- 登录（静默） ----------
let loginPromise = null

function saveLogin(data) {
  const tk = data && data.token
  const user = (data && data.user) || null
  if (!tk) throw new Error('登录响应缺少 token')
  wx.setStorageSync('token', tk)
  wx.setStorageSync('user', user)
  const app = getApp()
  if (app && app.globalData) {
    app.globalData.user = user
    app.globalData.loginError = null
  }
  return tk
}

// wx.login → POST /login。多个请求同时 401 时共用同一个 Promise，只发一次登录。
function performLogin() {
  return new Promise((resolve, reject) => {
    wx.login({
      success: res => {
        const code = config.devLoginCode || res.code
        wx.request({
          url: config.baseUrl + '/login',
          method: 'POST',
          data: { code },
          header: { 'content-type': 'application/json' },
          success: r => {
            const body = r.data || {}
            if (body.code === 0 && body.data && body.data.token) {
              try {
                resolve(saveLogin(body.data))
              } catch (err) {
                reject(err)
              }
              return
            }
            reject(new Error(body.msg || '登录失败（HTTP ' + r.statusCode + '）'))
          },
          fail: err => reject(new Error('网络异常：' + ((err && err.errMsg) || '登录失败')))
        })
      },
      fail: err => reject(new Error('wx.login 失败：' + ((err && err.errMsg) || '')))
    })
  })
}

function relogin() {
  if (!loginPromise) {
    loginPromise = performLogin()
    const clear = () => { loginPromise = null }
    loginPromise.then(clear, clear)
  }
  return loginPromise
}

// ---------- 请求 ----------
function request(path, method, data, retried) {
  return new Promise((resolve, reject) => {
    wx.request({
      url: config.baseUrl + path,
      method: method || 'GET',
      data: data,
      timeout: 15000,
      header: {
        'content-type': 'application/json',
        Authorization: 'Bearer ' + token()
      },
      success(res) {
        if (res.statusCode === 401) {
          if (retried) {
            reject(new Error('登录已过期，请重新进入小程序'))
            return
          }
          // 清掉旧 token，静默重登后把原请求重试一次；失败才报错
          wx.removeStorageSync('token')
          relogin().then(
            () => request(path, method, data, true).then(resolve, reject),
            err => reject(err)
          )
          return
        }
        const body = res.data || {}
        if (body.code === 0) {
          resolve(body.data)
          return
        }
        reject(new Error(body.msg || '请求失败（HTTP ' + res.statusCode + '）'))
      },
      fail(err) {
        reject(new Error('网络异常：' + ((err && err.errMsg) || '请检查后端地址')))
      }
    })
  })
}

module.exports = {
  performLogin,
  get: path => request(path, 'GET'),
  post: (path, data) => request(path, 'POST', data),
  put: (path, data) => request(path, 'PUT', data),
  del: path => request(path, 'DELETE')
}
