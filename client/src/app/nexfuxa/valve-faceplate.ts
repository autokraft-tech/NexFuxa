import { valveState, valveSymbol } from './components';
import type { ObjectInstance } from './object-binding';

export interface ValveSnapshot {
    values: Record<string, any>;
    online: boolean;
    missing: string;
}

// Each dialog observes its owning Symbol's read-only stream. No project or PLC write API.
export function valveFaceplate(instance: ObjectInstance, svg: SVGSVGElement, error: string, onClose: () => void) {
    const panel = document.createElement('dialog');
    panel.className = 'nex-valve';
    panel.dataset.prefix = instance?.prefix || '';
    panel.dataset.instance = instance?.instanceId || '';
    panel.setAttribute('aria-label', 'Valve Faceplate ' + panel.dataset.prefix);
    panel.innerHTML = `<style>
        dialog.nex-valve{position:fixed;inset:16px 16px auto auto;margin:0;width:min(560px,100vw - 32px);
            height:min(680px,100vh - 32px);box-sizing:border-box;padding:0;border:1px solid #7B8794;
            background:#F7F8FA;color:#20262E;font:16px/1.4 "Segoe UI","Microsoft YaHei",sans-serif;
            box-shadow:0 8px 28px #20262E40;z-index:1100;overflow:hidden;overflow-wrap:anywhere}
        dialog.nex-valve[open]{display:flex;flex-direction:column}
        .nex-valve header,.nex-valve footer,.nex-valve section{padding:12px 16px}
        .nex-valve header{cursor:move;touch-action:none;background:#EEF0F3}
        .nex-valve strong{font-size:20px}
        .nex-valve nav{display:flex;overflow:auto;border-bottom:1px solid #7B8794;flex:none}
        .nex-valve button{font:inherit;min-height:44px;min-width:44px;padding:0 12px;background:none;border:0;color:inherit;cursor:pointer}
        .nex-valve button[aria-pressed=true]{box-shadow:inset 0 -3px #245C9F;color:#245C9F;font-weight:600}
        .nex-valve section{overflow:auto;flex:1}
        .nex-valve section div{display:flex;gap:12px;justify-content:space-between;padding:8px 0;border-bottom:1px solid #C8CDD4}
        .nex-valve output{color:#304F75;font-variant-numeric:tabular-nums}
        .nex-valve footer{border-top:1px solid #C8CDD4;color:#56616F}
        .nex-valve aside{padding:6px 16px;background:#304F75;color:white}
    </style>
    <header><button style="float:right" aria-label="Close">×</button><strong></strong><div></div></header>
    <aside></aside><nav></nav><section></section><footer>Valve · Read only</footer>`;
    const header = panel.querySelector('header');
    const nav = panel.querySelector('nav');
    const body = panel.querySelector('section');
    const summary = panel.querySelector('aside');
    let symbol: ReturnType<typeof valveSymbol>;
    const close = () => {
        symbol?.destroy();
        panel.close();
        panel.remove();
        onClose();
    };
    header.querySelector('button').onclick = close;
    header.querySelector('strong').textContent = instance ? [instance.prefix, instance.label].filter((s,i,a) => s && a.indexOf(s) === i).join(' · ') : 'Unbound';
    header.querySelector('div').textContent = instance?.description || '';
    const others = document.querySelectorAll<HTMLDialogElement>('dialog.nex-valve[open]');
    const left = others.length ? others[0].offsetLeft > innerWidth / 4 : svg.getBoundingClientRect().left > innerWidth / 2;
    if (left) panel.style.left = '16px';
    if (others.length && innerWidth < 1152) panel.style.top = '88px';
    panel.style.zIndex = '1101';
    header.onpointerdown = event => {
        if (event.target instanceof HTMLButtonElement) return;
        header.setPointerCapture(event.pointerId);
        const x = event.clientX - panel.offsetLeft, y = event.clientY - panel.offsetTop;
        header.onpointermove = e => {
            panel.style.left = Math.max(0, Math.min(innerWidth - panel.offsetWidth, e.clientX - x)) + 'px';
            panel.style.top = Math.max(0, Math.min(innerHeight - 72, e.clientY - y)) + 'px';
        };
        header.onlostpointercapture = () => header.onpointermove = null;
    };
    panel.onkeydown = e => { if (e.key === 'Escape') close(); };
    panel.onpointerdown = () => {
        document.querySelectorAll<HTMLDialogElement>('dialog.nex-valve').forEach(d => d.style.zIndex = '1100');
        panel.style.zIndex = '1101';
    };
    document.body.append(panel);
    panel.show();
    const outputs = new Map<string, HTMLOutputElement>();
    let latest: ValveSnapshot;
    const update = (snapshot: ValveSnapshot) => {
        latest = snapshot;
        if (!instance) {
            summary.textContent = error || 'Missing Binding Context';
            return;
        }
        symbol?.update(snapshot.values,snapshot.online,snapshot.missing);
        const state = valveState(snapshot.values, snapshot.online, snapshot.missing);
        summary.textContent = [state.primary, state.faceplateControlLabel, state.quality].join(' · ');
        outputs.forEach((out, key) => {
            const value = snapshot.online ? snapshot.values[key] : null;
            out.textContent = value == null ? '—' : String(value);
        });
    };
    const row = (name: string, value?: string) => {
        const line = document.createElement('div');
        const output = document.createElement('output');
        line.append(name, output);
        body.append(line);
        if (value === undefined) outputs.set(name, output);
        else output.textContent = value;
    };
    const tab = (name: string, populate: () => void) => {
        const button = document.createElement('button');
        button.textContent = name;
        nav.append(button);
        button.onclick = () => {
            nav.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b === button)));
            symbol?.destroy();
            symbol = null;
            outputs.clear();
            body.replaceChildren();
            populate();
            body.scrollTop = 0;
            if (latest) update(latest);
        };
    };
    if (instance) {
        const members = Object.keys(instance.members);
        tab('Operation', () => {
            const icon = svg.cloneNode(true) as SVGSVGElement;
            icon.querySelectorAll('script').forEach(el => el.remove());
            icon.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
            icon.removeAttribute('id');
            icon.removeAttribute('role');
            icon.removeAttribute('tabindex');
            icon.setAttribute('height','144');
            icon.setAttribute('width','100%');
            body.append(icon);
            symbol = valveSymbol(icon, {componentUi:{metadata:{label:instance.label || instance.prefix}}});
            icon.removeAttribute('role');
            icon.removeAttribute('tabindex');
            icon.style.height = '144px';
            members.filter(k => k.startsWith('Sts.')).forEach(k => row(k));
        });
        const config = members.filter(k => k.startsWith('Cfg.'));
        if (config.length) tab('Configuration', () => config.forEach(k => row(k)));
        tab('Diagnostics', () => {
            row('Device',instance.deviceId);
            row('Instance',instance.instanceId);
            row('Model',instance.modelId + ' ' + instance.modelVersion);
            for (const [key,m] of Object.entries(instance.members)) row(key,m.dataType + ' · ' + m.tagId);
        });
        nav.querySelector('button').click();
    }
    return {panel, update, close};
}
