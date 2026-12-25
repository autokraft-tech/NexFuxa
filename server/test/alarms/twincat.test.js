'use strict';

const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { WebSocketServer } = require('ws');
const TwinCat = require('../../nexfuxa/alarms/twincat');

describe('EventLogger bridge transport (isolated WebSocket peer)', () => {
    let server, provider, peer, sent, received, saved;
    const item = { kind: 'alarm', externalOccurrenceId: 'cycle', eventClass: 'A', source: '泵1',
        severity: 'Warning', text: '泵1 80°C', raisedAt: 123, fileTimeRaised: '134419760422200001' };
    const send = frame => peer.send(JSON.stringify(frame));

    beforeEach(async () => {
        saved = { NEX_ALARM_TOKEN: process.env.NEX_ALARM_TOKEN, NEX_ALARM_ENDPOINT: process.env.NEX_ALARM_ENDPOINT };
        server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
        await once(server, 'listening');
        process.env.NEX_ALARM_TOKEN = randomBytes(32).toString('hex');
        process.env.NEX_ALARM_ENDPOINT = 'ws://127.0.0.1:' + server.address().port + '/v1/events';
        sent = [];
        received = [];
        provider = new TwinCat({ address: '127.0.0.1.1.1', confirmation: true, history: true, minimumSeverity: 'Warning',
            sourceFilter: '泵', eventClasses: ['a'], timeoutMs: 3000 }, console);
    });

    afterEach(async () => {
        provider.disconnect();
        for (const socket of server.clients) socket.terminate();
        await new Promise(resolve => server.close(resolve));
        for (const [key, value] of Object.entries(saved)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    });

    it('delivers a live frame received before subscription exactly once', () => {
        provider.receive({ op: 'event', item });
        provider.subscribe(row => received.push(row), () => {});
        assert.deepEqual(received, [item]);
    });

    async function open(writable = true) {
        const request = once(server, 'connection');
        const connecting = provider.connect(new AbortController().signal);
        const [socket, req] = await request;
        peer = socket;
        assert.equal(req.headers.authorization, 'Bearer ' + process.env.NEX_ALARM_TOKEN);
        assert.ok(req.url.includes('language=2052'));
        assert.ok(!req.url.includes('851'));
        peer.on('message', bytes => sent.push(JSON.parse(bytes)));
        send({ op: 'hello', protocol: 1, writable });
        await connecting;
        provider.subscribe(event => received.push(event), () => {});
        for (const row of [item, { ...item, severity: 'Info' }, { ...item, source: 'X' },
            { ...item, eventClass: 'B' }, { ...item, kind: 'message' }]) send({ op: 'active', item: row });
        send({ op: 'snapshot' });
        for (let i = 0; i < 12; i++) send({ op: 'history', batch: [item] });
        send({ op: 'ready', session: 'fresh' });
        assert.deepEqual(await provider.getActiveAlarms(), [item]);
        let count = 0;
        for await (const batch of provider.getHistory()) count += batch.length;
        assert.equal(count, 12);
    }

    it('preserves FILETIME, filters events and waits for actual confirmation of the matching occurrence', async () => {
        await open();
        const result = provider.acknowledge('cycle');
        await once(peer, 'message');
        assert.equal(sent[0].session, 'fresh');
        send({ op: 'event', item: { ...item, externalOccurrenceId: 'other', confirmedAt: 144 } });
        send({ op: 'event', item: { ...item, confirmedAt: 155 } });
        assert.equal((await result).confirmedAt, 155);
        assert.equal(received.length, 2);
        assert.equal(sent.length, 1);
    });

    it('fails closed when the bridge is read-only', async () => {
        await open(false);
        await assert.rejects(provider.acknowledge('cycle'));
        assert.equal(sent.length, 0);
    });

    it('does not retry rejection, timeout or a connection failure', async () => {
        await open();
        const rejected = assert.rejects(provider.acknowledge('cycle'), /rejected/);
        await once(peer, 'message');
        send({ op: 'rejected', id: sent[0].id });
        await rejected;
        const heartbeat = setInterval(() => send({ op: 'heartbeat' }), 500);
        try {
            await assert.rejects(provider.acknowledge('cycle'), /Confirmation timed out/);
        } finally {
            clearInterval(heartbeat);
        }
        const disconnected = assert.rejects(provider.acknowledge('cycle'), /disconnected/);
        await once(peer, 'message');
        peer.terminate();
        await disconnected;
        await delay(25);
        assert.equal(sent.length, 3);
    });

    it('refuses non-loopback plaintext before sending any credentials', async () => {
        process.env.NEX_ALARM_ENDPOINT = 'ws://example.invalid/v1/events';
        await assert.rejects(provider.connect(new AbortController().signal), /wss/);
    });
});
