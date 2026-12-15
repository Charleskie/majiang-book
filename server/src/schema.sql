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
