'use strict';

const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { applyDevices } = require('../nexfuxa/import');
const { resolveObject, previewImport } = require('../dist/nexfuxa/object-binding');

function device(id, prefix) {
    const members = {};
    const tags = {};
    for (const name of ['Extended', 'Retracted', 'Extending', 'Retracting', 'Error', 'IsManualMode']) {
        const tagId = id + name;
        members['Sts.' + name] = {tagId, access: 'read', dataType: 'BOOL'};
        tags[tagId] = {id: tagId, name: 'Custom_' + name, type: 'boolean', address: id + '.Sts.' + name};
    }
    const instance = {instanceId: 'i-' + id, deviceId: id, prefix, label: prefix, description: '',
        modelId: 'Valve', modelVersion: '1.0.0', symbolType: 'ValveSymbol', faceplateType: 'ValveFaceplate', members};
    return {id, name: id, tags, type: 'ADSclient', enabled: false, nexfuxa: {schemaVersion: 2, instances: [instance]}};
}

describe('Object binding v2', () => {
    it('preserves custom names, unrelated tags and identity across regeneration and rename', () => {
        const a = device('a', 'V101');
        const old = structuredClone(a);
        old.tags.extra = {id: 'extra', name: 'Other'};
        a.name = 'Renamed';
        const {changed} = previewImport([old], [a]);
        assert.deepEqual(previewImport(changed, [a]).changed, changed);
        assert.deepEqual(changed[0].tags.extra, old.tags.extra);
        assert.equal(resolveObject(changed, {instanceId:'i-a'}).tags._pb_extended, 'aExtended');
        assert.equal(resolveObject(changed, {prefix:'V101'}).instance.deviceId, 'a');
    });

    it('never returns old data, partial targets or fallback devices', () => {
        const a = device('a', 'V101');
        const b = device('b', 'v101');
        assert.match(resolveObject([a,b], {instanceId:'i-a'}).error, /ambiguous/);
        assert.throws(() => previewImport([], [a,b]), /ambiguous/);
        assert.match(resolveObject([a], {prefix:'V10'}).error, /not found/);
        for (const change of [
            (d,i) => i.deviceId = 'b', (d,i) => i.modelVersion = '2', (d,i) => i.modelId = 'Motor',
            (d,i) => i.faceplateType = '', (d,i) => i.symbolType = '', d => d.nexfuxa.schemaVersion = 1,
            d => delete d.tags.aExtended, d => d.tags.aExtended.type = 'number',
            d => d.tags.aExtended.address = 'b.Sts.Extended', d => d.tags.aExtended.daq = {restored:true},
            (d,i) => i.members['Sts.Error'].access = 'write', (d,i) => delete i.members['Sts.Error']
        ]) {
            const d = structuredClone(a);
            change(d, d.nexfuxa.instances[0]);
            const result = resolveObject([d], {instanceId:'i-a'});
            assert.ok(result.error);
            assert.equal(result.instance, undefined);
            assert.equal(result.tags, undefined);
            assert.throws(() => previewImport([], [d]));
        }
    });

    it('validates before storage and publishes only after SQLite commit', async () => {
        const workDir = mkdtempSync(join(tmpdir(), 'object-db-'));
        const storage = require('../runtime/project/prjstorage');
        const current = {};
        const batch = [device('a','V101'), device('b','V102')];
        try {
            await storage.init({workDir}, {info(){}, error(){}});
            await assert.rejects(applyDevices(current, batch, {...storage, setSections: async () => { throw Error('disk'); }}), /disk/);
            assert.deepEqual(current, {});
            await applyDevices(current, batch, storage);
            await applyDevices(current, batch, storage);
            const rows = await storage.getSection('devices');
            assert.equal(rows.length, 2);
            assert.equal(resolveObject(rows.map(r => JSON.parse(r.value)), {prefix:'V102'}).instance.deviceId, 'b');
            batch[1].enabled = true;
            await assert.rejects(applyDevices(current, batch, storage), /Disable/);
            assert.deepEqual(await storage.getSection('devices'), rows);
        } finally {
            storage.close();
            rmSync(workDir, {recursive:true, maxRetries:10});
        }
    });
});

describe('Saved gate valve commands', () => {
    it('uses only the saved ADS target once, checks permissions, manual control, quality and session', async () => {
        const Module = require('module');
        const EventEmitter = require('events');
        const writes = [];
        class FakeADS extends EventEmitter {
            connection = {connected:true};
            async connect() { return {targetAmsNetId:'simulator'}; }
            async getSymbols() { return {}; }
            async subscribeValue(address, receive) {
                receive({value:address.endsWith('IsManualMode'),timestamp:new Date()}, {symbol:{name:address}});
            }
            async writeValue(address, value) { writes.push([address,value]); }
        }
        const d = device('a','V101');
        d.enabled = true;
        d.property = {address:'127.0.0.1:851'};
        for (const name of ['Extend','Retract','Reset']) {
            d.nexfuxa.instances[0].members['Cmd.' + name] = {tagId:name,dataType:'BOOL',access:'write'};
            d.tags[name] = {id:name,name,type:'boolean',address:'a.Cmd.' + name};
        }
        const log = {info(){},warn(){},error(){}};
        const original = Module._load;
        const path = require.resolve('../runtime/devices/adsclient');
        let driver;
        try {
            Module._load = function(name) {
                if (name === 'ads-client') return {Client:FakeADS};
                return original.apply(this,arguments);
            };
            delete require.cache[path];
            driver = require(path).create(d,log,new EventEmitter(),null,{});
        } finally {
            Module._load = original;
            delete require.cache[path];
        }
        await driver.connect();
        await driver.polling();
        const socket = new EventEmitter();
        socket.connected = true;
        socket.id = 'session';
        const property = {type:'widget',objectBinding:{schemaVersion:2,instanceId:'i-a'},
            svgContent:'<metadata data-valve-control="gate-v1"/>'};
        let authorized = true;
        require('../nexfuxa/valve-command').attach(socket,{
            project:{getDevices:()=>({a:d}),getProjectView:()=>({id:'v',items:{item:{id:'item',property}}})},
            devices:{getDevice:()=>driver},tags:{isActive:()=>true,canWrite:()=>authorized,getDeniedRead:()=>new Set()},
            permission:()=>1,allowed:()=>true,checkPermission:()=>({show:true,enabled:true}),log
        });
        const send = (sequence,action='Extend',instanceId='i-a') => new Promise(resolve =>
            socket.emit('nexfuxa:valve',{sequence,action,session:'session',viewId:'v',itemId:'item',instanceId},resolve));
        assert.match(await send(1),/写入已返回/);
        await send(1);
        await send(2,'LifetimeReset');
        await send(3,'Retract','i-b');
        authorized = false;
        await send(4);
        authorized = true;
        const live = driver.getValues();
        live.aError.quality = 'stale';
        await send(5);
        delete live.aError.quality;
        await send(6,'Retract');
        live.aIsManualMode.value = live.aIsManualMode.rawValue = false;
        await send(7);
        await send(8,'Reset');
        property.svgContent = '';
        await send(9,'Reset');
        socket.connected = false;
        await send(10,'Reset');
        assert.deepEqual(writes,[['a.Cmd.Extend',true],['a.Cmd.Retract',true],['a.Cmd.Reset',true]]);
    });
});
