'use strict';

const { toYuan } = require('./money');
const { joinLinkedUser, displayNameSql } = require('./friendDisplay');

/** 场次参与麻友（含软删麻友的历史姓名与 deleted 标记）。 */
function playersOf(db, gameId) {
  return db
    .prepare(
      `SELECT gp.friend_id AS friendId, ${displayNameSql('f', 'lu')} AS name, f.deleted AS deleted, gp.amount AS amount
         FROM game_player gp
         JOIN friend f ON f.id = gp.friend_id
         ${joinLinkedUser('f', 'lu')}
        WHERE gp.game_id = ?
        ORDER BY gp.id ASC`
    )
    .all(gameId)
    .map((row) => ({
      friendId: row.friendId,
      name: row.name,
      deleted: !!row.deleted,
      amount: toYuan(row.amount),
    }));
}

/** 数据库行 → 接口 game 对象。 */
function toGame(db, row) {
  return {
    id: row.id,
    playedAt: row.played_at,
    location: row.location,
    myAmount: toYuan(row.my_amount),
    remark: row.remark,
    players: playersOf(db, row.id),
  };
}

module.exports = { playersOf, toGame };
