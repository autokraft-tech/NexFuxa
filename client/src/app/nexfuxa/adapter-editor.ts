import { Component, Input, OnInit } from '@angular/core';
import { preview } from './binding';

@Component({
    selector: 'nex-binding',
    templateUrl: './adapter-editor.html',
    styles: [':host{display:block;max-width:100%;overflow-wrap:anywhere} mat-form-field{max-width:100%;margin-right:8px} .binding-error{color:#b4232c} .binding-preview{max-height:145px;overflow:auto;font-size:12px}']
})
export class BindingEditor implements OnInit {
    @Input() property: any;
    @Input() devices: any[];
    mode: string;
    params: string[];
    symbol: boolean;
    rows = [];
    manual = [];

    ngOnInit() {
        const p = this.property;
        this.manual = p.varsToBind || [];
        if (!p.bindingProfile?.bindings) return;
        this.symbol = p.svgContent?.includes('data-nexfuxa-valve-symbol');
        if (this.symbol) {
            p.layout ??= {symbolVariant:'standard'};
            p.componentUi ??= {};
            p.componentUi.metadata ??= {};
        }
        this.change(p.inheritFaceplateBinding ? 'inherit' : p.prefixBinding ? 'prefix' : 'manual');
    }

    change(mode: string) {
        const p = this.property;
        if (this.mode === 'manual' && mode !== 'manual') p.manualBindings = structuredClone(p.varsToBind || []);
        if (mode === 'manual' && p.manualBindings) {
            p.varsToBind = p.manualBindings;
            delete p.manualBindings;
        }
        this.mode = mode;
        if (mode === 'inherit') p.inheritFaceplateBinding = true;
        else delete p.inheritFaceplateBinding;
        if (mode === 'prefix') p.prefixBinding ??= {deviceId:'',parameters:{}};
        else delete p.prefixBinding;
        this.manual = (p.varsToBind || []).filter(v => mode === 'manual' || !p.bindingProfile.bindings[v.originalName]);
        if (mode !== 'manual') for (const v of p.varsToBind || []) {
            if (Object.prototype.hasOwnProperty.call(p.bindingProfile.bindings, v.originalName)) {
                delete v.variableId;
                delete v.variableValue;
            }
        }
        this.update();
    }

    update() {
        this.params = [...new Set(JSON.stringify(this.property.bindingProfile.bindings).match(/#[1-9]\d*/g) || [])];
        this.rows = this.mode === 'prefix' ? preview(this.property,this.devices) : [];
    }
}
