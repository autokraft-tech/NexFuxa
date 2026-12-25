'use strict';

const fs = require('node:fs');
const os = require('node:os');
process.env.NEX_ALARM_TOKEN = fs.readFileSync('/run/bridge/token', 'utf8').trim();
const dir = '/data/_appdata';
fs.mkdirSync(dir, { recursive: true });
const settings = dir + '/settings.js';
if (!fs.existsSync(settings)) {
    fs.writeFileSync(settings, "module.exports = require('/usr/src/app/FUXA/server/settings.default.js');\n");
}
// Bind only the container's private interface. Compose publishes it on host loopback.
require(settings).uiHost = os.hostname();
