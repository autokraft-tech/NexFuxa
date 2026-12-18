import { SvgUtils } from '../_helpers/svg-utils';
import { HmiService } from '../_services/hmi.service';
import { bind, Context, readOnly } from './binding';
import { context, Instance } from './faceplate';
import { objectIndex, ObjectResolution, resolveObject } from './object-binding';
import { valveFaceplate } from './valve-faceplate';
import { valveSymbol } from './components';

export { readOnly };

export function options(property: any, view: any, original: any) {
    const inherited = context(property, view?.faceplateBinding);
    return inherited ? {...original, faceplateBinding: inherited} : original;
}

export function childView(view: any, params: any) {
    return params?.faceplateBinding ? {...view, faceplateBinding: params.faceplateBinding} : view;
}

export function hasWidgets(view: any) {
    return Object.values(view.items || {}).some((g: any) => g?.property?.type === 'widget' &&
        (g.property.bindingProfile || readOnly(g.property)));
}

export function profile(svg: Element) {
    if (svg?.querySelector('metadata[data-object-binding="2"][data-nexfuxa-valve-symbol]')) {
        return {objectBinding: {schemaVersion: 2, instanceId: ''}, varsToBind: []};
    }
    const node = svg?.querySelector('metadata[data-fuxa-binding-profile="1"]');
    if (node) {
        try { return {bindingProfile: JSON.parse(node.textContent)}; }
        catch { return {}; }
    }
    return {};
}

export class ViewAdapter {
    life = new Instance();
    private managed = false;

    objects(controls: Record<string, any>) {
        if (!this.managed) return;
        const owner = this.life;
        return (name: string) => owner === this.life && !owner.closed ?
            Object.values(controls).find(g => g?.name === name) : undefined;
    }
    private errors = new Set<string>();
    private inherited: Context;

    close() {
        this.life.close();
        this.errors.clear();
    }

    prepare(view: any, devices: any[], prefix: string) {
        this.close();
        this.life = new Instance();
        this.inherited = view.faceplateBinding;
        this.managed = hasWidgets(view);
        if (!this.managed) return view;
        const copy = JSON.parse(JSON.stringify(view));
        if (prefix && copy.svgcontent) {
            const svg = new DOMParser().parseFromString(copy.svgcontent,'image/svg+xml').querySelector('svg');
            if (svg) {
                const suffix = prefix;
                const ids = new Map<string,string>();
                svg.querySelectorAll('[id]').forEach(el => {
                    if (!copy.items[el.id]) {
                        ids.set(el.id, el.id + '_' + suffix);
                        el.id = ids.get(el.id);
                    }
                });
                const urls = (text: string) => text.replace(/url\(\s*(['"]?)#([^)'"\s]+)\1\s*\)/g,
                    (all,quote,id) => ids.has(id) ? 'url(#' + ids.get(id) + ')' : all);
                svg.querySelectorAll('*').forEach(el => {
                    for (const a of Array.from(el.attributes)) {
                        if (a.localName === 'href' && a.value.startsWith('#') && ids.has(a.value.slice(1))) a.value = '#' + ids.get(a.value.slice(1));
                        else if (a.value.includes('url(')) a.value = urls(a.value);
                    }
                    if (el.localName === 'style') {
                        el.textContent = urls(el.textContent).replace(/([^{}]+)\{/g,
                            selector => selector.replace(/#([\w-]+)/g,(all,id)=>ids.has(id) ? '#' + ids.get(id) : all));
                    }
                });
                copy.svgcontent = new XMLSerializer().serializeToString(svg);
            }
        }
        const resolve = objectIndex(devices);
        for (const item of Object.values(copy.items) as any[]) {
            const p = item?.property;
            if (p?.type !== 'widget') continue;
            if (p.objectBinding) {
                if (!prefix && !this.inherited && p.svgContent?.includes('data-valve-control="gate-v1"')) {
                    p.commandSource = {viewId:view.id, itemId:item.id};
                } else delete p.commandSource;
                const result: ObjectResolution = p.objectBinding.schemaVersion === 2 ?
                    resolve({instanceId:p.objectBinding.instanceId}) : {error:'Invalid object reference'};
                p.resolvedObject = result;
                p.varsToBind = Object.entries(result.instance?.members || {}).filter(([,m]) => m.access === 'read')
                    .map(([path,m]) => ({path,variableId:m.tagId,originalName:Object.keys(result.tags).find(k => result.tags[k] === m.tagId)}));
                p.events = [];
                p.actions = [];
                delete p.variableId;
                if (result.error) this.errors.add(result.error);
                if (result.instance) {
                    p.componentUi ??= {};
                    const metadata = p.componentUi.metadata ??= {};
                    metadata.label ||= result.instance.label || result.instance.prefix;
                    metadata.description ||= result.instance.description;
                }
            } else for (const row of bind(p, devices, this.inherited)) if (row.error) this.errors.add(row.error);
            if (!p.svgContent || !p.scriptContent?.content) continue;
            const svg = new DOMParser().parseFromString(p.svgContent,'image/svg+xml').querySelector('svg');
            if (!svg) continue;
            const uid = crypto.getRandomValues(new Uint32Array(2)).join('_');
            const ids = SvgUtils.renameIdsInSvg(svg,uid);
            const script = p.scriptContent;
            const name = 'wModule_' + uid;
            const body = SvgUtils.replaceIdsInScript(script.content,ids).split(script.moduleId).join(name);
            // Keep FUXA's module export, but scope its var declaration so it can be released.
            script.content = '(function(){\n' + body + '\n})();';
            script.moduleId = name;
            p.svgContent = new XMLSerializer().serializeToString(svg);
            this.life.own(() => { delete window[name]; });
        }
        return copy;
    }

    mapManual(property: any, map: (variable: any) => void) {
        if (property.type === 'widget' && !readOnly(property)) property.varsToBind?.forEach(map);
    }

    report(host: HTMLElement) {
        if (!this.errors.size) return;
        const alert = document.createElement('div');
        alert.setAttribute('role','alert');
        alert.textContent = [...this.errors].join(' · ');
        host.prepend(alert);
        this.life.own(() => alert.remove());
    }

    mount(container: unknown, p: any, hmi: HmiService) {
        if (p?.type !== 'widget' || !(container instanceof Element)) return;
        const svg = container.querySelector('svg');
        const moduleId = p.scriptContent?.moduleId;
        const api: any = window[moduleId];
        if (!api || !svg) return;
        const symbol = valveSymbol(svg,p);
        if (!symbol && !readOnly(p)) return;
        const result: ObjectResolution = p.resolvedObject;
        const ctx = result?.instance || context(p,this.inherited);
        const vars = p.varsToBind || [];
        const values = {};
        const stale = new Set<string>();
        const sources = new Set<string>(ctx ? [ctx.deviceId] : vars.filter(v => v.variableId)
            .map(v => hmi.projectService.getDeviceFromTagId(v.variableId)?.id).filter(Boolean));
        let invalid = !!result?.error || vars.some(v => symbol?.bindings[v.originalName] && !v.variableId);
        const offline = new Set<string>();
        let online = true;
        let windowView: ReturnType<typeof valveFaceplate>;
        const render = () => {
            const missing = invalid ? 'BINDING_ERROR' : stale.size ? 'STALE' : 'WAITING';
            symbol?.update(values,online,missing);
            if (windowView?.panel.open) windowView.update({values,online,missing});
        };
        const reset = (connected: boolean) => {
            online = connected;
            stale.clear();
            for (const v of vars) {
                if (v.path) values[v.path] = null;
                else if (symbol && symbol.bindings[v.originalName]) values[symbol.bindings[v.originalName]] = null;
                else if (v.variableId) api.putValue?.(v.name,null);
            }
            render();
        };
        if (symbol) {
            container.setAttribute('data-fuxa-module',moduleId);
            api.getSnapshot = () => ({instanceKey:JSON.stringify(ctx),values:{...values}});
            this.life.own(()=>symbol.destroy());
        }
        if (result && symbol) {
            const revalidate = () => {
                const current = resolveObject(Object.values(hmi.projectService.getDevices()), {instanceId:p.objectBinding.instanceId});
                if (current.error || JSON.stringify(current.instance) !== JSON.stringify(result.instance)) {
                    invalid = true;
                    result.error ||= current.error || 'Object changed. Reload view.';
                    windowView?.close();
                    reset(true);
                }
            };
            const open = () => {
                revalidate();
                const existing = Array.from(document.querySelectorAll<HTMLDialogElement>('dialog.nex-valve[open]'))
                    .find(d => d.dataset.instance && d.dataset.instance === result.instance?.instanceId);
                if (existing && !invalid) {
                    existing.dispatchEvent(new PointerEvent('pointerdown'));
                    existing.focus();
                    return;
                }
                windowView?.close();
                const send = p.commandSource && ((action: string) => {
                    revalidate();
                    if (invalid || !online || !windowView?.panel.open) return Promise.resolve('设备上下文已失效');
                    return hmi.valveCommand({...p.commandSource,instanceId:result.instance.instanceId,action});
                });
                windowView = valveFaceplate(invalid ? undefined : result.instance,svg,result.error,() => windowView = undefined,send);
                render();
            };
            const project = hmi.projectService.onLoadHmi.subscribe(revalidate);
            svg.style.cursor = 'pointer';
            svg.addEventListener('click',open);
            this.life.own(() => {
                project.unsubscribe();
                svg.removeEventListener('click',open);
                windowView?.close();
            });
        }
        let serverUp = false;
        const syncConnection = () => {
            const connected = serverUp && !offline.size;
            if (online !== connected) reset(connected);
        };
        const status = hmi.onDeviceChanged.subscribe((msg:any)=>{
            // ADS status events can use the device name, initial status uses its ID.
            const id = sources.has(msg.id) ? msg.id : [...sources].find(source =>
                hmi.projectService.getDeviceFromId?.(source)?.name === msg.id);
            if (!id) return;
            if (msg.status === 'connect-ok') offline.delete(id);
            else if (['connect-error','connect-failed','connect-off','connect-busy'].includes(msg.status)) offline.add(id);
            syncConnection();
        });
        const connection = hmi.onServerConnection$.subscribe(up => {
            serverUp = up;
            syncConnection();
        });
        const signal = hmi.onVariableChanged.subscribe(sig=>{
            if (!online || (result && invalid)) return;
            for (const v of vars) {
                if (!v.variableId || v.variableId !== sig.id) continue;
                if (!symbol) {
                    api.putValue?.(v.name,sig.value);
                    continue;
                }
                const path = v.path || symbol.bindings[v.originalName];
                if (!path) continue;
                const quality = String(sig.quality ?? '').toLowerCase();
                if (quality === 'stale') stale.add(path);
                else stale.delete(path);
                const value = String(sig.value).toLowerCase();
                values[path] = quality && !['good','192','ok'].includes(quality) ? null :
                    v.path && result.instance.members[path].dataType !== 'BOOL' ?
                        (sig.value != null && value.trim() && Number.isFinite(Number(value)) ? Number(value) : null) :
                    ['true','1'].includes(value) ? true : ['false','0'].includes(value) ? false : null;
                render();
            }
        });
        this.life.own(()=>{ signal.unsubscribe(); connection.unsubscribe(); status.unsubscribe(); });
    }
}
