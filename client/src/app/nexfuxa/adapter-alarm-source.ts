import { Component, Input, TemplateRef } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import { PermissionData, PermissionDialogComponent } from '../gauges/gauge-property/permission-dialog/permission-dialog.component';

const priorities = { Verbose: 'info', Info: 'info', Warning: 'low', Error: 'high', Critical: 'highhigh' };

interface EventLoggerOptions {
    type: 'twincat';
    enabled: boolean;
    alarms?: boolean;
    messages?: boolean;
    confirmation?: boolean;
    history?: boolean;
    language?: number;
    historyHours?: number;
    historyLimit?: number;
    timeoutMs?: number;
    reconnectMs?: number;
    group?: string;
    minimumSeverity?: string;
    sourceFilter?: string;
    eventClasses?: string[];
    severityMap?: Record<string, string>;
    permission?: number;
    permissionRoles?: PermissionData['permissionRoles'];
}

@Component({
    selector: 'nex-alarm-source',
    templateUrl: './adapter-alarm-source.html',
    styleUrls: ['./adapter-alarm-source.scss']
})
export class AlarmSourceComponent {
    @Input() property: { options?: { alarmProvider?: EventLoggerOptions } };
    draft: EventLoggerOptions;
    classes = '';
    readonly levels = Object.keys(priorities);
    readonly numeric = [
        ['language', '语言 LCID', 'Language LCID', 1, 65535],
        ['historyHours', '历史回溯（小时）', 'Lookback (hours)', 1, 87600],
        ['historyLimit', '历史上限（条）', 'History limit', 1, 100000],
        ['timeoutMs', '超时（ms）', 'Timeout (ms)', 3000, 30000],
        ['reconnectMs', '重连间隔（ms）', 'Reconnect (ms)', 100, 60000]
    ] as const;

    constructor(private dialogs: MatDialog, private translate: TranslateService) {}

    get zh() {
        return this.translate.currentLang?.toLowerCase().startsWith('zh');
    }

    get incompatible() {
        const options = this.property.options;
        return !!options && (typeof options !== 'object' || Array.isArray(options) ||
            (!!options.alarmProvider && options.alarmProvider.type !== 'twincat'));
    }

    get config() {
        return this.property.options?.alarmProvider;
    }

    private setConfig(alarmProvider: EventLoggerOptions) {
        this.property.options = { ...this.property.options, alarmProvider };
    }

    toggle(enabled: boolean) {
        this.setConfig({ type: 'twincat', history: true, ...this.config, enabled });
    }

    edit(template: TemplateRef<unknown>) {
        const config = this.config;
        this.draft = {
            alarms: true, messages: false, confirmation: false, language: 2052, historyHours: 24,
            historyLimit: 5000, timeoutMs: 15000, reconnectMs: 1000, minimumSeverity: 'Verbose',
            ...config, severityMap: { ...priorities, ...config.severityMap }
        };
        this.classes = config.eventClasses?.join(', ') || '';
        this.dialogs.open(template, { width: '520px', maxWidth: '96vw' }).afterClosed().subscribe(ok => {
            if (ok && this.valid()) {
                this.setConfig({ ...this.draft, eventClasses: this.classList() });
            }
        });
    }

    permissions() {
        const { permission, permissionRoles } = this.draft;
        this.dialogs.open(PermissionDialogComponent, {
            data: { permission, permissionRoles: permissionRoles && { ...permissionRoles } }
        }).afterClosed().subscribe((result: PermissionData) => {
            if (result) {
                this.draft.permission = result.permission;
                this.draft.permissionRoles = result.permissionRoles;
            }
        });
    }

    private classList() {
        return this.classes.split(/[,，\s]+/).filter(Boolean);
    }

    valid() {
        return (this.draft.alarms || this.draft.messages) &&
            this.numeric.every(([key, , , min, max]) =>
                Number.isInteger(this.draft[key]) && this.draft[key] >= min && this.draft[key] <= max) &&
            this.classList().every(id => /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id));
    }
}
