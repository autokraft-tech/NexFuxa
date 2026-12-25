'use strict';

const { EventEmitter } = require('node:events');

class MockProvider extends EventEmitter {
    constructor() {
        super();
        this.capabilities = { history: true, acknowledgement: true, activeSnapshot: true, realtimeEvents: true,
            localization: false, messages: true };
        this.snapshot = [];
        this.history = [];
        this.commands = [];
    }

    connect() { this.connected = true; }
    disconnect() { this.connected = false; }

    subscribe(next, fail) {
        this.on('event', next);
        this.on('offline', fail);
        return () => {
            this.off('event', next);
            this.off('offline', fail);
        };
    }

    getActiveAlarms() { return this.snapshot; }

    async *getHistory() {
        for (let i = 0; i < this.history.length; i += 256) yield this.history.slice(i, i + 256);
    }

    async acknowledge(key, user) {
        this.commands.push({ key, user });
        const event = this.snapshot.find(item => item.externalOccurrenceId === key);
        if (!event || event.confirmedAt || !event.requiresConfirmation) throw new Error('Occurrence unavailable');
        event.confirmedAt = Date.now();
        event.acknowledgedBy = user;
        this.emit('event', { ...event });
        return { ...event };
    }
}

module.exports = MockProvider;
