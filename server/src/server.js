'use strict';

const { createApp, resolveDbFile } = require('./app');
const { startCleanup } = require('./lib/cleanup');

const PORT = Number(process.env.PORT) || 3000;
const app = createApp();

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[mahjong-ledger] 后端已启动: http://127.0.0.1:${PORT}/api`);
  console.log(`[mahjong-ledger] 数据库文件: ${resolveDbFile()}`);
  // 定期清理 30 天前的邀请与战绩分享记录（启动时立即执行一次，之后每 24 小时）
  startCleanup(app.locals.db);
});
