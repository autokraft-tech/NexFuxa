'use strict';

const { Mutex } = require('async-mutex');
const { previewImport } = require('../dist/nexfuxa/object-binding');
const imports = new Mutex();

exports.applyDevices = (current, incoming, storage) => imports.runExclusive(async () => {
    if (!Array.isArray(incoming) || !incoming.some(device => device?.nexfuxa)) throw Error('Missing object metadata');
    const {changed} = previewImport(Object.values(current), incoming);
    await storage.setSections(changed.map(value => ({
        table: storage.TableType.DEVICES, name: value.id, value
    })));
    for (const device of changed) current[device.id] = device;
});
