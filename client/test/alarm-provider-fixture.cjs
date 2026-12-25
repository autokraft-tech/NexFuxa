'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const MockProvider = require('../../server/test/alarms/mockProvider');

const tag = 't_alarm_test';
const source = 'fixture-source';

async function seed(dir) {
    const users = require('../../server/runtime/users/usrstorage');
    await users.init({ workDir: dir }, console);
    for (const [name, mask] of [['operator', 1], ['viewer', 2], ['other', 4]]) {
        await users.setUser(name, name, process.env.ALARM_TEST_PASSWORD, mask, JSON.stringify({ roles: [name] }));
    }
    users.close();
    const project = require('../../server/runtime/project');
    const storage = require('../../server/runtime/project/prjstorage');
    const cmd = project.ProjectDataCmdType;
    await project.init({ workDir: dir }, console, { checkPermission: () => ({ show: true, enabled: true }) });
    await project.load();
    await project.setProjectData(cmd.SetDevice, {
        id: '0', name: 'FUXA Server', type: 'FuxaServer', enabled: true, polling: 200,
        property: { options: { alarmProvider: {
            id: source, enabled: true, type: 'mock', group: 'Line A', confirmation: true, history: true,
            permission: 0x0301, permissionRoles: { show: ['operator', 'viewer'], enabled: ['operator'] }
        } } },
        tags: { [tag]: { id: tag, name: 'Temperature', type: 'number', init: '0',
            daq: { enabled: false, restored: false } } }
    });
    await project.setProjectData(cmd.SetAlarm, {
        name: 'temperature', property: { variableId: tag, permission: 0x0101,
            permissionRoles: { show: ['operator'], enabled: ['operator'] } },
        highhigh: { enabled: true, min: 80, max: 120, checkdelay: 1, timedelay: 0, ackmode: 'ackactive',
            text: 'Native temperature', group: 'Line B' }
    });
    await project.setProjectData(cmd.SetView, {
        id: 'v_alarm_test', type: 'svg', name: 'Alarm test', items: {}, variables: {},
        profile: { width: 800, height: 400, bkcolor: '#ffffff' },
        svgcontent: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400"></svg>'
    });
    await project.setProjectData(cmd.HmiLayout, { navigation: { mode: 'void', items: [] },
        header: { title: 'Alarm test', alarms: 'fix', infos: 'fix', items: [] } });
    storage.close();
    // Only the temporary settings file loads this fixture. No HTTP injection route.
    fs.appendFileSync(path.join(dir, 'settings.js'),
        '\ns.secureEnabled=true;s.userRole=process.env.ALARM_TEST_ROLES==="1";s.enableRefreshCookieAuth=false;' +
        '\nsetImmediate(() => require(' + JSON.stringify(__filename) + ')());\n');
}

module.exports = function attach() {
    const runtime = require('../../server/runtime');
    const mock = new MockProvider();
    const timer = setInterval(() => {
        if (!runtime.alarmsMgr) return;
        clearInterval(timer);
        runtime.alarmsMgr.providers.register('mock', () => mock);
    }, 20);
    runtime.events.on('fixture:alarm', async action => {
        for (let i = 0; i < 100 && runtime.alarmsMgr.providers.getConnectionStatus(source) !== 'online'; i++) {
            await new Promise(resolve => setTimeout(resolve, 40));
        }
        assert.equal(runtime.alarmsMgr.providers.getConnectionStatus(source), 'online');
        if (action === 'raise' || action === 'repeat') {
            const event = { externalOccurrenceId: action, eventId: 5, source: '泵 1', severity: 'Error',
                raisedAt: Date.now(), requiresConfirmation: true, text: action === 'raise' ? '泵温 86°C %d' : 'Repeat',
                formatted: true, value: 86 };
            mock.snapshot.push(event);
            mock.emit('event', { ...event });
        } else if (action === 'clear') {
            assert.deepEqual(mock.commands.map(c => c.key), ['raise']);
            const [event] = mock.snapshot.splice(0);
            assert.ok(event.confirmedAt);
            mock.emit('event', { ...event, clearedAt: Date.now() });
        } else if (action === 'native') {
            assert.equal(runtime.project.getServer().type, 'FuxaServer');
            await runtime.devices.setTagValue(tag, 90);
        }
    });
};

if (require.main === module) seed(process.argv[3]).catch(error => { console.error(error); process.exitCode = 1; });
