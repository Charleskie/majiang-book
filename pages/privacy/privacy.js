const share = require('../../utils/share')
const config = require('../../config')

Page({
  onShareAppMessage: share.onShareAppMessage,

  data: {
    updatedAt: config.privacyUpdatedAt,
    contactEmail: config.contactEmail
  },

  copyEmail() {
    wx.setClipboardData({
      data: this.data.contactEmail
    })
  }
})
