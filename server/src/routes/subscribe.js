'use strict';

const express = require('express');
const { asyncHandler, ok } = require('../lib/http');
const subscribe = require('../lib/subscribe');

const router = express.Router();

// GET /api/subscribe/status —— 当前用户可用的订阅模板与剩余提醒配额
router.get(
  '/status',
  asyncHandler((req, res) => {
    ok(res, subscribe.statusFor(req.app.locals.db, req.user.id));
  })
);

// POST /api/subscribe/grant { keys: ['editRequest','editResult'] } —— 用户同意订阅授权后记录配额
router.post(
  '/grant',
  asyncHandler((req, res) => {
    const keys = (req.body || {}).keys;
    ok(res, subscribe.grant(req.app.locals.db, req.user.id, keys));
  })
);

module.exports = router;
