'use strict';

const fs = require('fs');
const path = require('path');
const { asyncHandler, ok } = require('../lib/http');
const { ApiError, badRequest } = require('../lib/errors');
const { str } = require('../lib/validate');

const UPLOAD_DIR = path.join(__dirname, '..', '..', 'data', 'uploads');
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const ALLOWED_EXT = ['jpg', 'png', 'webp'];

function publicUser(row) {
  return { id: row.id, nickname: row.nickname || '', avatar: row.avatar || '' };
}

function removeLocalAvatar(avatar) {
  if (!avatar || typeof avatar !== 'string' || avatar.indexOf('/uploads/') !== 0) return;
  const name = path.basename(avatar);
  if (!name || name !== avatar.slice('/uploads/'.length)) return;
  const file = path.join(UPLOAD_DIR, name);
  try { fs.unlinkSync(file); } catch (e) {}
}

// GET /api/me
const getMe = asyncHandler(async (req, res) => {
  ok(res, publicUser(req.user));
});

// PUT /api/me { nickname }
const updateMe = asyncHandler(async (req, res) => {
  const body = req.body || {};
  if (body.nickname === undefined) throw badRequest('缺少昵称');
  const nickname = str(body.nickname, '昵称', { required: true, max: 20 });
  req.app.locals.db.prepare('UPDATE user SET nickname = ? WHERE id = ?').run(nickname, req.user.id);
  ok(res, { id: req.user.id, nickname, avatar: req.user.avatar || '' });
});

// POST /api/me/avatar { data: base64, ext: jpg|png|webp }
const uploadAvatar = asyncHandler(async (req, res) => {
  const body = req.body || {};
  const raw = typeof body.data === 'string' ? body.data : '';
  let ext = String(body.ext || 'jpg').toLowerCase();
  if (ext === 'jpeg') ext = 'jpg';
  if (ALLOWED_EXT.indexOf(ext) < 0) throw badRequest('仅支持 jpg / png / webp 头像');
  if (!raw) throw badRequest('缺少头像数据');
  const m = /^data:image\/[a-zA-Z+]+;base64,(.*)$/.exec(raw);
  const b64 = m ? m[1] : raw;
  let buf;
  try {
    buf = Buffer.from(b64, 'base64');
  } catch (e) {
    throw badRequest('头像数据无效');
  }
  if (!buf || !buf.length) throw badRequest('头像数据无效');
  if (buf.length > MAX_AVATAR_BYTES) throw new ApiError(413, '头像不能超过 2MB');
  const isJpg = buf[0] === 0xff && buf[1] === 0xd8;
  const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e;
  const isWebp = buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
  const magicOk = ext === 'png' ? isPng : ext === 'webp' ? isWebp : isJpg;
  if (!magicOk) throw badRequest('头像文件格式不正确');
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const filename = 'u' + req.user.id + '-' + Date.now() + '.' + ext;
  fs.writeFileSync(path.join(UPLOAD_DIR, filename), buf, { mode: 0o644 });
  const avatar = '/uploads/' + filename;
  const old = req.user.avatar || '';
  req.app.locals.db.prepare('UPDATE user SET avatar = ? WHERE id = ?').run(avatar, req.user.id);
  if (old && old !== avatar) removeLocalAvatar(old);
  ok(res, { id: req.user.id, nickname: req.user.nickname || '', avatar });
});

module.exports = { getMe, updateMe, uploadAvatar, UPLOAD_DIR };
