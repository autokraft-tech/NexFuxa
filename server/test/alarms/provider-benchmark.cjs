'use strict';

// Run directly from a checkout with both workspaces installed. No production settings or network targets.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter, once } = require('node:events');
const { monitorEventLoopDelay, performance } = require('node:perf_hooks');
const { setTimeout: delay } = require('node:timers/promises');
const { Server } = require('socket.io');
const storage = require('../../runtime/alarms/alarmstorage');
const alarms = require('../../runtime/alarms');
const MockProvider = require('./mockProvider');

const now = () => performance.now();
const round = n => Math.round(n * 100) / 100;
const dist = times => {
    const sorted = times.slice().sort((a, b) => a - b);
    return { n: times.length, p50: round(sorted[Math.floor(sorted.length / 2)]),
        p95: round(sorted[Math.floor(sorted.length * 0.95)]), max: round(sorted.at(-1)) };
};

async function until(predicate) {
    const deadline = now() + 120000;
    while (!predicate()) {
        if (now() >= deadline) throw new Error('Benchmark did not drain within 120 s');
        await delay(10);
    }
}

async function run() {
    const { io } = require('../../../client/node_modules/socket.io-client');
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nex-alarms-load-'));
    const providers = [new MockProvider(), new MockProvider()];
    const devices = providers.map((_, i) => ({ enabled: true, property: { options: {
        alarmProvider: { id: 'mock-' + i, type: 'mock', enabled: true, reconnectMs: 100, history: true }
    } } }));
    const runtime = {
        settings: { workDir }, logger: { info() {}, warn: console.warn, error: console.error },
        events: new EventEmitter(), devices: {}, checkPermission: permission => ({ show: permission === -1 }),
        project: { getDevices: () => devices, getAlarms: async () => [] }
    };
    const manager = alarms.create(runtime);
    manager.providers.register('mock', config => providers[config.deviceId]);
    const online = () => providers.every((_, i) => manager.providers.getConnectionStatus('mock-' + i) === 'online');
    const http = require('node:http').createServer();
    const sockets = new Server(http);
    const clients = [];
    const original = storage.saveProvider;
    const loop = monitorEventLoopDelay({ resolution: 10 });
    let written = 0, queued = 0, maxQueued = 0, requests = 0, maxRequests = 0;
    let writes = [], latencies = [], injected = [];
    const started = Date.now() - 200000;
    function event(i) {
        return { eventId: i, source: '设备' + i, externalOccurrenceId: String(i), severity: 'Error',
            raisedAt: started + i, text: 'Temperature ' + i, requiresConfirmation: false };
    }
    storage.saveProvider = async (...args) => {
        const start = now();
        const result = await original(...args);
        writes.push(now() - start);
        written += args[0].length;
        queued -= args[0].length;
        return result;
    };

    async function measure(label, workload) {
        await delay(30);
        loop.reset();
        const cpu = process.cpuUsage();
        const start = now();
        maxQueued = maxRequests = 0;
        writes = [];
        latencies = [];
        const result = await workload();
        const elapsed = now() - start;
        const usage = process.cpuUsage(cpu);
        await delay(20);
        console.log(JSON.stringify({ label, elapsedMs: round(elapsed),
            cpuPctOfCore: round((usage.user + usage.system) / 10 / elapsed),
            rssMiB: round(process.memoryUsage().rss / 1048576),
            peakRssMiB: round(process.resourceUsage().maxRSS / 1024),
            loopP99Ms: round(loop.percentile(99) / 1e6), loopMaxMs: round(loop.max / 1e6),
            maxQueued, maxRequests, writeMs: writes.length ? dist(writes) : undefined,
            statusMs: latencies.length ? dist(latencies) : undefined, ...result }));
    }

    try {
        http.listen(0, '127.0.0.1');
        await once(http, 'listening');
        await manager.start();
        await until(online);
        loop.enable();
        for (let i = 0; i < 3; i++) {
            const client = io('http://127.0.0.1:' + http.address().port, {
                transports: ['websocket'], forceNew: true, reconnection: false
            });
            clients.push(client);
            client.count = 0;
            client.on('alarms-status', status => {
                const received = now();
                while (client.count < status.high) latencies.push(received - injected[client.count++]);
            });
            await once(client, 'connect');
        }
        // Match the Runtime's per-socket authorization and status query.
        runtime.events.on('alarms-status:changed', () => {
            sockets.sockets.sockets.forEach(async socket => {
                maxRequests = Math.max(maxRequests, ++requests);
                try { socket.emit('alarms-status', await manager.getAlarmsStatus(-1)); }
                finally { requests--; }
            });
        });
        let sent = 0;
        function send() {
            const id = sent++;
            injected.push(now());
            maxQueued = Math.max(maxQueued, ++queued);
            providers[id % 2].emit('event', event(id));
        }
        async function drain() {
            await until(() => written === sent && !requests && clients.every(client => client.count === sent));
            const rows = manager.getAlarmsValues(null, -1);
            const distinct = new Set(rows.map(row => row.name)).size;
            assert.equal(rows.length, sent);
            assert.equal(distinct, sent);
            return { sent, missing: sent - distinct, duplicates: rows.length - distinct, clients: sockets.engine.clientsCount };
        }
        for (const size of [1000, 5000, 10000]) {
            await measure('active-' + size, async () => {
                while (sent < size) send();
                return drain();
            });
        }
        for (const [rate, seconds] of [[100, 30], [1000, 3]]) {
            await measure(rate + '/s', async () => {
                const start = now();
                for (let i = 0; i < rate * seconds; i++) {
                    const wait = start + i * 1000 / rate - now();
                    if (wait >= 1) await delay(wait);
                    send();
                }
                const injectedMs = now() - start;
                return { injectedMs: round(injectedMs), ...await drain() };
            });
        }
        runtime.events.removeAllListeners('alarms-status:changed');
        for (const client of clients) client.disconnect();
        await measure('history-load', async () => {
            while (sent < 100000) {
                const id = sent++;
                providers[id % 2].emit('event', { ...event(id), kind: 'message' });
                maxQueued = Math.max(maxQueued, ++queued);
                if (queued >= 2048) await until(() => queued < 1024);
            }
            await until(() => written === sent);
            return { sent };
        });
        await measure('history-query', async () => {
            const start = now();
            const rows = await manager.getAlarmsHistory({ start: started, end: started + sent }, -1);
            const queryMs = now() - start;
            const distinct = new Set(rows.map(r => r.name)).size;
            assert.equal(distinct, sent);
            assert.equal(rows.length, sent);
            return { queryMs: round(queryMs), records: rows.length, missing: sent - distinct,
                duplicates: rows.length - distinct };
        });
        await measure('lifecycle', async () => {
            for (let i = 0; i < 5; i++) {
                providers.forEach(provider => provider.emit('offline', new Error('benchmark disconnect')));
                await until(online);
            }
            for (let i = 0; i < 3; i++) {
                const ready = once(runtime.events, 'alarms-status:changed');
                manager.reset();
                await ready;
                await until(online);
                await manager.stop();
                assert.ok(providers.every(p => !p.connected && !p.listenerCount('event') && !p.listenerCount('offline')));
                await manager.start();
                await until(online);
            }
            const listeners = providers.map(p => [p.listenerCount('event'), p.listenerCount('offline')]);
            assert.deepEqual(listeners, [[1, 1], [1, 1]]);
            return { connections: providers.filter(p => p.connected).length, listeners };
        });
    } finally {
        loop.disable();
        for (const client of clients) client.disconnect();
        await sockets.close();
        await manager.stop();
        await storage.close();
        storage.saveProvider = original;
        fs.rmSync(workDir, { recursive: true, force: true });
    }
}

if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1; });
