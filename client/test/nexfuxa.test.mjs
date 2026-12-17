import test from 'node:test';
import assert from 'node:assert/strict';
import { bind, preview, readOnly, migrationCandidate } from '../src/app/nexfuxa/binding.ts';
const ctx = {deviceId:'ads',parameters:{'#1':'V1','#2':'ok'}};
const tag = {id:'t',name:'V1_ok',type:'BOOL'};
const devices = [{id:'ads',tags:{t:tag}}];
const widget = () => ({prefixBinding:ctx, bindingProfile:{version:1,bindings:{feedback:'{#1}_{#2}'}},
    varsToBind:[{originalName:'feedback',type:'boolean',variableId:'old',variableValue:true}]});
test('preview, manual, prefix and inherit',()=>{
    const p = widget();
    assert.equal(preview(p,devices)[0].tagId,'t');
    assert.deepEqual(p,widget());
    delete p.prefixBinding;
    assert.equal(readOnly(p),false);
    bind(p,devices);
    assert.equal(p.varsToBind[0].variableId,'old');
    p.inheritFaceplateBinding=true;
    assert.equal(readOnly(p),true);
    bind(p,devices,ctx);
    assert.equal(p.varsToBind[0].variableId,'t');
    bind(p,devices);
    assert.equal(p.varsToBind[0].variableId,undefined);
});
test('invalid and ambiguous sources never use stale targets',()=>{
    for(const sources of [[],[...devices,...devices],[{id:'ads',tags:{t:tag,x:tag}}],
        [{id:'ads',tags:{t:{...tag,type:'number'}}}],[...devices,{id:'b',tags:{t:tag}}]]) {
        const p = widget();
        assert.ok(bind(p,sources)[0].error);
        assert.equal(p.varsToBind[0].variableId,undefined);
        assert.equal(p.varsToBind[0].variableValue,undefined);
    }
});
import { context, Instance } from '../src/app/nexfuxa/faceplate.ts';
test('fixed and nested inherited parameters belong to each instance',()=>{
    const a = context(widget()), b = context({inheritFaceplateBinding:true},a);
    b.parameters['#1']='V2';
    assert.equal(a.parameters['#1'],'V1');
    assert.equal(context(widget(),b).parameters['#1'],'V1');
    assert.equal(context({},a),undefined);
    const disposed = [], first = new Instance(), second = new Instance();
    first.own(()=>disposed.push(1));
    second.own(()=>disposed.push(2));
    first.close(); first.close();
    first.own(()=>disposed.push('late'));
    assert.deepEqual(disposed,[1,'late']);
    second.close();
    assert.deepEqual(disposed,[1,'late',2]);
});
import {valveState} from '../src/app/nexfuxa/components.ts';
import {readFileSync} from 'node:fs';
for (const name of ['valve-states','valve-partial-data']) test(name,()=>{
    const vectors=JSON.parse(readFileSync(new URL('../../docs/component-ui/fixtures/'+name+'.json',import.meta.url)));
    for (const c of vectors.cases) {
        const state=valveState(c.inputs,c.connected);
        for (const [k,v] of Object.entries(c.expected)) assert.equal(state[k],v,k);
    }
});

test('migration requires one exact match and preserves ambiguous legacy data', () => {
    const instance = {instanceId:'stable',prefix:'V1',deviceId:'ads'};
    const resolve = () => ({instance,tags:{feedback:'t'}});
    const candidate = (p,objects = [instance]) => migrationCandidate(p,devices,objects,resolve);
    const p = widget();
    assert.equal(candidate(p),instance);
    assert.deepEqual(p,widget());
    assert.equal(candidate(p,[instance,instance]),undefined);
    assert.equal(candidate(p,[{...instance,deviceId:'other'}]),undefined);
    for (const custom of [{events:[{}]},{actions:[{}]},{inheritFaceplateBinding:true},
        {manualBindings:[{variableId:'stored'}]}]) assert.equal(candidate({...p,...custom}),undefined);
    delete p.prefixBinding;
    assert.equal(candidate(p),undefined);
    p.varsToBind[0].variableId='t';
    assert.equal(candidate(p),instance);
    p.varsToBind.push({originalName:'_ps_label',variableId:'extra'});
    assert.equal(candidate(p),undefined);
    assert.equal(readOnly({objectBinding:{schemaVersion:2,instanceId:''}}),true);
});
