'use strict';

const { createHash } = require('node:crypto');
const Registry = require('./registry');
const severity = { Critical: 'highhigh', Error: 'high', Warning: 'low', Info: 'info', Verbose: 'info' };
const key = parts => createHash('sha256').update(JSON.stringify(parts)).digest('hex');

function normalize(config, event, mode) {
    const { raisedAt, clearedAt, confirmedAt, externalOccurrenceId, text } = event;
    if (!Number.isSafeInteger(raisedAt) || raisedAt < 0 || typeof externalOccurrenceId !== 'string' ||
        !externalOccurrenceId || typeof text !== 'string' ||
        [clearedAt, confirmedAt].some(t => t != null && (!Number.isSafeInteger(t) || t < 0))) {
        throw new Error('Invalid alarm identity, text or timestamp');
    }
    const original = Object.hasOwn(severity, event.severity) ? severity[event.severity] : 'info';
    const type = config.severityMap?.[event.severity] || original;
    if (!Object.values(severity).includes(type)) throw new Error('Invalid native priority');
    const definition = key([config.source, event.eventClass, event.eventId, event.sourceGuid,
        event.sourceId, event.source, event.externalAlarmId]);
    // A display mapping can change while the same occurrence remains active.
    const name = 'external-' + key([definition, externalOccurrenceId, raisedAt]) + '^~^' + original;
    const message = event.kind === 'message';
    return {
        name, type, definition, source: config.source, id: config.id, occurrence: externalOccurrenceId,
        permission: config.permission, permissionRoles: config.permissionRoles,
        color: config.color, bkcolor: config.bkcolor, group: config.group || config.id,
        text, value: event.formatted ? null : event.value, ontime: raisedAt, offtime: message ? raisedAt : clearedAt || 0,
        acktime: confirmedAt || 0, userack: confirmedAt ? event.acknowledgedBy || 'external' : '',
        version: event.updatedAt || Math.max(raisedAt, clearedAt || 0, confirmedAt || 0),
        message, requiresConfirmation: !message && !!event.requiresConfirmation,
        historical: mode === 'history', metadata: event
    };
}

class AlarmAdapter {
    constructor(runtime, storage, notify) {
        this.runtime = runtime;
        this.storage = storage;
        this.notify = notify;
        this.active = new Map();
        this.counts = new Map();
        this.configs = new Map();
        this.fresh = new Set();
        this.registry = new Registry(this.consume.bind(this), runtime.logger, (config, online) => {
            if (this.configs.get(config.id) !== config) return;
            let affected = this.reconciled.delete(config.id);
            for (const row of this.active.values()) {
                if (row.id !== config.id) continue;
                if (online || this.fresh.delete(row.name)) affected = true;
            }
            if (config.type === 'twincat') {
                const name = 'external-link-' + config.source + '^~^low';
                const counts = this.counts.get(config.id);
                if (online && this.active.delete(name)) {
                    counts.low--;
                } else if (!online && !this.active.has(name)) {
                    // Runtime diagnostic only. Never infer PLC transitions or send an acknowledgement.
                    this.active.set(name, {
                        id: config.id, source: config.source, name, type: 'low', status: 'N',
                        group: config.group || config.id, ontime: Date.now(), offtime: 0, acktime: 0,
                        text: `TwinCAT EventLogger 通信中断，请检查 Bridge 服务和 ADS 路由（${config.deviceName}）`
                    });
                    counts.low++;
                    affected = true;
                }
            }
            if (affected) this.notify();
        });
        this.registry.register('twincat', config => {
            const TwinCatProvider = require('./twincat');
            return new TwinCatProvider(config, runtime.logger);
        });
        this.reconciled = new Set();
        this.lifecycle = Promise.resolve();
    }

    reload(devices) {
        this.configs.clear();
        this.active.clear();
        this.counts.clear();
        this.fresh.clear();
        this.reconciled.clear();
        const generation = this.generation = {};
        const stopped = this.registry.stopAll();
        this.lifecycle = this.lifecycle.catch(() => {}).then(async () => {
            await stopped;
            if (!devices || generation !== this.generation) return;
            for (const [deviceId, device] of Object.entries(devices)) {
                const options = device.property?.options?.alarmProvider;
                if (options?.enabled !== true || device.enabled === false) continue;
                if (options.type === 'twincat' && (device.type !== 'ADSclient' || device.enabled !== true)) continue;
                const address = typeof device.property.address === 'string' ? device.property.address.split(':')[0] : '';
                const config = { ...options, deviceId, deviceName: device.name || deviceId, address, id: options.id || deviceId };
                if (typeof config.id !== 'string' || (config.group != null && typeof config.group !== 'string')) {
                    this.runtime.logger.warn('Invalid alarm provider instance on ' + deviceId);
                    continue;
                }
                config.source = key([config.type, config.id, deviceId, address]);
                if (this.configs.has(config.id)) {
                    this.runtime.logger.warn('Duplicate alarm provider instance ' + config.id);
                    continue;
                }
                this.configs.set(config.id, config);
                this.counts.set(config.id, { highhigh: 0, high: 0, low: 0, info: 0 });
            }
            if (!this.configs.size) return;
            const current = await this.storage.getAlarms();
            if (generation !== this.generation) return;
            for (const item of current) {
                if (!item.provider) continue;
                const row = JSON.parse(item.provider);
                const config = this.configs.get(row.id);
                if (config?.source === row.source) {
                    if (config.type === 'twincat' && !require('./twincat').accept(config, row.metadata)) continue;
                    this.active.set(row.name, row);
                    this.counts.get(row.id)[row.type]++;
                }
            }
            for (const config of this.configs.values()) {
                try {
                    config.through = await this.storage.providerProgress(config.source);
                    if (generation !== this.generation) return;
                    this.registry.start(config);
                } catch (error) {
                    this.runtime.logger.warn('Alarm provider unavailable: ' + error.message);
                }
            }
        });
        return this.lifecycle;
    }

    async consume(config, events, mode, sync) {
        for (let i = 0; i < events.length; i += 256) {
            if (this.configs.get(config.id) !== config) return;
            const changes = [];
            for (const event of events.slice(i, i + 256)) {
                try { changes.push(normalize(config, event, mode)); }
                catch (error) { this.runtime.logger.warn('Alarm rejected: ' + error.message); }
            }
            if (!changes.length) continue;
            if (sync) sync.through = Math.max(sync.through, ...changes.map(row => row.ontime));
            const through = sync?.complete && i + 256 >= events.length ? sync.through : null;
            const rows = await this.storage.saveProvider(changes, config.source, through);
            if (this.configs.get(config.id) !== config) return;
            if (through) config.through = Math.max(config.through || 0, through);
            let changed = false;
            for (const row of rows) {
                const old = this.active.get(row.name);
                if (!old && (row.historical || !row.active)) continue;
                if (row.active) {
                    if (old?.type !== row.type) {
                        if (old) this.counts.get(row.id)[old.type]--;
                        this.counts.get(row.id)[row.type]++;
                    }
                    this.active.set(row.name, row);
                    if (!row.historical) this.fresh.add(row.name);
                } else {
                    this.counts.get(row.id)[old.type]--;
                    this.active.delete(row.name);
                    this.fresh.delete(row.name);
                }
                changed ||= !old || !row.active || old.type !== row.type || old.status !== row.status ||
                    old.text !== row.text || old.acktime !== row.acktime;
            }
            if (!changed) continue;
            if (this.registry.getConnectionStatus(config.id) === 'online') this.notify();
            else this.reconciled.add(config.id);
        }
    }

    access(row, permission) {
        const config = this.configs.get(row.id);
        const context = config?.source === row.source ? config : row;
        const { settings } = this.runtime;
        const acl = settings.userRole ? context.permissionRoles : context.permission;
        const valid = settings.userRole
            ? ['show', 'enabled'].every(field => Array.isArray(acl?.[field]) &&
                acl[field].every(role => typeof role === 'string' && role.length))
            : Number.isInteger(acl) && acl >= 0 && acl <= 65535;
        if (settings.secureEnabled && !valid) {
            return { show: permission === -1 || permission === 255, enabled: false };
        }
        return this.runtime.checkPermission(permission, context);
    }

    addStatus(result, permission) {
        // Every occurrence in an instance shares the same authorization context.
        for (const [id, counts] of this.counts) {
            if (!this.access(this.configs.get(id), permission).show) continue;
            for (const type of Object.keys(counts)) result[type] += counts[type];
        }
        return result;
    }

    values(filter, permission, matches) {
        const result = [];
        if (filter?.tagIds?.length) return result;
        for (const row of this.active.values()) {
            const { name, type, text, group, ontime, offtime, acktime, status, bkcolor, color, value } = row;
            const rights = this.access(row, permission);
            if (!rights.show || !matches(type, text, group, null, filter)) continue;
            const online = this.fresh.has(name) && this.registry.getConnectionStatus(row.id) === 'online';
            const toack = !row.requiresConfirmation ? -1 : Number(!!(online && !acktime && rights.enabled &&
                this.registry.instances.get(row.id)?.provider?.capabilities.acknowledgement &&
                this.configs.get(row.id)?.confirmation === true));
            result.push({ name, type, text, group, ontime, offtime, acktime, status, bkcolor, color, value, toack,
                quality: online ? 'good' : 'stale' });
        }
        return result;
    }

    prepareAcknowledgement(name, user, permission) {
        const selected = name === null ? [...this.active.values()] : [this.active.get(name)].filter(Boolean);
        return () => this.acknowledge(selected, name, user, permission);
    }

    async acknowledge(selected, name, user, permission) {
        if (!selected.length && /^external-[a-f0-9]{64}\^~\^/.test(name)) {
            throw { code: 409, message: 'Alarm occurrence no longer active' };
        }
        let count = 0;
        const failures = [];
        for (const row of selected) {
            const rights = this.access(row, permission);
            if (!rights.show || !rights.enabled) {
                if (name !== null) throw { code: 401, message: 'Unauthorized!' };
                continue;
            }
            const config = this.configs.get(row.id);
            if (!row.requiresConfirmation || row.acktime) continue;
            if (config?.confirmation !== true || !this.registry.instances.get(row.id)?.provider?.capabilities.acknowledgement) {
                if (name !== null) throw { code: 409, message: 'Confirmation unavailable' };
                continue;
            }
            try {
                if (this.active.get(row.name) !== row || !this.fresh.has(row.name)) throw new Error('Occurrence changed');
                const result = await this.registry.acknowledge(row.id, row.occurrence, user);
                if (!result?.confirmedAt || normalize(config, result, 'live').name !== row.name) {
                    throw new Error('Confirmation not verified');
                }
                await this.consume(config, [result], 'live');
                count++;
            } catch (error) {
                failures.push(row.name);
                this.runtime.logger.warn('Alarm confirmation failed: ' + error.message);
            }
        }
        if (failures.length) throw { code: 409, message: 'Confirmation failed: ' + failures.join(', ') };
        return count > 0;
    }
}

module.exports = AlarmAdapter;
