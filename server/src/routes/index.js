'use strict';

const express = require('express');
const auth = require('./auth');
const me = require('./me');
const { authRequired } = require('../middleware/auth');

const router = express.Router();

// 公开接口
router.post('/login', auth.login);

// 以下接口都需要登录
const meRouter = express.Router();
meRouter.get('/', me.getMe);
meRouter.put('/', me.updateMe);
meRouter.post('/avatar', me.uploadAvatar);
router.use('/me', authRequired, meRouter);

router.use('/friends', authRequired, require('./friends'));
router.use('/invites', authRequired, require('./invites'));
// 麻友战绩共享：开关 + 已绑定麻友之间互看单天/单周/单月战绩（需对方开启）
router.use('/friend-share', authRequired, require('./friendShare'));
router.use('/games', authRequired, require('./games'));
// 多人多轮协作计分：/score-sessions 管理计分局，/score-invites 处理扫码/转发加入
router.use('/score-sessions', authRequired, require('./scoreSessions'));
router.use('/score-invites', authRequired, require('./scoreInvites'));
// 计分战报分享：POST /score-reports 需登录（已保存计分局成员），GET /score-reports/:token 凭 token 公开只读
router.use('/score-reports', require('./scoreReports'));
// 微信订阅消息提醒：查询可用模板与配额、记录用户授权（均需登录）
router.use('/subscribe', authRequired, require('./subscribe'));
router.use('/stats', authRequired, require('./stats'));
// 战绩分享：/shares 内除 GET /shares/:token（凭专属 token 公开只读）外，其余路由自带 authRequired
router.use('/shares', require('./shares'));

const reports = require('./reports');
router.get('/calendar', authRequired, reports.calendar);
router.get('/reports', authRequired, reports.reports);

// /api 下未匹配的路径统一 404（避免未登录时被鉴权中间件拦成 401）
router.use((req, res) => {
  res.status(404).json({ code: 404, data: null, msg: '接口不存在' });
});

module.exports = router;
