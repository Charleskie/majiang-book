# 来一局麻 · 微信小程序

单人记账小程序：用户登录后记录麻将战绩，麻友可预设也可通过微信邀请卡添加。原生小程序 + 自建 Node 后端。

## 目录结构

```
majiangbook/
├── app.js                 全局：微信登录、token 恢复与服务端校验
├── app.json               页面注册、tabBar、窗口配置
├── app.wxss               全局样式（rpx 按 375 设计稿）
├── config.example.js      ★ 配置模板（复制为 config.js 后填真实值，不入库）
├── project.config.example.json  ★ 项目配置模板（复制为 project.config.json，不入库）
├── assets/                图标与分享封面
├── utils/
│   ├── api.js             请求封装：token、错误码、401 静默重登
│   ├── format.js          金额两位小数、日期/周期、胜率、翻期
│   ├── share.js           普通分享固定落地首页 + 专属分享钩子
│   ├── ui.js              toast + 延迟导航封装
│   └── avatar.js          头像显示兼容处理
├── pages/
│   ├── home/              首页：本周/本月净输赢、记一场、最近 5 场
│   ├── record/            记一场（新增/编辑）
│   ├── calendar/          日历：有记录日期打点显示当日净输赢
│   ├── day/               当日详情
│   ├── game/              场次详情
│   ├── report/            报表：周/月/年、四项指标、趋势、麻友排行
│   ├── stats/             战绩：累计/胜率/连胜连败/趋势、麻友列表
│   ├── friend/            麻友战绩详情
│   ├── friend-share/      麻友间战绩共享（按每位麻友单独开关）
│   ├── friend-view/       只读查看指定麻友战绩
│   ├── share/             战绩快照分享（单日/周/月）
│   ├── invite/            邀请卡落地页
│   ├── mine/              我的：用户卡、战绩/共享入口、麻友增删改
│   └── privacy/           隐私保护指引
├── server/                后端源码（详见 server/README.md）
└── docs/                  设计文档
```

## 本地配置（首次克隆必做）

仓库中真实配置已被 `.gitignore` 排除，需从模板创建：

```bash
cp config.example.js config.js
cp project.config.example.json project.config.json
```

然后编辑 `config.js`，填入：

| 字段 | 说明 |
| --- | --- |
| `baseUrl` | 你的后端 API 地址，线上必须是**已备案域名 + HTTPS**；本地联调可用 `http://127.0.0.1:3300/api` |
| `devLoginCode` | 本地联调可填 `'dev-demo'`；生产务必留空走真实微信登录 |
| `privacyUpdatedAt` | 隐私指引的更新及生效日期 |
| `contactEmail` | 隐私指引中展示的联系邮箱 |

编辑 `project.config.json`，把 `appid` 换成你自己的小程序 AppID。

> `config.js` 和 `project.config.json` 含你的个人信息，**永远不会提交到仓库**，请勿手动 `git add -f`。

## 在微信开发者工具里跑

1. 打开微信开发者工具 → 导入项目，选择仓库根目录（`app.json` 所在目录）。
2. 完成上面的「本地配置」。
3. 后端需配置 `WX_APPID` / `WX_SECRET` 才能用真实 `wx.login` 登录（见 `server/README.md`）。

## 连本机后端联调

```js
// config.js
baseUrl: 'http://127.0.0.1:3300/api',
devLoginCode: 'dev-demo'
```

后端启动（在 `server/` 目录）：

```bash
npm install
npm run seed        # 可选：写入演示账号数据
npm run start:demo  # 开启 dev- 测试登录，默认端口 3000
```

微信开发者工具需勾选「详情 → 本地设置 → 不校验合法域名、web-view、TLS 版本以及 HTTPS 证书」，否则 http 请求会被拦截。

## 真机调试

1. 电脑和手机连同一 Wi-Fi，查电脑局域网 IP。
2. 把 `baseUrl` 改成 `http://<电脑IP>:3300/api`。
3. 同样勾选「不校验合法域名…」。
4. 点「预览」扫码。后端需监听 `0.0.0.0` 手机才能连上，或用内网穿透。

## 口径实现说明

- 金额对外一律「元」，显示统一两位小数，输入最多两位小数，超出提示不保存；库内以整数「分」存储，无浮点误差。
- `playedAt` 按 `YYYY-MM-DDTHH:mm:00` 传，后端返回上海本地时间，前端直接截取显示，不做时区换算。
- 四家合计：前端实时算「我的 + 已填麻友金额」，为 0 显示绿色提示，不为 0 显示黄色提示，都不拦截保存。
- 胜率 `winRate` 为 0~1 四位小数，界面显示百分比（四舍五入）。
- 日均由后端按自然日数算好；单场最大输 `maxLose` 为负数，界面取绝对值加负号显示。
- 已删麻友 `players[].deleted` 为 true 时标「已删」，新建场次不出现，编辑历史场次保留。
- 麻友头像兼容 emoji 与色值两种形式。

## 数据隔离与隐私

- 所有数据按用户 openid 归属，增删改查均带归属校验。
- 战绩分享使用独立 token 快照，30 天过期；未分享的战绩不公开。
- 麻友间共享需双向绑定 + 对方按单个麻友单独授权，可随时关闭。
- 邀请与分享记录由后端每 24 小时自动清理 30 天前的记录。
- 隐私指引内容见 `pages/privacy/`，联系邮箱从 `config.js` 读取。
