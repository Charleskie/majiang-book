-- 麻将记账后端数据结构（SQLite）
-- 金额统一以“分”为单位存储（整数），对外接口换算为“元”。

CREATE TABLE IF NOT EXISTS user (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  openid     TEXT NOT NULL UNIQUE,
  nickname   TEXT NOT NULL DEFAULT '',
  avatar     TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS friend (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES user (id),
  name         TEXT NOT NULL,
  avatar       TEXT,
  remark       TEXT,
  deleted      INTEGER NOT NULL DEFAULT 0,
  link_user_id INTEGER,                  -- 关联的小程序用户 id；NULL 表示手动录入的普通麻友
  share_enabled INTEGER NOT NULL DEFAULT 0, -- 1=允许该已绑定麻友查看我的战绩（按麻友单独授权，默认关闭）
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS game (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES user (id),
  played_at  TEXT NOT NULL,               -- 本地时间 ISO：YYYY-MM-DDTHH:mm:ss（Asia/Shanghai）
  location   TEXT,
  my_amount  INTEGER NOT NULL,            -- 分
  remark     TEXT,
  deleted    INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS game_player (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id   INTEGER NOT NULL REFERENCES game (id) ON DELETE CASCADE,
  friend_id INTEGER NOT NULL REFERENCES friend (id),
  amount    INTEGER,                      -- 分；NULL 表示未记录该麻友输赢
  UNIQUE (game_id, friend_id)
);

-- 微信好友邀请：邀请人 A 生成 token → 分享卡片给 B → B 点开同意后双向绑定为麻友
CREATE TABLE IF NOT EXISTS invite (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  token           TEXT NOT NULL UNIQUE,
  inviter_user_id INTEGER NOT NULL REFERENCES user (id),
  friend_id       INTEGER,                -- NULL=新增麻友；否则绑定到邀请人名下的该麻友
  invitee_user_id INTEGER,                -- 同意/拒绝的微信用户
  status          TEXT NOT NULL DEFAULT 'pending',  -- pending | accepted | rejected
  created_at      TEXT NOT NULL,
  responded_at    TEXT,
  expires_at      TEXT NOT NULL
);

-- 战绩分享：只有用户主动生成分享时才创建只读快照；未分享的战绩没有任何公开入口
-- period=day|week|month，range_from/range_to 为上海本地日期（含首尾）
CREATE TABLE IF NOT EXISTS share (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  token           TEXT NOT NULL UNIQUE,
  owner_user_id   INTEGER NOT NULL REFERENCES user (id),
  period          TEXT NOT NULL,          -- day | week | month
  anchor_date     TEXT NOT NULL,          -- 生成时选择的锚点日期 YYYY-MM-DD
  range_from      TEXT NOT NULL,          -- 快照范围起 YYYY-MM-DD
  range_to        TEXT NOT NULL,          -- 快照范围止 YYYY-MM-DD
  view_count      INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL,
  expires_at      TEXT NOT NULL,
  revoked_at      TEXT                    -- 非空表示已取消分享
);

-- 分享给指定麻友（小程序内可见）：麻友需已绑定微信用户（link_user_id）
CREATE TABLE IF NOT EXISTS share_recipient (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  share_id     INTEGER NOT NULL REFERENCES share (id) ON DELETE CASCADE,
  to_user_id   INTEGER NOT NULL REFERENCES user (id),
  to_friend_id INTEGER,
  created_at   TEXT NOT NULL,
  read_at      TEXT,
  UNIQUE (share_id, to_user_id)
);

CREATE INDEX IF NOT EXISTS idx_game_user_played ON game (user_id, played_at);
CREATE INDEX IF NOT EXISTS idx_game_player_friend ON game_player (friend_id);
CREATE INDEX IF NOT EXISTS idx_friend_user ON friend (user_id, deleted);
CREATE INDEX IF NOT EXISTS idx_invite_inviter ON invite (inviter_user_id, status);
CREATE INDEX IF NOT EXISTS idx_share_owner ON share (owner_user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_share_recipient_user ON share_recipient (to_user_id, read_at);

-- ==================== 多人多轮计分 ====================
-- 计分局：发起人选麻友（本地麻友 / 已绑定微信麻友 / 邀请加入的微信好友）后持续记分；
-- 点击保存后为所有有账号的参与者各写一条战绩；此后修改已保存记录需经其他被邀请麻友全部同意。
CREATE TABLE IF NOT EXISTS score_session (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_user_id INTEGER NOT NULL REFERENCES user (id),
  title         TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'open',   -- open=计分中 | saved=已保存
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  saved_at      TEXT
);

CREATE TABLE IF NOT EXISTS score_member (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES score_session (id) ON DELETE CASCADE,
  user_id    INTEGER,                 -- 小程序用户（发起人 / 已绑定微信麻友 / 邀请加入的麻友）
  friend_id  INTEGER,                 -- 发起人名下的本地麻友
  role       TEXT NOT NULL,           -- owner | member | local
  name       TEXT NOT NULL DEFAULT '',
  avatar     TEXT NOT NULL DEFAULT '',
  joined_at  TEXT NOT NULL,
  UNIQUE (session_id, user_id),
  UNIQUE (session_id, friend_id)
);

CREATE TABLE IF NOT EXISTS score_round (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id         INTEGER NOT NULL REFERENCES score_session (id) ON DELETE CASCADE,
  round_no           INTEGER NOT NULL,
  created_by_user_id INTEGER NOT NULL REFERENCES user (id),
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  UNIQUE (session_id, round_no)
);

CREATE TABLE IF NOT EXISTS score_round_item (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  round_id  INTEGER NOT NULL REFERENCES score_round (id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES score_member (id) ON DELETE CASCADE,
  amount    INTEGER NOT NULL,          -- 分，正赢负输
  UNIQUE (round_id, member_id)
);

CREATE TABLE IF NOT EXISTS score_invite (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  token           TEXT NOT NULL UNIQUE,
  session_id      INTEGER NOT NULL REFERENCES score_session (id) ON DELETE CASCADE,
  inviter_user_id INTEGER NOT NULL REFERENCES user (id),
  created_at      TEXT NOT NULL,
  expires_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS score_edit_request (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id           INTEGER NOT NULL REFERENCES score_session (id) ON DELETE CASCADE,
  requested_by_user_id INTEGER NOT NULL REFERENCES user (id),
  action               TEXT NOT NULL,           -- add_round | update_round | delete_round
  round_id             INTEGER,                 -- 目标轮次（add_round 为空）
  payload              TEXT NOT NULL DEFAULT '{}',
  status               TEXT NOT NULL DEFAULT 'pending',  -- pending | approved | rejected | cancelled
  created_at           TEXT NOT NULL,
  decided_at           TEXT
);

CREATE TABLE IF NOT EXISTS score_edit_approval (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id       INTEGER NOT NULL REFERENCES score_edit_request (id) ON DELETE CASCADE,
  approver_user_id INTEGER NOT NULL REFERENCES user (id),
  status           TEXT NOT NULL DEFAULT 'pending',   -- pending | approved | rejected
  decided_at       TEXT,
  UNIQUE (request_id, approver_user_id)
);

-- 保存计分时生成的战绩映射：每个有账号的参与者一条 game
CREATE TABLE IF NOT EXISTS score_session_game (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES score_session (id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES user (id),
  game_id    INTEGER NOT NULL REFERENCES game (id),
  created_at TEXT NOT NULL,
  UNIQUE (session_id, user_id)
);

-- 已保存计分局的战报分享：凭 token 只读查看本局排名与每轮明细，用于转发到麻友群
CREATE TABLE IF NOT EXISTS score_report_share (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  token              TEXT NOT NULL UNIQUE,
  session_id         INTEGER NOT NULL REFERENCES score_session (id) ON DELETE CASCADE,
  created_by_user_id INTEGER NOT NULL REFERENCES user (id),
  created_at         TEXT NOT NULL,
  expires_at         TEXT NOT NULL
);

-- 微信订阅消息授权配额：用户每同意一次一次性模板授权，配额 +1；发送成功后 -1
CREATE TABLE IF NOT EXISTS wx_subscribe_grant (
  user_id      INTEGER NOT NULL REFERENCES user (id) ON DELETE CASCADE,
  template_key TEXT NOT NULL,               -- editRequest（待同意提醒）| editResult（审批结果）
  template_id  TEXT NOT NULL,               -- 授权时的模板 ID；配置换模板后旧配额不生效
  quota        INTEGER NOT NULL DEFAULT 0,
  updated_at   TEXT NOT NULL,
  PRIMARY KEY (user_id, template_key)
);

CREATE INDEX IF NOT EXISTS idx_score_member_session ON score_member (session_id);
CREATE INDEX IF NOT EXISTS idx_score_member_user ON score_member (user_id);
CREATE INDEX IF NOT EXISTS idx_score_round_session ON score_round (session_id, round_no);
CREATE INDEX IF NOT EXISTS idx_score_invite_session ON score_invite (session_id);
CREATE INDEX IF NOT EXISTS idx_score_edit_session ON score_edit_request (session_id, status);
CREATE INDEX IF NOT EXISTS idx_score_game_session ON score_session_game (session_id);
CREATE INDEX IF NOT EXISTS idx_score_report_session ON score_report_share (session_id);

-- ==================== 单人场次的逐小局记录 ====================
-- 记一场时可选「记本场结果」或「逐小局记录」；逐小局保存时把各轮累计写入 game.my_amount / game_player.amount。
CREATE TABLE IF NOT EXISTS game_round (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id    INTEGER NOT NULL REFERENCES game (id) ON DELETE CASCADE,
  round_no   INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (game_id, round_no)
);

CREATE TABLE IF NOT EXISTS game_round_item (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  round_id  INTEGER NOT NULL REFERENCES game_round (id) ON DELETE CASCADE,
  friend_id INTEGER NOT NULL,             -- 0 表示本人；其余为用户名下的麻友 id
  amount    INTEGER NOT NULL,             -- 分，正赢负输
  UNIQUE (round_id, friend_id)
);

CREATE INDEX IF NOT EXISTS idx_game_round_game ON game_round (game_id, round_no);
