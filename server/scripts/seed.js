'use strict';

/**
 * 种子数据脚本：写入演示账号 dev:demo 及其麻友、场次。
 * 用法：npm run seed（会重置 dev:demo 的数据，其他账号不受影响）
 * 之后可用 code = "dev-demo" 登录。
 */

const path = require('path');
const { openDb } = require('../src/db');
const { toCents } = require('../src/lib/money');
const { todayLocal, nowLocalIso, parseDate, addDays, formatTs } = require('../src/lib/time');

const DB_FILE = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'ledger.db');
const OPENID = 'dev:demo';
const NICKNAME = '开发用户';

const FRIENDS = [
  { name: '老王', avatar: '🀄', remark: '常驻牌搭子' },
  { name: '小李', avatar: '#4A90D9', remark: '' },
  { name: '阿强', avatar: '🐯', remark: '只打周末' },
  { name: '小美', avatar: '#F5A623', remark: '' },
];

// offset：相对今天的天数；players: [麻友下标, 该麻友输赢(元，可为 null)]
const GAMES = [
  { offset: 0, time: '20:30', my: 120, location: '老王家里', remark: '四家合计 -120', players: [[0, -40], [1, -50], [2, -30]] },
  { offset: 0, time: '13:00', my: -80, location: '茶馆', remark: '', players: [[1, 30], [2, 50]] },
  { offset: -1, time: '19:30', my: 35, location: null, remark: '', players: [[0, -35]] },
  { offset: -2, time: '20:00', my: 0, location: '棋牌室', remark: '平手', players: [[2, null]] },
  { offset: -3, time: '14:00', my: -150, location: null, remark: '', players: [[0, 60], [1, null]] },
  { offset: -6, time: '19:00', my: 200, location: '老王家里', remark: '', players: [[1, -80], [3, -120]] },
  { offset: -8, time: '20:30', my: -45, location: null, remark: '', players: [[2, 20], [3, null]] },
  { offset: -9, time: '13:30', my: 12, location: '茶馆', remark: '', players: [[0, null]] },
  { offset: -13, time: '19:00', my: -99, location: null, remark: '', players: [[1, 40], [3, 59]] },
  { offset: -15, time: '20:00', my: 7, location: null, remark: '', players: [[0, null], [2, null]] },
  { offset: -20, time: '19:30', my: -220, location: '棋牌室', remark: '', players: [[1, 90], [2, 130]] },
  { offset: -27, time: '20:00', my: 88, location: null, remark: '', players: [[0, -30], [3, -58]] },
  { offset: -34, time: '14:00', my: 4, location: '茶馆', remark: '', players: [[1, null], [2, null], [3, null]] },
  { offset: -41, time: '19:00', my: 150, location: null, remark: '', players: [[0, -60], [1, -90]] },
  { offset: -55, time: '20:30', my: -60, location: null, remark: '', players: [[2, 25]] },
  { offset: -62, time: '13:00', my: 250, location: '老王家里', remark: '', players: [[0, -100], [3, -150]] },
  { offset: -75, time: '19:30', my: -125, location: null, remark: '', players: [[1, 50], [2, 75]] },
  { offset: -90, time: '20:00', my: 90, location: '棋牌室', remark: '', players: [[0, null], [3, null]] },
  { offset: -120, time: '19:00', my: 0, location: null, remark: '', players: [[1, null]] },
  { offset: -150, time: '20:30', my: -70, location: null, remark: '', players: [[0, 30], [2, 40]] },
  { offset: -180, time: '13:30', my: 180, location: '茶馆', remark: '', players: [[1, -70], [3, -110]] },
  { offset: -210, time: '19:00', my: -110, location: null, remark: '', players: [[0, 50], [1, 60]] },
  { offset: -240, time: '20:00', my: 30, location: null, remark: '', players: [[2, null], [3, null]] },
  { offset: -270, time: '19:30', my: -33, location: null, remark: '', players: [[0, null], [1, null]] },
  { offset: -300, time: '20:30', my: 66, location: '老王家里', remark: '', players: [[1, -20], [2, -46]] },
  { offset: -330, time: '13:00', my: -18, location: null, remark: '', players: [[3, null]] },
];

function main() {
  const db = openDb(DB_FILE);
  const nowIso = nowLocalIso();
  const today = todayLocal();
  const todayTs = parseDate(today).ts;

  const seed = db.transaction(() => {
    let user = db.prepare('SELECT id FROM user WHERE openid = ?').get(OPENID);
    if (!user) {
      const info = db.prepare('INSERT INTO user (openid, nickname, created_at) VALUES (?, ?, ?)').run(OPENID, NICKNAME, nowIso);
      user = { id: Number(info.lastInsertRowid) };
    }

    // 只清空 dev:demo 自己的数据，保证脚本可重复执行
    db.prepare('DELETE FROM game_player WHERE game_id IN (SELECT id FROM game WHERE user_id = ?)').run(user.id);
    db.prepare('DELETE FROM game WHERE user_id = ?').run(user.id);
    db.prepare('DELETE FROM friend WHERE user_id = ?').run(user.id);

    const insertFriend = db.prepare(
      'INSERT INTO friend (user_id, name, avatar, remark, deleted, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)'
    );
    const friendIds = FRIENDS.map((f) => {
      const info = insertFriend.run(user.id, f.name, f.avatar, f.remark || null, nowIso, nowIso);
      return Number(info.lastInsertRowid);
    });

    const insertGame = db.prepare(
      `INSERT INTO game (user_id, played_at, location, my_amount, remark, deleted, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
    );
    const insertPlayer = db.prepare('INSERT INTO game_player (game_id, friend_id, amount) VALUES (?, ?, ?)');

    let minDate = null;
    let maxDate = null;
    for (const g of GAMES) {
      const date = formatTs(addDays(todayTs, g.offset));
      const playedAt = `${date}T${g.time}:00`;
      const info = insertGame.run(
        user.id,
        playedAt,
        g.location,
        toCents(g.my, { required: true }),
        g.remark || null,
        nowIso,
        nowIso
      );
      const gameId = Number(info.lastInsertRowid);
      for (const [idx, amount] of g.players) {
        insertPlayer.run(gameId, friendIds[idx], amount === null ? null : toCents(amount));
      }
      if (!minDate || date < minDate) minDate = date;
      if (!maxDate || date > maxDate) maxDate = date;
    }
    return { user, friendIds, minDate, maxDate };
  });

  const result = seed();
  db.close();

  console.log('✅ 种子数据已写入');
  console.log(`   登录 code: dev-demo`);
  console.log(`   用户: ${OPENID}（id=${result.user.id}）`);
  console.log(`   麻友: ${FRIENDS.length} 个`);
  console.log(`   场次: ${GAMES.length} 场（${result.minDate} ~ ${result.maxDate}）`);
  console.log(`   数据库: ${DB_FILE}`);
  console.log('');
  console.log('   提示：dev- 登录默认关闭，本地演示请用 ALLOW_DEV_LOGIN=1 npm start（或 npm run start:demo）');
}

main();
