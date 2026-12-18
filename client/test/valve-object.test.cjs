const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { chromium } = require('playwright');
const ts = require('typescript');

test('read-only Valve dialogs revalidate, isolate state and release observers', async t => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const svg = readFileSync(join(__dirname, '../../custom/widgets/valves/NexFuxa_ValveSymbol.svg'), 'utf8');
    const modules = ['components','valve-faceplate','object-binding','binding','faceplate','adapter'].map(name => [
        './' + name, ts.transpileModule(readFileSync(join(__dirname,'../src/app/nexfuxa',name + '.ts'),'utf8'),
            {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
    ]);
    const result = await page.evaluate(({modules,svg}) => {
        const exports = {};
        for (const [key,source] of modules) {
            new Function('require','exports',source)(id => exports[id],exports[key] = {});
        }
        const device = {id:'ads',tags:{},nexfuxa:{schemaVersion:2,instances:[]}};
        const view = {items:{}};
        const parts = ['Sts.Extended','Sts.Retracted','Sts.Error','Sts.Extending','Sts.Retracting','Sts.IsManualMode','Cfg.HaveExtendedSensor'];
        for (const prefix of ['A','B','missing']) {
            const members = {};
            for (const path of parts) {
                const id = prefix + path;
                device.tags[id] = {id,type:'BOOL'};
                members[path] = {tagId:id,access:'read',dataType:'BOOL'};
            }
            if (prefix !== 'missing') device.nexfuxa.instances.push({instanceId:prefix,prefix,label:prefix,description:'Valve',deviceId:'ads',
                modelId:'Valve',modelVersion:'1.0.0',symbolType:'ValveSymbol',faceplateType:'ValveFaceplate',members});
            view.items[prefix] = {property:{type:'widget',objectBinding:{schemaVersion:2,instanceId:prefix},
                scriptContent:{moduleId:prefix},varsToBind:[{variableId:'old'}]}};
        }
        const stream = () => {
            const listeners = new Set();
            return {listeners,subscribe(fn) {listeners.add(fn);return {unsubscribe:()=>listeners.delete(fn)};},
                next(msg) {listeners.forEach(fn => fn(msg));}};
        };
        const project = stream(), changed = stream(), status = stream(), connection = stream();
        const hmi = {projectService:{getDevices:()=>[device],getDeviceFromId:()=>({name:'TC-VM'}),onLoadHmi:project},onDeviceChanged:status,
            onServerConnection$:connection,onVariableChanged:changed};
        const adapter = new exports['./adapter'].ViewAdapter();
        const copy = adapter.prepare(view,[device],'');
        const click = {};
        for (const [id,item] of Object.entries(copy.items)) {
            const host = document.createElement('div');
            document.body.append(host);
            const artwork = new DOMParser().parseFromString(svg,'image/svg+xml').documentElement;
            // HtmlImage removes script nodes before inserting the imported artwork.
            artwork.querySelectorAll('script').forEach(node => node.remove());
            host.style.fill = '#fff';
            artwork.removeAttribute('fill'); // Previously saved images inherited the host colour.
            host.append(artwork);
            const marker = document.createElementNS(artwork.namespaceURI,'script');
            marker.setAttribute('type','application/json');
            artwork.append(marker);
            window[id] = {};
            adapter.mount(host,item.property,hmi);
            click[id] = () => host.querySelector('svg').dispatchEvent(new MouseEvent('click'));
        }
        connection.next(true);
        for (const prefix of ['A','B']) {
            for (const path of parts) changed.next({id:prefix + path,value:path === (prefix === 'A' ? 'Sts.Extended' : 'Sts.Retracted')});
            click[prefix]();
        }
        click.A();
        // Heartbeat repeats the online event even when no values have changed.
        connection.next(true);
        connection.next(true);
        const dialogs = () => [...document.querySelectorAll('dialog')];
        const fills = [...document.querySelectorAll('body > div [data-part=status], body > div [data-part=label], body > div [data-part=icons] text')]
            .map(node => getComputedStyle(node).fill);
        const scripts = document.querySelectorAll('dialog svg script').length;
        const states = dialogs().map(d => d.querySelector('aside').textContent);
        status.next({id:'TC-VM',status:'connect-off'});
        connection.next(true);
        const offline = dialogs().every(d => d.querySelector('aside').textContent.includes('COMM_LOST'));
        connection.next(false);
        status.next({id:'ads',status:'connect-ok'});
        changed.next({id:'ASts.Extended',value:true});
        const blocked = window.A.getSnapshot().values['Sts.Extended'] === null;
        connection.next(true);
        for (const prefix of ['A','B']) {
            for (const path of parts) changed.next({id:prefix + path,value:path === (prefix === 'A' ? 'Sts.Extended' : 'Sts.Retracted')});
        }
        if (dialogs()[0].querySelectorAll('nav button').length < 2) throw Error(dialogs()[0].innerText);
        dialogs()[0].querySelectorAll('nav button')[1].click();
        changed.next({id:'ACfg.HaveExtendedSensor',value:true});
        const cfg = dialogs()[0].querySelector('output').textContent;
        const tabs = dialogs().map(d => d.querySelector('[aria-pressed=true]').textContent);
        dialogs()[0].querySelector('header button').click();
        const remaining = dialogs().map(d => d.dataset.prefix);
        delete device.tags['BSts.Error'];
        project.next();
        changed.next({id:'BSts.Extended',value:true});
        const cleared = Object.values(window.B.getSnapshot().values).every(v => v === null);
        click.missing();
        const failure = dialogs()[0].innerText;
        adapter.close();
        return {fills,scripts,states,offline,blocked,cfg,tabs,remaining,cleared,failure,open:dialogs().length,
            observers:[project,changed,status,connection].map(s=>s.listeners.size),
            missingTargets:copy.items.missing.property.varsToBind,persisted:view.items.A.property.varsToBind};
    },{modules,svg});
    assert.deepEqual(errors,[]);
    assert.equal(result.scripts,0);
    assert.ok(result.offline && result.blocked);
    assert.deepEqual(result.fills,Array(9).fill('rgb(32, 38, 46)'));
    assert.deepEqual(result.states.map(s=>s.split(' ')[0]),['EXTENDED','RETRACTED']);
    assert.deepEqual(result.tabs,['Configuration','Operation']);
    assert.equal(result.cfg,'true');
    assert.deepEqual(result.remaining,['B']);
    assert.equal(result.cleared,true);
    assert.match(result.failure,/Unbound/);
    assert.match(result.failure,/Object not found/);
    assert.equal(result.open,0);
    assert.deepEqual(result.observers,[0,0,0,0]);
    assert.deepEqual(result.missingTargets,[]);
    assert.deepEqual(result.persisted,[{variableId:'old'}]);
});

test('ordinary gate valve confirms once and disables commands on lost feedback', async t => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({viewport:{width:820,height:730}});
    const svg = readFileSync(join(__dirname,'../../custom/widgets/valves/NexFuxa_GateValveSymbol.svg'),'utf8');
    const modules = ['components','valve-faceplate'].map(name => ['./'+name,
        ts.transpileModule(readFileSync(join(__dirname,'../src/app/nexfuxa',name+'.ts'),'utf8'),
            {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText]);
    await page.evaluate(({svg,modules}) => {
        const exports = {};
        for (const [key,source] of modules) new Function('require','exports',source)(id=>exports[id],exports[key]={});
        const icon = new DOMParser().parseFromString(svg,'image/svg+xml').documentElement;
        icon.querySelectorAll('script').forEach(el=>el.remove());
        const holder = document.createElement('div');
        holder.style.cssText='width:144px;height:152px;margin:50px 0';
        holder.append(icon);
        document.body.append(holder);
        const obj = {prefix:'V101',label:'V101',description:'进气隔离阀',members:{}};
        for (const name of ['Extend','Retract','Reset']) obj.members['Cmd.'+name]={access:'write'};
        obj.members['Cfg.ExtendTimeOut']={access:'read'};
        const values = {'Sts.Extended':true,'Sts.Retracted':false,'Sts.Extending':false,'Sts.Retracting':false,
            'Sts.Error':false,'Sts.IsManualMode':true};
        exports['./components'].valveSymbol(icon,{componentUi:{metadata:{label:'V101'}}}).update(values,true,'WAITING');
        window.commands = [];
        window.face = exports['./valve-faceplate'].valveFaceplate(obj,icon,'',()=>{},async action=>{
            window.commands.push(action);
            return 'OK';
        });
        window.face.update({values,online:true});
    },{svg,modules});
    const controls = page.locator('fieldset button');
    assert.equal(await controls.count(),3);
    assert.equal(await controls.first().isEnabled(),true);
    if (process.env.VALVE_SCREEN_DIR) {
        await page.screenshot({path:join(process.env.VALVE_SCREEN_DIR,'gate.png')});
        await page.setViewportSize({width:375,height:720});
        await page.screenshot({path:join(process.env.VALVE_SCREEN_DIR,'gate-mobile.png')});
    }
    page.once('dialog', d=>d.dismiss());
    await controls.first().click();
    assert.deepEqual(await page.evaluate(()=>window.commands),[]);
    page.once('dialog', d=>d.accept());
    await controls.nth(1).click();
    assert.deepEqual(await page.evaluate(()=>window.commands),['Retract']);
    await page.evaluate(()=>window.face.update({values:{},online:false}));
    assert.equal(await page.locator('fieldset button:enabled').count(),0);
});
