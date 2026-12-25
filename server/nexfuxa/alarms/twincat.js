'use strict';

const WebSocket = require('ws');
const levels = ['Verbose', 'Info', 'Warning', 'Error', 'Critical'];

class TwinCatProvider {
    constructor(config, logger) {
        this.config = config;
        this.logger = logger;
        this.capabilities = { history: true, acknowledgement: false, activeSnapshot: true,
            realtimeEvents: true, localization: true, messages: true };
        this.timeout = Math.min(30000, Math.max(3000, Number(config.timeoutMs) || 15000));
        this.commands = new Map();
        this.sequence = 0;
        this.active = [];
        this.history = [];
        this.early = [];
    }

    async connect(signal) {
        const c = this.config;
        const token = process.env.NEX_ALARM_TOKEN;
        if (!token || token.length < 32) throw new Error('Missing NEX_ALARM_TOKEN');
        if (!/^(?:\d{1,3}\.){5}\d{1,3}$/.test(c.address) || c.address.split('.').some(n => +n > 255)) {
            throw new Error('Invalid ADS Net ID');
        }
        // Only the host operator may choose the destination of the service credential.
        const url = new URL(process.env.NEX_ALARM_ENDPOINT || 'ws://127.0.0.1:18761/v1/events');
        if (url.protocol !== 'wss:' && !(url.protocol === 'ws:' && url.hostname === '127.0.0.1')) {
            throw new Error('Remote EventLogger bridge requires wss');
        }
        const range = Math.max(1, Number(c.historyHours) || 24) * 3600000;
        const since = Math.floor(Math.max(0, Math.min(Date.now(), c.through || Date.now()) - range));
        url.search = new URLSearchParams({ target: c.address, language: c.language || 2052,
            limit: c.history ? Math.min(100000, Math.max(1, Number(c.historyLimit) || 5000)) : 0, since });
        signal.throwIfAborted();
        this.signal = signal;
        this.abort = () => this.disconnect();
        signal.addEventListener('abort', this.abort, { once: true });
        // The local Docker deployment rotates its server certificate on each Bridge start.
        const caFile = process.env.NEX_ALARM_PUBLIC_CERT;
        const ca = caFile ? await require('node:fs/promises').readFile(caFile) : undefined;
        signal.throwIfAborted();
        const ws = this.socket = new WebSocket(url, { ca, headers: { Authorization: 'Bearer ' + token },
            handshakeTimeout: this.timeout, maxPayload: 16 * 1024 * 1024, perMessageDeflate: false });
        await new Promise((resolve, reject) => {
            this.failed = reject;
            ws.on('error', error => this.fail(error));
            ws.once('close', () => this.fail(new Error('Bridge disconnected')));
            ws.on('message', bytes => {
                try {
                    this.watchdog.refresh();
                    const frame = JSON.parse(bytes.toString());
                    if (!this.hello) {
                        if (frame.op !== 'hello' || frame.protocol !== 1) throw new Error('Incompatible bridge');
                        this.hello = true;
                        this.capabilities.acknowledgement = frame.writable === true;
                        resolve();
                    } else this.receive(frame);
                } catch (error) { this.fail(error); }
            });
            this.watchdog = setTimeout(() => {
                if (this.socket.isPaused) this.watchdog.refresh();
                else this.fail(new Error('Bridge timed out'));
            }, this.timeout);
        });
    }

    accept(item) {
        return TwinCatProvider.accept(this.config, item);
    }

    static accept(c, item) {
        return (item.kind === 'message' ? c.messages === true : c.alarms !== false) &&
            (!c.eventClasses?.length || (Array.isArray(c.eventClasses) && c.eventClasses.some(id =>
                typeof id === 'string' && id.toLowerCase() === item.eventClass?.toLowerCase()))) &&
            (!c.sourceFilter || item.source?.includes(c.sourceFilter)) &&
            (!c.minimumSeverity || levels.indexOf(item.severity) >= levels.indexOf(c.minimumSeverity));
    }

    receive(frame) {
        const { op, item } = frame;
        switch (op) {
            case 'active':
                if (this.accept(item)) this.active.push(item);
                if (this.active.length > 100000) throw new Error('Active snapshot too large');
                break;
            case 'snapshot':
                this.snapshot = true;
                break;
            case 'history':
                this.history.push(frame.batch.filter(row => this.accept(row)));
                if (this.history.length >= 8) this.socket.pause();
                break;
            case 'gap':
                this.logger.warn(`EventLogger ${this.config.id}: history coverage uncertain, returned ${frame.count} events`);
                break;
            case 'ready':
                this.session = frame.session;
                break;
            case 'event': {
                if (!this.accept(item)) break;
                const pending = this.commands.get(item.externalOccurrenceId);
                if (pending && item.confirmedAt) pending.resolve(item);
                if (this.next) this.next(item);
                else if (this.early.length < 16384) this.early.push(item);
                else throw new Error('Subscription queue full');
                break;
            }
            case 'rejected':
                for (const command of this.commands.values()) {
                    if (command.id === frame.id) command.reject(new Error('PLC confirmation rejected'));
                }
                break;
            case 'heartbeat':
                break;
            default:
                throw new Error('Unexpected bridge frame');
        }
        this.wake?.();
    }

    subscribe(next, fail) {
        this.next = next;
        this.failed = fail;
        if (this.error) fail(this.error);
        else this.early.forEach(next);
        this.early = [];
        return () => { this.next = this.failed = null; };
    }

    async waitFor(ready) {
        while (!ready()) {
            if (this.error) throw this.error;
            await new Promise(resolve => { this.wake = resolve; });
        }
    }

    async getActiveAlarms() {
        await this.waitFor(() => this.snapshot && (this.config.history || this.session));
        const rows = this.active;
        this.active = [];
        return rows;
    }

    async *getHistory() {
        while (!this.session || this.history.length) {
            await this.waitFor(() => this.session || this.history.length);
            if (!this.history.length) break;
            const batch = this.history.shift();
            if (this.history.length < 4 && this.socket.isPaused) this.socket.resume();
            yield batch;
        }
    }

    async acknowledge(key) {
        const ws = this.socket;
        if (!this.session || !this.capabilities.acknowledgement || !this.config.confirmation ||
            ws.readyState !== WebSocket.OPEN || ws.bufferedAmount || this.commands.has(key)) {
            throw new Error('Confirmation not available');
        }
        const id = ++this.sequence;
        let timer;
        try {
            return await new Promise((resolve, reject) => {
                this.commands.set(key, { id, resolve, reject });
                timer = setTimeout(() => reject(new Error('Confirmation timed out')), this.timeout);
                ws.send(JSON.stringify({ op: 'confirm', session: this.session, id, key, expires: Date.now() + this.timeout }),
                    error => { if (error) reject(error); });
            });
        } finally {
            clearTimeout(timer);
            this.commands.delete(key);
        }
    }

    fail(error) {
        if (this.error) return;
        this.error = error;
        this.wake?.();
        this.failed?.(error);
        for (const command of this.commands.values()) command.reject(error);
        this.socket?.terminate();
    }

    disconnect() {
        this.signal?.removeEventListener('abort', this.abort);
        clearTimeout(this.watchdog);
        this.fail(new Error('Bridge stopped'));
    }
}

module.exports = TwinCatProvider;
