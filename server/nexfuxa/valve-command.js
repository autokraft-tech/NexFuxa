'use strict';

const pending = new Set();

// One request per connected socket sequence. The client never supplies a writable Tag.
exports.attach = function (socket, runtime) {
    let sequence = 0;
    socket.on('nexfuxa:valve', async (request, reply) => {
        if (typeof reply !== 'function') return;
        const {session, sequence: serial, viewId, itemId, instanceId, action} = request || {};
        if (!socket.connected || session !== socket.id || !Number.isSafeInteger(serial) || serial <= sequence ||
            ![viewId,itemId,instanceId].every(id => typeof id === 'string' && id) ||
            !['Extend','Retract','Reset'].includes(action)) return reply('命令无效或已过期');
        sequence = serial;
        if (pending.has(instanceId)) return reply('该设备有待处理命令');
        pending.add(instanceId);
        try {
            const {project, devices, tags, permission, allowed, checkPermission} = runtime;
            const user = permission();
            const view = await project.getProjectView(viewId, user);
            const item = view?.items?.[itemId];
            const prop = item?.property;
            const rights = prop && checkPermission(user, prop, false, true);
            if (!allowed() || !rights?.show || !rights.enabled || view.id !== viewId || item.id !== itemId ||
                prop.type !== 'widget' || prop.objectBinding?.schemaVersion !== 2 ||
                prop.objectBinding.instanceId !== instanceId || !prop.svgContent?.includes('data-valve-control="gate-v1"')) {
                return reply('请核对已保存的控件和操作权限');
            }
            const {resolveObject} = require('../dist/nexfuxa/object-binding');
            const sources = project.getDevices();
            const result = resolveObject(Object.values(sources), {instanceId});
            const instance = result.instance;
            const device = sources[instance?.deviceId];
            const command = instance?.members['Cmd.' + action];
            if (device?.type !== 'ADSclient' || !device.enabled || command?.access !== 'write') return reply('命令绑定不可用');
            const inputs = Object.values(result.tags);
            if (tags.isActive() && (!tags.canWrite(user,command.tagId) || tags.getDeniedRead(user,inputs).size)) {
                return reply('没有操作权限');
            }
            const driver = devices.getDevice(device.name, true);
            if (!socket.connected || !driver?.isConnected() || driver.getStatus() !== 'connect-ok') return reply('设备离线');
            const live = driver.getValues();
            if (![...inputs,command.tagId].every(id => live[id]?.address === device.tags[id].address &&
                live[id].type === device.tags[id].type && !live[id].daq?.restored && !live[id].restore &&
                typeof live[id].rawValue === 'boolean' && live[id].rawValue === live[id].value &&
                [undefined,'good',192,'ok'].includes(live[id].quality) && driver.freshValveSample(id))) {
                return reply('等待有效的 PLC 反馈');
            }
            if (live[command.tagId].rawValue || (action !== 'Reset' && !live[result.tags._pb_isManualMode].rawValue)) {
                return reply('命令未清零或 HMI 未获控制');
            }
            await driver.writeValveOnce(command.tagId);
            reply('写入已返回，请核对位置反馈');
        } catch (err) {
            runtime.log.warn('Valve command result unavailable: ' + err.message);
            reply('写入结果未知，请核实现场反馈');
        } finally {
            pending.delete(instanceId);
        }
    });
};
