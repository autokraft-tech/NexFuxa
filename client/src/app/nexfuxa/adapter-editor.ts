import { Component, Input, OnInit } from '@angular/core';
import { listObjects, objectIndex, ObjectInstance } from './object-binding';
import { preview, migrationCandidate } from './binding';

@Component({
    selector: 'nex-binding',
    templateUrl: './adapter-editor.html',
    styles: [':host{display:block;max-width:100%;overflow-wrap:anywhere} mat-form-field{max-width:100%;margin-right:8px} .binding-error{color:#b4232c} .binding-preview{max-height:145px;overflow:auto;font-size:12px}']
})
export class BindingEditorComponent implements OnInit {
    @Input() property: any;
    @Input() devices: any[];
    mode: string;
    params: string[];
    symbol: boolean;
    rows = [];
    manual = [];

    private resolve: ReturnType<typeof objectIndex>;
    prefix = '';
    error = '';
    choices: ObjectInstance[] = [];
    selected?: ObjectInstance;
    migration?: ObjectInstance;
    migrationError = '';

    deviceName(id: string) {
        return this.devices.find(d => d.id === id)?.name || id;
    }

    selectPrefix(prefix: string) {
        this.prefix = prefix;
        const result = this.resolve({prefix});
        this.error = result.error;
        this.selected = result.instance;
        this.property.objectBinding = {schemaVersion: 2, instanceId: result.instance?.instanceId || ''};
        this.choices = listObjects(this.devices).filter(i => i.symbolType === 'ValveSymbol' &&
            i.prefix.toLowerCase().includes(prefix.toLowerCase()));
    }

    private objectEditor() {
        this.mode = 'object';
        this.manual = [];
        this.choices = listObjects(this.devices).filter(i => i.symbolType === 'ValveSymbol');
        const ref = this.property.objectBinding;
        if (!ref.instanceId) {
            this.error = 'Select a Prefix';
            return;
        }
        const result = this.resolve({instanceId: ref.instanceId});
        this.selected = result.instance;
        this.prefix = result.instance?.prefix || '';
        this.error = result.error;
    }

    migrate() {
        const p = this.property;
        const current = migrationCandidate(p,this.devices,listObjects(this.devices),this.resolve);
        if (!current || current !== this.migration) {
            this.migration = current;
            this.migrationError = 'Binding changed. Review the migration target.';
            return;
        }
        const label = p.varsToBind?.find(v => v.originalName === '_ps_label')?.variableValue;
        if (label && label !== 'Valve') p.componentUi.metadata.label ||= label;
        delete p.manualBindings;
        delete p.prefixBinding;
        delete p.bindingProfile;
        p.varsToBind = [];
        p.objectBinding = {schemaVersion: 2, instanceId: this.migration.instanceId};
        this.objectEditor();
    }

    ngOnInit() {
        const p = this.property;
        this.resolve = objectIndex(this.devices);
        this.manual = p.varsToBind || [];
        if (!p.objectBinding && !p.bindingProfile?.bindings) return;
        this.symbol = p.svgContent?.includes('data-nexfuxa-valve-symbol');
        if (this.symbol) {
            p.layout ??= {symbolVariant:'standard'};
            p.componentUi ??= {};
            p.componentUi.metadata ??= {};
            if (p.objectBinding) return this.objectEditor();
            this.migration = migrationCandidate(p,this.devices,listObjects(this.devices),this.resolve);
            if (!this.migration) this.migrationError = 'No unique match or custom bindings detected. Legacy binding retained.';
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
        if (this.mode && this.mode !== mode) this.migration = undefined;
        this.mode = mode;
        if (mode === 'inherit') p.inheritFaceplateBinding = true;
        else delete p.inheritFaceplateBinding;
        if (mode === 'prefix') p.prefixBinding ??= {deviceId:'',parameters:{}};
        else delete p.prefixBinding;
        this.manual = (p.varsToBind || []).filter(v => mode === 'manual' || !p.bindingProfile.bindings[v.originalName]);
        if (mode !== 'manual') {
            for (const v of p.varsToBind || []) {
                if (Object.prototype.hasOwnProperty.call(p.bindingProfile.bindings, v.originalName)) {
                    delete v.variableId;
                    delete v.variableValue;
                }
            }
        }
        this.update();
    }

    update() {
        this.params = [...new Set(JSON.stringify(this.property.bindingProfile.bindings).match(/#[1-9]\d*/g) || [])];
        this.rows = this.mode === 'prefix' ? preview(this.property,this.devices) : [];
    }
}
