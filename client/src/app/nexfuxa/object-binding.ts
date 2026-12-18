export interface ObjectInstance {
    instanceId: string;
    prefix: string;
    deviceId: string;
    modelId: string;
    modelVersion: string;
    symbolType: string;
    faceplateType: string;
    label: string;
    description: string;
    members: Record<string, {tagId: string; dataType: string; access: string}>;
}

export interface ObjectResolution {
    error?: string;
    instance?: ObjectInstance;
    tags?: Record<string, string>;
}

const inputs = {
    'Sts.Extended': '_pb_extended', 'Sts.Retracted': '_pb_retracted',
    'Sts.Extending': '_pb_extending', 'Sts.Retracting': '_pb_retracting',
    'Sts.Error': '_pb_error', 'Sts.IsManualMode': '_pb_isManualMode'
};
const optional = {
    'Sts.ExtendTime': 'LREAL', 'Sts.RetractTime': 'LREAL', 'Sts.CurrentLifetimeCount': 'UDINT',
    'Cfg.HaveExtendedSensor': 'BOOL', 'Cfg.HaveRetractedSensor': 'BOOL',
    'Cfg.ExtendTimeOut': 'LREAL', 'Cfg.RetractTimeOut': 'LREAL', 'Cfg.MaxLifeTimeCount': 'UDINT',
    'Cfg.SimExtendTime': 'LREAL', 'Cfg.SimRetractTime': 'LREAL',
    'Cmd.Extend': 'BOOL', 'Cmd.Retract': 'BOOL', 'Cmd.Reset': 'BOOL', 'Cmd.LifetimeReset': 'BOOL'
};

export function listObjects(devices: any[]): ObjectInstance[] {
    const result: ObjectInstance[] = [];
    for (const device of devices) {
        const instances = device?.nexfuxa?.instances;
        if (!Array.isArray(instances)) continue;
        for (const instance of instances) {
            if (instance && typeof instance.prefix === 'string') result.push(instance);
        }
    }
    return result;
}

const key = (s: string) => typeof s === 'string' ? s.trim().toLowerCase() : '';
const instanceFields = new Set(['instanceId', 'prefix', 'deviceId', 'modelId', 'modelVersion',
    'symbolType', 'faceplateType', 'label', 'description', 'members']);

export function objectIndex(devices: any[]) {
    const ids = new Map<string, ObjectInstance>();
    const prefixes = new Map<string, ObjectInstance>();
    const owners = new Map<ObjectInstance, any>();
    const targets = new Map<string, ObjectInstance>();
    for (const device of devices) {
        for (const instance of listObjects([device])) {
            const prefix = key(instance.prefix);
            ids.set(instance.instanceId, ids.has(instance.instanceId) ? null : instance);
            prefixes.set(prefix, prefixes.has(prefix) ? null : instance);
            owners.set(instance, device);
            for (const member of Object.values(instance.members || {})) {
                if (member?.tagId) targets.set(member.tagId, targets.has(member.tagId) ? null : instance);
            }
        }
    }

    return (query: {instanceId: string} | {prefix: string}): ObjectResolution => {
        const instance = 'instanceId' in query ? ids.get(query.instanceId) : prefixes.get(key(query.prefix));
        if (instance === undefined) return {error: 'Object not found'};
        if (!instance || !key(instance.prefix) || !key(instance.instanceId) ||
            !ids.get(instance.instanceId) || !prefixes.get(key(instance.prefix))) {
            return {error: 'Invalid or ambiguous Prefix / Instance ID'};
        }
        const device = owners.get(instance);
        if (!key(instance.label) || typeof instance.description !== 'string' ||
            Object.keys(instance).some(field => !instanceFields.has(field)) ||
            Object.values(instance).some(v => typeof v === 'string' && v.length > 256)) {
            return {error: 'Invalid object metadata'};
        }
        if (!device.id || device.id !== instance.deviceId || devices.filter(d => d.id === device.id).length !== 1) {
            return {error: 'Missing or ambiguous Device'};
        }
        if (device.nexfuxa.schemaVersion !== 2 || Object.keys(device.nexfuxa).some(k => !['schemaVersion', 'instances'].includes(k)) ||
            instance.modelId !== 'Valve' || instance.modelVersion !== '1.0.0') {
            return {error: 'Incompatible model or version'};
        }
        if (instance.symbolType !== 'ValveSymbol' || instance.faceplateType !== 'ValveFaceplate') {
            return {error: 'Unsupported Symbol or Faceplate'};
        }
        const tags: Record<string, string> = {};
        let base: string;
        for (const path of new Set([...Object.keys(inputs), ...Object.keys(instance.members || {})])) {
            const member = instance.members?.[path];
            if (!member?.tagId) return {error: 'Missing member ' + path};
            const id = member.tagId;
            const tag = device.tags?.[id];
            if (!key(id) || id.length > 256 || Object.keys(member).some(k => !['tagId', 'dataType', 'access'].includes(k)) ||
                tag?.id !== id || targets.get(id) !== instance || devices.some(d => d !== device && d.tags?.[id])) {
                return {error: 'Missing or ambiguous Tag ' + path};
            }
            if (device.type === 'ADSclient') {
                const address = String(tag.address || '').toLowerCase();
                const suffix = '.' + path.toLowerCase();
                const root = address.slice(0, -suffix.length);
                if (!root || !address.endsWith(suffix) || (base && root !== base)) {
                    return {error: 'Inconsistent member address ' + path};
                }
                base = root;
            }
            const type = Object.prototype.hasOwnProperty.call(inputs, path) ? 'BOOL' : optional[path];
            const actual = String(tag.type).toUpperCase();
            if (typeof type !== 'string' || member.dataType !== type || !(actual === type || actual === (type === 'BOOL' ? 'BOOLEAN' : 'NUMBER'))) {
                return {error: 'Type Mismatch ' + path};
            }
            if (member.access !== (path.startsWith('Cmd.') ? 'write' : 'read') || tag.daq?.restored || tag.restore) {
                return {error: 'Invalid access or Restore ' + path};
            }
            if (inputs[path]) tags[inputs[path]] = id;
        }
        return {instance, tags};
    };
}

export function resolveObject(devices: any[], query: {instanceId: string} | {prefix: string}): ObjectResolution {
    return objectIndex(devices)(query);
}

// Merge by stable IDs. A partial Engineering export cannot delete unrelated project Tags.
export function previewImport(current: any[], incoming: any[]) {
    const project = new Map(current.map(device => [device.id, device]));
    const changed = [];
    const imported = new Set<string>();
    const summary: string[] = [];
    for (const device of incoming) {
        const id = device?.id;
        if (!key(id) || id in Object.prototype || id === 'server' || id === '0' ||
            !key(device.name) || imported.has(id) || !device.tags || Array.isArray(device.tags)) {
            throw Error('Invalid or duplicate Device ' + id);
        }
        imported.add(id);
        const old = project.get(id);
        if (old && old.type !== device.type) throw Error('Device type conflict ' + id);
        if (device.enabled !== false) throw Error('Disable devices before import: ' + device.name);
        if (old?.enabled) throw Error('Disable existing device before import: ' + device.name);
        const next = {...old, ...device, tags: {...old?.tags, ...device.tags}};
        if (old?.nexfuxa && !device.nexfuxa) throw Error('Missing metadata ' + device.name);
        project.set(id, next);
        changed.push(next);
        const instances = next.nexfuxa?.instances;
        if (next.nexfuxa !== undefined && (!Array.isArray(instances) || next.nexfuxa?.schemaVersion !== 2)) {
            throw Error('Invalid schema ' + device.name);
        }
        summary.push((old ? 'Update ' : 'Add ') + device.name + ' · ' + Object.keys(device.tags).length +
            ' Tags · ' + (instances || []).map(i => i?.prefix).join(', '));
        for (const previous of old?.nexfuxa?.instances || []) {
            if (!instances.some(i => i?.instanceId === previous.instanceId)) summary.push('Remove binding ' + previous.prefix);
        }
    }
    const devices = Array.from(project.values());
    const resolve = objectIndex(devices);
    const names = new Set<string>();
    const tagIds = new Set<string>();
    for (const device of devices) {
        if (names.has(device.name)) throw Error('Duplicate Device ' + device.name);
        names.add(device.name);
        const tagNames = new Set<string>();
        for (const [id, tag] of Object.entries<any>(device.tags || {})) {
            if (!key(id) || id !== tag?.id || tagIds.has(id)) throw Error('Invalid or duplicate Tag ID ' + id);
            tagIds.add(id);
            if (imported.has(device.id)) {
                if (tag.daq?.restored || tag.restore) throw Error('Restore enabled ' + id);
                if (tagNames.has(key(tag.name))) throw Error('Duplicate Tag name ' + tag.name);
                tagNames.add(key(tag.name));
            }
        }
        for (const instance of device.nexfuxa?.instances || []) {
            const result = resolve({instanceId: instance?.instanceId});
            if (result.error || result.instance !== instance) throw Error(instance?.prefix + ': ' + (result.error || 'Invalid instance'));
        }
    }
    return {changed, summary: summary.join('\n')};
}
