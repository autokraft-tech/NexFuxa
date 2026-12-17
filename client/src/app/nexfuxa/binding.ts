import type { ObjectInstance, ObjectResolution } from './object-binding';

export interface Context {
    deviceId: string;
    parameters: Record<string, string>;
}
interface Variable {
    originalName: string;
    type: string;
    variableId?: string;
    variableValue?: unknown;
}
export interface Widget {
    objectBinding?: {schemaVersion: 2; instanceId: string};
    bindingProfile?: {version: number; bindings: Record<string, string>};
    varsToBind?: Variable[];
    prefixBinding?: Context;
    inheritFaceplateBinding?: boolean;
}
interface Source {
    id: string;
    tags: Record<string, {name: string; id: string; type: string}>;
}
export const readOnly = (p: Widget) => !!(p.objectBinding || p.prefixBinding || p.inheritFaceplateBinding);
const types = {
    boolean: ['bool', 'boolean'], string: ['string'], color: ['string'],
    number: 'number byte int word dint dword real int16 uint16 int32 uint32 float32 float64'.split(' ')
};

export function preview(p: Widget, devices: Source[], inherited?: Context) {
    if (!readOnly(p)) return [];
    const ctx = p.inheritFaceplateBinding ? inherited : p.prefixBinding;
    const sources = devices.filter(d => d.id && d.id === ctx?.deviceId);
    const profile = p.bindingProfile;
    const entries = Object.entries(profile?.bindings || {});
    if (profile?.version !== 1 || !entries.length) {
        return [{parameter: '', tagName: '', error: 'Invalid Binding Profile', tagId: undefined}];
    }
    const counts = new Map<string, number>();
    for (const device of devices) {
        for (const t of Object.values(device.tags || {})) {
            counts.set(t.id, (counts.get(t.id) || 0) + 1);
        }
    }
    return entries.map(([parameter, template]) => {
        const vars = p.varsToBind?.filter(v => v.originalName === parameter) || [];
        const tagName = typeof template === 'string' && template.replace(/\{(#[1-9]\d*)\}/g, (token, key) => {
            const value = ctx?.parameters?.[key];
            return typeof value === 'string' && value.trim() ? value : token;
        }) || '';
        const tags = sources.length === 1 ? Object.values(sources[0].tags || {}).filter(t => t.name === tagName) : [];
        const tag = tags[0];
        const error = !ctx ? 'Missing Faceplate Binding Context' :
            vars.length !== 1 ? 'Invalid Widget parameter' :
            !tagName || /[{}]/.test(tagName) ? 'Missing parameter' :
            sources.length !== 1 ? sources.length ? 'Ambiguous PLC Device' : 'PLC Device does not exist' :
            tags.length !== 1 ? tags.length ? 'Ambiguous Tag' : 'Missing Tag' :
            !tag.id || counts.get(tag.id) !== 1 ?
                'Missing or ambiguous Tag ID' :
            !types[vars[0].type]?.includes(tag.type?.toLowerCase()) ? 'Type Mismatch' : '';
        return {parameter, tagName, error, tagId: error ? undefined : tag.id};
    });
}

// Only apply to the runtime copy. A failed lookup must never retain a saved ID.
export function bind(p: Widget, devices: Source[], inherited?: Context) {
    const rows = preview(p, devices, inherited);
    if (!rows.length) return rows;
    for (const v of p.varsToBind || []) {
        const match = rows.find(r => r.parameter === v.originalName);
        if (match || !rows[0].parameter) {
            delete v.variableValue;
            v.variableId = match?.tagId;
        }
    }
    return rows;
}

export function migrationCandidate(p: any, devices: Source[], objects: ObjectInstance[],
    resolve: (query: {instanceId: string}) => ObjectResolution) {
    if (p.inheritFaceplateBinding || p.events?.length || p.actions?.length || p.variableId ||
        p.manualBindings?.some(v => v.variableId || v.variableValue != null && v.variableValue !== 'Valve') ||
        p.varsToBind?.some(v => v.originalName === '_ps_label' && v.variableId)) {
        return;
    }
    const rows = p.prefixBinding ? preview(p,devices) :
        (p.varsToBind || []).map(v => ({parameter: v.originalName, tagId: v.variableId}));
    const matches = objects.filter(i => {
        if (p.prefixBinding && (i.deviceId !== p.prefixBinding.deviceId || i.prefix !== p.prefixBinding.parameters['#1'])) return false;
        const {tags} = resolve({instanceId:i.instanceId});
        return tags && Object.entries(tags).every(([key,id]) =>
            rows.filter(r => r.parameter === key && r.tagId === id).length === 1) &&
            rows.every(r => !r.tagId || tags[r.parameter] === r.tagId);
    });
    return matches.length === 1 ? matches[0] : undefined;
}
