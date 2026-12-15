'use strict';

const crypto = require('crypto');
const express = require('express');
const { asyncHandler, ok } = require('../lib/http');
const { badRequest, notFound } = require('../lib/errors');
const { nowLocalIso } = require('../lib/time');

const router = express.Router();

const TOKEN_RE = /^[a-f0-9]{32}$/;
const INVITE_TTL_DAYS = 7;
const NAME_MAX = 20;
const DEFAULT_NICKNAME = '微信用户';

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** 本地时间字符串（YYYY-MM-DDTHH:mm:ss，上海口径）加 N 天；上海无夏令时，直接按 UTC 分量加减。 */
function addDaysIso(localIso, days) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(localIso);
  const ts =
    Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])) +
    days * 86400000;
  const d = new Date(ts);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}T${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`;
}

function charSlice(s, max) {
  return Array.from(String(s == null ? '' : s)).slice(0, max).join('');
}

function isRealNickname(nickname) {
  const n = String(nickname == null ? '' : nickname).trim();
  return !!n && n !== DEFAULT_NICKNAME;
}

/** 展示用昵称：对方设置过微信昵称就用它，否则“微信用户”。 */
function displayNickname(nickname) {
  return isRealNickname(nickname) ? String(nickname).trim() : DEFAULT_NICKNAME;
}

function isNameTaken(db, userId, name, excludeId = 0) {
  return !!db
    .prepare('SELECT id FROM friend WHERE user_id = ? AND deleted = 0 AND name = ? AND id <> ?')
    .get(userId, name, excludeId);
}

/** 同一用户名下麻友昵称不能重复：重名时自动加「·2」「·3」后缀。 */
function uniqueName(db, userId, base, excludeId = 0) {
  const root = charSlice(String(base == null ? '' : base).trim() || DEFAULT_NICKNAME, NAME_MAX) || DEFAULT_NICKNAME;
  if (!isNameTaken(db, userId, root, excludeId)) return root;
  for (let i = 2; i < 1000; i += 1) {
    const suffix = '·' + i;
    const room = NAME_MAX - Array.from(suffix).length;
    const cand = charSlice(root, room) + suffix;
    if (!isNameTaken(db, userId, cand, excludeId)) return cand;
  }
  return charSlice(root, 12) + '·' + String(Date.now()).slice(-4);
}

function loadInvite(db, token) {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) throw notFound('邀请不存在或已失效');
  const row = db.prepare('SELECT * FROM invite WHERE token = ?').get(token);
  if (!row) throw notFound('邀请不存在或已失效');
  return row;
}

function loadInviteById(db, id) {
  return db.prepare('SELECT * FROM invite WHERE id = ?').get(id);
}

function effectiveStatus(invite, now) {
  if (invite.status === 'pending' && invite.expires_at <= now) return 'expired';
  return invite.status;
}

function inviteView(db, invite, viewer) {
  const inviter = db.prepare('SELECT id, nickname, avatar FROM user WHERE id = ?').get(invite.inviter_user_id);
  // 邀请落地页只展示邀请人信息，不暴露邀请人想把对方绑定为哪个本地麻友
  return {
    token: invite.token,
    status: effectiveStatus(invite, nowLocalIso()),
    friendId: invite.friend_id || null,
    expiresAt: invite.expires_at,
    inviter: inviter
      ? { id: inviter.id, nickname: displayNickname(inviter.nickname), avatar: inviter.avatar || '' }
      : { id: 0, nickname: DEFAULT_NICKNAME, avatar: '' },
    isSelf: viewer.id === invite.inviter_user_id,
    acceptedByMe: invite.status === 'accepted' && invite.invitee_user_id === viewer.id,
    rejectedByMe: invite.status === 'rejected' && invite.invitee_user_id === viewer.id,
  };
}

// POST /api/invites { friendId? } —— 生成（或复用未过期的）邀请
router.post(
  '/',
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const body = req.body || {};
    const has = (key) => Object.prototype.hasOwnProperty.call(body, key);

    let friendId = null;
    if (has('friendId') && body.friendId !== null && body.friendId !== '') {
      friendId = Number(body.friendId);
      if (!Number.isInteger(friendId) || friendId <= 0) throw badRequest('friendId 无效');
      const friend = db
        .prepare('SELECT id, link_user_id FROM friend WHERE id = ? AND user_id = ? AND deleted = 0')
        .get(friendId, req.user.id);
      if (!friend) throw notFound('麻友不存在');
      if (friend.link_user_id) throw badRequest('该麻友已绑定微信，无需邀请');
    }

    const now = nowLocalIso();
    const existing = db
      .prepare(
        `SELECT token, expires_at FROM invite
          WHERE inviter_user_id = ? AND status = 'pending' AND expires_at > ?
            AND (friend_id = ? OR (friend_id IS NULL AND ? IS NULL))
          ORDER BY id DESC LIMIT 1`
      )
      .get(req.user.id, now, friendId, friendId);

    let row = existing;
    if (!row) {
      const token = crypto.randomBytes(16).toString('hex');
      const expiresAt = addDaysIso(now, INVITE_TTL_DAYS);
      db.prepare(
        `INSERT INTO invite (token, inviter_user_id, friend_id, status, created_at, expires_at)
         VALUES (?, ?, ?, 'pending', ?, ?)`
      ).run(token, req.user.id, friendId, now, expiresAt);
      row = { token, expires_at: expiresAt };
    }

    ok(res, {
      token: row.token,
      path: '/pages/invite/invite?t=' + row.token,
      friendId,
      expiresAt: row.expires_at,
    });
  })
);

// GET /api/invites/:token —— 落地页查看邀请状态
router.get(
  '/:token',
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const invite = loadInvite(db, req.params.token);
    ok(res, inviteView(db, invite, req.user));
  })
);

// POST /api/invites/:token/respond { accept: true|false }
router.post(
  '/:token/respond',
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const me = req.user;
    const invite = loadInvite(db, req.params.token);
    const body = req.body || {};
    if (typeof body.accept !== 'boolean') throw badRequest('缺少 accept 参数');

    if (invite.inviter_user_id === me.id) throw badRequest('不能处理自己的邀请');

    const now = nowLocalIso();
    const status = effectiveStatus(invite, now);
    if (status === 'expired') throw badRequest('邀请已过期，请让好友重新生成');
    if (status === 'accepted') {
      if (body.accept && invite.invitee_user_id === me.id) {
        // 本人重复点同意：幂等返回当前状态
        return ok(res, inviteView(db, invite, me));
      }
      throw badRequest('该邀请已被使用');
    }
    if (status === 'rejected') throw badRequest('该邀请已失效，请让好友重新生成');

    if (!body.accept) {
      db.prepare(
        "UPDATE invite SET status = 'rejected', invitee_user_id = ?, responded_at = ? WHERE id = ? AND status = 'pending'"
      ).run(me.id, now, invite.id);
      return ok(res, inviteView(db, loadInviteById(db, invite.id), me));
    }

    const inviter = db.prepare('SELECT id, nickname, avatar FROM user WHERE id = ?').get(invite.inviter_user_id);
    if (!inviter) throw notFound('邀请人不存在');

    // 已经是麻友：直接添加重复邀请时幂等成功，避免重复新增触发唯一约束
    const existingLink = db
      .prepare('SELECT id FROM friend WHERE user_id = ? AND link_user_id = ? AND deleted = 0')
      .get(inviter.id, me.id);
    if (existingLink) {
      if (!invite.friend_id || existingLink.id === invite.friend_id) {
        const upd = db
          .prepare(
            "UPDATE invite SET status = 'accepted', invitee_user_id = ?, responded_at = ? WHERE id = ? AND status = 'pending'"
          )
          .run(me.id, now, invite.id);
        if (upd.changes === 0) throw badRequest('该邀请已被使用');
        return ok(res, inviteView(db, loadInviteById(db, invite.id), me));
      }
      throw badRequest('该微信好友已经是你的麻友，不能再绑定其他麻友');
    }

    const accept = db.transaction(() => {
      // ---------- 1) 邀请人一侧：绑定已有麻友，或新增一条麻友 ----------
      let targetFriendId = null;
      if (invite.friend_id) {
        const target = db
          .prepare('SELECT id, link_user_id, deleted FROM friend WHERE id = ? AND user_id = ?')
          .get(invite.friend_id, inviter.id);
        if (!target || target.deleted) throw badRequest('邀请关联的麻友已被删除，请让好友重新邀请');
        if (target.link_user_id && target.link_user_id !== me.id) throw badRequest('该麻友已绑定其他微信');
        if (target.link_user_id === me.id) {
          targetFriendId = target.id; // 已绑定本人（异常重放），沿用
        } else {
          db.prepare('UPDATE friend SET link_user_id = ?, updated_at = ? WHERE id = ?').run(me.id, now, target.id);
          targetFriendId = target.id;
        }
      } else {
        const name = uniqueName(db, inviter.id, displayNickname(me.nickname));
        const info = db
          .prepare(
            `INSERT INTO friend (user_id, name, avatar, remark, deleted, link_user_id, created_at, updated_at)
             VALUES (?, ?, ?, '', 0, ?, ?, ?)`
          )
          .run(inviter.id, name, me.avatar || '🐼', me.id, now, now);
        targetFriendId = Number(info.lastInsertRowid);
      }

      // ---------- 2) 接受者一侧（双向）：对方还没在我名下则补一条；同名未绑定麻友则沿用 ----------
      const already = db
        .prepare('SELECT id FROM friend WHERE user_id = ? AND link_user_id = ? AND deleted = 0')
        .get(me.id, inviter.id);
      if (!already) {
        const inviterName = displayNickname(inviter.nickname);
        const sameName = db
          .prepare('SELECT id FROM friend WHERE user_id = ? AND link_user_id IS NULL AND deleted = 0 AND name = ?')
          .get(me.id, inviterName);
        if (sameName) {
          db.prepare('UPDATE friend SET link_user_id = ?, updated_at = ? WHERE id = ?').run(inviter.id, now, sameName.id);
        } else {
          const name = uniqueName(db, me.id, inviterName);
          db.prepare(
            `INSERT INTO friend (user_id, name, avatar, remark, deleted, link_user_id, created_at, updated_at)
             VALUES (?, ?, ?, '', 0, ?, ?, ?)`
          ).run(me.id, name, inviter.avatar || '🐼', inviter.id, now, now);
        }
      }

      const upd = db
        .prepare(
          "UPDATE invite SET status = 'accepted', invitee_user_id = ?, responded_at = ? WHERE id = ? AND status = 'pending'"
        )
        .run(me.id, now, invite.id);
      if (upd.changes === 0) throw badRequest('该邀请已被使用');
      return targetFriendId;
    });

    accept();
    ok(res, inviteView(db, loadInviteById(db, invite.id), me));
  })
);

module.exports = router;
