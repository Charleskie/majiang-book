const fs = require('fs');
const path = require('path');
const envPath = path.join(__dirname, '.env');
const fileEnv = {};
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    fileEnv[m[1]] = v;
  }
}
module.exports = {
  apps: [{
    name: "mahjong-ledger",
    cwd: "/opt/mahjong-ledger",
    script: "src/server.js",
    instances: 1,
    exec_mode: "fork",
    autorestart: true,
    max_memory_restart: "300M",
    env: Object.assign({ NODE_ENV: "production" }, fileEnv),
    error_file: "/opt/mahjong-ledger/logs/error.log",
    out_file: "/opt/mahjong-ledger/logs/out.log",
    log_date_format: "YYYY-MM-DD HH:mm:ss"
  }]
};
