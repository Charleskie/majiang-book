// 全局配置模板：复制为 config.js 后填入你自己的真实值。
// 注意：config.js 已被 .gitignore 排除，不会提交到仓库。
module.exports = {
  // 后端 API 地址。线上必须使用已备案域名 + HTTPS（微信强制）。
  // 本地联调可临时改为 http://127.0.0.1:3300/api 或 http://<局域网IP>:3300/api。
  baseUrl: 'https://YOUR_DOMAIN/api',

  // 仅本地联调用：后端未配微信密钥时，填 'dev-demo' 可跳过真实 wx.login。
  // 生产环境务必留空，走真实微信登录。
  devLoginCode: '',

  // 隐私保护指引的「更新及生效日期」，改指引内容时同步更新。
  privacyUpdatedAt: '2026年1月1日',

  // 隐私保护指引中的联系邮箱（展示在「我的-隐私保护指引」页）。
  contactEmail: 'your_email@example.com'
}
