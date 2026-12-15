'use strict';

// Current storage can still contain values captured before Restore was disabled.
exports.canRestore = function (runtime, device, id) {
    if (device.type !== 'ADSclient') return true;
    const current = runtime.project.getDevices()[device.id];
    const tag = current?.tags?.[id];
    if (current?.type !== device.type || tag?.id !== id || tag.daq?.restored !== true || typeof tag.address !== 'string' || !tag.address.trim()) return false;
    return !/(?:^|\.)Cmd\.(?:Extend|Retract|Reset|LifetimeReset)$/i.test(tag.address.trim());
};
