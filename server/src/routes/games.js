'use strict';

const express = require('express');
const { asyncHandler, ok, parseId } = require('../lib/http');
const { badRequest, notFound } = require('../lib/errors');
const { toCents, toYuan } = require('../lib/money');
const { str } = require('../lib/validate');
const { nowLocalIso, normalizePlayedAt, parseDate, dayRange } = require('../lib/time');
const { toGame } = require('../lib/serialize');

const router = express.Router();

const GAME_COLS = 'id, played_at, location, my_amount, remark';

function getGameRow(db, id, userId) {
  const row = db
    .prepare(`SELECT ${GAME_COLS} FROM game WHERE id = ? AND user_id = ? AND deleted = 0`)
    .get(id, userId);
  if (!row) throw notFound('场次不存在');
  return row;
}

/**
 * 校验 players：1~3 人、不重复、属于当前用户。
 * 新建时已删麻友不能选；编辑时可保留原已删麻友（keepDeletedIds），但不能新增其它已删麻友。
 */
function validatePlayers(db, userId, players, { keepDeletedIds = new Set() } = {}) {
  if (!Array.isArray(players) || players.length < 1 || players.length > 3) {
    throw badRequest('players 需要 1~3 人');
  }
  const seen = new Set();
  const result = [];
  const findFriend = db.prepare('SELECT id, deleted FROM friend WHERE id = ? AND user_id = ?');

  for (const item of players) {
    if (!item || typeof item !== 'object') throw badRequest('players 元素格式不正确');
    const friendId = Number(item.friendId);
    if (!Number.isInteger(friendId) || friendId <= 0) throw badRequest('friendId 无效');
    if (seen.has(friendId)) throw badRequest('players 中不能有重复的 friendId');
    seen.add(friendId);

    const friend = findFriend.get(friendId, userId);
    if (!friend) throw badRequest(`麻友 ${friendId} 不存在`);
    if (friend.deleted && !keepDeletedIds.has(friendId)) throw badRequest('不能选择已删除的麻友');

    result.push({ friendId, amount: toCents(item.amount, { field: '麻友金额' }) });
  }
  return result;
}

function insertPlayers(db, gameId, players) {
  const stmt = db.prepare('INSERT INTO game_player (game_id, friend_id, amount) VALUES (?, ?, ?)');
  for (const p of players) stmt.run(gameId, p.friendId, p.amount);
}

const MAX_ROUNDS = 200;

/** 场次是否已有逐小局记录。 */
function hasRounds(db, gameId) {
  return !!db.prepare('SELECT 1 FROM game_round WHERE game_id = ? LIMIT 1').get(gameId);
}

/** 场次的小局明细：轮次按 1..N 升序，每轮明细本人（friendId=0）在前，其余按录入顺序。 */
function roundsOf(db, gameId) {
  const rounds = db
    .prepare('SELECT id, round_no FROM game_round WHERE game_id = ? ORDER BY round_no ASC, id ASC')
    .all(gameId);
  const itemStmt = db.prepare(
    'SELECT friend_id AS friendId, amount FROM game_round_item WHERE round_id = ? ORDER BY CASE WHEN friend_id = 0 THEN 0 ELSE 1 END, id ASC'
  );
  return rounds.map((round) => ({
    roundNo: round.round_no,
    items: itemStmt.all(round.id).map((it) => ({ friendId: it.friendId, amount: toYuan(it.amount) })),
  }));
}

/**
 * 校验逐小局数据：
 * - 1~200 轮，每轮包含本人（friendId=0）与相同的 1~3 位麻友，不能重复；
 * - 金额均为数字（元），每轮至少有一项非 0；
 * - 返回规范化后的每轮明细（分）及按小局累计得到的本场总输赢与各麻友输赢。
 */
function validateRounds(db, userId, rawRounds, { keepDeletedIds = new Set() } = {}) {
  if (!Array.isArray(rawRounds)) throw badRequest('rounds 需为数组');
  if (!rawRounds.length) throw badRequest('至少记录一轮小局');
  if (rawRounds.length > MAX_ROUNDS) throw badRequest(`小局最多 ${MAX_ROUNDS} 轮`);

  const findFriend = db.prepare('SELECT id, deleted FROM friend WHERE id = ? AND user_id = ?');
  let participantKey = null;
  let friendOrder = [];
  const rounds = [];

  for (let ri = 0; ri < rawRounds.length; ri += 1) {
    const round = rawRounds[ri];
    const label = `第 ${ri + 1} 轮`;
    if (!round || typeof round !== 'object' || Array.isArray(round)) throw badRequest(`${label}格式不正确`);
    const items = round.items;
    if (!Array.isArray(items) || items.length < 2 || items.length > 4) {
      throw badRequest(`${label}需包含你和 1~3 位麻友`);
    }

    const amounts = new Map();
    for (const item of items) {
      if (!item || typeof item !== 'object') throw badRequest(`${label}明细格式不正确`);
      const friendId = Number(item.friendId);
      if (!Number.isInteger(friendId) || friendId < 0) throw badRequest('friendId 无效');
      if (amounts.has(friendId)) throw badRequest(`${label}不能有重复的参与者`);
      const cents = toCents(item.amount, { required: true, field: friendId === 0 ? '我的金额' : '麻友金额' });
      amounts.set(friendId, cents);
    }
    if (!amounts.has(0)) throw badRequest(`${label}需包含我的金额`);

    const friendIds = [];
    for (const item of items) {
      const friendId = Number(item.friendId);
      if (friendId !== 0) friendIds.push(friendId);
    }
    const key = friendIds.slice().sort((a, b) => a - b).join(',');
    if (participantKey === null) {
      participantKey = key;
      friendOrder = friendIds.slice();
      for (const friendId of friendIds) {
        const friend = findFriend.get(friendId, userId);
        if (!friend) throw badRequest(`麻友 ${friendId} 不存在`);
        if (friend.deleted && !keepDeletedIds.has(friendId)) throw badRequest('不能选择已删除的麻友');
      }
    } else if (key !== participantKey) {
      throw badRequest('每轮的参与麻友需保持一致');
    }

    const ordered = [];
    let any = false;
    for (const friendId of [0, ...friendOrder]) {
      const cents = amounts.get(friendId);
      if (cents !== 0) any = true;
      ordered.push({ friendId, amount: cents });
    }
    if (!any) throw badRequest(`${label}至少填写一位的输赢`);
    rounds.push({ items: ordered });
  }

  const totals = new Map([[0, 0]]);
  for (const friendId of friendOrder) totals.set(friendId, 0);
  for (const round of rounds) {
    for (const item of round.items) totals.set(item.friendId, totals.get(item.friendId) + item.amount);
  }
  return {
    rounds,
    myAmount: totals.get(0),
    players: friendOrder.map((friendId) => ({ friendId, amount: totals.get(friendId) })),
  };
}

function insertRounds(db, gameId, rounds) {
  const now = nowLocalIso();
  const insRound = db.prepare('INSERT INTO game_round (game_id, round_no, created_at, updated_at) VALUES (?, ?, ?, ?)');
  const insItem = db.prepare('INSERT INTO game_round_item (round_id, friend_id, amount) VALUES (?, ?, ?)');
  rounds.forEach((round, index) => {
    const roundId = Number(insRound.run(gameId, index + 1, now, now).lastInsertRowid);
    for (const item of round.items) insItem.run(roundId, item.friendId, item.amount);
  });
}

function withRounds(db, gameRow) {
  const game = toGame(db, gameRow);
  game.rounds = roundsOf(db, gameRow.id);
  return game;
}

/** 列表筛选：date 与 from/to 互斥（5.1 Q10），from > to 返回 400。 */
function buildFilter(query) {
  const has = (key) => query[key] !== undefined;
  if (has('date') && (has('from') || has('to'))) throw badRequest('date 与 from/to 不能同时使用');

  const clauses = [];
  const params = [];

  if (has('date')) {
    const date = String(query.date).trim();
    if (!parseDate(date)) throw badRequest('date 格式应为 YYYY-MM-DD');
    const { start, end } = dayRange(date);
    clauses.push('played_at >= ? AND played_at <= ?');
    params.push(start, end);
    return { clauses, params };
  }

  const from = has('from') ? String(query.from).trim() : null;
  const to = has('to') ? String(query.to).trim() : null;
  const fromDate = from !== null ? parseDate(from) : null;
  const toDate = to !== null ? parseDate(to) : null;
  if (from !== null && !fromDate) throw badRequest('from 格式应为 YYYY-MM-DD');
  if (to !== null && !toDate) throw badRequest('to 格式应为 YYYY-MM-DD');
  if (fromDate && toDate && fromDate.ts > toDate.ts) throw badRequest('from 不能晚于 to');

  if (fromDate) {
    clauses.push('played_at >= ?');
    params.push(dayRange(from).start);
  }
  if (toDate) {
    clauses.push('played_at <= ?');
    params.push(dayRange(to).end);
  }
  return { clauses, params };
}

// recent 仅取最近 N 场，仍按 played_at ASC, id ASC 返回。
router.get(
  '/',
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const filter = buildFilter(req.query);
    const where = ['user_id = ?', 'deleted = 0', ...filter.clauses];
    const recent = req.query.recent;
    if (recent !== undefined && (typeof recent !== 'string' || !/^(?:[1-9]\d?|100)$/.test(recent))) {
      throw badRequest('recent 需为 1 到 100 的整数');
    }
    const order = recent ? 'played_at DESC, id DESC LIMIT ?' : 'played_at ASC, id ASC';
    if (recent) filter.params.push(Number(recent));
    const rows = db
      .prepare(`SELECT ${GAME_COLS} FROM game WHERE ${where.join(' AND ')} ORDER BY ${order}`)
      .all(req.user.id, ...filter.params);
    if (recent) rows.reverse();
    ok(res, rows.map((row) => toGame(db, row)));
  })
);

// GET /api/games/:id
router.get(
  '/:id',
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const id = parseId(req.params.id);
    const game = withRounds(db, getGameRow(db, id, req.user.id));
    const link = db.prepare('SELECT session_id FROM score_session_game WHERE game_id = ? AND user_id = ?').get(id, req.user.id);
    if (link) game.scoreSessionId = link.session_id;
    ok(res, game);
  })
);

// POST /api/games —— 传 rounds 时按逐小局累计生成本场总输赢（忽略 myAmount/players）；否则记本场结果
router.post(
  '/',
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const body = req.body || {};

    const playedAt = normalizePlayedAt(body.playedAt); // 缺省=当前时间；允许未来时间
    const location = str(body.location, '地点', { max: 200 });
    const remark = str(body.remark, '备注', { max: 200 });

    let myAmount;
    let players;
    let rounds = null;
    if (body.rounds !== undefined) {
      rounds = validateRounds(db, req.user.id, body.rounds);
      myAmount = rounds.myAmount;
      players = rounds.players;
    } else {
      myAmount = toCents(body.myAmount, { required: true, field: '我的输赢' });
      players = validatePlayers(db, req.user.id, body.players);
    }

    const now = nowLocalIso();
    const create = db.transaction(() => {
      const info = db
        .prepare(
          `INSERT INTO game (user_id, played_at, location, my_amount, remark, deleted, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
        )
        .run(req.user.id, playedAt, location, myAmount, remark, now, now);
      const gameId = Number(info.lastInsertRowid);
      insertPlayers(db, gameId, players);
      if (rounds) insertRounds(db, gameId, rounds.rounds);
      return gameId;
    });
    const gameId = create();
    ok(res, withRounds(db, getGameRow(db, gameId, req.user.id)));
  })
);

// PUT /api/games/:id —— 部分字段更新；players 传入时整体替换；rounds 传入时按小局重算并整体替换
router.put(
  '/:id',
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const id = parseId(req.params.id);
    const existing = getGameRow(db, id, req.user.id);

    const body = req.body || {};
    const has = (key) => Object.prototype.hasOwnProperty.call(body, key);

    const playedAt = has('playedAt')
      ? normalizePlayedAt(body.playedAt, { defaultNow: false })
      : existing.played_at;
    const location = has('location') ? str(body.location, '地点', { max: 200 }) : existing.location;
    const remark = has('remark') ? str(body.remark, '备注', { max: 200 }) : existing.remark;
    const existingRounds = hasRounds(db, id);

    let myAmount = existing.my_amount;
    let players = null; // null 表示保留原参与麻友
    let rounds = null; // null 表示保留原小局；[] 表示清空小局改为本场结果

    if (has('rounds')) {
      if (!Array.isArray(body.rounds)) throw badRequest('rounds 需为数组');
      if (body.rounds.length) {
        const keepDeletedIds = new Set(
          db.prepare('SELECT friend_id FROM game_player WHERE game_id = ?').all(id).map((r) => r.friend_id)
        );
        const parsed = validateRounds(db, req.user.id, body.rounds, { keepDeletedIds });
        myAmount = parsed.myAmount;
        players = parsed.players;
        rounds = parsed.rounds;
      } else {
        // 清空小局，记为本场总结果：需要同时提供本场输赢
        if (!has('myAmount') || !has('players')) throw badRequest('清空小局时需提供我的输赢和同桌麻友');
        myAmount = toCents(body.myAmount, { required: true, field: '我的输赢' });
        const keepDeletedIds = new Set(
          db.prepare('SELECT friend_id FROM game_player WHERE game_id = ?').all(id).map((r) => r.friend_id)
        );
        players = validatePlayers(db, req.user.id, body.players, { keepDeletedIds });
        rounds = [];
      }
    } else if (existingRounds) {
      if (has('myAmount') || has('players')) {
        throw badRequest('本场按小局记录，请提交完整的每轮明细');
      }
    } else {
      if (has('myAmount')) myAmount = toCents(body.myAmount, { required: true, field: '我的输赢' });
      if (has('players')) {
        const keepDeletedIds = new Set(
          db.prepare('SELECT friend_id FROM game_player WHERE game_id = ?').all(id).map((r) => r.friend_id)
        );
        players = validatePlayers(db, req.user.id, body.players, { keepDeletedIds });
      }
    }

    const update = db.transaction(() => {
      db.prepare('UPDATE game SET played_at = ?, location = ?, my_amount = ?, remark = ?, updated_at = ? WHERE id = ?').run(
        playedAt,
        location,
        myAmount,
        remark,
        nowLocalIso(),
        id
      );
      if (players) {
        db.prepare('DELETE FROM game_player WHERE game_id = ?').run(id);
        insertPlayers(db, id, players);
      }
      if (rounds) {
        db.prepare('DELETE FROM game_round WHERE game_id = ?').run(id);
        if (rounds.length) insertRounds(db, id, rounds);
      }
    });
    update();
    ok(res, withRounds(db, getGameRow(db, id, req.user.id)));
  })
);

// DELETE /api/games/:id —— 软删（5.1 Q11），再删 404
router.delete(
  '/:id',
  asyncHandler((req, res) => {
    const db = req.app.locals.db;
    const id = parseId(req.params.id);
    const info = db
      .prepare('UPDATE game SET deleted = 1, updated_at = ? WHERE id = ? AND user_id = ? AND deleted = 0')
      .run(nowLocalIso(), id, req.user.id);
    if (info.changes === 0) throw notFound('场次不存在');
    ok(res, { id });
  })
);

module.exports = router;
