import { valveState, valveSymbol } from './components';
import type { ObjectInstance } from './object-binding';

export interface ValveSnapshot {
    values: Record<string, any>;
    online: boolean;
    missing: string;
}

// Each dialog observes its owning Symbol's read-only stream. Only the saved Gate Valve can supply the command callback.
export function valveFaceplate(instance: ObjectInstance, svg: SVGSVGElement, error: string, onClose: () => void,
    send?: (action: string) => Promise<string>) {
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
        .nex-valve .feedback{display:grid;grid-template-columns:40% 1fr;align-items:center;padding:0}
        .nex-valve .feedback div{display:block;border:0;padding:4px}
        .nex-valve .feedback output{float:right;font-weight:600}
        .nex-valve fieldset{border:0;margin:12px 0;padding:8px;background:#EEF0F3;display:flex;gap:8px}
        .nex-valve legend{font-weight:600}
        .nex-valve fieldset button{flex:1;background:#304F75;color:white;border:1px solid #304F75;padding:0 4px}
        .nex-valve fieldset button:last-child{background:#F7F8FA;color:#20262E}
        .nex-valve fieldset button:disabled{color:#56616F;background:#E6E8EB;border-color:#C8CDD4;cursor:not-allowed}
        .nex-valve section>div{padding:5px 0}
        @media(max-width:480px){.nex-valve .feedback{grid-template-columns:1fr}.nex-valve section{padding:8px}}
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
    const footer = panel.querySelector('footer');
    const controls = new Map<string, HTMLButtonElement>();
    let busy = false;
    let notice = '';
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
        const enabled = snapshot.online && state.quality === 'good' && !busy;
        controls.forEach((button, action) => {
            button.disabled = !enabled || !send || instance.members['Cmd.' + action]?.access !== 'write' ||
                (action !== 'Reset' && !state.extendRetractAllowedByHmi);
        });
        footer.textContent = !send ? '只读 · Read only' : !snapshot.online ? '通信中断' :
            state.quality !== 'good' ? '等待有效反馈' : notice ||
            (state.extendRetractAllowedByHmi ? '操作需确认 · 以 PLC 反馈为准' : 'HMI 未获开关控制权');
        outputs.forEach((out, key) => {
            const value = snapshot.online ? snapshot.values[key] : null;
            const text = value == null ? '—' : out.closest('.feedback') ? (value ? '是' : '否') : String(value);
            if (out.textContent !== text) out.textContent = text;
        });
    };
    const row = (name: string, value?: string, path = name) => {
        const line = document.createElement('div');
        const output = document.createElement('output');
        line.append(name, output);
        body.append(line);
        if (value === undefined) outputs.set(path, output);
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
            controls.clear();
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
            const overview = document.createElement('div');
            overview.className = 'feedback';
            const limits = document.createElement('div');
            overview.append(icon,limits);
            body.append(overview);
            for (const [key,label] of Object.entries({Extended:'伸出到位',Retracted:'缩回到位',Extending:'伸出中',Retracting:'缩回中',Error:'故障'})) {
                const line = document.createElement('div');
                const value = document.createElement('output');
                line.append(label,value);
                limits.append(line);
                outputs.set('Sts.' + key,value);
            }
            symbol = valveSymbol(icon, {componentUi:{metadata:{label:instance.label || instance.prefix}}});
            icon.removeAttribute('role');
            icon.removeAttribute('tabindex');
            icon.style.height = '144px';
            const actions = document.createElement('fieldset');
            const legend = document.createElement('legend');
            legend.textContent = '操作';
            actions.append(legend);
            for (const [action,label] of Object.entries({Extend:'开阀',Retract:'关阀',Reset:'复位'})) {
                const button = document.createElement('button');
                button.textContent = send || action === 'Reset' ? label : action === 'Extend' ? '伸出' : '缩回';
                button.disabled = true;
                button.onclick = async () => {
                    if (button.disabled || !send || busy || !confirm(instance.prefix + ' · 确认' + label + '？')) return;
                    busy = true;
                    notice = '正在下发…';
                    update(latest);
                    notice = await send(action);
                    busy = false;
                    if (panel.open) update(latest);
                };
                controls.set(action,button);
                actions.append(button);
            }
            body.append(actions);
            for (const [path,label] of Object.entries({'Sts.ExtendTime':'伸出时间','Sts.RetractTime':'缩回时间','Sts.CurrentLifetimeCount':'累计次数'})) {
                if (members.includes(path)) {
                    row(label, undefined, path);
                }
            }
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
