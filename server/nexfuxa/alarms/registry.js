'use strict';

const { setTimeout: delay } = require('node:timers/promises');

class Registry {
    constructor(consume, logger, onStatus = () => {}) {
        this.consume = consume;
        this.logger = logger;
        this.onStatus = onStatus;
        this.factories = new Map();
        this.instances = new Map();
    }

    register(type, factory) {
        if (this.factories.has(type)) throw new Error('Duplicate provider type');
        this.factories.set(type, factory);
    }

    async unregister(type) {
        this.factories.delete(type);
        await Promise.all([...this.instances.values()].filter(s => s.config.type === type)
            .map(s => this.stop(s.config.id)));
    }

    start(config) {
        if (!config.enabled) return;
        const factory = this.factories.get(config.type);
        if (!factory || !config.id || this.instances.has(config.id)) {
            throw new Error('Unknown provider or invalid/duplicate instance');
        }
        const state = { config, controller: new AbortController(), status: 'connecting', pending: new Set() };
        this.instances.set(config.id, state);
        state.task = this.run(state, factory);
    }

    async run(state, factory) {
        const { config, controller: { signal } } = state;
        const retry = Math.min(60000, Math.max(100, Number(config.reconnectMs) || 1000));
        let wait = retry;
        while (!signal.aborted) {
            const cycle = new AbortController();
            const abort = () => cycle.abort();
            signal.addEventListener('abort', abort, { once: true });
            let unsubscribe;
            try {
                state.status = 'connecting';
                const provider = state.provider = factory(config);
                await provider.connect(cycle.signal);
                const queue = [];
                let wake;
                let failure;
                const fail = error => {
                    failure = error || new Error('Disconnected');
                    state.status = 'offline';
                    abort();
                    wake?.();
                };
                cycle.signal.addEventListener('abort', () => wake?.(), { once: true });
                unsubscribe = provider.subscribe(event => {
                    if (cycle.signal.aborted) return;
                    if (queue.length >= 16384) return fail(new Error('Event queue full'));
                    queue.push(event);
                    wake?.();
                }, fail);
                const consume = async (events, mode, sync) => {
                    if (cycle.signal.aborted) throw failure || new Error('Stopped');
                    await this.consume(config, events, mode, sync);
                };
                await consume(await provider.getActiveAlarms(), 'snapshot');
                if (config.history && provider.capabilities.history) {
                    // The SDK can return newest first. Only the final successful write advances the cursor.
                    const sync = { through: 0, complete: false };
                    let pending;
                    for await (const batch of provider.getHistory()) {
                        if (!batch.length) continue;
                        if (pending) await consume(pending, 'history', sync);
                        pending = batch;
                    }
                    sync.complete = true;
                    if (pending) await consume(pending, 'history', sync);
                }
                while (!cycle.signal.aborted) {
                    if (!queue.length) {
                        if (state.status !== 'online') {
                            state.status = 'online';
                            this.onStatus(config, true);
                        }
                        wait = retry;
                        await new Promise(resolve => { wake = resolve; });
                    }
                    if (queue.length) await consume(queue.splice(0, 256), 'live');
                }
                if (failure) throw failure;
            } catch (error) {
                if (!signal.aborted) this.logger.warn(`Alarm provider ${config.id}: ${error?.message || String(error)}`);
            } finally {
                state.status = 'offline';
                if (!signal.aborted) this.onStatus(config, false);
                abort();
                signal.removeEventListener('abort', abort);
                for (const cleanup of [unsubscribe, () => state.provider?.disconnect(), () => state.provider?.dispose?.()]) {
                    try { await cleanup?.(); } catch (error) { this.logger.warn(`Alarm cleanup: ${error.message}`); }
                }
                state.provider = null;
            }
            await delay(wait, undefined, { signal }).catch(() => {});
            wait = Math.min(wait * 2, Math.max(retry, 60000));
        }
    }

    getConnectionStatus(id) {
        return this.instances.get(id)?.status || 'stopped';
    }

    async acknowledge(id, occurrence, user) {
        const state = this.instances.get(id);
        if (state?.status !== 'online' || state.config.confirmation !== true || !state.provider.capabilities.acknowledgement ||
            state.pending.has(occurrence)) throw new Error('Confirmation unavailable');
        state.pending.add(occurrence);
        try {
            return await state.provider.acknowledge(occurrence, user);
        } finally {
            state.pending.delete(occurrence);
        }
    }

    async stop(id) {
        const state = this.instances.get(id);
        if (!state) return;
        state.status = 'stopping';
        state.controller.abort();
        await state.task;
        if (this.instances.get(id) === state) this.instances.delete(id);
    }

    async stopAll() {
        await Promise.all([...this.instances.keys()].map(id => this.stop(id)));
    }

    async resync(config) {
        await this.stop(config.id);
        this.start(config);
    }
}

module.exports = Registry;
