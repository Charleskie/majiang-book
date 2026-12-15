'use strict';

/**
 * 麻友昵称/头像的展示规则：
 * 关联了小程序用户（link_user_id 非空）的麻友，优先展示对方最新的微信昵称/头像，
 * 对方没设置过（昵称为空或仍为默认“微信用户”、头像为空）时，回退到本地保存的值。
 */
function joinLinkedUser(f = 'f', u = 'lu') {
  return `LEFT JOIN user ${u} ON ${u}.id = ${f}.link_user_id`;
}

function displayNameSql(f = 'f', u = 'lu') {
  return `CASE WHEN ${u}.id IS NOT NULL AND TRIM(COALESCE(${u}.nickname, '')) NOT IN ('', '微信用户') THEN ${u}.nickname ELSE ${f}.name END`;
}

function displayAvatarSql(f = 'f', u = 'lu') {
  return `CASE WHEN ${u}.id IS NOT NULL AND COALESCE(${u}.avatar, '') <> '' THEN ${u}.avatar ELSE ${f}.avatar END`;
}

module.exports = { joinLinkedUser, displayNameSql, displayAvatarSql };
