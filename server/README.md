# 麻将记账小程序 · 后端

Node.js 18+ + Express + SQLite（better-sqlite3），实现 `docs/design.md` 第 4、5、5.1、5.2 节。

## 快速开始

要求：Node.js >= 18、npm。

```bash
cd server
npm install
npm run seed        # 可选：写入演示账号 dev-demo 的麻友与场次（可重复执行，会重置该账号数据）
npm run start:demo  # 本地演示：自动 ALLOW_DEV_LOGIN=1，默认端口 3000
# 生产/普通启动用 npm start（dev- 测试登录默认关闭）
```

启动后：

```bash
curl http://127.0.0.1:3000/health
curl -X POST http://127.0.0.1:3000/api/login \
  -H 'Content-Type: application/json' \
  -d '{"code":"dev-demo"}'
```

登录返回 `{token, user}`，之后所有请求带 `Authorization: Bearer <token>`。
数据库默认 `server/data/ledger.db`，首次启动自动建表。

开发模式（文件变更自动重启）：

```bash
npm run dev
```

## 测试

```bash
npm test
```

- 使用 Node 内置 `node:test` 和内存 SQLite，接口测试仅监听本机随机端口。
- 接口测试覆盖最近场次的排序、日期筛选、账号隔离、多人战绩关联，以及单人场次的逐小局新建/修改/清空、每轮更换麻友与校验；订阅消息测试覆盖模板配置解析、授权配额、修改申请/审批结果通知、43101 清零、失败保留配额、配额上限与字段截断（测试中替换 `wechat.sendSubscribeMessage`，不发起真实网络请求）。另有小程序金额、补差、报表、日期和分享数据测试，直接引用仓库根目录的 `utils/`。计分局、计分战报与邀请页的端到端用例在本地 `.workbuddy/tests/score-e2e.js`（内存库运行，不入库），覆盖战报生成复用、公开字段、过期与邀请进度 `roundCount`。

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 监听端口 |
| `DB_FILE` | `server/data/ledger.db` | SQLite 文件路径 |
| `TOKEN_SECRET` | 内置开发值 | token HMAC 密钥，生产必须修改 |
| `WX_APPID` / `WX_SECRET` | 空 | 微信小程序登录参数，非 dev- code 需要 |
| `WX_SUBSCRIBE_TEMPLATES` | 空（关闭） | 微信订阅消息模板配置（JSON）。未配置时订阅提醒功能整体关闭，小程序不显示入口；配置格式见下文「订阅消息提醒」 |
| `ALLOW_DEV_LOGIN` | 未设置（关闭） | 设为 `1` 才允许 `dev-` 测试登录；否则 `dev-` code 返回 400。生产环境不要设置。 |

## 目录结构

```
server/
├── src/
│   ├── app.js              # 创建 Express 应用（测试可注入内存库）
│   ├── server.js           # 启动入口
│   ├── db.js               # 打开数据库、建表
│   ├── schema.sql          # 表结构
│   ├── middleware/auth.js  # Bearer token 鉴权
│   ├── routes/             # login / friends / games / calendar+reports / stats
│   └── lib/                # 金额、时间、token、错误、校验、序列化
├── scripts/seed.js         # 种子数据
├── test/                   # 单元 + 接口测试
└── data/                   # 生成的 SQLite 文件（不入库）
```

## 接口约定

- 统一返回 `{ code, data, msg }`，`code = 0` 成功；错误 `data` 为 `null`。
- 错误码即 HTTP 状态码：`400` 参数错、`401` 未登录/过期、`404` 不存在或不属于当前用户、`500` 服务端错误、`502` 微信接口不可用。
- 金额：对外 JSON 数字（元，最多两位小数），库内整数分；入参只接受 JSON number（字符串 400），超过两位小数返回 400，不四舍五入。
- 时间：`playedAt` 为 Asia/Shanghai 本地时间 `YYYY-MM-DDTHH:mm:ss`（无时区偏移）；入参只接受 `YYYY-MM-DD`、`YYYY-MM-DDTHH:mm(:ss)`（视为上海时间）、带 `Z` 或 `±HH:MM` 偏移的 ISO，其他格式（空格分隔、斜杠日期、毫秒、`+0800` 等）一律 400；解析不依赖进程时区。
- 鉴权：`Authorization: Bearer <token>`，有效期 30 天，过期 401，无刷新接口（重新 login）。
- 测试登录：`dev-` 开头的 code 仅在 `ALLOW_DEV_LOGIN=1` 时可用，否则返回 400；非 `dev-` code 需要配置 `WX_APPID/WX_SECRET`（未配置 500）。
- 排序：场次列表统一 `played_at ASC, id ASC`（前端可自行倒序）。
- 软删：麻友、场次删除后列表和统计都不再包含；历史场次里的麻友名字仍正常返回。
- CORS 已放开（`*`），方便前端原型直接联调。

### 接口清单

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/login` | `{code}` → `{token, user}`；`dev-` 前缀需 `ALLOW_DEV_LOGIN=1` |
| GET | `/api/friends` | 未删麻友列表 |
| POST | `/api/friends` | `{name, avatar?, remark?}`（昵称 trim 后 1~20 字符，未删麻友不可重名） |
| PUT | `/api/friends/:id` | 部分字段更新（`name/avatar/remark`） |
| DELETE | `/api/friends/:id` | 软删；重复删除 404 |
| GET | `/api/games` | 可用 `date=YYYY-MM-DD` 或 `from=&to=` 筛选（互斥）。可另传 `recent=1~100` 取最近 N 场，仍按时间和 ID 升序返回 |
| GET | `/api/games/:id` | 单场详情。附带 `rounds:[{roundNo, items:[{friendId, amount}]}]`（无小局为 `[]`；`friendId=0` 表示本人）；由计分局写入时附带当前用户的 `scoreSessionId` |
| POST | `/api/games` | 本场结果：`{playedAt?, location?, myAmount, remark?, players:[{friendId, amount?}]}`，players 1~3 人；`players[].amount` 只接受 number。或逐小局：`{playedAt?, location?, remark?, rounds:[{items:[{friendId, amount}]}]}`，每轮含本人（friendId=0）与 1~3 位麻友（每轮麻友可以不同）、至少一项非 0，最多 200 轮；`myAmount` 与各麻友金额由各轮累计生成，玩家列表为所有出现过的麻友 |
| PUT | `/api/games/:id` | 部分更新；传 `players` 时整体替换。逐小局场次传 `rounds` 时整体替换小局并重算累计；只改时间/地点/备注可省略 `rounds`；传 `rounds: []` 并同时给 `myAmount` 与 `players` 可清空小局改为本场结果 |
| DELETE | `/api/games/:id` | 软删；重复删除 404 |
| GET | `/api/calendar?month=YYYY-MM` | `[{date, count, net}]`，只含有记录的日期 |
| GET | `/api/reports?period=week\|month\|year&date=YYYY-MM-DD` | 周/月/年报 |
| GET | `/api/stats/me` | 我的战绩 |
| GET | `/api/stats/friends` | 麻友战绩列表 |
| GET | `/api/stats/friends/:id` | 单个麻友战绩 + 同场 games |
| GET | `/api/subscribe/status` | 需登录。返回 `{enabled, templates:{[key]:模板ID}, quotas:{[key]:剩余条数}, remain}`；`enabled=false` 表示后端未配置订阅消息模板 |
| POST | `/api/subscribe/grant` | 需登录。`{keys:['editRequest'|'editResult']}`：前端在用户同意微信一次性订阅授权后上报，对应模板配额 +1（单模板上限 5）。未配置或 key 无效返回 400 |
| POST | `/api/score-reports` | 需登录。`{sessionId}`：仅该计分局成员、且本局已保存（`status = 'saved'`）可生成；返回 `{token, path, expiresAt}`。同一局未过期时复用最近一条链接（30 天有效），过期后生成新 token |
| GET | `/api/score-reports/:token` | 公开只读（无需登录）。token 为 32 位小写 hex；不存在/过期/对应局未保存返回 404。返回 `{sessionId, title, savedAt, createdAt, expiresAt, memberCount, roundCount, members:[{id,name,avatar,total}], rounds:[{roundNo, items:[{memberId, amount}]}]}`，只含公开成员字段与该局每轮金额，不返回 `myMemberId`、审批、用户身份等 |

计分与分享相关路由说明：

- `/api/score-invites` 的落地页信息另外返回 `roundCount`（该局已记轮数），供邀请页展示计分进度。
- 战报 token 复用：同 `session_id` 在 `expires_at` 前直接复用最近一条 `score_report_share`，避免重复转发产生多条链接。
- 表 `score_report_share(id, token UNIQUE, session_id, created_by_user_id, created_at, expires_at)`，随 `schema.sql` 在启动时自动建表；房间删除级联清理。

`game.players[]` 返回 `{ friendId, name, deleted, amount }`：`deleted` 表示该麻友是否已软删（历史场次仍返回名字与金额），`amount` 未记录时为 `null`。

### 统计口径（对应 5.1）

- `winRate = win / count`（平局计入分母），返回 0~1 的小数，保留 4 位；`count = 0` 时为 0。
- `bestMonth` / `worstMonth`：`{month, net}` 或 `null`；并列取较早月份。
- `dailyAvg = net / 周期自然日数`（周 7、月按当月天数、年 365/366），两位小数。
- `maxWin` / `maxLose`：单场最大赢 / 最大输，无对应场次为 0（`maxLose ≤ 0`）。
- `trend`：周报 7 天（label 周一~周日）、月报按当月天数（label「N日」）、年报 12 个月（label「N月」）。
- 报表 `friends` 排行按同场次数降序、`friendId` 升序。
- `stats/friends`：返回全部未删麻友（从未同场 `count = 0`）+ 有历史场次的已删麻友（`deleted: true`）；`friendNet` 只汇总记录了该麻友金额的场次，全部未填为 `null`。
- 合计按实际人数由前端核对，未平账也允许保存。
- `played_at` 允许未来时间，不校验。

## 数据模型

```sql
user(id, openid UNIQUE, nickname, created_at)
friend(id, user_id, name, avatar, remark, deleted, created_at, updated_at)
game(id, user_id, played_at, location, my_amount, remark, deleted, created_at, updated_at)
game_player(id, game_id, friend_id, amount)   -- amount 为 NULL 表示未记录
```

索引：`game(user_id, played_at)`、`game_player(friend_id)`、`friend(user_id, deleted)`。
胜负：`my_amount > 0` 胜、`< 0` 负、`= 0` 平。

## 种子数据

`npm run seed` 写入演示账号（`openid = dev:demo`，登录 code 为 `dev-demo`；本地登录需服务端 `ALLOW_DEV_LOGIN=1`，用 `npm run start:demo` 启动）：

- 4 位麻友：老王、小李、阿强、小美
- 26 场跨 10 个月的场次（含平局、未记录麻友金额、跨周边界的数据）

脚本可重复执行，只会重置 `dev:demo` 自己的数据，不影响其它账号。

## 与设计方案的差异 / 补充约定

1. `playedAt` 输出为无偏移的上海本地时间 `YYYY-MM-DDTHH:mm:ss`；入参兼容带时区 ISO 并做换算。
2. `trend[].label` 文案由后端生成：周「周一~周日」、月「N日」、年「N月」（方案只定义了字段，未定义文案）。
3. `PUT /api/games/:id`、`PUT /api/friends/:id` 为部分更新：只更新传入字段；`players` 传入时整体替换。方案只写了 PUT，未细化语义。
4. `GET /api/stats/friends/:id` 额外返回 `deleted` 字段（与列表保持一致），便于前端展示「已删除麻友」。
5. 错误码在 5.1 的 400/401/404 之外扩展了 `500`（服务端/配置错误）和 `502`（微信接口不可用）。
6. `avatar` 额外限制 ≤ 100 字符（方案未规定）；昵称 20、备注/地点 200 按 Q14。
7. `/api` 下未匹配的路径统一返回 404，不做鉴权。
8. `dev-` 前缀登录默认关闭，仅 `ALLOW_DEV_LOGIN=1` 时开启（否则 400）；非 `dev-` code 且未配置 `WX_APPID/WX_SECRET` 时返回 500。
9. `GET /api/games` 默认返回全部匹配记录，首页使用 `?recent=5`。
10. 金额两位小数校验使用 `1e-6` 浮点容差（例如 `0.1+0.2` 的浮点尾差可接受，`12.345` 拒绝）。

## 订阅消息提醒（计分修改审批）

给多人计分的「修改申请 / 审批结果」提供微信服务通知，解决成员不在页面时等待审批的问题。基于**一次性订阅消息**实现（普通工具类小程序一般没有长期订阅），用户每同意一次模板授权、配额 +1；每成功发送一条扣 1。

### 1. 在微信公众平台申请模板

登录 `mp.weixin.qq.com` → 功能 → 订阅消息 → 公共模板库，按小程序类目选用两条模板，例如：

- `editRequest`：待处理提醒类模板，建议字段 `thing1`（牌局/事项）、`thing2`（修改内容摘要）、`time3`（时间）
- `editResult`：审批结果类模板，建议字段 `thing1`（结果摘要）、`thing2`（处理人）、`time3`（时间）

字段名以所选模板详情页展示的关键词编号为准（如 `thing1`、`name2`、`time3`、`phrase4`），把模板 ID 和字段名填入 `WX_SUBSCRIBE_TEMPLATES`。不需要长期订阅能力。

### 2. 配置 `WX_SUBSCRIBE_TEMPLATES`

值是 JSON 字符串，一份 `server/.env.example` 里有完整示例：

```json
{
  "editRequest": {
    "id": "模板ID1",
    "page": "pages/score/score?id={sessionId}",
    "data": { "thing1": "{title}", "thing2": "{summary}", "time3": "{time}" }
  },
  "editResult": {
    "id": "模板ID2",
    "data": { "thing1": "{summary}", "thing2": "{actor}", "time3": "{time}" }
  }
}
```

- `page` 可省略，默认 `pages/score/score?id={sessionId}`（不要以 `/` 开头）。
- `data` 的 key 是模板字段名，value 是带 `{变量}` 的文本；`thing*` 最多 20 字、`name*` 10 字、`phrase*` 5 字、`character_string*` 32 字，超长自动截断。
- 可用变量：
  - `editRequest`：`{title}` 牌局名（默认「多人计分」）、`{requester}` 申请人昵称、`{action}` 如「修改第2轮」/「删除第1轮」/「新增一轮」、`{roundNo}`、`{summary}` 如「修改第2轮，待你同意」、`{memberCount}` 本局人数、`{time}` 形如 `2026年12月24日 23:35`、`{sessionId}`
  - `editResult`：`{title}`、`{actor}` 处理人昵称、`{action}`、`{roundNo}`、`{result}`「已通过」/「被拒绝」、`{summary}` 如「修改第2轮已通过」、`{memberCount}` 本局人数、`{time}`、`{sessionId}`
- 任一 key 未配置则该事件不发；全部未配置时 `GET /api/subscribe/status` 返回 `enabled:false`，小程序隐藏「开启微信修改提醒」入口。
- 修改配置后重启进程生效（`pm2 restart mahjong-ledger --update-env`）；只读环境变量，不需要改表。
- 更换模板 ID 后，旧的授权配额自动失效（按 `wx_subscribe_grant.template_id` 校验）。

### 3. 触发时机与失败处理

| 事件 | 模板 key | 接收人 |
| --- | --- | --- |
| 发起修改/删除/新增一轮申请且需要他人同意 | `editRequest` | 除申请人外的全部在线成员（审批人） |
| 最后一个审批人同意（生效）或任一审批人拒绝 | `editResult` | 申请人 |

- 发送在数据库事务提交后进行；微信接口异常、超时、errcode 非 0 均不回滚业务、不影响审批接口响应，只写 `[subscribe]` 日志。
- 仅当接收人已授权且当前配额 > 0 才发；微信返回 `43101`（拒收/授权用尽）时把配额清零；其他失败（如 `47003` 字段不匹配）保留配额。
- 无审批人（只有本地麻友）时直接生效，不发通知；申请人撤销申请不发结果通知。
- 配额存 `wx_subscribe_grant(user_id, template_key, template_id, quota, updated_at)`，主键 `(user_id, template_key)`，随用户删除级联清理。单模板上限 5，防止前端重复上报无限累加。
- 授权上报 `POST /api/subscribe/grant` 由前端在 `wx.requestSubscribeMessage` 返回 `accept` 后调用；仅接受白名单 key 与当前已配置模板。

### 4. 本地验证

`npm test` 中的 `test/subscribe.test.js` 使用内存库并替换 `wechat.sendSubscribeMessage`，覆盖未配置关闭、授权与配额、待同意/通过/拒绝三类通知、43101 清零、失败保留配额、上限与字段截断。真实送达需在公众平台配好模板后由真人在小程序内点击「开启微信修改提醒」并走一次修改/审批，观察服务端日志 `[subscribe] 已发送` 与微信端通知；若报 `47003`，按日志检查字段名是否与所选模板一致。

## 常见问题

- **better-sqlite3 安装失败**：需要编译环境或预编译包。若 npm 提示 `allow-scripts` 未执行，可运行 `npm approve-scripts better-sqlite3` 或 `npm rebuild better-sqlite3`。
- **重置数据**：删除 `data/ledger.db*` 后重启；或 `npm run seed` 只重置演示账号。
- **换 MySQL**：业务 SQL 集中在 `src/routes/*.js`，表结构见 `src/schema.sql`，替换数据访问层即可。
