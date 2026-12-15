const api = require('./utils/api')

App({
  globalData: {
    user: null,
    loginError: null
  },

  onLaunch() {
    // 页面 onLoad 里 await getApp().ensureLogin() 再拉数据
    this.ready = this.ensureLogin()
  },

  // 幂等的登录：有 token 只恢复用户信息；没有才 wx.login；失败后允许重试
  ensureLogin() {
    if (this._loginPromise) return this._loginPromise

    const token = wx.getStorageSync('token')
    if (token) {
      // 二次启动：用缓存的用户信息立即恢复展示，同时向后端校验 token 并刷新昵称/头像。
      // 这样别处改了昵称头像能同步过来；token 失效时 api 层会静默重登，失败才报错。
      const cached = wx.getStorageSync('user')
      if (cached) this.globalData.user = cached
      this._loginPromise = api
        .get('/me')
        .then(profile => {
          if (profile) {
            this.globalData.user = profile
            wx.setStorageSync('user', profile)
          }
          this.globalData.loginError = null
        })
        .catch(err => {
          // token 彻底失效（含静默重登失败）：清掉本地登录态，允许下次重试
          wx.removeStorageSync('token')
          wx.removeStorageSync('user')
          this.globalData.user = null
          this._loginPromise = null
          this.globalData.loginError = err
          throw err
        })
      return this._loginPromise
    }

    this._loginPromise = api
      .performLogin()
      .then(() => {
        this.globalData.loginError = null
      })
      .catch(err => {
        this._loginPromise = null // 失败后允许页面重试
        this.globalData.loginError = err
        throw err
      })
    return this._loginPromise
  },

  // 页面「重试」按钮用
  retryLogin() {
    this._loginPromise = null
    this.globalData.loginError = null
    this.ready = this.ensureLogin()
    return this.ready
  }
})
