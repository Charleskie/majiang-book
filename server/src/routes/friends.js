'use strict';

const express = require('express');
const { asyncHandler, ok, parseId } = require('../lib/http');
const { badRequest, notFound } = require('../lib/errors');
const { str } = require('../lib/validate');
const { nowLocalIso } = require('../lib/time');
const { joinLinkedUser, displayNameSql, displayAvatarSql } = require('../lib/friendDisplay');

const router = express.Router();

const COLS = `f.id, ${displayNameSql('f', 'lu')} AS name, ${displayAvatarSql('f', 'lu')} AS avatar,
  f.remark, f.link_user_id AS linkUserId, f.created_at AS createdAt, f.updated_at AS updatedAt`;

function toFriend(row) {
  return {
    id: row.id,
    name: row.name,
    avatar: row.avatar,
    remark: row.remark || '',
    linked: row.linkUserId != null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function findRawFriend(db, userId, id) {
  return db.prepare('SELECT * FROM friend WHERE id = ? AND user_id = ? AND deleted = 0').get(id, userId);
}

function findFriend(db, userId, id) {
  const row = db
    .prepare(
      `SELECT ${COLS} FROM friend f ${joinLinkedUser('f', 'lu')} WHERE f.id = ? AND f.user_id = ? AND f.deleted = 0`
    )
    .get(id, userId);
  return row ? toFriend(row) : null;
}

function nameTaken(db, userId, name, excludeId = 0) {
  const row = db
    .prepare('SELECT id FROM friend WHERE user_id = ? AND deleted = 0 AND name = ? AND id <> ?')
    .get(userId, name, excludeId);
  return !!row;
}

function requireName(body) {
  return str(body.name, '昵称', { required: true, max: 20 });
}

// GET /api/friends —— 只返回未删除麻友（绑定微信的麻友：昵称/头像按对方最新资料展示）
router.get(
  '/',
  asyncHandler((req, res) => {
    const rows = req.app.locals.db
      .prepare(
        `SELECT ${COLS} FROM friend f ${joinLinkedUser('f', 'lu')}
          WHERE f.user_id = ? AND f.deleted = 0 ORDER BY f.id ASC`
      )
      .all(req.user.id);
    ok(res, rows.map(toFriend));
  })
);

// POST /api/friends
router.post(
  '/',
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const body = req.body || {};
    const name = requireName(body);
    if (nameTaken(db, req.user.id, name)) throw badRequest('麻友昵称已存在');
    const avatar = str(body.avatar, '头像', { max: 100 });
    const remark = str(body.remark, '备注', { max: 200 });

    const now = nowLocalIso();
    const info = db
      .prepare(
        `INSERT INTO friend (user_id, name, avatar, remark, deleted, link_user_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, 0, NULL, ?, ?)`
      )
      .run(req.user.id, name, avatar, remark, now, now);
    ok(res, findFriend(db, req.user.id, Number(info.lastInsertRowid)));
  })
);

// PUT /api/friends/:id —— 部分字段更新；已绑定微信的麻友只允许改备注（昵称头像自动同步）
router.put(
  '/:id',
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const id = parseId(req.params.id);
    const existing = findRawFriend(db, req.user.id, id);
    if (!existing) throw notFound('麻友不存在');

    const body = req.body || {};
    const has = (key) => Object.prototype.hasOwnProperty.call(body, key);

    if (existing.link_user_id && (has('name') || has('avatar'))) {
      throw badRequest('已绑定微信的麻友，昵称和头像自动同步，只能修改备注');
    }

    const name = has('name') ? requireName(body) : existing.name;
    if (has('name') && nameTaken(db, req.user.id, name, id)) throw badRequest('麻友昵称已存在');
    const avatar = has('avatar') ? str(body.avatar, '头像', { max: 100 }) : existing.avatar;
    const remark = has('remark') ? str(body.remark, '备注', { max: 200 }) : existing.remark;

    db.prepare('UPDATE friend SET name = ?, avatar = ?, remark = ?, updated_at = ? WHERE id = ?').run(
      name,
      avatar,
      remark,
      nowLocalIso(),
      id
    );
    ok(res, findFriend(db, req.user.id, id));
  })
);

// DELETE /api/friends/:id —— 软删并解除微信绑定；历史场次仍显示当时的名字
router.delete(
  '/:id',
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const id = parseId(req.params.id);
    const info = db
      .prepare(
        'UPDATE friend SET deleted = 1, link_user_id = NULL, updated_at = ? WHERE id = ? AND user_id = ? AND deleted = 0'
      )
      .run(nowLocalIso(), id, req.user.id);
    if (info.changes === 0) throw notFound('麻友不存在');
    ok(res, { id });
  })
);

module.exports = router;
