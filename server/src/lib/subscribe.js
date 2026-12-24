'use strict';

/**
 * 微信订阅消息（一次性订阅）：模板配置解析、授权配额与发送。
 *
 * 模板配置来自环境变量 WX_SUBSCRIBE_TEMPLATES（JSON），未配置或配置无效时整个功能静默关闭。
 * 一次性订阅规则：用户每同意一次模板授权，配额 +1；发送成功后配额 -1。
 * 微信返回 43101（用户拒收/授权已用完）时把配额清零；其他失败仅记日志，不影响业务主流程。
 */

const { badRequest } = require('./errors');
const wechat = require('./wechat');
const { nowLocalIso } = require('./time');

const KEYS = ['editRequest', 'editResult'];
const MAX_QUOTA = 5;

let cacheRaw = null;
let cache = {};

function parseTemplates(raw) {
  const text = String(raw || '').trim();
  if (!text) return {};
  let obj;
  try {
    obj = JSON.parse(text);
  } catch (e) {
    console.warn('[subscribe] WX_SUBSCRIBE_TEMPLATES 不是合法 JSON，订阅消息已停用');
    return {};
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    console.warn('[subscribe] WX_SUBSCRIBE_TEMPLATES 应为对象，订阅消息已停用');
    return {};
  }
  const unknown = Object.keys(obj).filter((k) => KEYS.indexOf(k) < 0);
  if (unknown.length) console.warn('[subscribe] 未知的模板 key 已忽略：' + unknown.join('、'));
  const out = {};
  for (const key of KEYS) {
    const def = obj[key];
    if (!def || typeof def !== 'object') continue;
    const id = String(def.id || '').trim();
    const rawData = def.data && typeof def.data === 'object' && !Array.isArray(def.data) ? def.data : null;
    const fields = {};
    if (rawData) {
      for (const field of Object.keys(rawData)) {
        const tpl = rawData[field];
        if (typeof tpl === 'string' && tpl.trim()) fields[field] = tpl;
      }
    }
    if (!id || !Object.keys(fields).length) {
      console.warn('[subscribe] 模板 ' + key + ' 缺少 id 或 data，已忽略');
      continue;
    }
    out[key] = {
      id,
      page: typeof def.page === 'string' && def.page.trim() ? def.page.trim() : 'pages/score/score?id={sessionId}',
      data: fields,
    };
  }
  return out;
}

function templates() {
  const raw = process.env.WX_SUBSCRIBE_TEMPLATES || '';
  if (raw !== cacheRaw) {
    cacheRaw = raw;
    cache = parseTemplates(raw);
  }
  return cache;
}

/** 当前用户可用的模板与剩余配额（发给前端的模板 ID 仅包含已配置的 key）。 */
function statusFor(db, userId) {
  const tpls = templates();
  const keys = Object.keys(tpls);
  const tplIds = {};
  const quotas = {};
  let remain = 0;
  for (const key of keys) {
    tplIds[key] = tpls[key].id;
    const row = db
      .prepare('SELECT template_id, quota FROM wx_subscribe_grant WHERE user_id = ? AND template_key = ?')
      .get(userId, key);
    const q = row && row.template_id === tpls[key].id ? Math.max(0, Number(row.quota) || 0) : 0;
    quotas[key] = q;
    remain += q;
  }
  return { enabled: keys.length > 0, templates: tplIds, quotas, remain };
}

/** 记录用户刚同意的一次性订阅授权（每个模板配额 +1，单模板上限 MAX_QUOTA）。 */
function grant(db, userId, keys) {
  const tpls = templates();
  const configured = Object.keys(tpls);
  if (!configured.length) throw badRequest('订阅消息未配置');
  const list = Array.isArray(keys) ? keys.filter((k, i, arr) => arr.indexOf(k) === i) : [];
  if (!list.length) throw badRequest('缺少订阅消息模板');
  if (list.some((k) => typeof k !== 'string' || KEYS.indexOf(k) < 0 || !tpls[k])) {
    throw badRequest('订阅消息模板无效');
  }
  const now = nowLocalIso();
  db.transaction(() => {
    for (const key of list) {
      db.prepare(
        `INSERT INTO wx_subscribe_grant (user_id, template_key, template_id, quota, updated_at)
         VALUES (?, ?, ?, 1, ?)
         ON CONFLICT(user_id, template_key) DO UPDATE SET
           quota = CASE WHEN wx_subscribe_grant.template_id = excluded.template_id
                        THEN MIN(wx_subscribe_grant.quota + 1, ?)
                        ELSE 1 END,
           template_id = excluded.template_id,
           updated_at = excluded.updated_at`
      ).run(userId, key, tpls[key].id, now, MAX_QUOTA);
    }
  })();
  return statusFor(db, userId);
}

/** 本地时间转微信 time 字段可用的中文时间（如 2026年12月24日 23:35）。 */
function cnTime(localIso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(localIso || ''));
  if (!m) return String(localIso || '');
  return `${m[1]}年${Number(m[2])}月${Number(m[3])}日 ${m[4]}:${m[5]}`;
}

function render(tpl, vars) {
  return String(tpl || '').replace(/\{(\w+)\}/g, (m, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : ''
  );
}

function fieldMax(field) {
  if (/^thing/i.test(field)) return 20;
  if (/^name/i.test(field)) return 10;
  if (/^phrase/i.test(field)) return 5;
  if (/^character_string/i.test(field)) return 32;
  return 0;
}

function renderData(fields, vars) {
  const out = {};
  for (const field of Object.keys(fields)) {
    let value = render(fields[field], vars).replace(/\s+/g, ' ').trim();
    if (!value) return null;
    const max = fieldMax(field);
    if (max && value.length > max) value = value.slice(0, max);
    out[field] = { value };
  }
  return Object.keys(out).length ? out : null;
}

function renderPage(tpl, vars) {
  return render(tpl, vars).replace(/^\/+/, '').trim();
}

/**
 * 给一组用户发送订阅消息。不会抛错；只给已授权、配额 > 0 且模板配置匹配的用户发送。
 * @returns {Promise<{sent: number}>}
 */
async function notify(db, key, userIds, vars) {
  const tpl = templates()[key];
  if (!tpl) return { sent: 0 };
  const targets = Array.from(
    new Set((Array.isArray(userIds) ? userIds : []).map(Number).filter((x) => Number.isInteger(x) && x > 0))
  );
  if (!targets.length) return { sent: 0 };

  const input = vars || {};
  let sent = 0;
  await Promise.all(
    targets.map(async (uid) => {
      try {
        const row = db
          .prepare('SELECT template_id, quota FROM wx_subscribe_grant WHERE user_id = ? AND template_key = ?')
          .get(uid, key);
        if (!row || row.template_id !== tpl.id || Number(row.quota) <= 0) return;
        const user = db.prepare('SELECT openid FROM user WHERE id = ?').get(uid);
        if (!user || !user.openid || /^dev:/.test(user.openid)) return;
        const data = renderData(tpl.data, input);
        if (!data) {
          console.warn(`[subscribe] 模板 ${key} 渲染结果为空，跳过发送`);
          return;
        }
        const page = renderPage(tpl.page, input);
        const result = await wechat.sendSubscribeMessage({
          openid: user.openid,
          templateId: tpl.id,
          page,
          data,
        });
        if (result && result.errcode === 0) {
          db.prepare(
            'UPDATE wx_subscribe_grant SET quota = MAX(quota - 1, 0), updated_at = ? WHERE user_id = ? AND template_key = ?'
          ).run(nowLocalIso(), uid, key);
          sent += 1;
          console.log(`[subscribe] 已发送 ${key} -> user=${uid}`);
        } else if (result && result.errcode === 43101) {
          db.prepare(
            'UPDATE wx_subscribe_grant SET quota = 0, updated_at = ? WHERE user_id = ? AND template_key = ?'
          ).run(nowLocalIso(), uid, key);
          console.warn(`[subscribe] 用户 ${uid} 拒收或授权已用尽（${key}）：${result.errmsg || ''}`);
        } else {
          console.warn(
            `[subscribe] 发送 ${key} 失败 user=${uid}：${result && result.errcode} ${(result && result.errmsg) || ''}`
          );
        }
      } catch (err) {
        console.error(`[subscribe] 发送 ${key} 异常 user=${uid}：`, (err && err.message) || err);
      }
    })
  );
  return { sent };
}

module.exports = {
  KEYS,
  MAX_QUOTA,
  templates,
  statusFor,
  grant,
  notify,
  cnTime,
  renderData,
};
