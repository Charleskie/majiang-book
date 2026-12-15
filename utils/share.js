// 统一分享配置。
// 普通转发（右上角「···」转发给朋友、分享给好友按钮）：统一落地首页 + 固定封面/标题，
// 不使用当前页面路径，也不使用当前页面截图，避免把个人账本页面分享出去。
// 页面内 <button open-type="share" data-share-path / data-share-title / data-share-image>
// 可指定专属落地页（如麻友邀请卡片、战绩分享卡片）。
// 分享到朋友圈按微信规则只能打开当前页，所以只有首页定义了 onShareTimeline，其它页面不提供朋友圈分享。

const DEFAULT_TITLE = '来一局麻｜把每一场的输赢都记清楚'
const SHARE_PATH = '/pages/home/home'
const SHARE_IMAGE = '/assets/share/app-cover.png'

// 转发给好友 / 群聊
function onShareAppMessage(res) {
  const ds = (res && res.target && res.target.dataset) || {}
  if (ds.sharePath) {
    return {
      title: ds.shareTitle || DEFAULT_TITLE,
      path: ds.sharePath,
      imageUrl: ds.shareImage || SHARE_IMAGE
    }
  }
  return {
    title: DEFAULT_TITLE,
    path: SHARE_PATH,
    imageUrl: SHARE_IMAGE
  }
}

// 分享到朋友圈（仅首页提供；未定义此函数时该页朋友圈按钮不出现）
function onShareTimeline() {
  return {
    title: DEFAULT_TITLE,
    imageUrl: SHARE_IMAGE
  }
}

module.exports = { onShareAppMessage, onShareTimeline, DEFAULT_TITLE, SHARE_PATH, SHARE_IMAGE }
