'use strict';

const path = require('path');
const express = require('express');
const { openDb } = require('./db');
const routes = require('./routes');
const { ApiError } = require('./lib/errors');

const DEFAULT_DB_FILE = path.join(__dirname, '..', 'data', 'ledger.db');
const UPLOAD_DIR = path.join(__dirname, '..', 'data', 'uploads');

function resolveDbFile() {
  return process.env.DB_FILE || DEFAULT_DB_FILE;
}

/**
 * 创建 Express 应用。
 * @param {{ db?: import('better-sqlite3').Database }} [options] 传入 db 便于测试（可用内存库）
 */
function createApp(options = {}) {
  const database = options.db || openDb(resolveDbFile());
  const app = express();
  app.locals.db = database;
  app.disable('x-powered-by');
  app.use(express.json({ limit: '4mb' }));

  // 开发期允许小程序原型/网页直接调用
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
    if (req.method === 'OPTIONS') return res.status(204).end();
    next();
  });

  app.get('/health', (req, res) => res.json({ code: 0, data: { ok: true }, msg: 'ok' }));
  app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '30d', fallthrough: true }));
  app.use('/api', routes);

  app.use((req, res) => {
    res.status(404).json({ code: 404, data: null, msg: '接口不存在' });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof ApiError) {
      return res.status(err.code).json({ code: err.code, data: null, msg: err.message });
    }
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({ code: 400, data: null, msg: '请求体不是合法 JSON' });
    }
    if (err && err.type === 'entity.too.large') {
      return res.status(413).json({ code: 413, data: null, msg: '请求内容过大' });
    }
    console.error('[mahjong-ledger] 未处理异常:', err);
    return res.status(500).json({ code: 500, data: null, msg: '服务器内部错误' });
  });

  return app;
}

module.exports = { createApp, resolveDbFile, DEFAULT_DB_FILE };
