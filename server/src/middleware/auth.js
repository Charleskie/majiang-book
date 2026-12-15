'use strict';

const { unauthorized } = require('../lib/errors');
const { verifyToken } = require('../lib/token');

/** 校验 Authorization: Bearer <token>，并把当前用户挂到 req.user。 */
function authRequired(req, res, next) {
  const header = req.get('authorization') || '';
  const m = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!m) return next(unauthorized());
  const userId = verifyToken(m[1]);
  if (!userId) return next(unauthorized());
  const user = req.app.locals.db
    .prepare('SELECT id, openid, nickname, avatar FROM user WHERE id = ?')
    .get(userId);
  if (!user) return next(unauthorized('用户不存在，请重新登录'));
  req.user = user;
  next();
}

module.exports = { authRequired };
