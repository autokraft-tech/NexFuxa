import type { Context, Widget } from './binding';

export function context(widget: Widget, parent?: Context): Context | undefined {
    const source = widget?.inheritFaceplateBinding ? parent : widget?.prefixBinding;
    return source && {deviceId: source.deviceId, parameters: {...source.parameters}};
}

// Resources created outside Angular belong to this mounted View only.
export class Instance {
    private disposers = new Set<() => void>();
    closed = false;

    own(dispose: () => void) {
        if (this.closed) dispose();
        else this.disposers.add(dispose);
    }

    close() {
        this.closed = true;
        for (const dispose of this.disposers) dispose();
        this.disposers.clear();
    }
}
