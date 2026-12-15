'use strict';

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const SCHEMA_PATH = path.join(__dirname, 'schema.sql');

function columnNames(db, table) {
  return db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
}

function migrate(db) {
  db.exec(fs.readFileSync(SCHEMA_PATH, 'utf8'));
  // 老库补列：user.avatar
  if (columnNames(db, 'user').indexOf('avatar') < 0) {
    db.exec("ALTER TABLE user ADD COLUMN avatar TEXT NOT NULL DEFAULT ''");
  }
  // 老库补列：friend.link_user_id（绑定的小程序用户）
  if (columnNames(db, 'friend').indexOf('link_user_id') < 0) {
    db.exec('ALTER TABLE friend ADD COLUMN link_user_id INTEGER');
  }
  // 老库补列：friend.share_enabled（是否允许该麻友查看我的战绩，按麻友单独授权，默认关闭）
  if (columnNames(db, 'friend').indexOf('share_enabled') < 0) {
    db.exec('ALTER TABLE friend ADD COLUMN share_enabled INTEGER NOT NULL DEFAULT 0');
  }
  // 同一个麻友只能绑定一个微信用户；同一个人对同一好友也不能有两条有效绑定
  db.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_friend_user_link ON friend (user_id, link_user_id) WHERE link_user_id IS NOT NULL AND deleted = 0'
  );
  return db;
}

/**
 * 打开（不存在则创建）数据库并建表。
 * @param {string} file 数据库文件路径，或 ':memory:'
 */
function openDb(file) {
  if (file !== ':memory:') {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }
  const db = new Database(file);
  if (file !== ':memory:') {
    db.pragma('journal_mode = WAL');
  }
  db.pragma('foreign_keys = ON');
  migrate(db);
  return db;
}

function createMemoryDb() {
  return openDb(':memory:');
}

module.exports = { openDb, createMemoryDb, migrate };
