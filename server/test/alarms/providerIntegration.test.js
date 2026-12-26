'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');
const sqlite3 = require('sqlite3');
const alarms = require('../../runtime/alarms');
const storage = require('../../runtime/alarms/alarmstorage');
const Mock = require('./mockProvider');

const raisedAt = 1700000000000;
const event = { raisedAt, eventId: 1, eventClass: 'A', source: '泵^~^01', externalOccurrenceId: 'one',
    text: '超温 81°C %d <&>', severity: 'Error', requiresConfirmation: true, formatted: true, value: 81 };
const device = permission => ({ property: { options: { alarmProvider: { enabled: true, type: 'mock', history: true,
    permission, group: '泵站', confirmation: true } } } });

async function until(ready, errors) {
    for (let i = 0; i < 300; i++) {
        if (await ready()) return;
        await sleep(15);
    }
    assert.fail('Timed out: ' + errors.join(', '));
}

describe('External alarms through AlarmsManager and native SQLite', function () {
    this.timeout(20000);
    let workDir, manager, runtime, a, b, devices, errors;
    const current = (permission = -1, filter) => manager.getAlarmsValues(filter, permission);
    const history = (permission = -1) => manager.getAlarmsHistory({ start: 0, end: Date.now() }, permission);

    beforeEach(() => {
        workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nex-alarm-'));
        devices = { A: device(1), B: device(2) };
        a = new Mock();
        b = new Mock();
        errors = [];
        runtime = {
            settings: { workDir, secureEnabled: true }, events: new EventEmitter(),
            logger: { info() {}, warn: m => errors.push(m), error: m => errors.push(m) },
            devices: {}, project: { getDevices: () => devices, getAlarms: async () => [] },
            checkPermission: (permission, context) => ({
                show: permission === -1 || !!(permission & context.permission),
                enabled: permission === -1 || !!(permission & context.permission)
            })
        };
    });

    async function start() {
        manager = alarms.create(runtime);
        manager.providers.register('mock', config => config.id === 'A' ? a : b);
        const loaded = new Promise(resolve => runtime.events.once('alarms-status:changed', resolve));
        await manager.start();
        await loaded;
        await until(() => Object.keys(devices).every(id => manager.providers.getConnectionStatus(id) === 'online'), errors);
    }

    afterEach(async () => {
        await manager?.stop();
        await storage.close();
        fs.rmSync(workDir, { recursive: true, force: true });
    });

    it('reports one permission-scoped EventLogger warning across retries and clears it on recovery', async () => {
        devices = { A: { ...device(1), type: 'ADSclient', name: 'Machine A', enabled: true } };
        Object.assign(devices.A.property.options.alarmProvider, { type: 'twincat', reconnectMs: 100 });
        manager = alarms.create(runtime);
        await manager.providers.unregister('twincat');
        let attempts = 0;
        manager.providers.register('twincat', () => {
            if (++attempts < 3) throw new Error('Bridge unavailable');
            return a;
        });
        await manager.start();
        await until(() => attempts === 2, errors);
        assert.equal(current(2).length, 0);
        assert.equal(current(1).length, 1);
        assert.match(current(1)[0].text, /Bridge.*Machine A/);
        assert.equal(current(1)[0].toack, -1);
        assert.equal((await manager.getAlarmsStatus(1)).low, 1);
        assert.equal((await manager.getAlarmsStatus(2)).low, 0);
        await until(() => manager.providers.getConnectionStatus('A') === 'online', errors);
        assert.equal(current().length, 0);
        a.emit('offline');
        await until(() => current().length === 1, errors);
        assert.equal((await history()).length, 0);
        devices.A.property.options.alarmProvider.enabled = false;
        manager.reset();
        await sleep(1200);
        assert.equal(current().length, 0);
        assert.equal(manager.providers.getConnectionStatus('A'), 'stopped');
    });

    it('fails closed on invalid group and role permissions even with permissive native defaults', async () => {
        runtime.settings.secureEnabled = true;
        runtime.checkPermission = () => ({ show: true, enabled: true });
        devices.A = device('0');
        devices.A.property.options.alarmProvider.permissionRoles = { show: 'all', enabled: [] };
        a.snapshot = [event];
        await start();
        for (const roles of [false, true]) {
            runtime.settings.userRole = roles;
            assert.equal(current(1).length, 0);
            assert.equal(current()[0].toack, 0);
        }
    });

    it('separates PLCs, permissions, groups, classes, sources and cycles at the same millisecond', async () => {
        a.snapshot = [event, { ...event, source: '泵2' }, { ...event, eventClass: 'B' },
            { ...event, externalOccurrenceId: 'two' }];
        b.snapshot = [event];
        a.history = [event, { ...event, kind: 'message', externalOccurrenceId: 'msg', severity: 'Info' }];
        await start();
        assert.equal(current().length, 5);
        assert.equal(new Set(current().map(r => r.name)).size, 5);
        assert.equal(current(1, { group: '站', priority: ['high'], text: '超温' }).length, 4);
        assert.equal(current(1, { tagIds: ['other'] }).length, 0);
        assert.equal(current(1, { group: 'other' }).length, 0);
        assert.equal((await manager.getAlarmsStatus(2)).high, 1);
        assert.equal((await history()).length, 6);
        assert.equal((await history(2)).length, 1);
        assert.equal((await history(2))[0].text, event.text);
        assert.equal((await history(2))[0].value, null);
        await assert.rejects(manager.setAlarmAck(current(2)[0].name, 'alice', 1), { code: 401 });
        assert.equal(b.commands.length, 0);
        assert.deepEqual(errors, []);
    });

    it('persists both confirmation orders, ignores late duplicates and keeps messages out of status', async () => {
        a.snapshot = [{ ...event }];
        b.snapshot = [{ ...event }];
        await start();
        const name = current(1)[0].name;
        assert.ok(await manager.setAlarmAck(name, 'alice', 1));
        assert.equal(current(1)[0].status, 'NA');
        const clearedAt = Date.now();
        a.emit('event', { ...event, clearedAt });
        a.emit('event', event);
        b.snapshot[0].clearedAt = clearedAt;
        b.emit('event', b.snapshot[0]);
        await until(() => !current(1).length && current(2)[0]?.status === 'NF', errors);
        await manager.setAlarmAck(null, 'bob', 2);
        assert.equal(current().length, 0);
        assert.equal((await history()).length, 2);
        assert.equal((await history(1))[0].userack, 'alice');
        assert.equal((await history(2))[0].offtime, clearedAt);
        assert.ok((await history(2))[0].acktime);
        assert.deepEqual(errors, []);
    });

    it('retains active state during disconnect and never confirms a failed command', async () => {
        a.snapshot = [{ ...event }];
        b.snapshot = [{ ...event }];
        b.acknowledge = async () => { throw new Error('PLC refused'); };
        await start();
        await assert.rejects(manager.setAlarmAck(null, 'operator', -1), { code: 409 });
        assert.ok(current(1)[0].acktime);
        assert.equal(current(2)[0].acktime, 0);
        b.emit('offline');
        assert.equal(current(2)[0].quality, 'stale');
        assert.equal(current(2)[0].toack, 0);
        assert.equal(current(2)[0].offtime, 0);
        await assert.rejects(manager.setAlarmAck(current(2)[0].name, 'operator', 2), { code: 409 });
    });

    it('pages simultaneous events without skips, duplicate history or live notifications', async () => {
        const messages = Array.from({ length: 1100 }, (_, i) => ({
            ...event, kind: 'message', externalOccurrenceId: 'message-' + i, text: '事件 ' + i
        }));
        a.history = [...messages, ...messages.slice(0, 40)];
        let changes = 0;
        runtime.events.on('alarms-status:changed', () => changes++);
        await start();
        const rows = await manager.getAlarmsHistory({ start: raisedAt, end: raisedAt }, 1);
        assert.equal(rows.length, messages.length);
        assert.equal(new Set(rows.map(row => row.text)).size, messages.length);
        assert.equal((await history(2)).length, 0);
        assert.equal(changes, 1, 'only the native initial load may emit status');
        assert.equal((await manager.getAlarmsStatus(-1)).high, 0);
        assert.equal(await storage.providerProgress(manager.providers.instances.get('A').config.source), raisedAt);
        assert.deepEqual(errors, []);
    });

    it('does not checkpoint a partial newest-first history stream', async () => {
        devices.A.property.options.alarmProvider.reconnectMs = 100;
        let calls = 0;
        const cursors = [];
        a.getHistory = async function* () {
            cursors.push(manager.providers.instances.get('A').config.through);
            yield [{ ...event, kind: 'message' }];
            if (++calls === 1) throw new Error('interrupted');
            yield [{ ...event, externalOccurrenceId: 'older', raisedAt: raisedAt - 100000, kind: 'message' }];
        };
        await start();
        assert.deepEqual(cursors, [undefined, undefined]);
        assert.equal((await history()).length, 2);
        assert.equal(await storage.providerProgress(manager.providers.instances.get('A').config.source), raisedAt);
    });

    it('does not reconnect after stopping a manager with a project load in flight', async () => {
        let finish;
        const loading = new Promise(resolve => {
            runtime.project.getAlarms = () => new Promise(done => { finish = done; resolve(); });
        });
        manager = alarms.create(runtime);
        manager.providers.register('mock', () => a);
        await manager.start();
        await loading;
        await manager.stop();
        finish([]);
        await sleep(100);
        assert.equal(manager.providers.getConnectionStatus('A'), 'stopped');
        assert.equal(a.listenerCount('event'), 0);
    });

    it('keeps one occurrence when a priority is remapped and rejects stale confirmations', async () => {
        a.snapshot = [{ ...event }];
        await start();
        const name = current()[0].name;
        devices.A.property.options.alarmProvider.severityMap = { Error: 'low' };
        manager.reset();
        await assert.rejects(manager.setAlarmAck(name, 'old', 1), { code: 409 });
        await until(() => current()[0]?.type === 'low' && current()[0]?.quality === 'good', errors);
        assert.equal(current().length, 1);
        assert.equal((await manager.getAlarmsStatus(1)).low, 1);
        assert.equal((await manager.getAlarmsStatus(1)).high, 0);
        assert.equal((await history()).length, 1);
        assert.equal((await history())[0].type, 'low');
        assert.equal(a.commands.length, 0);
    });

    it('reconciles offline clears and external confirmations without replaying acknowledgements', async () => {
        devices.A.property.options.alarmProvider.reconnectMs = 100;
        a.snapshot = [{ ...event }];
        await start();
        a.emit('offline');
        a.snapshot = [];
        await until(() => manager.providers.getConnectionStatus('A') === 'online', errors);
        assert.equal(current()[0].quality, 'stale');
        assert.equal(current()[0].offtime, 0);
        assert.equal(current()[0].toack, 0);
        a.emit('offline');
        a.history = [{ ...event, confirmedAt: raisedAt + 1, clearedAt: raisedAt + 2 }];
        await until(() => !current().length, errors);
        assert.equal((await manager.getAlarmsStatus(-1)).high, 0);
        const rows = await history();
        assert.equal(rows.length, 1);
        assert.equal(rows[0].userack, 'external');
        assert.equal(rows[0].acktime, raisedAt + 1);
        assert.equal(rows[0].offtime, raisedAt + 2);
        assert.deepEqual(a.commands, []);
    });

    it('migrates a legacy database twice and preserves history permissions after provider removal', async () => {
        await new Promise((resolve, reject) => {
            const db = new sqlite3.Database(path.join(workDir, 'alarms.fuxap.db'));
            db.exec(`CREATE TABLE chronicle (Sn INTEGER PRIMARY KEY, nametype TEXT, type TEXT, status TEXT,
                text TEXT, grp TEXT, ontime INTEGER, offtime INTEGER, acktime INTEGER, userack TEXT);
                INSERT INTO chronicle VALUES(1,'legacy^~^high','high','N','legacy','',1,0,0,'');`,
            err => db.close(() => err ? reject(err) : resolve()));
        });
        a.snapshot = [{ ...event, requiresConfirmation: false }];
        await start();
        assert.equal(current()[0].toack, -1);
        a.emit('event', { ...a.snapshot[0], clearedAt: raisedAt + 1 });
        await until(() => !current().length, errors);
        await manager.stop();
        await storage.close();
        devices = {};
        await start();
        assert.equal((await history(1)).length, 2);
        assert.equal((await history(2)).length, 1);
        assert.equal((await history(1))[0].offtime, raisedAt + 1);
        assert.deepEqual(errors, []);
    });
});
