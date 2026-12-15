'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const vm = require('node:vm');

describe('ADS restore boundary', function () {
    it('skips historical commands, removed tags and disabled Restore on every connection', async function () {
        const filename = require.resolve('../../runtime/devices/device');
        const local = createRequire(filename);
        const writes = [];
        const driver = { load() {}, getValue() {}, setValue(id, value) { writes.push([id, value]); return true; } };
        const sandbox = { module: {}, require: name => name === './adsclient' ? { create: () => driver } : local(name) };
        vm.runInNewContext(readFileSync(filename, 'utf8'), sandbox, {filename});
        const tags = {};
        for (const id of ['Extend','Retract','Reset','LifetimeReset','old','cfg']) {
            tags[id] = {id, address: id === 'cfg' ? 'GVL.V.Cfg.Timeout' : 'GVL.V.Cmd.' + id, daq:{restored:id !== 'old'}};
        }
        const data = {id:'ads',type:'ADSclient',tags};
        const errors = [];
        const device = sandbox.module.exports.create(data, {logger:{info(){},error:e=>errors.push(e)},plugins:{},
            project:{getDevices:()=>({ads:data})}});
        device.bindGetDaqValueToRestore(async()=>[...Object.keys(tags),'deleted'].map(id=>({id,value:true})));
        device.restoreValues();
        await new Promise(setImmediate);
        data.tags.cfg.daq.restored = false;
        device.restoreValues();
        await new Promise(setImmediate);
        assert.deepEqual(errors,[]);
        assert.deepEqual(writes,[['cfg',true]]);
    });
});
