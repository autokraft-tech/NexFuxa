type Feedback = Record<string, boolean | null>;

export function valveState(data: Feedback, connected = true, missing = 'WAITING') {
    const read = (k: string) => connected && typeof data['Sts.' + k] === 'boolean' ? data['Sts.' + k] : null;
    const e = read('Extended'), r = read('Retracted'), a = read('Extending'), b = read('Retracting');
    const fault = read('Error'), h = read('IsManualMode');
    const position = e == null || r == null ? 'unknown' : e && r ? 'conflict' : e ? 'extended' : r ? 'retracted' : 'unknown';
    const motion = a == null || b == null ? 'unknown' : a && b ? 'conflict' : a ? 'extending' : b ? 'retracting' : 'stopped';
    const quality = !connected ? 'commLost' : [e,r,a,b,fault].includes(null) ? 'partial' : 'good';
    const primary = !connected ? 'COMM_LOST' : fault ? 'FAULT' :
        position === 'conflict' || motion === 'conflict' ? 'CONFLICT' :
        motion === 'extending' || motion === 'retracting' ? motion.toUpperCase() :
        position !== 'unknown' ? position.toUpperCase() : quality === 'partial' ? missing : 'UNKNOWN';
    return {primary, quality, motion, position, fault, hmiControl: h == null ? 'unknown' : h ? 'available' : 'locked',
        symbolControlLabel: h == null ? 'HMI ?' : h ? 'MAN' : 'LOCK',
        faceplateControlLabel: h == null ? 'HMI ?' : h ? 'HMI Control' : 'HMI Locked',
        extendRetractAllowedByHmi: h === true, resetRestrictedByHmi: false};
}

export function valveSymbol(svg: SVGSVGElement, property: any) {
    const meta = svg.querySelector('metadata[data-nexfuxa-valve-symbol]');
    if (!meta) return;
    const spec = JSON.parse(meta.textContent);
    if (spec.templateId !== 'NexFuxa.Valve.NexPlc' || spec.semantics?.profileVersion !== '1.0.0') return;
    const part = (name: string) => svg.querySelector<SVGElement>('[data-part="' + name + '"]');
    const set = (el: Element, attrs: object) => Object.entries(attrs).forEach(([k,v]) => el.setAttribute(k, String(v)));
    const box = (el: Element, [x,y,width,height]: number[]) => set(el,{x,y,width,height});
    const layout = spec.layouts.variants[property.layout?.symbolVariant] || spec.layouts.variants.standard;
    const [, , width] = layout.viewBox;
    const [x,y,w,h] = layout.geometryBox;
    const metadata = property.componentUi?.metadata || {};
    const angle = [90,180,270].includes(metadata.direction) ? metadata.direction : 0;
    const label = metadata.label || property.varsToBind.find(v => v.originalName === '_ps_label')?.variableValue || 'Valve';
    const font = spec.tokens.font;
    // The editor's image group carries its own background fill, often white.
    set(svg,{fill:spec.tokens.color.text,viewBox:layout.viewBox.join(' '),width:'100%',height:'100%',tabindex:0,role:'button',
        'aria-label':label,'font-family':font.family,'font-size':font.label});
    box(part('hit'),layout.viewBox);
    box(part('fault'),layout.alarmBox);
    const geometry = part('geometry');
    const band = part('statusBand');
    const scale = band ? (angle % 180 ? Math.min(h/101,w/61) : Math.min(w/101,h/61)) : Math.min(w,h)/101;
    set(geometry,{transform:'translate('+(x+w/2)+' '+(y+h/2)+') rotate('+angle+') scale('+scale+') translate('+(band ? '-50.5 -30.5' : '-50 -50')+')'});
    if (band) box(band,layout.statusBox);
    const center = (el: Element, [left,top,bw,bh]:number[]) =>
        set(el,{x:left+bw/2,y:top+bh/2+5,'text-anchor':'middle'});
    center(part('status'),layout.statusBox);
    const icons = document.createElementNS(svg.namespaceURI,'text');
    part('icons').replaceChildren(icons);
    center(icons,layout.iconBox);
    const caption = part('label') as SVGTextElement;
    set(caption,{x:width/2,y:layout.labelBaseline});
    caption.textContent = label;
    const chars = Array.from(String(label));
    while (chars.length && caption.getComputedTextLength() > layout.labelBox[2]) {
        chars.pop();
        caption.textContent = chars.join('') + '…';
    }
    const marker = part('marker');
    set(marker,{x:x+w/2+Math.min(w,h)/2+1,y:y+h/2+4});
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    let animation: Animation;
    let moving = false;
    function animate() {
        animation?.cancel();
        animation = moving && !media.matches ? marker.animate([{opacity:1},{opacity:0.35},{opacity:1}],
            {duration:spec.tokens.motion.transitionPeriodMs,iterations:Infinity}) : undefined;
    }
    media.addEventListener('change',animate);
    const keyboard = (event:KeyboardEvent) => {
        if (!event.repeat && ['Enter',' '].includes(event.key)) {
            event.preventDefault();
            svg.dispatchEvent(new MouseEvent('click',{bubbles:true}));
        }
    };
    svg.addEventListener('keydown',keyboard);
    return {
        bindings: spec.bindings,
        update(data: Feedback, connected: boolean, missing: string) {
            const state = valveState(data,connected,missing);
            const display = spec.stateDisplay[state.primary];
            const color = spec.tokens.color;
            part('status').textContent = layout.statusText === 'short' ? display.shortText : display.text;
            if (band) {
                const active = state.primary === 'EXTENDED';
                set(band,{fill:active ? color.live : color.surfaceInset});
                set(part('status'),{fill:active ? color.surface : color.text});
                if (state.primary === 'EXTENDED' || state.primary === 'RETRACTED') {
                    part('status').textContent = active ? 'OPEN' : 'CLOSED';
                }
            }
            part('title').textContent = [label,metadata.description,state.primary,state.faceplateControlLabel].filter(Boolean).join(' · ');
            icons.textContent = (state.quality === 'partial' ? 'DATA ?  ' : '') + state.symbolControlLabel;
            geometry.querySelectorAll('[fill]:not([fill="none"])').forEach(el=>set(el,{fill:color[display.fillToken]}));
            set(part('fault'),{visibility:state.fault ? 'visible':'hidden'});
            const next = display.motion === 'directionPulse';
            marker.textContent = state.primary === 'EXTENDING' ? '→' : state.primary === 'RETRACTING' ? '←' : '';
            set(marker,{visibility:next ? 'visible':'hidden'});
            if (moving !== next) { moving = next; animate(); }
        },
        destroy() {
            animation?.cancel();
            media.removeEventListener('change',animate);
            svg.removeEventListener('keydown',keyboard);
        }
    };
}
