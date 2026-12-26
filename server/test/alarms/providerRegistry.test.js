'use strict';

const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const Registry = require('../../nexfuxa/alarms/registry');
const Mock = require('./mockProvider');

describe('Alarm provider registry', () => {
    const config = { id: 'A', type: 'mock', enabled: true, history: true, reconnectMs: 100 };
    let registry, mock, batches, warnings;
    beforeEach(() => {
        batches = [];
        warnings = [];
        mock = new Mock();
        registry = new Registry((source, events, mode) => batches.push({ events, mode }),
            { warn: message => warnings.push(message) });
        registry.register('mock', () => mock);
    });
    afterEach(() => registry.stopAll());

    it('rejects duplicates and ignores disabled instances', async () => {
        assert.throws(() => registry.register('mock', () => mock));
        registry.start({ ...config, enabled: false });
        assert.equal(registry.getConnectionStatus('A'), 'stopped');
        registry.start(config);
        assert.throws(() => registry.start(config));
        await delay(0);
        await registry.unregister('mock');
        assert.equal(mock.listenerCount('event'), 0);
        assert.equal(mock.connected, false);
        assert.throws(() => registry.start(config));
    });

    it('buffers events during snapshot, replays history first and cleans up after reload', async () => {
        mock.getActiveAlarms = () => {
            mock.emit('event', { text: '发生' });
            return [];
        };
        mock.history = [{ text: '历史' }];
        registry.start(config);
        await delay(0);
        assert.deepEqual(batches.map(b => b.mode), ['snapshot', 'history', 'live']);
        assert.equal(batches[2].events[0].text, '发生');
        await registry.resync(config);
        await delay(0);
        assert.equal(mock.listenerCount('event'), 1);
        await registry.resync({ ...config, enabled: false });
        assert.equal(mock.listenerCount('offline'), 0);
    });

    it('isolates failures and reconnects without replaying commands', async () => {
        registry.register('broken', () => { throw new Error('unavailable'); });
        registry.start({ ...config, type: 'broken', id: 'B' });
        registry.start({ ...config, confirmation: true });
        await delay(0);
        assert.equal(registry.getConnectionStatus('A'), 'online');
        await assert.rejects(registry.acknowledge('A', 'unknown'));
        mock.emit('offline');
        await assert.rejects(registry.acknowledge('A', 'unknown'));
        await delay(160);
        assert.equal(registry.getConnectionStatus('A'), 'online');
        assert.equal(mock.commands.length, 1);
        assert.equal(mock.listenerCount('event'), 1);
        assert.ok(warnings.some(message => message.includes('unavailable')));
    });
});
